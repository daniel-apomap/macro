//! Private browser upload transport over the upstream create DTO and PUT contract.

use std::{sync::Arc, time::Duration};

use axum::{
    Extension, Json,
    body::Bytes,
    extract::{FromRequest, Query, Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use entity_access_core::{
    models::{EditAccessLevel, OwnerAccessLevel},
    ports::EntityAccessService,
};
use entity_access_inbound::axum_extractors::{
    DocumentAccessExtractor, ProjectBodyAccessLevelExtractorV2,
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{MacroAuthorizationExtractor, UserOnly, is_program_run};
use shared_types::document::{DocumentBasic, response::CreateDocumentRequest};
use model_error_response::ErrorResponse;
use tokio::sync::Semaphore;
use tracing::Instrument;
use uuid::Uuid;

use super::{DocumentRejection, DocumentRouterState, create_document::new_document};
use documents_core::adapters::DocumentAdapters;
use documents_core::{
    models::DocumentError,
    ports::DocumentService,
    private_file::{PrivateFileType, PrivateFileUploads, PrivateUploadError, UploadIntent},
    response::CreateDocumentResponse,
};

const UPLOAD_TICKET_AUDIENCE: &str = "workspace-drive-upload";
const UPLOAD_TICKET_SECONDS: i64 = 10 * 60;
const BODY_DEADLINE: Duration = Duration::from_secs(30);
const CHECKSUM_HEADER: &str = "x-amz-checksum-sha256";

/// Deployment-only upload dependencies and bounded request admission.
pub struct PrivateFileRoutes {
    uploads: Arc<dyn PrivateFileUploads>,
    origin: String,
    signing_key: EncodingKey,
    verification_key: DecodingKey,
    in_flight: Arc<Semaphore>,
}

impl PrivateFileRoutes {
    /// Use the configured HTTPS app origin, never Host or forwarded headers.
    pub fn new(uploads: Arc<dyn PrivateFileUploads>, origin: String, secret: &str) -> Self {
        Self {
            uploads,
            origin,
            signing_key: EncodingKey::from_secret(secret.as_bytes()),
            verification_key: DecodingKey::from_secret(secret.as_bytes()),
            in_flight: Arc::new(Semaphore::new(2)),
        }
    }

    fn upload_url(&self, intent: UploadIntent) -> Result<String, DocumentError> {
        let id = intent.document_id;
        let ticket = jsonwebtoken::encode(
            &Header::new(Algorithm::HS256),
            &UploadTicket {
                aud: UPLOAD_TICKET_AUDIENCE.into(),
                exp: chrono::Utc::now().timestamp() + UPLOAD_TICKET_SECONDS,
                intent,
            },
            &self.signing_key,
        )?;
        Ok(format!(
            "{}/dss/documents/{id}/private-upload?ticket={ticket}",
            self.origin
        ))
    }

    fn read_ticket(&self, token: &str) -> Result<UploadIntent, PrivateUploadError> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = 0;
        validation.set_audience(&[UPLOAD_TICKET_AUDIENCE]);
        validation.set_required_spec_claims(&["aud", "exp"]);
        let ticket =
            jsonwebtoken::decode::<UploadTicket>(token, &self.verification_key, &validation)
                .map_err(|_| PrivateUploadError::Stale)?;
        Ok(ticket.claims.intent)
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct UploadTicket {
    aud: String,
    exp: i64,
    intent: UploadIntent,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct UploadQuery {
    ticket: String,
}

#[tracing::instrument(skip_all, err(level = "debug"))]
pub(super) async fn reserve<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
    project: ProjectBodyAccessLevelExtractorV2<EditAccessLevel, CreateDocumentRequest, Svc, Auth>,
) -> Result<Json<CreateDocumentResponse>, DocumentRejection> {
    reserve_inner(state, user, headers, project)
        .await
        .map_err(DocumentRejection)
}

async fn reserve_inner<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    state: DocumentRouterState<T, Svc, Auth, Adapters>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
    project: ProjectBodyAccessLevelExtractorV2<EditAccessLevel, CreateDocumentRequest, Svc, Auth>,
) -> Result<Json<CreateDocumentResponse>, DocumentError> {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), &headers)
    {
        return Err(DocumentError::Unauthorized);
    }
    let routes = state
        .private_file_uploads
        .ok_or(DocumentError::Unauthorized)?;
    let (request, folder) = match project {
        ProjectBodyAccessLevelExtractorV2::FoundProject {
            body,
            entity_access_receipt,
            ..
        } => (body, Some(entity_access_receipt)),
        ProjectBodyAccessLevelExtractorV2::ProjectNotInBody { body, .. } => (body, None),
    };
    if request.email_attachment_id.is_some()
        || request.job_id.is_some()
        || request.branched_from_id.is_some()
        || request.branched_from_version_id.is_some()
        || request.document_family_id.is_some()
    {
        return Err(DocumentError::BadRequest(
            "invalid private file reservation".into(),
        ));
    }
    let mut document = new_document(request);
    document.sha.make_ascii_lowercase();
    let sha = document.sha.clone();
    let reservation = routes.uploads.prepare_reservation(document)?;
    let kind = reservation.kind();
    let mut data = state
        .service
        .reserve_private_file(&user.authorization.macro_user_id, folder, reservation)
        .await?;
    let metadata = &data.document_response.document_metadata.metadata;
    let id = Uuid::parse_str(&metadata.document_id)
        .map_err(|error| DocumentError::Internal(error.into()))?;
    data.document_response.presigned_url = Some(routes.upload_url(UploadIntent {
        document_id: id,
        version: metadata.document_version_id,
        sha,
        kind,
    })?);
    Ok(Json(CreateDocumentResponse { error: false, data }))
}

#[tracing::instrument(skip_all, fields(document_id = %document.document_id), err(level = "debug"))]
pub(super) async fn upload<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<OwnerAccessLevel, Svc, Auth>,
    // Request-scoped document metadata from ensure_document_exists.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
    Query(query): Query<UploadQuery>,
    request: Request,
) -> Result<StatusCode, DocumentRejection<PrivateUploadError>> {
    upload_inner(state, user, access, document, query, request)
        .await
        .map_err(DocumentRejection)
}

async fn upload_inner<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    state: DocumentRouterState<T, Svc, Auth, Adapters>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<OwnerAccessLevel, Svc, Auth>,
    document: DocumentBasic,
    query: UploadQuery,
    request: Request,
) -> Result<StatusCode, PrivateUploadError> {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), request.headers())
        || access.entity_access_receipt.acting_user_id() != Some(&user.authorization.macro_user_id)
    {
        return Err(PrivateUploadError::Forbidden);
    }
    let routes = state
        .private_file_uploads
        .ok_or(PrivateUploadError::Stale)?;
    let intent = routes.read_ticket(&query.ticket)?;
    if intent.document_id.to_string() != document.document_id {
        return Err(PrivateUploadError::Stale);
    }
    if request.method() == Method::DELETE {
        routes
            .uploads
            .cancel(access.entity_access_receipt, document, intent)
            .await?;
        return Ok(StatusCode::NO_CONTENT);
    }
    let checksum = upload_headers(request.headers(), intent.kind)?;
    let permit = routes
        .in_flight
        .clone()
        .try_acquire_owned()
        .map_err(|_| PrivateUploadError::Unavailable)?;
    let bytes = read_upload(request).await?;
    let uploads = routes.uploads.clone();

    // Once the complete body arrived, finish publication/compensation even if
    // the browser closes the request. The task owns the admission permit.
    tokio::spawn(
        async move {
            let _permit = permit;
            uploads
                .upload(
                    access.entity_access_receipt,
                    document,
                    intent,
                    checksum,
                    bytes,
                )
                .await
        }
        .in_current_span(),
    )
    .await
    .map_err(|_| PrivateUploadError::Unavailable)??;
    Ok(StatusCode::NO_CONTENT)
}

fn upload_headers(
    headers: &HeaderMap,
    kind: PrivateFileType,
) -> Result<[u8; 32], PrivateUploadError> {
    if headers.contains_key(header::CONTENT_ENCODING)
        || headers
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            != Some(kind.media_type())
    {
        return Err(PrivateUploadError::Invalid);
    }
    let values = headers.get_all(CHECKSUM_HEADER);
    let mut values = values.iter();
    let checksum = values
        .next()
        .filter(|value| value.as_bytes().len() == 44)
        .and_then(|value| STANDARD.decode(value.as_bytes()).ok())
        .and_then(|value| value.try_into().ok())
        .ok_or(PrivateUploadError::Invalid)?;
    if values.next().is_some() {
        return Err(PrivateUploadError::Invalid);
    }
    Ok(checksum)
}

async fn read_upload(request: Request) -> Result<Bytes, PrivateUploadError> {
    tokio::time::timeout(BODY_DEADLINE, Bytes::from_request(request, &()))
        .await
        .map_err(|_| PrivateUploadError::Unavailable)?
        .map_err(|error| {
            if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
                PrivateUploadError::TooLarge
            } else {
                PrivateUploadError::Invalid
            }
        })
}

impl IntoResponse for DocumentRejection<PrivateUploadError> {
    fn into_response(self) -> Response {
        let error = self.0;
        let status = match error {
            PrivateUploadError::Forbidden => StatusCode::FORBIDDEN,
            PrivateUploadError::Stale => StatusCode::CONFLICT,
            PrivateUploadError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            PrivateUploadError::Invalid
            | PrivateUploadError::Rejected
            | PrivateUploadError::ConversionDisabled => StatusCode::UNPROCESSABLE_ENTITY,
            PrivateUploadError::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        };
        (
            status,
            Json(ErrorResponse {
                message: error.to_string().into(),
            }),
        )
            .into_response()
    }
}
