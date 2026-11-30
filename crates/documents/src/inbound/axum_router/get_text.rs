//! Authenticated document text; native Markdown reads collaborative storage.
use super::DocumentRouterState;
use crate::domain::{
    models::DocumentError,
    ports::DocumentService,
    text::{DocumentTextContent, private::read_private_text, read_text},
};
use axum::{Extension, Json, extract::State, http::HeaderMap};
use entity_access::{
    domain::{models::ViewAccessLevel, ports::EntityAccessService},
    inbound::axum_extractors::DocumentAccessExtractor,
};
use macro_authorization::{
    MacroAuthorizationExtractor, MacroAuthorizationService, UserOnly, is_program_run,
};
use model::document::DocumentBasic;

/// Read current Markdown or extracted file text with the document's view receipt.
#[utoipa::path(
    get,
    tag = "document",
    path = "/documents/{document_id}/text-content",
    operation_id = "get_document_text_content",
    params(("document_id" = String, Path, description = "Document identity")),
    responses(
        (status = 200, body = DocumentTextContent),
        (status = 401, description = "Authentication required"),
        (status = 403, description = "Document access denied"),
        (status = 404, description = "Document not found"),
        (status = 500, description = "Document text unavailable")
    )
)]
pub async fn get_text_handler<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth>>,
    // Request-local metadata from validate_document_exists_middleware, not a shared service.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
) -> Result<Json<DocumentTextContent>, DocumentError> {
    read_text(
        state.service.as_ref(),
        state.lexical_client.as_ref(),
        access.entity_access_receipt,
        &document,
    )
    .await
    .map(Json)
}

pub(super) async fn get_private_text_handler<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth>>,
    // Request-local, typed metadata from ensure_document_exists.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
    headers: HeaderMap,
) -> Result<Json<DocumentTextContent>, DocumentError> {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), &headers)
    {
        return Err(DocumentError::Unauthorized);
    }
    read_private_text(
        state.private_text_reads.as_deref(),
        state.lexical_client.as_ref(),
        access.entity_access_receipt,
        &document,
        &user.authorization.macro_user_id,
    )
    .await
    .map(Json)
}
