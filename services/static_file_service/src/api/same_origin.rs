//! Uploads and downloads through the service itself, for installations
//! without CloudFront and S3 events (`STATIC_FILE_METADATA_BACKEND=postgres`).
//!
//! The hosted service hands out a presigned S3 URL, an S3 event marks the file
//! uploaded, and CloudFront serves `/file/{id}`. Here the upload URL points at
//! this service, which stores the bytes and marks the row uploaded in the same
//! request, and `/file/{id}` streams the object back. Browsers reach both
//! through the workspace gateway, which checks the session first, so the
//! bucket stays private and needs no CORS or CSP exception.

use crate::api::context::{AppState, AuthorizationService};
use crate::config::{Config, Environment};
use crate::service::dynamodb::model::MetadataObject;
use crate::service::metadata::{MetadataBackend, MetadataClient};
use crate::service::postgres::{PendingUpload, PgMetadataClient, PgReadRepository};
use crate::service::private_reads::PrivateFileReads;
use anyhow::{Context, ensure};
use aws_sdk_s3::primitives::ByteStream;
use axum::{
    Router,
    body::Body,
    extract::{FromRef, Path, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use chrono::Utc;
use entity_access::{domain::service::EntityAccessServiceImpl, outbound::PgAccessRepository};
use macro_auth::credential::{CredentialKind, TokenSource, request_credential};
use macro_auth::middleware::decode_jwt::JwtValidationArgs;
use macro_authorization::{
    MacroAuthorizationExtractor, MacroAuthorizationState, UserOrInternal, UserOrInternalCaller,
};
use macro_service_urls::{StaticFilePublicUrl, StaticFileServiceUrl, read_override_env};
use sha2::{Digest, Sha256};
use std::time::Duration;
use std::{str::FromStr, sync::Arc};
use tokio::sync::Semaphore;
use uuid::Uuid;

#[cfg(test)]
mod test;

/// The largest upload, matching the workspace's other upload limits. Bodies
/// are held in memory until stored.
pub const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;

/// Uploads one replica holds in memory at once.
const CONCURRENT_UPLOADS: usize = 2;

/// How long an upload waits for a slot, then for its body.
const UPLOAD_SLOT_WAIT: Duration = Duration::from_secs(30);
const UPLOAD_BODY_DEADLINE: Duration = Duration::from_secs(60);

/// How long a reservation accepts its first upload, like a presigned URL's
/// expiry. A completed upload can be retried with the same bytes afterwards.
const UPLOAD_WINDOW: chrono::TimeDelta = chrono::TimeDelta::minutes(10);

/// Types a browser may render from this origin. Everything else is sent as an
/// attachment. Every response also carries a sandboxing CSP and `nosniff`, so
/// even a mislabelled file cannot run script here.
const INLINE_TYPES: [&str; 12] = [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/avif",
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "audio/mpeg",
    "audio/mp4",
    "audio/ogg",
    "audio/wav",
];

/// Where [`AppState::upload_url`] points an upload.
#[derive(Clone, Debug)]
pub enum UploadTarget {
    /// A presigned S3 URL, as on the hosted service.
    Presigned,
    /// This service. Browsers use the public URL; services the internal one.
    SameOrigin { internal_url: String },
}

/// The metadata store, upload target and same-origin routes for a backend.
pub struct Backends {
    pub metadata_client: MetadataClient,
    pub upload_target: UploadTarget,
    pub same_origin: Option<Arc<SameOriginFiles>>,
}

/// Builds what `config` selects. DynamoDB keeps the hosted behaviour.
pub async fn backends(
    config: &Config,
    aws_config: &macro_aws_config::SdkConfig,
    public_url: &StaticFilePublicUrl,
) -> anyhow::Result<Backends> {
    match config.static_file_metadata_backend {
        MetadataBackend::DynamoDb => Ok(Backends {
            metadata_client: MetadataClient::DynamoDb(
                crate::service::dynamodb::client::DynamodbClient::new(
                    aws_config,
                    config
                        .static_file_service_dynamodb_table_name
                        .as_ref()
                        .to_owned(),
                ),
            ),
            upload_target: UploadTarget::Presigned,
            same_origin: None,
        }),
        MetadataBackend::Postgres => {
            let internal_url = require_private_endpoints(config.environment, public_url.as_ref())?;
            let database_url = macro_env_var::read_env("DATABASE_URL")?;
            let db = sqlx::postgres::PgConnectOptions::from_str(&database_url)?
                .options([("statement_timeout", "5000")]);
            let pool = sqlx::postgres::PgPoolOptions::new()
                .max_connections(4)
                .acquire_timeout(Duration::from_secs(5))
                .connect_with(db)
                .await
                .context("failed to connect to the metadata database")?;
            let repository = PgReadRepository::new(pool.clone(), public_url.as_ref());
            repository.require_binding_triggers().await?;
            let access = EntityAccessServiceImpl::new(
                PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
            );
            let metadata = PgMetadataClient::new(pool);
            let files = Arc::new(SameOriginFiles {
                metadata: metadata.clone(),
                reads: Arc::new(PrivateFileReads::new(repository, access)),
                objects: macro_aws_config::s3_client().await,
                bucket: config.static_storage_bucket.as_ref().to_owned(),
                uploads: Semaphore::new(CONCURRENT_UPLOADS),
            });
            Ok(Backends {
                metadata_client: MetadataClient::Postgres(metadata),
                upload_target: UploadTarget::SameOrigin { internal_url },
                same_origin: Some(files),
            })
        }
    }
}

fn require_private_endpoints(environment: Environment, public_url: &str) -> anyhow::Result<String> {
    let public: Uri = public_url.parse()?;
    let internal_url = read_override_env(StaticFileServiceUrl::OVERRIDE_ENV_VAR_NAME)?
        .context("OVERRIDE_STATIC_FILE_SERVICE_URL is required with postgres metadata")?;
    let internal: Uri = internal_url.parse()?;
    let endpoint: Uri = macro_aws_config::s3_endpoint()
        .context("AWS_ENDPOINT_URL_S3 is required with postgres metadata")?
        .parse()?;
    let valid_scheme = |uri: &Uri| {
        uri.host().is_some()
            && uri
                .authority()
                .is_some_and(|authority| !authority.as_str().contains('@'))
            && (uri.scheme_str() == Some("https")
                || (matches!(environment, Environment::Local) && uri.scheme_str() == Some("http")))
    };
    ensure!(
        read_override_env(StaticFilePublicUrl::OVERRIDE_ENV_VAR_NAME)?.is_some()
            && valid_scheme(&public)
            && public.path().trim_end_matches('/') == "/static-file"
            && public.query().is_none()
            && internal.host().is_some()
            && internal
                .authority()
                .is_some_and(|authority| !authority.as_str().contains('@'))
            && matches!(internal.scheme_str(), Some("http" | "https"))
            && internal.path() == "/"
            && internal.query().is_none()
            && valid_scheme(&endpoint),
        "configure the workspace static file URLs and private object endpoint"
    );
    for name in ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] {
        ensure!(
            !macro_env_var::read_env(name)?.trim().is_empty(),
            "{name} is empty"
        );
    }
    Ok(internal_url)
}

impl AppState {
    pub async fn read_metadata(
        &self,
        file_id: &str,
        caller: &Caller,
    ) -> anyhow::Result<Option<MetadataObject>> {
        match &self.private_reads {
            Some(reads) => {
                reads
                    .read(
                        file_id,
                        &caller.authorization.user.macro_user_id,
                        profile_subject(caller),
                    )
                    .await
            }
            None => self.metadata_client.get_metadata(file_id).await,
        }
    }

    /// Where the caller sends the bytes of file `id`. A presigned URL signs
    /// the type and declared size; a same-origin upload checks them against
    /// the stored reservation instead.
    pub async fn upload_url(
        &self,
        caller: &UserOrInternalCaller,
        id: &str,
        s3_key: String,
        content_type: String,
        content_length: Option<u64>,
    ) -> anyhow::Result<String> {
        match &self.upload_target {
            UploadTarget::Presigned => {
                self.storage_client
                    .put_presigned_url(s3_key, content_type, content_length)
                    .await
            }
            UploadTarget::SameOrigin { internal_url } => {
                let base = match caller {
                    UserOrInternalCaller::Internal => internal_url.as_str(),
                    UserOrInternalCaller::User => self.public_url.as_ref(),
                };
                Ok(format!("{}/upload/{id}", base.trim_end_matches('/')))
            }
        }
    }
}

pub type WorkspaceFileReads =
    PrivateFileReads<PgReadRepository, EntityAccessServiceImpl<PgAccessRepository>>;

pub struct SameOriginFiles {
    metadata: PgMetadataClient,
    pub reads: Arc<WorkspaceFileReads>,
    objects: aws_sdk_s3::Client,
    bucket: String,
    uploads: Semaphore,
}

#[derive(Clone, FromRef)]
struct FilesState {
    files: Arc<SameOriginFiles>,
    authorization_state: MacroAuthorizationState<AuthorizationService>,
}

/// `PUT /upload/{id}` and `GET /file/{id}`, outside the API's 4 KiB body
/// limit. Scoped agent credentials are refused here as on the API routes.
pub fn router(
    files: Arc<SameOriginFiles>,
    authorization_state: MacroAuthorizationState<AuthorizationService>,
    jwt_validation_args: JwtValidationArgs,
) -> Router {
    let app = Router::new()
        .route("/upload/{file_id}", put(upload))
        .route("/file/{file_id}", get(download))
        .with_state(FilesState {
            files,
            authorization_state,
        })
        .layer(middleware::from_fn_with_state(
            jwt_validation_args,
            agent_correlation::inbound::enforce_signed_scope,
        ));
    protect_reads(app)
}

type Caller = MacroAuthorizationExtractor<AuthorizationService, UserOrInternal>;

pub fn profile_subject(caller: &Caller) -> Option<Uuid> {
    let user = &caller.authorization.user;
    if user.is_human_session() {
        return Uuid::parse_str(&user.user_context.fusion_user_id).ok();
    }
    None
}

/// A query credential must not replace the session the gateway just checked.
/// Apply no-store even to failures and HEAD, for both API mounts and bytes.
pub fn protect_reads(app: Router) -> Router {
    app.layer(middleware::from_fn(no_query_credentials))
        .layer(middleware::map_response(
            |mut response: Response| async move {
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("private, no-store"),
                );
                response
            },
        ))
}

async fn no_query_credentials(request: Request, next: Next) -> Response {
    let (mut parts, body) = request.into_parts();
    let credential = request_credential(&mut parts);
    let from_query = credential.is_ok_and(|credential| {
        matches!(
            credential.kind,
            CredentialKind::UserToken {
                source: TokenSource::Query,
                ..
            }
        )
    });
    if from_query {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    next.run(Request::from_parts(parts, body)).await
}

fn refuse(status: StatusCode, message: &'static str) -> Response {
    (status, message).into_response()
}

/// A service can act for a reservation's owner, not for any other uploader.
fn may_upload(caller: &Caller, reservation: &PendingUpload) -> bool {
    if caller.authorization.user.macro_user_id.as_ref() != reservation.owner_id {
        return false;
    }
    reservation
        .profile_subject
        .is_none_or(|subject| profile_subject(caller) == Some(subject))
}

/// Checks a body against its reservation the way S3 checks a presigned PUT:
/// the type and any declared size must match exactly.
fn check_upload(
    reservation: &PendingUpload,
    content_type: Option<&str>,
    body_len: usize,
) -> Result<(), Response> {
    if content_type != Some(reservation.content_type.as_str()) {
        return Err(refuse(
            StatusCode::FORBIDDEN,
            "content type does not match the reservation",
        ));
    }
    if reservation
        .content_length
        .is_some_and(|length| i64::try_from(body_len).ok() != Some(length))
    {
        return Err(refuse(
            StatusCode::FORBIDDEN,
            "size does not match the reservation",
        ));
    }
    Ok(())
}

#[tracing::instrument(skip_all, fields(file_id = %file_id, actor = %caller.acting_entity()))]
async fn upload(
    State(files): State<Arc<SameOriginFiles>>,
    caller: Caller,
    Path(file_id): Path<Uuid>,
    headers: HeaderMap,
    body: Body,
) -> Result<StatusCode, Response> {
    let unavailable = || refuse(StatusCode::SERVICE_UNAVAILABLE, "storage unavailable");

    let reservation = files
        .metadata
        .pending_upload(file_id)
        .await
        .map_err(|_| unavailable())?
        // Someone else's reservation answers like a missing one.
        .filter(|reservation| may_upload(&caller, reservation))
        .filter(|reservation| reservation.purpose.is_some())
        .ok_or_else(|| refuse(StatusCode::NOT_FOUND, "file not found"))?;

    let first_upload = reservation.sha256.is_none();
    if first_upload && Utc::now() - reservation.created_at > UPLOAD_WINDOW {
        return Err(refuse(StatusCode::FORBIDDEN, "upload url expired"));
    }

    // Hold a slot before reading the body, so at most CONCURRENT_UPLOADS
    // bodies are in memory.
    let _slot = tokio::time::timeout(UPLOAD_SLOT_WAIT, files.uploads.acquire())
        .await
        .map_err(|_| unavailable())?
        .map_err(|_| unavailable())?;
    let bytes = tokio::time::timeout(
        UPLOAD_BODY_DEADLINE,
        axum::body::to_bytes(body, MAX_UPLOAD_BYTES),
    )
    .await
    .map_err(|_| refuse(StatusCode::REQUEST_TIMEOUT, "upload took too long"))?
    .map_err(|_| refuse(StatusCode::PAYLOAD_TOO_LARGE, "file is too large"))?;

    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    check_upload(&reservation, content_type, bytes.len())?;
    if reservation.profile_subject.is_some()
        && infer::get(&bytes).map(|mime| mime.mime_type()) != content_type
    {
        return Err(refuse(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "expected a raster image",
        ));
    }

    let sha256 = Sha256::digest(&bytes);
    if let Some(stored) = &reservation.sha256 {
        // A retry after the stored upload: same bytes succeed, others conflict.
        return if stored.as_slice() == &sha256[..] {
            Ok(StatusCode::OK)
        } else {
            Err(refuse(StatusCode::CONFLICT, "file already uploaded"))
        };
    }

    let digest = hex::encode(sha256);
    let size = bytes.len();
    // Never replace an object: a retry whose first attempt stored the bytes
    // but lost its reply finds them by digest instead.
    let write = files
        .objects
        .put_object()
        .bucket(&files.bucket)
        .key(&reservation.s3_key)
        .if_none_match("*")
        .content_type(&reservation.content_type)
        .metadata("sha256", &digest)
        .body(ByteStream::from(bytes))
        .send()
        .await;
    match write {
        Ok(_) => {}
        Err(e) if e.raw_response().is_some_and(|r| r.status().as_u16() == 412) => {
            let head = files
                .objects
                .head_object()
                .bucket(&files.bucket)
                .key(&reservation.s3_key)
                .send()
                .await
                .map_err(|_| unavailable())?;
            let same_bytes = head.content_length() == i64::try_from(size).ok()
                && head.metadata().and_then(|values| values.get("sha256")) == Some(&digest);
            if !same_bytes {
                return Err(refuse(StatusCode::CONFLICT, "file already uploaded"));
            }
        }
        Err(e) => {
            tracing::error!(error = ?e, "failed to store upload");
            return Err(unavailable());
        }
    }

    let recorded = files
        .metadata
        .mark_uploaded(file_id, &sha256)
        .await
        .map_err(|_| unavailable())?;
    if !recorded {
        return Err(refuse(StatusCode::CONFLICT, "file already uploaded"));
    }
    Ok(StatusCode::OK)
}

/// Headers for a stored file: render only known media inline, never sniff,
/// and sandbox anything opened directly.
fn file_headers(content_type: &str) -> Result<Vec<(header::HeaderName, HeaderValue)>, StatusCode> {
    let mut headers = vec![
        (
            header::CONTENT_TYPE,
            HeaderValue::from_str(content_type).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?,
        ),
        (
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ),
        (
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox; default-src 'none'"),
        ),
        (header::ACCEPT_RANGES, HeaderValue::from_static("bytes")),
    ];
    if !INLINE_TYPES.contains(&content_type) {
        headers.push((
            header::CONTENT_DISPOSITION,
            HeaderValue::from_static("attachment"),
        ));
    }
    Ok(headers)
}

/// Streams the original after checking the actual viewer and file audience.
#[tracing::instrument(skip_all, fields(file_id = %file_id))]
async fn download(
    State(files): State<Arc<SameOriginFiles>>,
    caller: Caller,
    Path(file_id): Path<String>,
    method: Method,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let metadata = files
        .reads
        .read(
            &file_id,
            &caller.authorization.user.macro_user_id,
            profile_subject(&caller),
        )
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .filter(|metadata| metadata.is_uploaded)
        .ok_or(StatusCode::NOT_FOUND)?;

    if method == Method::HEAD {
        let object = files
            .objects
            .head_object()
            .bucket(&files.bucket)
            .key(&metadata.s3_key)
            .send()
            .await
            .map_err(|error| {
                stored_file_status(error.raw_response().map(|r| r.status().as_u16()))
            })?;
        return download_response(
            &metadata.content_type,
            object.content_length(),
            None,
            Body::empty(),
        );
    }

    let mut get = files
        .objects
        .get_object()
        .bucket(&files.bucket)
        .key(&metadata.s3_key);
    // There is no validator to match against, so If-Range requests get the
    // whole object. They still go through the same viewer check.
    if let Some(range) = headers
        .get(header::RANGE)
        .filter(|_| !headers.contains_key(header::IF_RANGE))
    {
        get = get.range(
            range
                .to_str()
                .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?,
        );
    }
    let object = get
        .send()
        .await
        .map_err(|e| stored_file_status(e.raw_response().map(|r| r.status().as_u16())))?;

    download_response(
        &metadata.content_type,
        object.content_length(),
        object.content_range().map(str::to_owned),
        Body::from_stream(tokio_util::io::ReaderStream::new(
            object.body.into_async_read(),
        )),
    )
}

fn stored_file_status(status: Option<u16>) -> StatusCode {
    match status {
        Some(416) => StatusCode::RANGE_NOT_SATISFIABLE,
        Some(404) => StatusCode::NOT_FOUND,
        _ => {
            tracing::error!(status, "failed to read stored file");
            StatusCode::SERVICE_UNAVAILABLE
        }
    }
}

fn download_response(
    content_type: &str,
    length: Option<i64>,
    range: Option<String>,
    body: Body,
) -> Result<Response, StatusCode> {
    let mut response = Response::builder();
    for (name, value) in file_headers(content_type)? {
        response = response.header(name, value);
    }
    if let Some(length) = length {
        response = response.header(header::CONTENT_LENGTH, length);
    }
    if let Some(range) = range {
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, range);
    }
    response
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}
