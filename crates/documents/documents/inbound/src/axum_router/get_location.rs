//! Handler for `GET /documents/{document_id}/location_v3`.

use super::DocumentRejection;
use axum::{
    Extension, Json,
    extract::{Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use documents_core::adapters::DocumentAdapters;
use entity_access_core::ports::EntityAccessService;
use entity_access_inbound::axum_extractors::DocumentAccessExtractor;
use macro_authorization_core::ports::MacroAuthorizationService;
use permissions_types::share_permission::access_level::ViewAccessLevel;
use shared_types::document::{DocumentBasic, FileType};

use super::DocumentRouterState;
use documents_core::content::{DocumentContent, DocumentContentState};
use documents_core::models::LocationQueryParams;
use documents_core::ports::DocumentService;
use documents_core::response::LocationResponseV3;

/// Handler for `GET /documents/{document_id}/location_v3`.
///
/// Returns a presigned URL or sync service content for accessing the document.
#[utoipa::path(
    tag = "document",
    get,
    path = "/documents/{document_id}/location_v3",
    operation_id = "get_document_location_v3",
    params(
        ("document_id" = String, Path, description = "Document ID"),
        ("document_version_id" = Option<i64>, Query, description = "A specific document version id to get the location for."),
        ("get_converted_docx_url" = Option<bool>, Query, description = "If true, this will return the converted docx url.")
    ),
    responses(
        (status = 200, body = LocationResponseV3),
        (status = 401, body = model_error_response::ErrorResponse),
        (status = 404, body = model_error_response::ErrorResponse),
        (status = 410, body = model_error_response::ErrorResponse),
        (status = 500, body = model_error_response::ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(document_id = %document_context.document_id))]
pub async fn get_location_v3_handler<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    // Request-scoped metadata from ensure_document_exists, not shared state.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document_context): Extension<DocumentBasic>,
    Query(params): Query<LocationQueryParams>,
) -> Response {
    if let Some(reader) = &state.private_pdf_reads {
        let file_type = document_context.try_file_type();
        let private_docx =
            params.get_converted_docx_url == Some(true) && file_type == Some(FileType::Docx);
        let image = file_type.and_then(documents_core::raster_image::RasterImage::from_file_type);
        if !matches!(file_type, Some(FileType::Pdf | FileType::Pptx))
            && !private_docx
            && image.is_none()
        {
            return match state
                .service
                .get_native_document_location(&document_context, access.entity_access_receipt)
                .await
            {
                Ok(content) => Json(LocationResponseV3::SyncServiceContent {
                    metadata: document_context,
                    content,
                })
                .into_response(),
                Err(error) => DocumentRejection(error).into_response(),
            };
        }

        let location = match reader
            .locate(
                &access.entity_access_receipt,
                &document_context,
                params.document_version_id,
            )
            .await
        {
            Ok(location) => location,
            Err(error) => return DocumentRejection(error).into_response(),
        };
        // Keep the browser's existing `presignedUrl` result shape. This
        // root-relative URL conveys no authority and goes to the same origin.
        let transport = if location.original_image.is_some() {
            "private-source"
        } else {
            "private-pdf"
        };
        return Json(LocationResponseV3::PresignedUrl {
            presigned_url: format!(
                "/dss/documents/{}/{transport}/{}",
                location.document_id, location.version,
            ),
            metadata: document_context,
            content: DocumentContent::ready(location.content_location),
        })
        .into_response();
    }

    let response_data = match state
        .service
        .get_document_location(&document_context, access.entity_access_receipt, params)
        .await
    {
        Ok(location) => location,
        Err(error) => return DocumentRejection(error).into_response(),
    };

    let mut header_map = HeaderMap::new();
    header_map.append("content-type", "application/json".parse().unwrap());
    let cache_control = if response_data.content().state == DocumentContentState::Ready {
        "max-age=300"
    } else {
        "no-store"
    };
    header_map.append("Cache-Control", cache_control.parse().unwrap());

    (header_map, Json(response_data)).into_response()
}
