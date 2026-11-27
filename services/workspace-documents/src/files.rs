//! Untyped files belong to Macro folders, not to editor rooms or static media.
mod domain;
mod postgres;
mod routes;
mod rustfs;

pub use routes::routes;

use self::{domain::FileService, postgres::PgFiles, rustfs::RustFs};
use sqlx::PgPool;
use std::sync::Arc;
use tokio::sync::Semaphore;

pub struct Files {
    service: FileService<PgFiles, RustFs>,
    transfers: Arc<Semaphore>,
}

pub async fn configured(pool: &PgPool) -> anyhow::Result<Option<Files>> {
    Ok(RustFs::configured().await?.map(|objects| Files {
        service: FileService::new(PgFiles(pool.clone()), objects),
        transfers: Arc::new(Semaphore::new(4)),
    }))
}
