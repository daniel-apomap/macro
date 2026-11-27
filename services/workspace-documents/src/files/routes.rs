use super::domain::{DOWNLOAD_TYPE, FileError, FilePage, MAX_FILE_BYTES, MAX_NAME_BYTES};
use crate::{
    api::{Member, access_error},
    service::Workspace,
};
use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, FromRequest, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use entity_access::domain::models::{EditAccessLevel, ViewAccessLevel};
use serde::Deserialize;
use std::{sync::Arc, time::Duration};
use tokio::{sync::OwnedSemaphorePermit, time::timeout};
use uuid::Uuid;

#[cfg(test)]
mod test;

const TRANSFER_TIMEOUT: Duration = Duration::from_secs(30);
const FILENAME_HEADER: &str = "x-workspace-filename";

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/workspace/folders/{folder}/files", get(list))
        .route(
            "/dss/workspace/folders/{folder}/files/{file}",
            get(download).merge(put(upload).layer(DefaultBodyLimit::max(MAX_FILE_BYTES))),
        )
}

#[derive(Deserialize)]
struct Cursor {
    before: Option<Uuid>,
}

async fn list(
    State(app): State<Arc<Workspace>>,
    Member { user, .. }: Member,
    Path(folder): Path<Uuid>,
    Query(cursor): Query<Cursor>,
) -> Result<Json<Option<FilePage>>, Response> {
    let access = app
        .folder_receipt::<ViewAccessLevel>(&user, folder)
        .await
        .map_err(|e| access_error(e).into_response())?;
    let Some(files) = &app.files else {
        return Ok(Json(None));
    };
    let page = files.service.list(access, cursor.before).await?;
    Ok(Json(Some(page)))
}

async fn upload(
    State(app): State<Arc<Workspace>>,
    Member { user, subject, .. }: Member,
    Path((folder, file)): Path<(Uuid, Uuid)>,
    req: Request,
) -> Result<StatusCode, Response> {
    app.folder_receipt::<EditAccessLevel>(&user, folder)
        .await
        .map_err(|e| access_error(e).into_response())?;
    let files = app.files.as_ref().ok_or(FileError::Unavailable)?;
    let name = upload_filename(req.headers())?;
    let _permit = files
        .transfers
        .clone()
        .try_acquire_owned()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS.into_response())?;

    timeout(TRANSFER_TIMEOUT, async {
        let bytes = Bytes::from_request(req, &app)
            .await
            .map_err(IntoResponse::into_response)?;
        // Slow uploads must not act on a grant or membership that was revoked
        // while the request body was arriving.
        app.require_member(&user, subject)
            .await
            .map_err(|e| access_error(e).into_response())?;
        let access = app
            .folder_receipt::<EditAccessLevel>(&user, folder)
            .await
            .map_err(|e| access_error(e).into_response())?;
        files
            .service
            .upload(access, file, name, bytes.into())
            .await?;
        Ok::<_, Response>(StatusCode::NO_CONTENT)
    })
    .await
    .map_err(|_| StatusCode::REQUEST_TIMEOUT.into_response())?
}

async fn download(
    State(app): State<Arc<Workspace>>,
    Member { user, .. }: Member,
    Path((folder, file)): Path<(Uuid, Uuid)>,
) -> Result<Response, Response> {
    let access = app
        .folder_receipt::<ViewAccessLevel>(&user, folder)
        .await
        .map_err(|e| access_error(e).into_response())?;
    let files = app.files.as_ref().ok_or(FileError::Unavailable)?;
    let permit = files
        .transfers
        .clone()
        .try_acquire_owned()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS.into_response())?;
    let (name, bytes) = timeout(TRANSFER_TIMEOUT, files.service.download(access, file))
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE.into_response())??;

    download_response(&name, bytes, permit)
}

fn upload_filename(headers: &HeaderMap) -> Result<String, FileError> {
    let value = headers.get(FILENAME_HEADER).ok_or(FileError::Name)?;
    let data = value.as_bytes();
    if data.len() > (MAX_NAME_BYTES * 4).div_ceil(3) {
        return Err(FileError::Name);
    }
    let bytes = URL_SAFE_NO_PAD.decode(data).map_err(|_| FileError::Name)?;
    String::from_utf8(bytes).map_err(|_| FileError::Name)
}

struct DownloadBuffer {
    bytes: Vec<u8>,
    _permit: OwnedSemaphorePermit,
}

impl AsRef<[u8]> for DownloadBuffer {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}

fn download_response(
    name: &str,
    bytes: Vec<u8>,
    permit: OwnedSemaphorePermit,
) -> Result<Response, Response> {
    let escaped: String = url::form_urlencoded::byte_serialize(name.as_bytes()).collect();
    let escaped = escaped.replace('+', "%20").replace('*', "%2A");
    let disposition = HeaderValue::from_str(&format!(
        "attachment; filename=\"download\"; filename*=UTF-8''{escaped}"
    ))
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())?;

    // Keep the transfer slot until the bounded response buffer is dropped.
    let body = Bytes::from_owner(DownloadBuffer {
        bytes,
        _permit: permit,
    });
    Response::builder()
        .header(header::CONTENT_TYPE, DOWNLOAD_TYPE)
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::CONTENT_SECURITY_POLICY,
            "sandbox; default-src 'none'",
        )
        .header("cross-origin-resource-policy", "same-origin")
        .header("x-accel-buffering", "no")
        .body(Body::from(body))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

impl From<FileError> for Response {
    fn from(error: FileError) -> Self {
        match error {
            FileError::Forbidden => StatusCode::FORBIDDEN,
            FileError::Name | FileError::Id => StatusCode::BAD_REQUEST,
            FileError::Size => StatusCode::PAYLOAD_TOO_LARGE,
            FileError::Conflict => StatusCode::CONFLICT,
            FileError::NotFound => StatusCode::NOT_FOUND,
            FileError::Unavailable | FileError::InvalidObject => StatusCode::SERVICE_UNAVAILABLE,
        }
        .into_response()
    }
}
