use models_bulk_upload::{BulkUploadRequest, BulkUploadRequestDocuments};
use uuid::Uuid;

use super::{DynamoBulkUploadAdapter, PgBulkUploadAdapter};
use crate::domain::ports::BulkUploadRequestPort;

/// Bulk-upload request backend selected once by the host at startup.
#[derive(Clone, Debug)]
pub enum BulkUploadRequestAdapter {
    /// Use DynamoDB for the AWS extractor workflow.
    DynamoDb(DynamoBulkUploadAdapter),
    /// Use MacroDB for request state.
    Postgres(PgBulkUploadAdapter),
}

impl BulkUploadRequestPort for BulkUploadRequestAdapter {
    async fn create_bulk_upload_request(
        &self,
        request_id: Uuid,
        user_id: &str,
        name: Option<&str>,
        parent_id: Option<&str>,
    ) -> anyhow::Result<BulkUploadRequest> {
        match self {
            Self::DynamoDb(adapter) => {
                adapter
                    .create_bulk_upload_request(request_id, user_id, name, parent_id)
                    .await
            }
            Self::Postgres(adapter) => {
                adapter
                    .create_bulk_upload_request(request_id, user_id, name, parent_id)
                    .await
            }
        }
    }

    async fn find_bulk_upload_request(
        &self,
        upload_request_id: &str,
    ) -> anyhow::Result<Option<BulkUploadRequest>> {
        match self {
            Self::DynamoDb(adapter) => adapter.find_bulk_upload_request(upload_request_id).await,
            Self::Postgres(adapter) => adapter.find_bulk_upload_request(upload_request_id).await,
        }
    }

    async fn get_bulk_upload_document_statuses(
        &self,
        upload_request_id: &str,
    ) -> anyhow::Result<BulkUploadRequestDocuments> {
        match self {
            Self::DynamoDb(adapter) => {
                adapter
                    .get_bulk_upload_document_statuses(upload_request_id)
                    .await
            }
            Self::Postgres(adapter) => {
                adapter
                    .get_bulk_upload_document_statuses(upload_request_id)
                    .await
            }
        }
    }
}
