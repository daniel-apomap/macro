//! Use the upstream messages router, PG repository and permission service.
//! Postgres notifications contain only a parent ID. Every reader refetches
//! discussion contents under their own current grant.
use crate::{
    api::{Member, access_error},
    service::Workspace,
};
use axum::{
    Router,
    extract::{Path, Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{
        Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::get,
};
use entity_access_core::{
    models::{EntityType, MemberParticipantRole, ViewAccessLevel},
    ports::EntityAccessService,
};
use futures::stream::{self, Stream, StreamExt};
use macro_authorization_core::models::{
    InternalIdentityClaims, MacroAuthorizationError, ValidatedCredential,
};
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::MacroAuthorizationState;
use messages_core::{
    ports::{MessageChange, MessageEvent, MessageEventPublisher},
    service::MessageService,
};
use messages_inbound::axum_router::{self, MessagesRouterState, ParentPath};
use messages_outbound::pg_message_repo::PgMessageRepository;
use model_user::UserContext;
use rootcause::Report;
use sqlx::PgPool;
use std::{
    convert::Infallible,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

pub(crate) const CHANGED: &str = "workspace_discussion_changed";

#[derive(Clone)]
struct SessionAuthorization(Arc<Workspace>);
impl MacroAuthorizationService for SessionAuthorization {
    async fn authorize(&self, jwt: &str) -> Result<UserContext, Report<MacroAuthorizationError>> {
        let (user, _, subject) = self
            .0
            .session(jwt)
            .ok_or_else(|| Report::new(MacroAuthorizationError::InvalidCredentials))?;
        self.0
            .require_member(&user, subject)
            .await
            .map_err(|_| Report::new(MacroAuthorizationError::InvalidCredentials))?;
        Ok(UserContext {
            user_id: user.to_string(),
            fusion_user_id: subject.to_string(),
            organization_id: None,
            permissions: None,
        })
    }
    async fn authorize_identity(
        &self,
        jwt: &str,
    ) -> Result<ValidatedCredential, Report<MacroAuthorizationError>> {
        self.authorize(jwt).await.map(ValidatedCredential::session)
    }
    async fn authorize_internal(
        &self,
        _: &str,
        _: InternalIdentityClaims,
    ) -> Result<Option<UserContext>, Report<MacroAuthorizationError>> {
        Err(Report::new(MacroAuthorizationError::InvalidCredentials))
    }
}
#[derive(Clone)]
struct Invalidate(PgPool);
impl MessageEventPublisher for Invalidate {
    async fn publish(&self, event: MessageEvent) -> Result<(), Report> {
        if !matches!(event.change, MessageChange::Typing { .. }) {
            sqlx::query!("SELECT pg_notify($1,$2)", CHANGED, event.parent.entity_id())
                .execute(&self.0)
                .await
                .map_err(|e| rootcause::report!(e))?;
        }
        Ok(())
    }
}

pub fn routes(app: Arc<Workspace>) -> Router<Arc<Workspace>> {
    let state = MessagesRouterState {
        service: Arc::new(
            MessageService::new(
                PgMessageRepository::new(app.pool.clone()),
                Invalidate(app.pool.clone()),
            )
            .with_activity(activity_outbound::pg_activity_repo::PgActivityRepo::new(
                app.pool.clone(),
            )),
        ),
        access: app.access.clone(),
        authorization: MacroAuthorizationState::new(Arc::new(SessionAuthorization(app.clone()))),
    };
    let messages =
        axum_router::router(state).route_layer(middleware::from_fn_with_state(app, private_parent));
    Router::new().nest("/dss/messages", messages).route(
        "/dss/workspace/{collection}/{id}/discussion-events",
        get(events),
    )
}

async fn private_parent(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(path): Path<ParentPath>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let parent = match path.parent_type.as_str() {
        "document" => Parent::Document,
        "channel" => Parent::Channel,
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let id = path
        .parent_id
        .parse()
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    parent.check(&app, &member, id).await?;
    // Typing indicators require a presence transport. A successful no-op
    // would incorrectly tell clients their typing update was delivered.
    if request.uri().path().ends_with("/typing") {
        return Err(StatusCode::NOT_IMPLEMENTED);
    }
    Ok(next.run(request).await)
}

#[derive(Clone, Copy)]
enum Parent {
    Document,
    Channel,
}

impl Parent {
    async fn check(self, app: &Workspace, member: &Member, id: Uuid) -> Result<(), StatusCode> {
        match self {
            Self::Document => {
                app.receipt::<ViewAccessLevel>(&member.user, id)
                    .await
                    .map_err(access_error)?;
            }
            Self::Channel => {
                app.access
                    .generate_entity_access_receipt::<MemberParticipantRole>(
                        &member.user,
                        None,
                        &id.to_string(),
                        EntityType::Channel,
                    )
                    .await
                    .map_err(access_error)?;
            }
        }
        Ok(())
    }
}

#[tracing::instrument(skip_all,fields(parent.id=%id),err)]
async fn events(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path((collection, id)): Path<(String, Uuid)>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, StatusCode> {
    let parent = match collection.as_str() {
        "documents" => Parent::Document,
        "channels" => Parent::Channel,
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let rx = app.discussion_events.subscribe();
    parent.check(&app, &member, id).await?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let deadline = tokio::time::Instant::now()
        + Duration::from_secs((member.exp as u64).saturating_sub(now.as_secs()));
    let changes = stream::unfold(Some((rx, app, member)), move |state| async move {
        let (mut rx, app, member) = state?;
        loop {
            match tokio::time::timeout_at(deadline, rx.recv()).await {
                Err(_) | Ok(Err(RecvError::Closed)) => return None,
                Ok(Ok(Some(other))) if other != id => continue,
                Ok(Ok(_)) | Ok(Err(RecvError::Lagged(_))) => break,
            }
        }
        if app
            .require_member(&member.user, member.subject)
            .await
            .is_err()
            || parent.check(&app, &member, id).await.is_err()
        {
            return Some((
                Ok(Event::default().event("unavailable").data("refetch")),
                None,
            ));
        }
        Some((
            Ok(Event::default().data("refetch")),
            Some((rx, app, member)),
        ))
    });
    // Subscribe first, then send one immediate wakeup. A write between the
    // browser's first timeline read and opening this stream is not lost.
    let ready = stream::once(async { Ok(Event::default().data("refetch")) });
    Ok(Sse::new(ready.chain(changes)).keep_alive(KeepAlive::default()))
}
