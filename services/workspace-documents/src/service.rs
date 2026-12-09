//! Use the existing MacroDB registration and sharing policies. A workspace
//! session alone is never sufficient to read or change a document.
use crate::store;
use crate::workspace_session::WorkspaceSessionVerifier;
use bots::outbound::pg_bots_repo::PgBotsRepo;
use documents::outbound::pg_document_repo::PgDocumentRepo;
use entity_access::{
    domain::{
        models::{
            AccessError, EditAccessLevel, EntityAccessReceipt, EntityPermission, EntityType,
            RequiredPermission, ViewAccessLevel,
        },
        ports::EntityAccessService,
        service::EntityAccessServiceImpl,
    },
    outbound::PgAccessRepository,
};
use entity_registry::OwnerGrantPolicy;
use entity_registry_db_utils::OwnedEntityRegistrar;
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use macro_auth::middleware::decode_jwt::MacroAccessToken;
use macro_sync_service_jwt::{ISSUER, session::SessionKind};
use macro_user_id::user_id::MacroUserIdStr;
use model::document::DocumentPermissionsToken;
use models_permissions::share_permission::access_level::AccessLevel;
use sqlx::{PgPool, postgres::PgListener};
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::broadcast;
use uuid::Uuid;

mod editor;
pub(crate) use editor::EditorSession;

pub(crate) type Access = EntityAccessServiceImpl<PgAccessRepository>;
pub type User = MacroUserIdStr<'static>;

#[derive(serde::Deserialize)]
struct SocketClaims {
    #[serde(flatten)]
    document: DocumentPermissionsToken,
    session_kind: Option<SessionKind>,
    surface_id: Option<String>,
    actor: Option<String>,
    agent_correlation_id: Option<Uuid>,
}

pub(crate) struct SocketGrant {
    user: User,
    exp: usize,
    ceiling: AccessLevel,
}

pub(crate) struct SocketAccess {
    pub(crate) grant: SocketGrant,
    identity: SocketIdentity,
    pub(crate) room: RoomType,
}

/// The private room a socket opened. Browser grants name only the session
/// kind; a surface's parent decides which room and access rule apply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomType {
    Document,
    Form,
    InitiativeDescription,
}

enum SocketIdentity {
    Browser(EditorSession),
    Service { subject: Uuid },
}

impl SocketIdentity {
    fn subject(&self) -> Uuid {
        match self {
            Self::Browser(session) => session.subject,
            Self::Service { subject } => *subject,
        }
    }
}

impl SocketGrant {
    pub(crate) fn expires_at(&self) -> usize {
        self.exp
    }

    pub(crate) fn ceiling(&self) -> AccessLevel {
        self.ceiling
    }
}

fn now_seconds() -> Result<usize, std::time::SystemTimeError> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as usize)
}

pub struct Workspace {
    pub discussion_events: broadcast::Sender<Option<Uuid>>,
    pub folders: crate::folders::Folders,
    pub media: Option<crate::media::Objects>,
    pub seeds: Option<documents::outbound::s3_upload_url::SnapshotCache>,
    pub pool: PgPool,
    pub origin: String,
    pub(crate) form_rooms_enabled: bool,
    pub(crate) description_rooms_enabled: bool,
    cookie_key: DecodingKey,
    validation: Validation,
    session_verifier: WorkspaceSessionVerifier,
    document_key: String,
    pub(crate) access: Arc<Access>,
    pub repo: PgDocumentRepo<PgBotsRepo>,
    pub wake: broadcast::Sender<(Uuid, Option<Arc<[u8]>>)>,
    pub(crate) surface_wake: broadcast::Sender<(Uuid, Option<Arc<[u8]>>)>,
    listener: tokio::task::JoinHandle<()>,
    pub lexical: Lexical,
}

impl Drop for Workspace {
    fn drop(&mut self) {
        self.listener.abort();
    }
}

pub struct Lexical {
    client: reqwest::Client,
    url: String,
    key: String,
}

impl Lexical {
    pub fn new(url: String, key: String) -> anyhow::Result<Self> {
        Ok(Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(3))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            url,
            key,
        })
    }
    pub async fn plaintext(&self, state: serde_json::Value) -> anyhow::Result<String> {
        #[derive(serde::Deserialize)]
        struct Plaintext {
            text: String,
        }
        Ok(self
            .post("/snapshot/plaintext", state)
            .await?
            .json::<Plaintext>()
            .await?
            .text)
    }
    pub(crate) async fn post(
        &self,
        path: &str,
        body: serde_json::Value,
    ) -> anyhow::Result<reqwest::Response> {
        Ok(self
            .client
            .post(format!("{}{path}", self.url))
            .header("x-internal-auth-key", &self.key)
            .json(&body)
            .send()
            .await?
            .error_for_status()?)
    }
    pub async fn comment_only(
        &self,
        before: serde_json::Value,
        after: serde_json::Value,
    ) -> anyhow::Result<bool> {
        let result: serde_json::Value = self
            .post(
                "/comment-only-change",
                serde_json::json!({ "before":{"root":before},"after":{"root":after} }),
            )
            .await?
            .json()
            .await?;
        Ok(result["commentOnly"].as_bool() == Some(true))
    }
}

impl Workspace {
    pub(crate) async fn new(
        pool: PgPool,
        origin: String,
        audience: String,
        key: String,
        document_key: String,
        lexical: Lexical,
        session_verifier: WorkspaceSessionVerifier,
    ) -> anyhow::Result<Self> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_audience(&[audience]);
        validation.set_issuer(&[&origin]);
        validation.set_required_spec_claims(&["aud", "iss", "exp", "sub"]);
        validation.leeway = 0;
        let registrar =
            OwnedEntityRegistrar::new(OwnerGrantPolicy::new(PgBotsRepo::new(pool.clone())));
        let access = Arc::new(Access::new(
            PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
        ));
        let mut listener = PgListener::connect_with(&pool).await?;
        listener.listen(store::WAKE_CHANNEL).await?;
        listener.listen(store::form::WAKE_CHANNEL).await?;
        listener.listen(store::description::WAKE_CHANNEL).await?;
        listener.listen(crate::discussions::CHANGED).await?;
        let (discussion_events, _) = broadcast::channel(256);
        let discussion_sender = discussion_events.clone();
        let (wake, _) = broadcast::channel(1024);
        let sender = wake.clone();
        let (surface_wake, _) = broadcast::channel(1024);
        let surface_sender = surface_wake.clone();
        let listener = tokio::spawn(async move {
            loop {
                match listener.recv().await {
                    Ok(message) => {
                        if message.channel() == crate::discussions::CHANGED {
                            if let Ok(id) = message.payload().parse() {
                                let _ = discussion_sender.send(Some(id));
                            }
                            continue;
                        }
                        let (id, awareness) = match message.payload().split_once(':') {
                            Some((id, data)) => (id, hex::decode(data).ok().map(Arc::from)),
                            None => (message.payload(), None),
                        };
                        if let Ok(id) = id.parse() {
                            // Surface IDs are their parents' IDs, never document
                            // IDs, so forms and descriptions share one stream.
                            let surface =
                                [store::form::WAKE_CHANNEL, store::description::WAKE_CHANNEL]
                                    .contains(&message.channel());
                            let sender = if surface { &surface_sender } else { &sender };
                            let _ = sender.send((id, awareness));
                        }
                    }
                    Err(error) => {
                        let _ = discussion_sender.send(None);
                        tracing::warn!(%error,"sync listener unavailable");
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                }
            }
        });
        Ok(Self {
            discussion_events,
            folders: crate::folders::configured(&pool, registrar.clone()),
            media: crate::media::Objects::configured().await?,
            seeds: macro_env_var::maybe_read_env("SNAPSHOT_CACHE_URL")
                .map(|url| documents::outbound::s3_upload_url::SnapshotCache::new(&url))
                .transpose()?,
            repo: PgDocumentRepo::new(pool.clone(), registrar.clone()),
            pool,
            origin,
            form_rooms_enabled: false,
            description_rooms_enabled: false,
            cookie_key: DecodingKey::from_secret(key.as_bytes()),
            validation,
            session_verifier,
            document_key,
            access,
            wake,
            surface_wake,
            listener,
            lexical,
        })
    }

    pub fn session(&self, token: &str) -> Option<(User, usize, Uuid)> {
        let data =
            jsonwebtoken::decode::<MacroAccessToken>(token, &self.cookie_key, &self.validation)
                .ok()?;
        let c = data.claims;
        if data.header.kid.as_deref() != Some("workspace-session")
            || c.root_macro_id.as_deref() != Some(&c.fusion_user_id)
        {
            return None;
        }
        Some((
            User::try_from(c.macro_user_id).ok()?,
            c.exp,
            c.fusion_user_id.parse().ok()?,
        ))
    }

    pub async fn require_member(&self, user: &User, subject: Uuid) -> Result<(), AccessError> {
        if self.active_profile(user).await? == Some(subject) {
            Ok(())
        } else {
            Err(AccessError::Unauthorized)
        }
    }

    /// Match the same verified, unblocked human primary identity as the OTP
    /// bridge. A still-signed cookie must not outlive a disabled profile.
    pub(crate) async fn active_profile(&self, user: &User) -> Result<Option<Uuid>, AccessError> {
        sqlx::query_scalar!(
            r#"SELECT m.id FROM "User" u
               JOIN macro_user m ON m.id=u.macro_user_id AND m.email=u.email
               JOIN macro_user_email_verification v ON v.macro_user_id=m.id AND v.email=u.email
               WHERE u.id=$1 AND u.email=$2 AND NOT u."isAgent" AND v.is_verified
               AND NOT EXISTS (SELECT 1 FROM "BlockedEmail" b
                 WHERE b.email IN (u.email, regexp_replace(u.email, '\+[^@]*@', '@')))"#,
            user.as_ref(),
            user.email_str()
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(|_| AccessError::internal("member lookup failed"))
    }

    pub async fn receipt<T: RequiredPermission>(
        &self,
        user: &User,
        id: Uuid,
    ) -> Result<EntityAccessReceipt<T>, AccessError> {
        let id = id.to_string();
        let receipt = self
            .access
            .generate_entity_access_receipt::<T>(user, None, &id, EntityType::Document)
            .await?;
        self.require_room(&id).await?;
        Ok(receipt)
    }

    pub async fn require_room(&self, id: &str) -> Result<(), AccessError> {
        let live = store::room_exists(&self.pool, id)
            .await
            .map_err(|_| AccessError::internal("room lookup failed"))?;
        if live {
            Ok(())
        } else {
            Err(AccessError::NotFound("No private document"))
        }
    }
    fn document_claims(&self, token: &str, id: Uuid) -> Option<SocketClaims> {
        let claims =
            macro_sync_service_jwt::decode::<SocketClaims>(token, &self.document_key).ok()?;
        let document = &claims.document;
        (document.iss == ISSUER
            && document.exp > now_seconds().ok()?
            && document.document_id == id.to_string()
            && claims.session_kind.unwrap_or(SessionKind::Document) == SessionKind::Document
            && claims.surface_id.is_none())
        .then_some(claims)
    }

    /// The grant for a proxied socket or an AI editing worker request. When an
    /// agent edits, DSS signs its `actor` (and agent session) beside the human
    /// `user_id` whose access the agent uses. Those claims only attribute the
    /// edit; access is the human's, and the native store records the human as
    /// the author because it has no agent attribution.
    pub(crate) fn document_grant(&self, token: &str, id: Uuid) -> Option<SocketGrant> {
        let document = self.document_claims(token, id)?.document;
        Some(SocketGrant {
            user: document.user_id?,
            exp: document.exp,
            ceiling: document.access_level,
        })
    }

    /// DSS uses the existing legacy wire format for server-side form state.
    /// These grants are never issued to browsers, and the route also requires
    /// the internal key and a live private form binding.
    pub(crate) fn form_service_level(&self, token: &str, id: Uuid) -> Option<AccessLevel> {
        self.document_claims(token, id)
            .filter(|claims| {
                claims.document.user_id.is_none()
                    && claims.actor.is_none()
                    && claims.agent_correlation_id.is_none()
            })
            .map(|claims| claims.document.access_level)
    }

    /// Admit an AI editing worker request like its proxied socket: the same
    /// enrolled human profile and current document ACL, and never more than
    /// the signed grant's level.
    pub(crate) async fn grant_receipt<T: RequiredPermission>(
        &self,
        id: Uuid,
        grant: &SocketGrant,
    ) -> Result<EntityAccessReceipt<T>, AccessError> {
        let ceiling = EntityPermission::AccessLevel {
            access_level: grant.ceiling,
        };
        if !T::is_satisfied_by(&ceiling) {
            return Err(AccessError::Unauthorized);
        }
        self.active_profile(&grant.user)
            .await?
            .ok_or(AccessError::Unauthorized)?;
        self.receipt::<T>(&grant.user, id).await
    }

    pub(crate) async fn proxy_socket_access(
        &self,
        id: Uuid,
        grant: SocketGrant,
    ) -> Result<SocketAccess, AccessError> {
        // The proxy forwards a signed document grant, not a browser
        // cookie. Check the same enrolled human profile and current ACL.
        let subject = self
            .active_profile(&grant.user)
            .await?
            .ok_or(AccessError::Unauthorized)?;
        self.receipt::<ViewAccessLevel>(&grant.user, id).await?;
        Ok(SocketAccess {
            grant,
            identity: SocketIdentity::Service { subject },
            room: RoomType::Document,
        })
    }

    pub(crate) async fn socket_receipt(
        &self,
        id: Uuid,
        access: &SocketAccess,
    ) -> Result<EntityAccessReceipt<ViewAccessLevel>, AccessError> {
        self.require_member(&access.grant.user, access.identity.subject())
            .await?;
        self.receipt::<ViewAccessLevel>(&access.grant.user, id)
            .await
    }

    pub(crate) async fn form_receipt(
        &self,
        user: &User,
        id: Uuid,
    ) -> Result<EntityAccessReceipt<EditAccessLevel>, AccessError> {
        let receipt = self
            .access
            .generate_entity_access_receipt::<EditAccessLevel>(
                user,
                None,
                &id.to_string(),
                EntityType::Form,
            )
            .await?;
        if !store::form::exists(&self.pool, id)
            .await
            .map_err(|_| AccessError::internal("form room lookup failed"))?
        {
            return Err(AccessError::NotFound("No private form room"));
        }
        Ok(receipt)
    }

    pub(crate) async fn form_socket_receipt(
        &self,
        id: Uuid,
        access: &SocketAccess,
    ) -> Result<EntityAccessReceipt<EditAccessLevel>, AccessError> {
        self.require_member(&access.grant.user, access.identity.subject())
            .await?;
        self.form_receipt(&access.grant.user, id).await
    }

    /// A project description opens for anyone who can view the project. The
    /// socket applies the receipt's level to each write.
    pub(crate) async fn description_receipt(
        &self,
        user: &User,
        id: Uuid,
    ) -> Result<EntityAccessReceipt<ViewAccessLevel>, AccessError> {
        let receipt = self
            .access
            .generate_entity_access_receipt::<ViewAccessLevel>(
                user,
                None,
                &id.to_string(),
                EntityType::Initiative,
            )
            .await?;
        if !store::description::exists(&self.pool, id)
            .await
            .map_err(|_| AccessError::internal("description room lookup failed"))?
        {
            return Err(AccessError::NotFound("No private description room"));
        }
        Ok(receipt)
    }

    pub(crate) async fn description_socket_receipt(
        &self,
        id: Uuid,
        access: &SocketAccess,
    ) -> Result<EntityAccessReceipt<ViewAccessLevel>, AccessError> {
        self.require_member(&access.grant.user, access.identity.subject())
            .await?;
        self.description_receipt(&access.grant.user, id).await
    }

    /// Resolve only the installed room types. With neither installed, the
    /// native editor never needs to query collab_surfaces.
    pub(crate) async fn enabled_surface_parent(
        &self,
        id: Uuid,
    ) -> Result<Option<store::surface::Parent>, sqlx::Error> {
        use store::surface::Parent;
        if !self.form_rooms_enabled && !self.description_rooms_enabled {
            return Ok(None);
        }
        Ok(store::surface::parent(&self.pool, id)
            .await?
            .filter(|parent| match parent {
                Parent::Form => self.form_rooms_enabled,
                Parent::Initiative => self.description_rooms_enabled,
            }))
    }
}
