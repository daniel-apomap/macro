//! Document media never travels via a public bucket. Persist the exact object
//! version; every download, even a range request, checks the parent again.
use crate::{api::Member, service::Workspace};
use anyhow::{Context, ensure};
use aws_sdk_s3::{Client, primitives::ByteStream};
use axum::{
    Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use entity_access::domain::models::{EditAccessLevel, EntityAccessReceipt, ViewAccessLevel};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

const MAX_MEDIA: usize = 25 * 1024 * 1024;
pub struct Objects {
    bucket: String,
    client: Client,
}

impl Objects {
    pub async fn configured() -> anyhow::Result<Option<Self>> {
        let Some(bucket) = macro_env_var::maybe_read_env("WORKSPACE_MEDIA_BUCKET") else {
            return Ok(None);
        };
        let endpoint = url::Url::parse(
            &macro_aws_config::s3_endpoint().context("private RustFS endpoint required")?,
        )?;
        ensure!(
            endpoint.scheme() == "https" && !bucket.trim().is_empty(),
            "configure an HTTPS RustFS endpoint and bucket"
        );
        for name in ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] {
            ensure!(
                !macro_env_var::read_env(name)?.trim().is_empty(),
                "missing RustFS credentials"
            );
        }
        Ok(Some(Self {
            bucket,
            client: macro_aws_config::s3_client().await,
        }))
    }

    #[tracing::instrument(skip_all,fields(file_id=%file),err)]
    async fn upload(
        &self,
        db: &PgPool,
        access: EntityAccessReceipt<EditAccessLevel>,
        file: Uuid,
        mime: &str,
        bytes: Bytes,
    ) -> Result<(), MediaError> {
        let parent = &access.entity().entity_id;
        let uploader = access.acting_user_id().ok_or(MediaError::Forbidden)?;
        let sha = Sha256::digest(&bytes);
        let size = i32::try_from(bytes.len()).map_err(|_| MediaError::Invalid)?;
        // Reserve before object I/O, so a failed or interrupted PUT can be
        // reconciled by id. Never let a retry change owner, bytes or document.
        sqlx::query!("INSERT INTO workspace_sync.media(id,document_id,uploader,sha256,content_type,size) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",file,parent,uploader.as_ref(),&sha[..],mime,size)
            .execute(db).await?;
        let reservation=sqlx::query!("SELECT object_version FROM workspace_sync.media WHERE id=$1 AND document_id=$2 AND uploader=$3 AND sha256=$4 AND content_type=$5 AND size=$6",file,parent,uploader.as_ref(),&sha[..],mime,size)
            .fetch_optional(db).await?.ok_or(MediaError::Conflict)?;
        if reservation.object_version.is_some() {
            return Ok(());
        }
        let key = object_key(parent, file);
        let write = self
            .client
            .put_object()
            .bucket(&self.bucket)
            .key(&key)
            .if_none_match("*")
            .content_type(mime)
            .metadata("sha256", hex::encode(sha))
            .body(ByteStream::from(bytes))
            .send()
            .await;
        let version = match write {
            Ok(output) => output.version_id,
            // The original PUT may have succeeded just before the process lost
            // its reply. The exclusive reservation binds that key to these bytes.
            Err(e) if e.raw_response().is_some_and(|r| r.status().as_u16() == 412) => {
                let head = self
                    .client
                    .head_object()
                    .bucket(&self.bucket)
                    .key(&key)
                    .send()
                    .await
                    .map_err(|_| MediaError::Unavailable)?;
                if head.content_length() != Some(i64::from(size))
                    || head.content_type() != Some(mime)
                    || head.metadata().and_then(|values| values.get("sha256"))
                        != Some(&hex::encode(sha))
                {
                    return Err(MediaError::Conflict);
                }
                head.version_id
            }
            Err(_) => return Err(MediaError::Unavailable),
        };
        let version = version
            .filter(|s| !s.is_empty() && s != "null")
            .ok_or(MediaError::VersioningRequired)?;
        let result=sqlx::query!("UPDATE workspace_sync.media SET object_version=$2 WHERE id=$1 AND (object_version IS NULL OR object_version=$2)",file,version)
            .execute(db).await?;
        if result.rows_affected() != 1 {
            return Err(MediaError::Conflict);
        }
        Ok(())
    }
}
fn object_key(parent: &str, file: Uuid) -> String {
    format!("private-documents/{parent}/media/{file}")
}

#[derive(Debug, thiserror::Error)]
enum MediaError {
    #[error("not authorized to access document media")]
    Forbidden,
    #[error("attachment ID conflicts with another upload")]
    Conflict,
    #[error("unsupported media")]
    Invalid,
    #[error("media storage unavailable")]
    Unavailable,
    #[error("media bucket must be versioned")]
    VersioningRequired,
    #[error("media database unavailable")]
    Db(#[from] sqlx::Error),
}
impl IntoResponse for MediaError {
    fn into_response(self) -> Response {
        match self {
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::Invalid => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::Conflict => StatusCode::CONFLICT,
            _ => StatusCode::SERVICE_UNAVAILABLE,
        }
        .into_response()
    }
}

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route(
            "/dss/documents/{id}/media/{file}",
            put(upload).layer(DefaultBodyLimit::max(MAX_MEDIA)),
        )
        .route("/static-file/file/{file}", get(download))
}
async fn upload(
    State(app): State<Arc<Workspace>>,
    Member { user, .. }: Member,
    Path((id, file)): Path<(Uuid, Uuid)>,
    bytes: Bytes,
) -> Result<impl IntoResponse, Response> {
    // The static-file service allocates UUIDv7s. Its URLs must never resolve
    // to bytes a document editor could claim under the same id.
    if file.get_version_num() != 4 {
        return Err(StatusCode::BAD_REQUEST.into_response());
    }

    let objects = app
        .media
        .as_ref()
        .ok_or_else(|| StatusCode::SERVICE_UNAVAILABLE.into_response())?;
    let access = app
        .receipt::<EditAccessLevel>(&user, id)
        .await
        .map_err(|e| crate::api::access_error(e).into_response())?;
    let mime = infer::get(&bytes).map(|kind| kind.mime_type());
    let Some(
        mime @ ("image/png" | "image/jpeg" | "image/webp" | "image/gif" | "video/mp4"
        | "video/webm"),
    ) = mime
    else {
        return Err(MediaError::Invalid.into_response());
    };
    objects
        .upload(&app.pool, access, file, mime, bytes)
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(axum::Json(serde_json::json!({"id":file})))
}
async fn download(
    State(app): State<Arc<Workspace>>,
    Member { user, .. }: Member,
    Path(file): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let media=sqlx::query!("SELECT document_id, object_version, content_type FROM workspace_sync.media WHERE id=$1 AND object_version IS NOT NULL",file)
        .fetch_optional(&app.pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?.ok_or(StatusCode::NOT_FOUND)?;
    let objects = app.media.as_ref().ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let id = media
        .document_id
        .parse()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let access = app
        .receipt::<ViewAccessLevel>(&user, id)
        .await
        .map_err(crate::api::access_error)?;
    let version = media
        .object_version
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let mut get = objects
        .client
        .get_object()
        .bucket(&objects.bucket)
        .key(object_key(&access.entity().entity_id, file))
        .version_id(version);
    if let Some(range) = headers.get(header::RANGE) {
        get = get.range(
            range
                .to_str()
                .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?,
        );
    }
    let out =
        get.send()
            .await
            .map_err(|e| match e.raw_response().map(|r| r.status().as_u16()) {
                Some(416) => StatusCode::RANGE_NOT_SATISFIABLE,
                _ => StatusCode::SERVICE_UNAVAILABLE,
            })?;
    let mut response = Response::builder()
        .header(
            header::CONTENT_TYPE,
            HeaderValue::from_str(&media.content_type)
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?,
        )
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::CONTENT_SECURITY_POLICY,
            "sandbox; default-src 'none'",
        )
        .header(header::CACHE_CONTROL, "private, no-store")
        .header(header::ACCEPT_RANGES, "bytes");
    if let Some(length) = out.content_length() {
        response = response.header(header::CONTENT_LENGTH, length);
    }
    if let Some(range) = out.content_range() {
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, range);
    }
    response
        .body(Body::from_stream(tokio_util::io::ReaderStream::new(
            out.body.into_async_read(),
        )))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}
