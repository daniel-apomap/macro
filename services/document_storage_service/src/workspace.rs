//! Private Drive composition. The document service owns access and publishing.
use std::sync::Arc;

use anyhow::Context;
use bots_outbound::pg_bots_repo::PgBotsRepo;
use documents_core::private_file::PrivateFileUploadService;
use documents_core::private_search_text::PrivateSearchTextWorker;
use documents_inbound::axum_router::private_file::PrivateFileRoutes;
use documents_outbound::{
    pg_document_repo::PgDocumentRepo,
    pg_private_search_text::{PgPrivateSearchText, PrivateFileStore},
    private_file::{HttpPrivateOfficeConverter, S3PrivateUploadObjects},
    private_text::HttpPrivateTextExtractor,
};
use search_service_inbound::PrivateDriveSearchStore;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{api::context::EntityAccessService, config::Config};

pub(super) fn task_detection(
    config: &Config,
    pool: &sqlx::PgPool,
    gateway: Arc<connection_gateway_client::ConnectionGatewayClient>,
) -> anyhow::Result<Arc<dyn task_dedup_core::service::TaskDuplicateDetection>> {
    use crate::outbound::workspace_tasks::{BestField, MistralEmbeddings};
    use embedding::embedding_provider::openai::TextEmbedding3Small;
    use task_dedup_core::service::TaskDedupService;
    use task_dedup_outbound::{
        cohere::CohereReranker,
        connection_gateway::ConnectionGatewayTaskDedupNotifier,
        judge::AgentDuplicateJudge,
        postgres::{PgTaskMatchRepo, PgTaskVectorDb},
    };

    let vectors = PgTaskVectorDb::new(pool.clone());
    let judge = Arc::new(AgentDuplicateJudge::new(
        ai_usage_outbound::composition::pg_recorder_with_enforcement(
            pool.clone(),
            config.enable_ai_usage_enforcement,
        ),
    ));
    let notifier = Arc::new(ConnectionGatewayTaskDedupNotifier::new(gateway));
    let matches = Arc::new(PgTaskMatchRepo::new(pool.clone()));
    if let Some(key) = config.dss_task_embedding_key.value() {
        return Ok(Arc::new(TaskDedupService::new(
            MistralEmbeddings::new(key)?,
            vectors,
            BestField,
            judge,
            notifier,
            matches,
        )));
    }
    let cohere = config.cohere_api_key.as_ref();
    anyhow::ensure!(
        !cohere.trim().is_empty(),
        "Cohere API key is required for task dedup reranking"
    );
    Ok(Arc::new(TaskDedupService::new(
        TextEmbedding3Small::new(config.openai_api_key.as_ref().to_owned()),
        vectors,
        CohereReranker::new(cohere),
        judge,
        notifier,
        matches,
    )))
}

pub(super) struct DriveIndexing<'a> {
    pub store: &'a PrivateDriveSearchStore,
    pub pool: &'a sqlx::PgPool,
    pub tracker: &'a TaskTracker,
    pub cancellation: CancellationToken,
}

pub(super) async fn private_uploads(
    config: &Config,
    converter: Option<&reqwest::Url>,
    repo: &PgDocumentRepo<PgBotsRepo>,
    access: &Arc<EntityAccessService>,
    indexing: Option<DriveIndexing<'_>>,
) -> anyhow::Result<Option<Arc<PrivateFileRoutes>>> {
    if !config.private_drive_uploads_enabled() {
        return Ok(None);
    }
    let app_url = service_urls::AppServiceUrl::new()?;
    let origin =
        reqwest::Url::parse(app_url.as_ref()).context("invalid private Drive app origin")?;
    anyhow::ensure!(
        origin.scheme() == "https" && crate::config::is_bare_origin(&origin),
        "private Drive requires an HTTPS app origin"
    );
    let key = config.document_permission_jwt.as_ref();
    anyhow::ensure!(
        key.len() >= 32,
        "private Drive requires a 32-byte document permission key"
    );
    let objects = S3PrivateUploadObjects::connect(
        macro_aws_config::s3_client().await,
        config.document_storage_bucket.to_string(),
    )
    .await?;
    let mut publisher = repo.clone();
    if let Some(indexing) = indexing {
        let store = PrivateFileStore {
            origin: indexing.store.origin.clone(),
            bucket: indexing.store.bucket.clone(),
        };
        publisher = publisher.with_private_search_text(store.clone());
        let worker = PrivateSearchTextWorker::new(
            PgPrivateSearchText::new(indexing.pool.clone(), store),
            objects.clone(),
            HttpPrivateTextExtractor::new(converter.context("missing private search parser")?)?,
        );
        indexing
            .tracker
            .spawn(crate::service::private_search_text::run(
                worker,
                indexing.cancellation,
            ));
    }
    let uploads = PrivateFileUploadService::new(
        publisher,
        objects,
        converter.map(HttpPrivateOfficeConverter::new).transpose()?,
        access.clone(),
    );
    Ok(Some(Arc::new(PrivateFileRoutes::new(
        Arc::new(uploads),
        origin.origin().ascii_serialization(),
        key,
    ))))
}
