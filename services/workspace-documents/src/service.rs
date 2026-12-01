//! Use the existing MacroDB registration and sharing policies. A workspace
//! session alone is never sufficient to read or change a document.
use crate::store;
use crate::workspace_session::WorkspaceSessionVerifier;
use access_requests::{
    domain::{ports::SystemClock, service::AccessRequestService},
    outbound::postgres::PgRequestRepository,
};
use anyhow::{Context, ensure};
use bots::outbound::pg_bots_repo::PgBotsRepo;
use documents::{
    domain::{
        content::{DocumentContent, DocumentContentLocation},
        models::{
            CreateDocumentRepoArgs, CreateMarkdownDocumentRequest, CreateMarkdownDocumentResponse,
            EMPTY_SHA256, NewDocument,
        },
        ports::DocumentRepo,
        response::{DocumentMetadataWithContent, GetDocumentResponseData},
    },
    outbound::pg_document_repo::{PgDocumentRepo, insert_new_document},
};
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
use model::document::{DocumentPermissionsToken, FileType, response::DocumentResponseMetadata};
use model_owner::Owner;
use models_permissions::share_permission::{
    InitialLinkShare, LinkShareState, SharePermissionV2, access_level::AccessLevel,
};
use sqlx::{PgPool, postgres::PgListener};
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::broadcast;
use unicode_segmentation::UnicodeSegmentation;
use uuid::Uuid;

mod editor;
mod folder_copy;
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
    pub(crate) notifications: crate::notifications::WorkspaceNotifications,
    pub inference: Option<crate::inference::Inference>,
    pub properties: crate::tasks::Properties,
    pub discussion_events: broadcast::Sender<Option<Uuid>>,
    pub folders: crate::folders::Folders,
    pub media: Option<crate::media::Objects>,
    pub files: Option<crate::files::Files>,
    pub seeds: Option<documents::outbound::s3_upload_url::SnapshotCache>,
    pub(crate) saved_views: crate::home_saved_views::Service,
    pub pool: PgPool,
    pub origin: String,
    pub(crate) form_rooms_enabled: bool,
    pub(crate) description_rooms_enabled: bool,
    pub(crate) native_folder_copy_enabled: bool,
    cookie_key: DecodingKey,
    validation: Validation,
    session_verifier: WorkspaceSessionVerifier,
    document_key: String,
    pub(crate) access: Arc<Access>,
    registrar: OwnedEntityRegistrar<PgBotsRepo>,
    pub repo: PgDocumentRepo<PgBotsRepo>,
    pub sharing: AccessRequestService<PgRequestRepository, Access>,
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
            notifications: crate::notifications::configured(&pool, access.clone()),
            discussion_events,
            inference: crate::inference::Inference::configured()?,
            properties: crate::tasks::configured(&pool, access.clone()),
            folders: crate::folders::configured(&pool, registrar.clone()),
            media: crate::media::Objects::configured().await?,
            files: crate::files::configured(&pool).await?,
            seeds: macro_env_var::maybe_read_env("SNAPSHOT_CACHE_URL")
                .map(|url| documents::outbound::s3_upload_url::SnapshotCache::new(&url))
                .transpose()?,
            sharing: AccessRequestService::new(
                Arc::new(PgRequestRepository::new(pool.clone())),
                access.clone(),
                SystemClock,
            ),
            repo: PgDocumentRepo::new(pool.clone(), registrar.clone()),
            saved_views: crate::home_saved_views::configured(&pool),
            pool,
            origin,
            form_rooms_enabled: false,
            description_rooms_enabled: false,
            native_folder_copy_enabled: false,
            cookie_key: DecodingKey::from_secret(key.as_bytes()),
            validation,
            session_verifier,
            document_key,
            access,
            registrar,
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
    fn document_claims(&self, token: &str, id: Uuid) -> Option<DocumentPermissionsToken> {
        let claims =
            macro_sync_service_jwt::decode::<SocketClaims>(token, &self.document_key).ok()?;
        let document = claims.document;
        (document.iss == ISSUER
            && document.exp > now_seconds().ok()?
            && document.document_id == id.to_string()
            && claims.session_kind.unwrap_or(SessionKind::Document) == SessionKind::Document
            && claims.surface_id.is_none()
            && claims.actor.is_none()
            && claims.agent_correlation_id.is_none())
        .then_some(document)
    }

    pub(crate) fn socket_grant(&self, token: &str, id: Uuid) -> Option<SocketGrant> {
        let document = self.document_claims(token, id)?;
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
            .filter(|claims| claims.user_id.is_none())
            .map(|claims| claims.access_level)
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

    pub async fn metadata(
        &self,
        receipt: EntityAccessReceipt<ViewAccessLevel>,
    ) -> anyhow::Result<GetDocumentResponseData> {
        let id = &receipt.entity().entity_id;
        let m = self.repo.get_document_metadata(id).await?;
        let view_location = self
            .repo
            .get_user_view_location(
                receipt.acting_user_id().context("missing reader")?.as_ref(),
                id,
            )
            .await?;
        let EntityPermission::AccessLevel { access_level } = receipt.entity_permission() else {
            anyhow::bail!("invalid document permission")
        };
        Ok(GetDocumentResponseData {
            document_metadata: DocumentMetadataWithContent::new(
                m,
                DocumentContent::ready(DocumentContentLocation::SyncService),
            ),
            user_access_level: *access_level,
            view_location,
        })
    }
    pub async fn create(
        &self,
        user: &User,
        req: CreateMarkdownDocumentRequest,
    ) -> anyhow::Result<CreateMarkdownDocumentResponse> {
        if let Some(folder) = req.project_id {
            self.folder_receipt::<EditAccessLevel>(user, folder).await?;
        }
        let markdown = req.markdown.unwrap_or_default();
        let seed = if markdown.is_empty() {
            store::SEED.to_vec()
        } else {
            self.lexical
                .post(
                    "/snapshot/markdown",
                    serde_json::json!({"markdown":markdown}),
                )
                .await?
                .bytes()
                .await?
                .to_vec()
        };
        self.create_from_seed(
            user,
            req.document_name,
            req.project_id,
            req.skip_history,
            seed,
            None,
        )
        .await
        .map(|(doc, _)| doc)
    }

    /// Create private metadata, owner grant and room in the same commit.
    /// Seeds come only from trusted conversion or a checked source-room read.
    pub(crate) async fn create_from_seed(
        &self,
        user: &User,
        name: String,
        parent: Option<Uuid>,
        skip_history: bool,
        seed: Vec<u8>,
        task: Option<crate::tasks::TaskSetup>,
    ) -> anyhow::Result<(CreateMarkdownDocumentResponse, Option<(Uuid, i32)>)> {
        ensure!(
            name.graphemes(true).count() <= model::document::MAX_DOCUMENT_NAME_GRAPHEMES,
            "document name too long"
        );
        ensure!(
            seed.len() <= store::MAX_UPDATE,
            "initial document too large"
        );
        let mut tx = self.pool.begin().await?;
        // Serialize filing and grant propagation with changes to the folder.
        let team_requested = task.is_some_and(|t| t.share || t.team.is_some());
        if parent.is_some() || team_requested {
            entity_access_db_utils::team_share::acquire_guard(&mut tx).await?;
        }
        // Resolve the membership under the same guard as the canonical team
        // grant and number allocation. Never trust a team ID from the browser.
        let team = if team_requested {
            let actual = sqlx::query_scalar!(
                "SELECT team_id FROM team_user WHERE user_id=$1",
                user.as_ref()
            )
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(AccessError::Unauthorized)?;
            if task.and_then(|t| t.team).is_some_and(|id| id != actual) {
                return Err(AccessError::Unauthorized.into());
            }
            Some(actual)
        } else {
            None
        };
        let id = macro_uuid::generate_uuid_v7();
        let private = LinkShareState::Off;
        let metadata = insert_new_document(
            &mut tx,
            &self.registrar,
            CreateDocumentRepoArgs {
                owner: Owner::User(user.clone()),
                document: NewDocument {
                    id: Some(id),
                    document_name: name,
                    sha: EMPTY_SHA256.into(),
                    file_type: Some(FileType::Md),
                    project_id: parent,
                    team_id: team,
                    share_with_team: task.is_some_and(|t| t.share),
                    created_at: None,
                    updated_at: None,
                    sub_type: task.map(|_| document_sub_type::DocumentSubType::Task),
                    skip_history,
                    initial_link_share: InitialLinkShare::Exact(private),
                },
            },
            &SharePermissionV2::from_link_share_state(private),
        )
        .await?;
        let id_text = id.to_string();
        if let Some(task) = task {
            system_properties::PgSystemPropertiesRepository::initialize_task_in(
                &mut tx,
                &id_text,
                task.status,
            )
            .await?;
        }
        let numbering = if let Some(team) = team {
            let number = sqlx::query_scalar!(
                "SELECT task_num FROM team_task WHERE document_id=$1 AND team_id=$2",
                &id_text,
                team
            )
            .fetch_one(&mut *tx)
            .await?;
            Some((team, number))
        } else {
            None
        };
        if let Some(parent) = parent {
            entity_access_db_utils::project_grants::inherit_project_grants(
                &mut tx,
                &id,
                EntityType::Document,
                &parent,
            )
            .await?;
        }
        store::initialize(&mut tx, &id_text, &seed).await?;
        let content = DocumentContent::ready(DocumentContentLocation::SyncService);
        sqlx::query!(r#"UPDATE "Document" SET uploaded=true,"contentState"=$2,"contentLocation"=$3 WHERE id=$1"#,&id_text,content.state_db_value(),content.location_db_value())
            .execute(&mut *tx).await?;
        let token = documents::domain::permission_token::encode_permission_token(
            Some(user.to_string()),
            id_text.clone(),
            AccessLevel::Edit,
            &self.document_key,
            None,
        )?
        .into_inner();
        let response = CreateMarkdownDocumentResponse {
            document_id: id_text,
            document_metadata: DocumentResponseMetadata::from_document_metadata(&metadata)?,
            token,
        };
        tx.commit().await?;
        Ok((response, numbering))
    }
}
