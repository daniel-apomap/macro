//! Where file metadata lives, chosen by `STATIC_FILE_METADATA_BACKEND`.

use super::dynamodb::client::DynamodbClient;
use super::dynamodb::model::{DeleteError, MetadataObject};
use super::postgres::PgMetadataClient;
use super::private_reads::Purpose;
pub use crate::config::MetadataBackend;
use anyhow::Result;
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub enum MetadataClient {
    DynamoDb(DynamodbClient),
    Postgres(PgMetadataClient),
}

impl MetadataClient {
    /// A presigned URL already signs `content_length` into DynamoDB uploads,
    /// so only PostgreSQL stores it.
    pub async fn put_metadata(
        &self,
        metadata: MetadataObject,
        content_length: Option<u64>,
        purpose: Purpose,
    ) -> Result<()> {
        match self {
            Self::DynamoDb(client) => client.put_metadata(metadata).await,
            Self::Postgres(client) => client.put_metadata(metadata, content_length, purpose).await,
        }
    }

    pub async fn get_metadata(&self, id: &str) -> Result<Option<MetadataObject>> {
        match self {
            Self::DynamoDb(client) => client.get_metadata(id).await,
            Self::Postgres(client) => client.get_metadata(id).await,
        }
    }

    pub async fn delete_metadata(&self, id: &str) -> Result<(), DeleteError> {
        match self {
            Self::DynamoDb(client) => client.delete_metadata(id).await,
            Self::Postgres(client) => client.delete_metadata(id).await,
        }
    }

    /// Only S3 events call this; PostgreSQL uploads are marked as they land.
    pub async fn mark_uploaded(&self, id: &str) -> Result<()> {
        match self {
            Self::DynamoDb(client) => client.mark_uploaded(id).await,
            Self::Postgres(_) => anyhow::bail!("postgres metadata is marked uploaded on upload"),
        }
    }

    pub async fn bulk_get_metadata(
        &self,
        file_ids: &[String],
    ) -> Result<HashMap<String, MetadataObject>> {
        match self {
            Self::DynamoDb(client) => client.bulk_get_metadata(file_ids).await,
            Self::Postgres(client) => client.bulk_get_metadata(file_ids).await,
        }
    }

    pub async fn bulk_delete_metadata(&self, file_ids: &[&str]) -> Vec<Result<(), DeleteError>> {
        match self {
            Self::DynamoDb(client) => client.bulk_delete_metadata(file_ids).await,
            Self::Postgres(client) => client.bulk_delete_metadata(file_ids).await,
        }
    }
}
