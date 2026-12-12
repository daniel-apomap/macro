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

pub mod contacts;
pub mod employee_mail;
pub mod file_urls;
pub mod itip;
pub mod notifications;
pub mod queues;
pub mod scheduling_mail;

use std::sync::Arc;

use axum::{
    Router,
    routing::{get, post, put},
};

pub use crate::config::{
    AttachmentUrls, CredentialCipherBackend, NotificationIngressBackend, QueueBackend,
};
pub use file_urls::SignedUrls;
pub use queues::QueueTransport;

/// The self-hosted HTTP surfaces' state; its options are empty in hosted mode.
#[derive(Clone)]
pub struct SelfHost {
    /// The API's pool.
    pub db: sqlx::PgPool,
    /// Set with `EMAIL_ATTACHMENT_URLS=service`.
    pub file_urls: Option<Arc<SignedUrls>>,
    /// Set with `WORKSPACE_EMPLOYEE_MAIL=true`.
    pub employee_mail: Option<Arc<employee_mail::EmployeeMail>>,
}

/// A pool's `(min, max)` connections: the built-in pair, or `configured` as
/// the maximum (and a minimum no larger) when it is set.
pub fn pool_size(configured: u32, built_in: (u32, u32)) -> (u32, u32) {
    match configured {
        0 => built_in,
        max => (built_in.0.min(max), max),
    }
}

/// Build the self-hosted surfaces the configuration turns on.
pub(crate) async fn compose(
    config: &crate::config::Config,
    db: sqlx::PgPool,
    engine: Arc<imap_engine_core::service::Engine>,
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
            db.clone(),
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
        db,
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
        .route(
            "/internal/workspace-employees/mail/disconnect",
            post(employee_mail::disconnect),
        )
        .route(
            "/internal/links/{link_id}/scheduling-messages",
            post(scheduling_mail::send),
        )
        .route("/email/selfhost/files/{key}", get(file_urls::download))
        .route(
            "/email/selfhost/uploads/{key}",
            put(file_urls::upload).layer(axum::extract::DefaultBodyLimit::max(
                file_urls::MAX_UPLOAD_BYTES,
            )),
        )
}

#[cfg(test)]
mod test {
    #[test]
    fn a_configured_pool_size_caps_both_bounds() {
        assert_eq!(super::pool_size(0, (3, 20)), (3, 20));
        assert_eq!(super::pool_size(6, (3, 20)), (3, 6));
        assert_eq!(super::pool_size(2, (3, 20)), (2, 2));
    }
}
