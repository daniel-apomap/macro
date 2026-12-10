//! `WORKSPACE_EMPLOYEE_MAIL=true`: the employee's IMAP inbox comes from the
//! connection a workspace owner or admin saved in `workspace-auth`.
//!
//! `POST /internal/workspace-employees/mail {userId, teamId}` (internal API
//! key; only `workspace-auth` is admitted by network policy) reads the saved
//! row in `workspace_employees.account`, opens its sealed connection (compact
//! JWE, `dir` + `A256GCM`, with `WORKSPACE_EMPLOYEE_CREDENTIAL_KEY`), checks
//! the sealed subject and team against the row, and connects the address
//! through the upstream IMAP connection service. The provider decides the
//! hosts: credentials only ever go to the fixed IMAP and SMTP servers below.
//!
//! The request id is derived from the user and the sealed bytes, so retrying
//! one save is idempotent and a new save is a new attempt. An existing IMAP
//! inbox of the user is reconnected, which keeps the link and its mail and
//! advances its generations, fencing the old synchronization.

use std::sync::Arc;

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use axum::{
    Json,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use email_core::mailbox::imap_connection::{
    ImapConnectRequest, ImapConnectionEnrollment, ImapConnectionError, ImapConnectionService,
};
use imap_engine_core::models::{Endpoint, Login, Secret, TlsMode};
use macro_authorization_inbound::{InternalOnly, MacroAuthorizationExtractor};
use macro_user_id::{email::EmailStr, user_id::MacroUserIdStr};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::{
    api::context::{ApiContext, AuthorizationService},
    outbound::imap_connection::{ImapConnectionClient, PgImapConnections},
};

/// Namespace of the derived connect request ids.
const REQUEST_NAMESPACE: Uuid = Uuid::from_u128(0x6d61_696c_2d65_6d70_6c6f_7965_6573_0001);

/// The provider's fixed mail servers, matching `workspace-auth`'s
/// `employee-connections.mjs`. Implicit TLS on both.
fn provider_hosts(provider: &str) -> Option<(&'static str, &'static str)> {
    match provider {
        "zoho-eu" => Some(("imappro.zoho.eu", "smtppro.zoho.eu")),
        "mailbox-org" => Some(("imap.mailbox.org", "smtp.mailbox.org")),
        _ => None,
    }
}

/// Admin-managed connections are authorized by `workspace-auth`, not by
/// the user-scoped `enable-imap-connections` rollout flag.
pub struct AdminManaged;

impl ImapConnectionEnrollment for AdminManaged {
    async fn enabled(&self, _actor: &MacroUserIdStr<'_>) -> bool {
        true
    }
}

type Connections = ImapConnectionService<PgImapConnections, ImapConnectionClient, AdminManaged>;

/// Connects employees' inboxes from their saved connections.
pub struct EmployeeMail {
    db: PgPool,
    key: Zeroizing<[u8; 32]>,
    connections: Connections,
}

impl EmployeeMail {
    /// `key` is the base64 key `workspace-auth` seals connections with.
    pub fn new(db: PgPool, key: &str, engine: ImapConnectionClient) -> anyhow::Result<Self> {
        let decoded = Zeroizing::new(STANDARD.decode(key.trim())?);
        let key: [u8; 32] = decoded
            .as_slice()
            .try_into()
            .map_err(|_| anyhow::anyhow!("WORKSPACE_EMPLOYEE_CREDENTIAL_KEY must be 32 bytes"))?;
        Ok(Self {
            connections: ImapConnectionService {
                repository: PgImapConnections(db.clone()),
                gateway: engine,
                enrollment: AdminManaged,
            },
            db,
            key: Zeroizing::new(key),
        })
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ConnectInput {
    user_id: String,
    team_id: Uuid,
}

/// The employee's inbox after connecting.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConnectOutput {
    link_id: Uuid,
    sync_generation: i64,
    grant_generation: i64,
}

/// The fields of the sealed connection this route uses.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SealedConnection {
    provider: String,
    mail_password: String,
    subject: Uuid,
    team: Uuid,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum EmployeeMailError {
    #[error("employee mail is not enabled")]
    Disabled,
    #[error("invalid employee")]
    Invalid,
    #[error("the employee has no saved mail connection")]
    NotFound,
    #[error("the saved connection does not match the employee")]
    Changed,
    #[error("employee mail storage is unavailable")]
    Unavailable,
    #[error(transparent)]
    Connection(#[from] ImapConnectionError),
}

impl IntoResponse for EmployeeMailError {
    fn into_response(self) -> Response {
        let (status, code) = match self {
            Self::Connection(error) => {
                return crate::api::imap::ConnectionError::from(error).into_response();
            }
            Self::Disabled => (StatusCode::NOT_FOUND, "disabled"),
            Self::Invalid => (StatusCode::BAD_REQUEST, "invalid"),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            Self::Changed => (StatusCode::CONFLICT, "connection_changed"),
            Self::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "connection_unavailable"),
        };
        (
            status,
            Json(serde_json::json!({ "code": code, "message": self.to_string() })),
        )
            .into_response()
    }
}

/// Open a compact JWE (`dir`, `A256GCM`) sealed by `workspace-auth`.
fn open(key: &[u8; 32], token: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let token = std::str::from_utf8(token).ok()?;
    let mut parts = token.split('.');
    let (header, encrypted_key, iv, ciphertext, tag) = (
        parts.next()?,
        parts.next()?,
        parts.next()?,
        parts.next()?,
        parts.next()?,
    );
    if parts.next().is_some() || !encrypted_key.is_empty() {
        return None;
    }
    let protected: serde_json::Value =
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(header).ok()?).ok()?;
    if protected.get("alg")?.as_str()? != "dir"
        || protected.get("enc")?.as_str()? != "A256GCM"
        || protected.get("zip").is_some()
    {
        return None;
    }
    let iv: [u8; 12] = URL_SAFE_NO_PAD.decode(iv).ok()?.try_into().ok()?;
    let mut sealed = URL_SAFE_NO_PAD.decode(ciphertext).ok()?;
    sealed.extend_from_slice(&URL_SAFE_NO_PAD.decode(tag).ok()?);
    Aes256Gcm::new_from_slice(key)
        .ok()?
        .decrypt(
            &Nonce::from(iv),
            Payload {
                msg: &sealed,
                aad: header.as_bytes(),
            },
        )
        .ok()
        .map(Zeroizing::new)
}

struct SavedConnection {
    subject: Uuid,
    sealed_credentials: Option<Vec<u8>>,
}

struct ExistingLink {
    id: Uuid,
}

struct Generations {
    sync_generation: i64,
    grant_generation: i64,
}

impl EmployeeMail {
    #[tracing::instrument(name = "email.selfhost.employee_mail", skip_all, err(Debug))]
    async fn connect(&self, input: ConnectInput) -> Result<ConnectOutput, EmployeeMailError> {
        let actor = MacroUserIdStr::try_from(input.user_id.clone())
            .map_err(|_| EmployeeMailError::Invalid)?;
        let saved = sqlx::query_as!(
            SavedConnection,
            r#"
            SELECT subject, sealed_credentials
            FROM workspace_employees.account
            WHERE user_id = $1 AND team_id = $2
            "#,
            input.user_id,
            input.team_id,
        )
        .fetch_optional(&self.db)
        .await
        .map_err(|_| EmployeeMailError::Unavailable)?
        .ok_or(EmployeeMailError::NotFound)?;
        let sealed = saved
            .sealed_credentials
            .ok_or(EmployeeMailError::NotFound)?;
        let plaintext = open(&self.key, &sealed).ok_or(EmployeeMailError::Changed)?;
        let connection: SealedConnection =
            serde_json::from_slice(&plaintext).map_err(|_| EmployeeMailError::Changed)?;
        if connection.subject != saved.subject || connection.team != input.team_id {
            return Err(EmployeeMailError::Changed);
        }
        let (imap_host, smtp_host) =
            provider_hosts(&connection.provider).ok_or(EmployeeMailError::Changed)?;
        let address = actor.email_str().to_owned();
        let existing = sqlx::query_as!(
            ExistingLink,
            r#"
            SELECT id
            FROM email_links
            WHERE lower(email_address) = lower($1) AND macro_id = $2 AND provider = 'IMAP'
                AND disconnect_requested_at IS NULL AND deleting_at IS NULL
            ORDER BY created_at, id
            LIMIT 1
            "#,
            address,
            actor.as_ref(),
        )
        .fetch_optional(&self.db)
        .await
        .map_err(|_| EmployeeMailError::Unavailable)?;
        let login = |host: &str, port: u16| Login {
            endpoint: Endpoint {
                host: host.to_owned(),
                port,
                tls: TlsMode::Implicit,
                username: address.clone(),
            },
            password: Secret(connection.mail_password.clone()),
        };
        let mut request_key = Sha256::new();
        request_key.update(input.user_id.as_bytes());
        request_key.update([0]);
        request_key.update(&sealed);
        let link_id = self
            .connections
            .connect(
                actor.clone(),
                &saved.subject.to_string(),
                ImapConnectRequest {
                    request_id: Uuid::new_v5(&REQUEST_NAMESPACE, &request_key.finalize()),
                    link_id: existing.map(|link| link.id),
                    email_address: EmailStr::try_from(address.clone())
                        .map_err(|_| EmployeeMailError::Invalid)?,
                    imap: login(imap_host, 993),
                    smtp: login(smtp_host, 465),
                    confirmed_hosts: vec![imap_host.to_owned(), smtp_host.to_owned()],
                    // The mailbox keeps the name the employee's account shows.
                    display_name: None,
                },
            )
            .await?;
        let generations = sqlx::query_as!(
            Generations,
            r#"
            SELECT sync_generation, grant_generation
            FROM email_links
            WHERE id = $1
            "#,
            link_id,
        )
        .fetch_one(&self.db)
        .await
        .map_err(|_| EmployeeMailError::Unavailable)?;
        Ok(ConnectOutput {
            link_id,
            sync_generation: generations.sync_generation,
            grant_generation: generations.grant_generation,
        })
    }
}

/// `POST /internal/workspace-employees/mail`
pub(crate) async fn connect(
    State(ctx): State<ApiContext>,
    _: MacroAuthorizationExtractor<AuthorizationService, InternalOnly>,
    Json(input): Json<ConnectInput>,
) -> Result<Json<ConnectOutput>, EmployeeMailError> {
    let employee_mail: Arc<EmployeeMail> = ctx
        .selfhost
        .employee_mail
        .clone()
        .ok_or(EmployeeMailError::Disabled)?;
    employee_mail.connect(input).await.map(Json)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DisconnectInput {
    user_id: String,
}

struct ActiveLink {
    id: Uuid,
}

struct UnmanagedOwner {
    macro_id: String,
}

/// Disconnect every active IMAP inbox `actor` owns, through the upstream
/// inbox lifecycle: the engine's credentials and state go first, then the
/// local mailbox is purged and `email_links` row deleted (calendar data
/// keyed on the link goes with it). Inboxes already disconnecting count as
/// done. Returns how many removals started.
async fn disconnect_owner(
    ctx: &ApiContext,
    actor: &MacroUserIdStr<'static>,
) -> Result<usize, EmployeeMailError> {
    use email_core::mailbox::lifecycle::{InboxActor, InboxLifecycleError};
    let links = sqlx::query_as!(
        ActiveLink,
        r#"
        SELECT id
        FROM email_links
        WHERE macro_id = $1 AND provider = 'IMAP'
            AND disconnect_requested_at IS NULL AND deleting_at IS NULL
        "#,
        actor.as_ref(),
    )
    .fetch_all(&ctx.selfhost.db)
    .await
    .map_err(|_| EmployeeMailError::Unavailable)?;
    let owner = InboxActor {
        macro_id: actor.clone(),
        // Removal by the owner disconnects; custody is not consulted.
        credential_owner: String::new(),
    };
    let mut started = 0;
    for link in links {
        match ctx.inbox_lifecycle.remove(&owner, link.id).await {
            Ok(()) => started += 1,
            Err(
                InboxLifecycleError::NotFound
                | InboxLifecycleError::Disconnecting
                | InboxLifecycleError::Changed,
            ) => {}
            Err(_) => return Err(EmployeeMailError::Unavailable),
        }
    }
    Ok(started)
}

/// `POST /internal/workspace-employees/mail/disconnect {userId}`:
/// idempotent; `workspace-auth` calls it when an employee leaves the team or
/// is offboarded. [`reconcile`] catches anything this call missed.
pub(crate) async fn disconnect(
    State(ctx): State<ApiContext>,
    _: MacroAuthorizationExtractor<AuthorizationService, InternalOnly>,
    Json(input): Json<DisconnectInput>,
) -> Result<StatusCode, EmployeeMailError> {
    if ctx.selfhost.employee_mail.is_none() {
        return Err(EmployeeMailError::Disabled);
    }
    let actor = MacroUserIdStr::try_from(input.user_id).map_err(|_| EmployeeMailError::Invalid)?;
    disconnect_owner(&ctx, &actor).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// How often [`reconcile`] looks for inboxes nobody manages any more.
const RECONCILE_EVERY: std::time::Duration = std::time::Duration::from_secs(5 * 60);

/// Disconnect IMAP inboxes whose owner no longer has a saved connection
/// (removed from the team, which deletes the row, or a connection cleared)
/// or whose address is blocked (offboarded). Only `workspace-auth`'s
/// internal route creates IMAP inboxes here, so such an inbox has no admin.
pub(crate) async fn reconcile(ctx: ApiContext, cancel: tokio_util::sync::CancellationToken) {
    let mut every = tokio::time::interval(RECONCILE_EVERY);
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            () = cancel.cancelled() => return,
            _ = every.tick() => {}
        }
        if let Err(error) = reconcile_once(&ctx).await {
            tracing::warn!(%error, "employee inbox reconciliation deferred");
        }
    }
}

#[tracing::instrument(
    name = "email.selfhost.employee_mail.reconcile",
    skip_all,
    err(Display)
)]
async fn reconcile_once(ctx: &ApiContext) -> Result<(), EmployeeMailError> {
    let owners = sqlx::query_as!(
        UnmanagedOwner,
        r#"
        SELECT DISTINCT l.macro_id AS "macro_id!"
        FROM email_links l
        WHERE l.provider = 'IMAP'
            AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL
            AND (
                NOT EXISTS (
                    SELECT 1 FROM workspace_employees.account a
                    WHERE a.user_id = l.macro_id AND a.sealed_credentials IS NOT NULL
                )
                OR EXISTS (
                    SELECT 1 FROM "BlockedEmail" b WHERE lower(b.email) = lower(l.email_address)
                )
            )
        LIMIT 20
        "#,
    )
    .fetch_all(&ctx.selfhost.db)
    .await
    .map_err(|_| EmployeeMailError::Unavailable)?;
    for owner in owners {
        let Ok(actor) = MacroUserIdStr::try_from(owner.macro_id) else {
            continue;
        };
        let started = disconnect_owner(ctx, &actor).await?;
        if started > 0 {
            tracing::info!(
                inboxes = started,
                "disconnected an unmanaged employee inbox"
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod test {
    use super::*;

    /// A compact JWE in the shape `jose`'s `CompactEncrypt` produces with
    /// `{alg: 'dir', enc: 'A256GCM'}` (`protectEmployeeConnection`).
    fn seal(key: &[u8; 32], plaintext: &[u8]) -> String {
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"dir","enc":"A256GCM"}"#);
        let iv = [9u8; 12];
        let sealed = Aes256Gcm::new_from_slice(key)
            .unwrap()
            .encrypt(
                &Nonce::from(iv),
                Payload {
                    msg: plaintext,
                    aad: header.as_bytes(),
                },
            )
            .unwrap();
        let (ciphertext, tag) = sealed.split_at(sealed.len() - 16);
        format!(
            "{header}..{}.{}.{}",
            URL_SAFE_NO_PAD.encode(iv),
            URL_SAFE_NO_PAD.encode(ciphertext),
            URL_SAFE_NO_PAD.encode(tag)
        )
    }

    #[test]
    fn a_sealed_connection_opens_only_with_its_key() {
        let token = seal(&[1; 32], br#"{"a":1}"#);
        assert_eq!(
            open(&[1; 32], token.as_bytes()).unwrap().as_slice(),
            br#"{"a":1}"#
        );
        assert!(open(&[2; 32], token.as_bytes()).is_none());
        let mut tampered = token.clone();
        tampered.insert(0, 'e');
        assert!(open(&[1; 32], tampered.as_bytes()).is_none());
    }

    /// Sealed by `jose`'s `CompactEncrypt` (as `workspace-auth` does) with
    /// key `[1; 32]`.
    const JOSE_TOKEN: &str = "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..diN6huTuqRidVJu2.oMNG4zO6SU8sUdFM5mAZIQLZEfRsmYEdd02b5Ax2kzmtvleDQmUurZsobh8V3zoJ3F6P5G2r40Tu2PK56CJxXGiIC_tU5tAuvfwk1Nnh5kvVQHydiagFkOdVBGLjd1L042DZ-BrQrLFJuotutovRG5BDwNZb__DSyTTgkeJy_wJmHf1LZlWDTA.jE22LfaMzcJ_Ux-B32pJCg";

    #[test]
    fn a_connection_sealed_by_workspace_auth_opens() {
        let plaintext = open(&[1; 32], JOSE_TOKEN.as_bytes()).unwrap();
        let connection: SealedConnection = serde_json::from_slice(&plaintext).unwrap();
        assert_eq!(connection.provider, "zoho-eu");
        assert_eq!(connection.mail_password, "p");
        assert_eq!(
            connection.subject,
            Uuid::parse_str("0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b").unwrap()
        );
    }

    #[test]
    fn only_the_two_eu_providers_have_hosts() {
        assert_eq!(
            provider_hosts("zoho-eu"),
            Some(("imappro.zoho.eu", "smtppro.zoho.eu"))
        );
        assert_eq!(
            provider_hosts("mailbox-org"),
            Some(("imap.mailbox.org", "smtp.mailbox.org"))
        );
        assert_eq!(provider_hosts("gmail"), None);
    }
}
