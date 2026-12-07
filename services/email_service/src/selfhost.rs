//! Self-hosted operation without cloud services (fork-owned).
//!
//! Each setting defaults to the hosted behaviour; the self-hosted mail
//! component sets them. See `docs/design/selfhost-imap-mail.md`.
//!
//! - `EMAIL_QUEUE_BACKEND=postgres`: every SQS client of the API and workers
//!   is served from `pg_queue` ([`queues`]).
//! - `IMAP_CREDENTIAL_CIPHER=sealed`: saved mailbox passwords use the
//!   cluster-held key file named by `IMAP_CREDENTIAL_KEYS`, not KMS.
//! - `EMAIL_ATTACHMENT_URLS=service`: attachment downloads and draft uploads
//!   use signed same-origin URLs on this service ([`file_urls`]), not
//!   CloudFront or presigned object-storage URLs.
//! - `WORKSPACE_EMPLOYEE_MAIL=true`: `workspace-auth` creates employees'
//!   IMAP inboxes from the connection an admin saved ([`employee_mail`]).

pub mod employee_mail;
pub mod file_urls;
pub mod queues;

use std::sync::Arc;

use axum::{
    Router,
    routing::{get, post, put},
};

pub use crate::config::{AttachmentUrls, CredentialCipherBackend, QueueBackend};
pub use file_urls::SignedUrls;
pub use queues::QueueTransport;

/// The self-hosted HTTP surfaces' state; empty in hosted mode.
#[derive(Clone, Default)]
pub struct SelfHost {
    /// Set with `EMAIL_ATTACHMENT_URLS=service`.
    pub file_urls: Option<Arc<SignedUrls>>,
    /// Set with `WORKSPACE_EMPLOYEE_MAIL=true`.
    pub employee_mail: Option<Arc<employee_mail::EmployeeMail>>,
}

/// Build the self-hosted surfaces the configuration turns on.
pub(crate) async fn compose(
    config: &crate::config::Config,
    db: sqlx::PgPool,
    engine: Arc<imap_engine::domain::service::Engine>,
) -> anyhow::Result<SelfHost> {
    let file_urls = match config.email_attachment_urls {
        AttachmentUrls::Cloudfront => None,
        AttachmentUrls::Service => {
            let origin = config
                .email_public_origin
                .value()
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    anyhow::anyhow!("EMAIL_ATTACHMENT_URLS=service needs EMAIL_PUBLIC_ORIGIN")
                })?;
            Some(Arc::new(SignedUrls::new(
                origin,
                config.internal_api_key.as_ref(),
                config.email_service_presigned_url_ttl_secs,
                config.attachment_bucket.to_string(),
                macro_aws_config::s3_client().await,
            )?))
        }
    };
    let employee_mail = if config.workspace_employee_mail {
        let key = config
            .workspace_employee_credential_key
            .as_str()
            .filter(|value| !value.is_empty())
            .ok_or_else(|| {
                anyhow::anyhow!("WORKSPACE_EMPLOYEE_MAIL needs WORKSPACE_EMPLOYEE_CREDENTIAL_KEY")
            })?;
        Some(Arc::new(employee_mail::EmployeeMail::new(
            db,
            key,
            crate::outbound::imap_connection::ImapConnectionClient::new(
                engine,
                crate::composition::imap_provider_hints(),
            ),
        )?))
    } else {
        None
    };
    Ok(SelfHost {
        file_urls,
        employee_mail,
    })
}

/// The self-hosted routes. Each answers 404 unless its setting is on.
pub(crate) fn router() -> Router<crate::api::context::ApiContext> {
    Router::new()
        .route(
            "/internal/workspace-employees/mail",
            post(employee_mail::connect),
        )
        .route("/email/selfhost/files/{key}", get(file_urls::download))
        .route(
            "/email/selfhost/uploads/{key}",
            put(file_urls::upload).layer(axum::extract::DefaultBodyLimit::max(
                file_urls::MAX_UPLOAD_BYTES,
            )),
        )
}
