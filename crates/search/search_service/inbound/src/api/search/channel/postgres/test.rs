use super::*;
use crate::api::search::simple::simple_unified::test::{TestSearchAdapters, unreachable_state};
use crate::domain::channel_find::{ChannelFindMatch, FoundChannel};
use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
    response::Response,
};
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt as _;

const VIEWER: &str = "macro|viewer@example.com";

async fn post_without_session(
    ctx: &SearchHandlerState<TestSearchAdapters>,
    body: &Value,
    internal: bool,
) -> anyhow::Result<Response> {
    let request = Request::post("/channel?page_size=2").header("content-type", "application/json");
    let request = if internal {
        request
            .header(
                macro_auth::constant::INTERNAL_API_KEY_HEADER,
                "test-internal-key",
            )
            .header(macro_auth::constant::INTERNAL_MACRO_USER_ID_HEADER, VIEWER)
    } else {
        request
    };
    Ok(crate::api::router()
        .with_state(ctx.clone())
        .oneshot(request.body(Body::from(serde_json::to_vec(body)?))?)
        .await?)
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../fixtures",
        scripts("document_titles", "channel_find")
    )
)]
async fn channel_find_is_separate_and_rechecks_browser_session_access(
    pool: PgPool,
) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(search_service_core::search_lanes::SearchLanes::new(
        search_service_core::search_lanes::LanePolicy::DEFAULT,
    ));
    ctx.primary_db = pool.clone();
    ctx.opensearch_client = None;
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../fixtures/channel_find_request.json"
    ))?;
    let session = MacroUserAuthentication {
        origin: macro_authorization_core::models::CredentialOrigin::Session,
        agent_id: None,
        artifact_id: None,
        agent_via: None,
        routine_id: None,
        macro_user_id: macro_user_id::user_id::MacroUserIdStr::try_from(VIEWER.to_string())?,
        user_context: shared_types::user::UserContext {
            user_id: VIEWER.into(),
            fusion_user_id: "fixture-user".into(),
            permissions: None,
            organization_id: None,
        },
    };
    let request_model = || serde_json::from_value::<ChannelSearchRequest>(request.clone());
    let pagination = |cursor: Option<String>| SearchPaginationParams {
        page: None,
        page_size: Some(2),
        cursor,
    };
    assert!(matches!(
        find(&ctx, &session, pagination(None), request_model()?).await,
        Err(SearchError::UnsupportedInPostgres(_))
    ));
    ctx.postgres_channel_find = true;
    assert_eq!(
        post_without_session(&ctx, &request, false).await?.status(),
        StatusCode::UNAUTHORIZED
    );
    let denied = post_without_session(&ctx, &request, true).await?;
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    assert!(
        String::from_utf8_lossy(&to_bytes(denied.into_body(), 4096).await?)
            .contains("requires a personal session")
    );
    let first = find(&ctx, &session, pagination(None), request_model()?).await?;
    assert_eq!(first.total_count, 4);
    assert_eq!(
        first.results[0].extra.channel_message_search_results.len(),
        2
    );
    let cursor = first.next_cursor.expect("more messages");
    assert_eq!(
        find(
            &ctx,
            &session,
            pagination(Some(cursor.clone())),
            request_model()?
        )
        .await?
        .total_count,
        4
    );
    sqlx::query!(
        "UPDATE comms_channel_participants SET left_at = now() WHERE user_id = $1",
        VIEWER
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        find(&ctx, &session, pagination(Some(cursor)), request_model()?).await,
        Err(SearchError::ChannelFindNotMember)
    ));
    Ok(())
}

#[test]
fn find_parses_the_browser_body_and_only_its_own_channel_cursor() -> anyhow::Result<()> {
    let request: ChannelSearchRequest = serde_json::from_str(include_str!(
        "../../../../../fixtures/channel_find_request.json"
    ))?;
    let first = parse_request(
        &request,
        SearchPaginationParams {
            page: None,
            page_size: Some(50),
            cursor: None,
        },
    )?;
    let root_id = Uuid::now_v7();
    let reply_id = Uuid::now_v7();
    let now = chrono::Utc::now();
    let channel_id = first.channel_id;
    assert_eq!(first.text, "roadmap");
    assert!(!first.case_sensitive);
    let wire_page = response(
        channel_id,
        ChannelFindPage {
            found: ChannelFindMatches {
                channel: FoundChannel {
                    channel_type: "private".into(),
                    owner_id: "macro|owner@example.com".into(),
                    created_at: now,
                    updated_at: now,
                },
                matches: vec![ChannelFindMatch {
                    id: reply_id,
                    thread_id: Some(root_id),
                    sender_id: "macro|owner@example.com".into(),
                    created_at: now,
                    updated_at: now,
                    excerpt: "The <macro_em>roadmap</macro_em>".into(),
                }],
                total_count: 64,
            },
            next: Some(ThreadPosition {
                root_id,
                message_id: reply_id,
            }),
        },
    )?;
    assert_eq!(wire_page.total_count, 64);
    let hit = &wire_page.results[0].extra.channel_message_search_results[0];
    assert_eq!(hit.thread_id, Some(root_id));
    assert_eq!(hit.message_id, Some(reply_id));
    assert_eq!(hit.highlight.content, ["The <macro_em>roadmap</macro_em>"]);
    let cursor = wire_page.next_cursor.expect("there are more hits");
    let second = parse_request(
        &request,
        SearchPaginationParams {
            page: None,
            page_size: Some(50),
            cursor: Some(cursor.clone()),
        },
    )?;
    let before = second.before.expect("decoded position");
    assert_eq!((before.root_id, before.message_id), (root_id, reply_id));
    assert!(decode_cursor(&cursor, Uuid::now_v7()).is_none());
    assert!(decode_cursor("pg-search-v2:YWJj", channel_id).is_none());
    Ok(())
}
