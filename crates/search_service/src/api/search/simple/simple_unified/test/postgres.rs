use super::*;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use axum::response::Response;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use models_search::unified::{UnifiedSearchResponse, UnifiedSearchResponseItem};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt as _;

const VIEWER: &str = "macro|viewer@example.com";

async fn post(
    ctx: &SearchHandlerState,
    uri: &str,
    request: &Value,
    user: Option<&str>,
) -> anyhow::Result<Response> {
    let mut http = Request::post(uri).header("content-type", "application/json");
    if let Some(user) = user {
        http = http
            .header(
                macro_authorization::INTERNAL_API_KEY_HEADER,
                "test-internal-key",
            )
            .header(macro_authorization::INTERNAL_MACRO_USER_ID_HEADER, user);
    }
    Ok(crate::api::router()
        .with_state(ctx.clone())
        .oneshot(http.body(Body::from(serde_json::to_vec(request)?))?)
        .await?)
}

async fn page(
    ctx: &SearchHandlerState,
    uri: &str,
    request: &Value,
) -> anyhow::Result<UnifiedSearchResponse> {
    let response = post(ctx, uri, request, Some(VIEWER)).await?;
    let status = response.status();
    let body = to_bytes(response.into_body(), 64 * 1024).await?;
    anyhow::ensure!(
        status == StatusCode::OK,
        "search answered {status}: {}",
        String::from_utf8_lossy(&body)
    );
    Ok(serde_json::from_slice(&body)?)
}

fn names(page: &UnifiedSearchResponse) -> Vec<&str> {
    page.results
        .iter()
        .map(|item| match item {
            UnifiedSearchResponseItem::Document(doc) => doc.extra.name.as_str(),
            _ => panic!("PostgreSQL title search returned a non-document"),
        })
        .collect()
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../../../../fixtures", scripts("document_titles"))
)]
async fn title_search_uses_live_grants_on_both_routes(pool: PgPool) -> anyhow::Result<()> {
    // Only the primary is reachable. The fixture has no private room, body
    // index, search worker or OpenSearch connection.
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;
    let request = json!({
        "query": "road -draft",
        "match_type": "partial",
        "search_on": "name_content",
        "term_matching": "dynamic",
        "filters": { "document_filters": { "is_email_attachment": false } }
    });

    assert_eq!(
        post(&ctx, "/", &request, None).await?.status(),
        StatusCode::UNAUTHORIZED
    );
    let first = page(&ctx, "/?page_size=2", &request).await?;
    assert_eq!(names(&first), ["Roadmap owned", "Roadmap direct"]);
    let UnifiedSearchResponseItem::Document(document) = &first.results[0] else {
        panic!("expected the canonical document response");
    };
    assert!(document.metadata.is_some());
    let result = &document.extra.document_search_results[0];
    assert_eq!(
        result.highlight.name.as_deref(),
        Some("<macro_em>Road</macro_em>map owned")
    );
    assert!(result.highlight.content.is_empty());
    assert!(result.node_id.is_none());

    let cursor = first.next_cursor.expect("first page has more hits");
    let next_uri = format!("/?page_size=100&cursor={cursor}");
    let next = page(&ctx, &next_uri, &request).await?;
    assert_eq!(
        names(&next),
        [
            "Roadmap inherited",
            "Roadmap team",
            "Roadmap channel",
            "Roadmap task"
        ]
    );
    assert!(next.next_cursor.is_none());

    let task_only =
        json!({"query": "type:task Roadmap", "match_type": "exact", "search_on": "name"});
    assert_eq!(names(&page(&ctx, "/", &task_only).await?), ["Roadmap task"]);
    let exact_wrong_case = json!({"query": "roadmap", "match_type": "exact", "search_on": "name"});
    assert!(page(&ctx, "/", &exact_wrong_case).await?.results.is_empty());
    let named_id = json!({"query":"road", "match_type":"partial", "search_on":"name", "filters": {
        "document_filters": {"document_ids": ["d0000000-0000-0000-0000-000000000006"]}
    }});
    assert!(page(&ctx, "/", &named_id).await?.results.is_empty());

    let mut tx = pool.begin().await?;
    sqlx::query!("DELETE FROM team_user WHERE user_id = $1", VIEWER)
        .execute(&mut *tx)
        .await?;
    sqlx::query!(
        "UPDATE comms_channel_participants SET left_at = now() WHERE user_id = $1",
        VIEWER
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        "DELETE FROM entity_access WHERE source_id = $1 AND access_level = 'view'",
        VIEWER
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    assert_eq!(
        names(&page(&ctx, &next_uri, &request).await?),
        ["Roadmap task"]
    );
    let simple = post(&ctx, "/simple", &request, Some(VIEWER)).await?;
    assert_eq!(simple.status(), StatusCode::OK);
    let simple: SimpleSearchResponse =
        serde_json::from_slice(&to_bytes(simple.into_body(), 64 * 1024).await?)?;
    assert_eq!(
        simple
            .results
            .iter()
            .map(|hit| hit.entity_id.to_string())
            .collect::<Vec<_>>(),
        [
            "d0000000-0000-0000-0000-000000000001",
            "d0000000-0000-0000-0000-000000000009",
        ]
    );
    assert!(
        simple
            .results
            .iter()
            .all(|hit| hit.goto.is_none() && hit.highlight.content.is_empty())
    );
    Ok(())
}

#[tokio::test]
async fn postgres_rejects_unsupported_requests_without_reading() -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.opensearch_client = None;
    let mut request = json!({"query": "road", "match_type": "partial", "search_on": "content"});
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    request["search_on"] = json!("name_content");
    assert_eq!(
        post(&ctx, "/?cursor=not-a-pg-cursor", &request, Some(VIEWER))
            .await?
            .status(),
        StatusCode::BAD_REQUEST
    );
    request["filters"] = json!({"document_filters": {"document_ids": [Uuid::nil()]}});
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    request["filters"] = json!({"document_filters": {"project_ids": [Uuid::now_v7()]}});
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    Ok(())
}
