//! Browser-only byte delivery for the private PDF location returned by DSS.
//!
//! This is a private deployment transport, not a public SDK endpoint.

use axum::{
    Extension, Json,
    body::Body,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use entity_access_core::ports::EntityAccessService;
use entity_access_inbound::axum_extractors::DocumentAccessExtractor;
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{MacroAuthorizationExtractor, UserOnly, is_program_run};
use shared_types::document::DocumentBasic;
use model_error_response::ErrorResponse;
use permissions_types::share_permission::access_level::ViewAccessLevel;

use super::{DocumentRejection, DocumentRouterState};
use documents_core::adapters::DocumentAdapters;
use documents_core::{
    pdf_read::{PDF_MEDIA_TYPE, PdfRange, PdfReadError},
    ports::DocumentService,
};

#[cfg(test)]
mod test;

#[derive(serde::Deserialize)]
pub(super) struct PdfPath {
    document_version_id: i64,
}

pub(super) async fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store, no-transform"),
    );
    response
}

impl IntoResponse for DocumentRejection<PdfReadError> {
    fn into_response(self) -> Response {
        let error = self.0;
        let status = match error {
            PdfReadError::Unauthorized => StatusCode::UNAUTHORIZED,
            PdfReadError::NotFound => StatusCode::NOT_FOUND,
            PdfReadError::Unsatisfiable(_) => StatusCode::RANGE_NOT_SATISFIABLE,
            PdfReadError::Changed => StatusCode::CONFLICT,
            PdfReadError::Storage => StatusCode::BAD_GATEWAY,
            PdfReadError::Metadata => StatusCode::SERVICE_UNAVAILABLE,
        };
        let mut response = (
            status,
            Json(ErrorResponse {
                message: error.to_string().into(),
            }),
        )
            .into_response();
        if let PdfReadError::Unsatisfiable(length) = error
            && let Ok(value) = HeaderValue::from_str(&format!("bytes */{length}"))
        {
            response.headers_mut().insert(header::CONTENT_RANGE, value);
        }
        response
    }
}

#[tracing::instrument(skip_all, fields(document_id = %document.document_id, version))]
pub(super) async fn read<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    // Request-scoped metadata from ensure_document_exists, not shared state.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
    Path(PdfPath {
        document_version_id: version,
    }): Path<PdfPath>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), &headers)
        || access.entity_access_receipt.acting_user_id() != Some(&user.authorization.macro_user_id)
    {
        return DocumentRejection(PdfReadError::Unauthorized).into_response();
    }
    let Some(reader) = state.private_pdf_reads else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let head_only = method == Method::HEAD;
    let range = if head_only {
        None
    } else {
        match parse_range(&headers) {
            Ok(range) => range,
            Err(status) => return status.into_response(),
        }
    };
    let if_range = headers
        .get(header::IF_RANGE)
        .map(|tag| tag.to_str().unwrap_or_default());
    let download = match reader
        .download(
            &access.entity_access_receipt,
            &document,
            version,
            range,
            if_range,
            head_only,
        )
        .await
    {
        Ok(download) => download,
        Err(error) => return DocumentRejection(error).into_response(),
    };

    let mut response = attachment_response(PDF_MEDIA_TYPE)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, download.object.etag);

    let length = if let Some(range) = download.range {
        response = response.status(StatusCode::PARTIAL_CONTENT).header(
            header::CONTENT_RANGE,
            format!(
                "bytes {}-{}/{}",
                range.start(),
                range.end(),
                download.object.length
            ),
        );
        range.end() - range.start() + 1
    } else {
        download.object.length
    };
    response
        .header(header::CONTENT_LENGTH, length)
        .body(download.chunks.map_or_else(Body::empty, Body::from_stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

fn attachment_response(media_type: &'static str) -> axum::http::response::Builder {
    Response::builder()
        .header(header::CONTENT_TYPE, media_type)
        .header(header::CONTENT_DISPOSITION, "attachment")
        .header(
            header::CONTENT_SECURITY_POLICY,
            "sandbox; default-src 'none'",
        )
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("cross-origin-resource-policy", "same-origin")
        .header("x-accel-buffering", "no")
}

#[cfg(feature = "document_create")]
#[tracing::instrument(skip_all, fields(document_id = %document.document_id, version))]
pub(super) async fn read_original<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    // Request-scoped metadata from ensure_document_exists.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
    Path(PdfPath {
        document_version_id: version,
    }): Path<PdfPath>,
    headers: HeaderMap,
) -> Response {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), &headers)
        || access.entity_access_receipt.acting_user_id() != Some(&user.authorization.macro_user_id)
    {
        return DocumentRejection(PdfReadError::Unauthorized).into_response();
    }
    let Some(reader) = state.private_pdf_reads else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match reader
        .original(&access.entity_access_receipt, &document, version)
        .await
    {
        Ok((file_type, length, chunks)) => attachment_response(
            documents_core::pdf_read::private_original_media_type(file_type),
        )
        .header(header::CONTENT_LENGTH, length)
        .body(Body::from_stream(chunks))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response()),
        Err(error) => DocumentRejection(error).into_response(),
    }
}

fn parse_range(headers: &HeaderMap) -> Result<Option<PdfRange>, StatusCode> {
    let mut ranges = headers.get_all(header::RANGE).into_iter();
    let Some(value) = ranges.next() else {
        return Ok(None);
    };
    if ranges.next().is_some() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let (start, end) = value
        .to_str()
        .ok()
        .and_then(|value| value.strip_prefix("bytes="))
        .and_then(|value| value.split_once('-'))
        .ok_or(StatusCode::BAD_REQUEST)?;
    let offset = |value: &str| {
        if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
            return Err(StatusCode::BAD_REQUEST);
        }
        value.parse::<u64>().map_err(|_| StatusCode::BAD_REQUEST)
    };
    let range = if start.is_empty() {
        PdfRange::Suffix(offset(end)?)
    } else {
        let end = (!end.is_empty()).then(|| offset(end)).transpose()?;
        PdfRange::From(offset(start)?, end)
    };
    Ok(Some(range))
}
