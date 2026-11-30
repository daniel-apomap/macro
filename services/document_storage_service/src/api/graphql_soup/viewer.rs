use axum::http::HeaderMap;
use entity_mutation::EntityMutationActor;
use macro_user_id::user_id::MacroUserIdStr;
use macro_authorization::{
    MacroUserAuthentication, UserOrInternalServiceAuthorization, is_program_run,
};
use uuid::Uuid;

#[cfg(test)]
mod test;

pub(super) struct GraphqlViewer {
    pub(super) actor: EntityMutationActor,
    // The opaque account ID for telemetry in place of the email-bearing user ID.
    pub(super) opaque_id: Option<Uuid>,
}

impl GraphqlViewer {
    pub(super) fn for_http(
        authorization: &UserOrInternalServiceAuthorization,
        headers: &HeaderMap,
    ) -> Option<Self> {
        let user = authorization.acting_user()?;
        let has_verified_human_session =
            matches!(authorization, UserOrInternalServiceAuthorization::User(_))
                && user.is_human_session()
                && !is_program_run(user.attribution(), headers);
        Some(Self::new(user, has_verified_human_session))
    }

    pub(super) fn for_subscription(user: &MacroUserAuthentication) -> Self {
        // An upgrade authenticates the connection, not a fresh HTTP mutation.
        Self::new(user, false)
    }

    /// A sync stream page only reads, so it never proves a human session.
    pub(super) fn for_stream_page(
        user_id: MacroUserIdStr<'static>,
        organization_id: Option<i64>,
        opaque_id: Option<Uuid>,
    ) -> Self {
        Self {
            actor: EntityMutationActor {
                user_id,
                organization_id,
                has_verified_human_session: false,
            },
            opaque_id,
        }
    }

    fn new(user: &MacroUserAuthentication, has_verified_human_session: bool) -> Self {
        Self {
            actor: EntityMutationActor {
                user_id: user.macro_user_id.clone(),
                organization_id: user.user_context.organization_id.map(i64::from),
                has_verified_human_session,
            },
            opaque_id: Uuid::parse_str(&user.user_context.fusion_user_id).ok(),
        }
    }
}
