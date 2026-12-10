//! Authenticated document text; native Markdown reads collaborative storage.
use super::DocumentRouterState;
use crate::axum_router::DocumentRejection;
use axum::{Extension, Json, extract::State};
use documents_core::adapters::DocumentAdapters;
use documents_core::{
    models::DocumentError,
    ports::DocumentService,
    text::{DocumentTextContent, private::read_private_text, read_text},
};
use axum::http::HeaderMap;
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{MacroAuthorizationExtractor, UserOnly, is_program_run};
use shared_types::document::DocumentBasic;
use {
    entity_access_core::models::ViewAccessLevel, entity_access_core::ports::EntityAccessService,
    entity_access_inbound::axum_extractors::DocumentAccessExtractor,
};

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
    Adapters: DocumentAdapters,
>(
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    // Request-local metadata from validate_document_exists_middleware, not a shared service.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
) -> Result<Json<DocumentTextContent>, DocumentRejection<DocumentError>> {
    let result: Result<_, DocumentError> = async {
        read_text(
            state.service.as_ref(),
            &state.adapters.lexical_documents(),
            access.entity_access_receipt,
            &document,
        )
        .await
        .map(Json)
    }
    .await;
    result.map_err(DocumentRejection)
}

pub(super) async fn get_private_text_handler<
    T: DocumentService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
    Adapters: DocumentAdapters,
>(
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    access: DocumentAccessExtractor<ViewAccessLevel, Svc, Auth>,
    State(state): State<DocumentRouterState<T, Svc, Auth, Adapters>>,
    // Request-local, typed metadata from ensure_document_exists.
    // ast-grep-ignore: rust-no-axum-extension-param
    Extension(document): Extension<DocumentBasic>,
    headers: HeaderMap,
) -> Result<Json<DocumentTextContent>, DocumentRejection<DocumentError>> {
    if !user.authorization.is_human_session()
        || is_program_run(user.authorization.attribution(), &headers)
    {
        return Err(DocumentRejection(DocumentError::Unauthorized));
    }
    read_private_text(
        state.private_text_reads.as_deref(),
        &state.adapters.lexical_documents(),
        access.entity_access_receipt,
        &document,
        &user.authorization.macro_user_id,
    )
    .await
    .map(Json)
    .map_err(DocumentRejection)
}
