//! Browser grants are bound to one verified workspace login. DSS's internal
//! grants use a different issuer and claims, and never enter this path.

use anyhow::ensure;
use entity_access::domain::models::{
    AccessError, EntityAccessReceipt, EntityPermission, EntityType, RequiredPermission,
    ViewAccessLevel,
};
use macro_auth::middleware::decode_jwt::MacroAccessToken;
use macro_sync_service_jwt::session::SessionKind;
use models_permissions::share_permission::access_level::AccessLevel;
use reqwest::header::HeaderValue;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{RoomType, SocketAccess, SocketGrant, SocketIdentity, User, Workspace, now_seconds};
use crate::store::surface::Parent;
use crate::workspace_session::{BrowserProof, CheckError};

const BROWSER_GRANT_ISSUER: &str = "workspace_documents";

pub(crate) struct EditorSession {
    pub(crate) user: User,
    pub(super) subject: Uuid,
    sid: String,
    exp: usize,
    token: HeaderValue,
    proof: BrowserProof,
}

#[derive(Deserialize)]
struct LoginClaims {
    #[serde(flatten)]
    access: MacroAccessToken,
    sid: String,
}

/// The browser treats this as opaque apart from exp. Do not serialize a
/// legacy document token here, even for document rooms.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct BrowserGrant {
    iss: String,
    exp: usize,
    sid: String,
    user_id: User,
    room_id: Uuid,
    session_kind: SessionKind,
    access_level: AccessLevel,
}

impl Workspace {
    pub(crate) async fn editor_session(
        &self,
        jwt: &str,
        proof: BrowserProof,
    ) -> Result<EditorSession, CheckError> {
        if jwt.len() > 4096 {
            return Err(CheckError::Rejected);
        }
        let decoded = jsonwebtoken::decode::<LoginClaims>(jwt, &self.cookie_key, &self.validation)
            .map_err(|_| CheckError::Rejected)?;
        let LoginClaims { access, sid } = decoded.claims;
        if decoded.header.kid.as_deref() != Some("workspace-session")
            || access.root_macro_id.as_deref() != Some(&access.fusion_user_id)
            || sid.is_empty()
        {
            return Err(CheckError::Rejected);
        }
        let user = User::try_from(access.macro_user_id).map_err(|_| CheckError::Rejected)?;
        let subject = access
            .fusion_user_id
            .parse()
            .map_err(|_| CheckError::Rejected)?;
        let mut token = HeaderValue::from_str(jwt).map_err(|_| CheckError::Rejected)?;
        token.set_sensitive(true);

        self.session_verifier.check(&proof, &token).await?;
        Ok(EditorSession {
            user,
            subject,
            sid,
            exp: access.exp,
            token,
            proof,
        })
    }

    pub(crate) async fn recheck_editor_session(
        &self,
        access: &SocketAccess,
    ) -> Result<(), CheckError> {
        if let SocketIdentity::Browser(session) = &access.identity {
            self.session_verifier
                .check(&session.proof, &session.token)
                .await?;
        }
        Ok(())
    }

    pub(crate) fn editor_token<T: RequiredPermission>(
        &self,
        session: &EditorSession,
        receipt: &EntityAccessReceipt<T>,
    ) -> anyhow::Result<String> {
        let entity = receipt.entity();
        let kind = match entity.entity_type {
            EntityType::Document => SessionKind::Document,
            EntityType::Form | EntityType::Initiative => SessionKind::Surface,
            _ => anyhow::bail!("not an editor room receipt"),
        };
        let EntityPermission::AccessLevel { access_level } = receipt.entity_permission() else {
            anyhow::bail!("invalid editor permission");
        };
        // A surface has no comment mode, as on the hosted sync service: a
        // project commenter reads the description.
        let access_level = match (kind, *access_level) {
            (SessionKind::Surface, AccessLevel::Comment) => &AccessLevel::View,
            _ => access_level,
        };
        ensure!(
            receipt.get_authenticated_user()? == &session.user,
            "editor receipt does not match the session",
        );
        let grant = BrowserGrant {
            iss: BROWSER_GRANT_ISSUER.to_owned(),
            exp: session.exp,
            sid: session.sid.clone(),
            user_id: session.user.clone(),
            room_id: entity.entity_id.parse()?,
            session_kind: kind,
            access_level: *access_level,
        };
        Ok(macro_sync_service_jwt::encode(&grant, &self.document_key)?.into_inner())
    }

    /// Mint from the current parent receipt. Form drafts require Edit;
    /// project description viewers and commenters can open a read-only room.
    pub(crate) async fn surface_editor_token(
        &self,
        session: &EditorSession,
        id: Uuid,
    ) -> Result<String, AccessError> {
        let token = match self
            .enabled_surface_parent(id)
            .await
            .map_err(|_| AccessError::internal("surface lookup failed"))?
        {
            Some(Parent::Form) => {
                let receipt = self.form_receipt(&session.user, id).await?;
                self.editor_token(session, &receipt)
            }
            Some(Parent::Initiative) => {
                let receipt = self.description_receipt(&session.user, id).await?;
                self.editor_token(session, &receipt)
            }
            None => return Err(AccessError::NotFound("No private surface room")),
        };
        token.map_err(|_| AccessError::internal("surface grant could not be signed"))
    }

    pub(crate) async fn browser_socket_access(
        &self,
        id: Uuid,
        token: &str,
        session: EditorSession,
    ) -> Result<SocketAccess, AccessError> {
        let claims = macro_sync_service_jwt::decode::<BrowserGrant>(token, &self.document_key)
            .map_err(|_| AccessError::Unauthorized)?;
        if claims.iss != BROWSER_GRANT_ISSUER
            || claims.room_id != id
            || claims.exp
                <= now_seconds().map_err(|_| AccessError::internal("clock unavailable"))?
            || claims.sid != session.sid
            || claims.user_id != session.user
        {
            return Err(AccessError::Unauthorized);
        }
        let room = match claims.session_kind {
            SessionKind::Document => {
                self.receipt::<ViewAccessLevel>(&session.user, id).await?;
                RoomType::Document
            }
            SessionKind::Surface => {
                match self
                    .enabled_surface_parent(id)
                    .await
                    .map_err(|_| AccessError::internal("surface lookup failed"))?
                {
                    Some(Parent::Form) if claims.access_level >= AccessLevel::Edit => {
                        self.form_receipt(&session.user, id).await?;
                        RoomType::Form
                    }
                    Some(Parent::Initiative) => {
                        self.description_receipt(&session.user, id).await?;
                        RoomType::InitiativeDescription
                    }
                    _ => return Err(AccessError::Unauthorized),
                }
            }
        };
        Ok(SocketAccess {
            grant: SocketGrant {
                user: claims.user_id,
                exp: claims.exp.min(session.exp),
                ceiling: claims.access_level,
            },
            identity: SocketIdentity::Browser(session),
            room,
        })
    }
}
