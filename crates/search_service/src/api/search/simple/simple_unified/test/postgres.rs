use super::*;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use axum::response::Response;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use models_search::unified::{UnifiedSearchResponse, UnifiedSearchResponseItem};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt as _;

mod private_drive;

const VIEWER: &str = "macro|viewer@example.com";
const OWNER: &str = "macro|owner@example.com";
const OUTSIDER: &str = "macro|outsider@example.com";
const UNAFFILIATED: &str = "macro|unaffiliated@example.com";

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
    viewer: &str,
) -> anyhow::Result<UnifiedSearchResponse> {
    let response = post(ctx, uri, request, Some(viewer)).await?;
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
    // Only the primary is reachable. None of these documents has a private
    // room or body projection. They must still match by title.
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
    let first = page(&ctx, "/?page_size=2", &request, VIEWER).await?;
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
    let next = page(&ctx, &next_uri, &request, VIEWER).await?;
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
    assert_eq!(
        names(&page(&ctx, "/", &task_only, VIEWER).await?),
        ["Roadmap task"]
    );
    let exact_wrong_case = json!({"query": "roadmap", "match_type": "exact", "search_on": "name"});
    assert!(
        page(&ctx, "/", &exact_wrong_case, VIEWER)
            .await?
            .results
            .is_empty()
    );
    let named_id = json!({"query":"road", "match_type":"partial", "search_on":"name", "filters": {
        "document_filters": {"document_ids": ["d0000000-0000-0000-0000-000000000006"]}
    }});
    assert!(page(&ctx, "/", &named_id, VIEWER).await?.results.is_empty());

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
        names(&page(&ctx, &next_uri, &request, VIEWER).await?),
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

fn home_results(page: &UnifiedSearchResponse) -> Vec<&str> {
    page.results
        .iter()
        .map(|item| match item {
            UnifiedSearchResponseItem::Document(item) => item.extra.name.as_str(),
            UnifiedSearchResponseItem::Project(item) => item.extra.name.as_str(),
            UnifiedSearchResponseItem::Chat(item) => item.extra.name.as_str(),
            UnifiedSearchResponseItem::AgentSession(item) => item.name.as_str(),
            UnifiedSearchResponseItem::Channel(item) => {
                item.highlight.name.as_deref().expect("name match")
            }
            UnifiedSearchResponseItem::ChannelMessage(item) => item.highlight.content[0].as_str(),
            _ => panic!("unexpected Home result: {item:?}"),
        })
        .collect()
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "home_search")
    )
)]
async fn home_signal_filters_and_pages_over_current_access(pool: PgPool) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;

    // Body from buildHomeSearchRequest for the Signal tab with all types
    // enabled and no explicit read/type facet. Use the same API route.
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../fixtures/home_signal_request.json"
    ))?;
    let full = page(&ctx, "/?page_size=100", &request, VIEWER).await?;
    assert_eq!(
        home_results(&full),
        [
            "Quarterly plan",
            "Roadmap folder",
            "<macro_em>Roadmap</macro_em> channel",
            "This <macro_em>roadmap</macro_em> is in a reply.",
            "Roadmap chat",
            "Roadmap task",
            "Roadmap agent",
            "Mentioned <macro_em>roadmap</macro_em>",
            "Roadmap channel",
            "Roadmap team",
            "Roadmap inherited",
            "Roadmap direct",
            "Roadmap owned",
        ]
    );
    assert!(full.next_cursor.is_none());
    let UnifiedSearchResponseItem::Document(body) = &full.results[0] else {
        panic!("expected the body-only hit first");
    };
    let highlight = &body.extra.document_search_results[0].highlight;
    assert!(highlight.name.is_none());
    assert_eq!(
        highlight.content,
        ["This <macro_em>roadmap</macro_em> lives in the body, not the title."]
    );
    let UnifiedSearchResponseItem::ChannelMessage(reply) = &full.results[3] else {
        panic!("expected a reply result");
    };
    assert_eq!(
        reply.thread_id.map(|id| id.to_string()).as_deref(),
        Some("e0000000-0000-0000-0000-000000000001")
    );

    let mut seen = request.clone();
    for source in [
        "document_filters",
        "project_filters",
        "channel_filters",
        "chat_filters",
    ] {
        seen["filters"][source]["notification_filters"]["states"] = json!(["seen"]);
    }
    assert_eq!(
        home_results(&page(&ctx, "/?page_size=100", &seen, VIEWER).await?),
        [
            "<macro_em>Roadmap</macro_em> channel",
            "This <macro_em>roadmap</macro_em> is in a reply.",
            "Roadmap task",
            "Roadmap agent",
            "Mentioned <macro_em>roadmap</macro_em>",
            "Roadmap direct",
        ]
    );
    seen["query"] = json!("type:task roadmap");
    assert_eq!(
        names(&page(&ctx, "/", &seen, VIEWER).await?),
        ["Roadmap task"]
    );
    seen["filters"]["document_filters"]["notification_filters"]["states"] = json!(["unseen"]);
    assert!(page(&ctx, "/", &seen, VIEWER).await?.results.is_empty());

    let mut owner_request = request.clone();
    owner_request["filters"]["channel_thread_filters"]["participant_ids"] = json!([OWNER]);
    assert_eq!(
        home_results(&page(&ctx, "/?page_size=100", &owner_request, OWNER).await?),
        [
            "No-participation <macro_em>roadmap</macro_em>",
            "Other-channel <macro_em>roadmap</macro_em>",
            "This <macro_em>roadmap</macro_em> is in a reply.",
            "Roadmap unshared",
            "Mentioned <macro_em>roadmap</macro_em>",
        ]
    );

    let mut owner_documents = request.clone();
    owner_documents["query"] = json!("type:doc roadmap");
    assert_eq!(
        home_results(&page(&ctx, "/?page_size=100", &owner_documents, OWNER).await?),
        ["Roadmap unshared",]
    );

    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    assert_eq!(home_results(&first), ["Quarterly plan"]);
    let uri = format!(
        "/?page_size=100&cursor={}",
        first.next_cursor.expect("has more matches")
    );
    let rest = page(&ctx, &uri, &request, VIEWER).await?;
    assert_eq!(home_results(&rest), home_results(&full)[1..]);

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
    sqlx::query!("UPDATE user_notification SET state = 'done' WHERE user_id = $1 AND event_item_type = 'chat'", VIEWER)
        .execute(&mut *tx).await?;
    tx.commit().await?;

    let remaining = ["Roadmap task", "Roadmap agent", "Roadmap owned"];
    assert_eq!(
        home_results(&page(&ctx, &uri, &request, VIEWER).await?),
        remaining
    );
    assert_eq!(
        home_results(&page(&ctx, "/?page_size=100", &request, VIEWER).await?),
        remaining
    );
    assert_eq!(
        home_results(&page(&ctx, "/", &owner_documents, OWNER).await?),
        ["Roadmap unshared"]
    );
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "home_search")
    )
)]
async fn sparse_windows_continue_without_repeating_ranked_hits(pool: PgPool) -> anyhow::Result<()> {
    // IDs without matching live entities still count against the inspection
    // budget. The next request must advance past them, even with no hit.
    sqlx::query!(
        r#"INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
           SELECT ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
                  'document', $1, 'user', 'view'
           FROM generate_series(1, 257) i"#,
        VIEWER,
    )
    .execute(&pool)
    .await?;
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool;
    ctx.opensearch_client = None;
    let request = json!({
        "query": "type:task roadmap",
        "match_type": "partial",
        "search_on": "name",
        "filters": { "document_filters": { "notification_filters": { "states": ["seen"] } } }
    });
    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    assert!(first.results.is_empty());
    let cursor = first.next_cursor.expect("the grant window has more keys");
    let next = page(
        &ctx,
        &format!("/?page_size=1&cursor={cursor}"),
        &request,
        VIEWER,
    )
    .await?;
    assert_eq!(names(&next), ["Roadmap task"]);
    assert!(next.next_cursor.is_none());
    Ok(())
}

#[tokio::test]
async fn postgres_rejects_unsupported_requests_without_reading() -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.opensearch_client = None;
    let mut request = json!({"query": "road", "match_type": "regexp", "search_on": "name_content"});
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    request["match_type"] = json!("partial");
    assert_eq!(
        post(&ctx, "/?cursor=not-a-pg-cursor", &request, Some(VIEWER))
            .await?
            .status(),
        StatusCode::BAD_REQUEST
    );
    request["query"] = json!("type:email road");
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    request["query"] = json!("type:calendar road");
    assert_eq!(
        post(&ctx, "/", &request, Some(VIEWER)).await?.status(),
        StatusCode::NOT_IMPLEMENTED
    );
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "scoped_search")
    )
)]
async fn drive_folder_search_uses_live_children_and_tags(pool: PgPool) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../fixtures/drive_folder_search_request.json"
    ))?;

    let full = page(&ctx, "/", &request, VIEWER).await?;
    assert_eq!(
        home_results(&full),
        ["Roadmap image", "Roadmap subfolder", "Folder note"]
    );
    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    let after = format!("/?cursor={}", first.next_cursor.expect("more children"));
    assert_eq!(
        home_results(&page(&ctx, &after, &request, VIEWER).await?),
        ["Roadmap subfolder", "Folder note"]
    );

    let mut filtered = request.clone();
    filtered["filters"]["document_filters"]["file_types"] = json!(["png"]);
    assert_eq!(
        home_results(&page(&ctx, "/", &filtered, VIEWER).await?),
        ["Roadmap image", "Roadmap subfolder"]
    );
    filtered["filters"]["project_filters"]["include_root"] = json!(true);
    assert_eq!(
        home_results(&page(&ctx, "/", &filtered, VIEWER).await?),
        ["Roadmap image", "Roadmap subfolder", "Roadmap folder"]
    );
    filtered["filters"]["tag_option_ids"] = json!([
        "bb000000-0000-0000-0000-000000000001",
        "bb000000-0000-0000-0000-000000000003"
    ]);
    assert_eq!(
        home_results(&page(&ctx, "/", &filtered, VIEWER).await?),
        ["Roadmap image", "Roadmap subfolder"]
    );
    filtered["filters"]["tag_filter_mode"] = json!("all");
    assert_eq!(
        names(&page(&ctx, "/", &filtered, VIEWER).await?),
        ["Roadmap image"]
    );
    filtered["filters"]["tag_option_ids"] = json!(["bb000000-0000-0000-0000-000000000002"]);
    assert!(page(&ctx, "/", &filtered, VIEWER).await?.results.is_empty());
    filtered["filters"]["tag_option_ids"] = json!(["bb000000-0000-0000-0000-000000000004"]);
    assert_eq!(
        names(&page(&ctx, "/", &filtered, VIEWER).await?),
        ["Roadmap image"]
    );
    sqlx::query!("DELETE FROM team_user WHERE user_id = $1", VIEWER)
        .execute(&pool)
        .await?;
    assert!(page(&ctx, "/", &filtered, VIEWER).await?.results.is_empty());
    assert_eq!(
        home_results(&page(&ctx, "/", &request, VIEWER).await?),
        home_results(&full)
    );

    // Revoking the inherited grants takes effect even when replaying a cursor.
    sqlx::query!(
        "DELETE FROM entity_access WHERE source_id = $1 AND granted_from_project_id IS NOT NULL",
        VIEWER
    )
    .execute(&pool)
    .await?;
    assert!(
        page(&ctx, &after, &request, VIEWER)
            .await?
            .results
            .is_empty()
    );
    assert!(page(&ctx, "/", &request, VIEWER).await?.results.is_empty());
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "native_room_search")
    )
)]
async fn native_search_requires_a_current_room_revision_and_view_grant(
    pool: PgPool,
) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;
    let mut request = json!({
        "query": "synthetic marker",
        "match_type": "partial",
        "search_on": "content",
        "filters": { "document_filters": { "file_types": ["spreadsheet", "canvas"] } }
    });
    let response = page(&ctx, "/", &request, VIEWER).await?;
    let mut both = names(&response);
    both.sort();
    assert_eq!(both, ["Canvas fixture", "Workbook fixture"]);
    assert!(
        page(&ctx, "/", &request, OUTSIDER)
            .await?
            .results
            .is_empty()
    );

    // An older room writer can advance the persisted head without enqueuing
    // native work. indexed = wanted alone must not return that old text.
    sqlx::query!(
        "UPDATE workspace_sync.rooms SET head=$2 WHERE document_id=$1",
        "d0000000-0000-0000-0000-000000000052",
        65_i64,
    )
    .execute(&pool)
    .await?;
    assert_eq!(
        names(&page(&ctx, "/", &request, VIEWER).await?),
        ["Workbook fixture"]
    );
    sqlx::query!(
        "UPDATE workspace_sync.search_documents SET wanted = 65, indexed = 65, body = 'Replacement canvas text' WHERE document_id = $1",
        "d0000000-0000-0000-0000-000000000052",
    )
    .execute(&pool)
    .await?;
    request["query"] = json!("replacement");
    assert_eq!(
        names(&page(&ctx, "/", &request, VIEWER).await?),
        ["Canvas fixture"]
    );
    sqlx::query!(
        "DELETE FROM entity_access WHERE entity_id = $1 AND entity_type = 'document' AND source_type = 'user' AND source_id = $2",
        uuid::uuid!("d0000000-0000-0000-0000-000000000052"),
        VIEWER,
    )
    .execute(&pool)
    .await?;
    assert!(page(&ctx, "/", &request, VIEWER).await?.results.is_empty());
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "scoped_search")
    )
)]
async fn my_tasks_search_reads_current_assignments_and_dates(pool: PgPool) -> anyhow::Result<()> {
    use models_properties::service::property_value::PropertyValue;
    use system_properties::SystemPropertyKey;

    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../fixtures/my_tasks_search_request.json"
    ))?;
    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    assert_eq!(names(&first), ["Roadmap shared task"]);
    let UnifiedSearchResponseItem::Document(task) = &first.results[0] else {
        panic!("expected task");
    };
    assert!(task.properties.iter().flatten().any(|property| {
        property.definition.id == SystemPropertyKey::ASSIGNEES_UUID
            && matches!(&property.value, Some(PropertyValue::EntityRef(refs)) if refs[0].entity_id == VIEWER)
    }));
    let after = format!(
        "/?cursor={}",
        first.next_cursor.expect("more assigned tasks")
    );
    assert_eq!(
        names(&page(&ctx, &after, &request, VIEWER).await?),
        ["Roadmap task"]
    );

    let mut typed = request.clone();
    typed["query"] = json!("status:in_progress assignee:me roadmap");
    assert_eq!(
        names(&page(&ctx, "/", &typed, VIEWER).await?),
        ["Roadmap shared task"]
    );
    let mut dated = request.clone();
    dated["filters"]["property_filters"]
        .as_array_mut()
        .expect("My Tasks has a property filter list")
        .push(json!({
            "property_definition_id": SystemPropertyKey::DUE_DATE_UUID,
            "entity_type": "TASK",
            "date_range": {"start": "2026-01-20T00:00:00Z", "end": "2026-01-21T00:00:00Z"}
        }));
    assert_eq!(
        names(&page(&ctx, "/", &dated, VIEWER).await?),
        ["Roadmap shared task"]
    );
    dated["filters"]["property_filters"][1] = json!({
        "property_definition_id": SystemPropertyKey::DUE_DATE_UUID,
        "entity_type": "TASK",
        "has_date": false
    });
    assert_eq!(
        names(&page(&ctx, "/", &dated, VIEWER).await?),
        ["Roadmap task"]
    );

    sqlx::query!(
        "DELETE FROM entity_properties WHERE entity_id = $1 AND property_definition_id = $2",
        "d0000000-0000-0000-0000-000000000009",
        SystemPropertyKey::ASSIGNEES_UUID
    )
    .execute(&pool)
    .await?;
    assert!(
        page(&ctx, &after, &request, VIEWER)
            .await?
            .results
            .is_empty()
    );
    assert_eq!(
        names(&page(&ctx, "/", &request, VIEWER).await?),
        ["Roadmap shared task"]
    );
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "home_search")
    )
)]
async fn workspace_channel_content_rechecks_membership_on_next_page(
    pool: PgPool,
) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.opensearch_client = None;
    let request = json!({
        "query": "type:channel from:owner@example.com roadmap",
        "match_type": "partial",
        "search_on": "name_content"
    });
    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    assert_eq!(
        home_results(&first),
        ["No-participation <macro_em>roadmap</macro_em>"]
    );
    let after = format!("/?cursor={}", first.next_cursor.expect("more messages"));
    assert_eq!(
        home_results(&page(&ctx, &after, &request, VIEWER).await?),
        [
            "This <macro_em>roadmap</macro_em> is in a reply.",
            "Mentioned <macro_em>roadmap</macro_em>"
        ]
    );
    sqlx::query!(
        "UPDATE comms_channel_participants SET left_at = now() WHERE user_id = $1",
        VIEWER
    )
    .execute(&pool)
    .await?;
    assert!(
        page(&ctx, &after, &request, VIEWER)
            .await?
            .results
            .is_empty()
    );
    assert!(page(&ctx, "/", &request, VIEWER).await?.results.is_empty());
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "crm_company_search")
    )
)]
async fn company_only_search_reads_the_current_team_and_archive_access(
    pool: PgPool,
) -> anyhow::Result<()> {
    use entity_access::domain::service::EntityAccessServiceImpl;
    use entity_access::outbound::PgAccessRepository;
    use std::sync::Arc;

    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.entity_access_service = Arc::new(EntityAccessServiceImpl::new(PgAccessRepository::new(
        pool.clone(),
    )));
    ctx.opensearch_client = None;

    // Exact company-only body used by crmCompanySearchQueryOptions.
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../fixtures/crm_company_request.json"
    ))?;
    assert_eq!(
        post(&ctx, "/", &request, None).await?.status(),
        StatusCode::UNAUTHORIZED
    );
    let full = page(&ctx, "/?page_size=50", &request, VIEWER).await?;
    assert_eq!(full.results.len(), 3);
    let ids = full
        .results
        .iter()
        .map(|item| item.entity_id().to_string())
        .collect::<Vec<_>>();
    assert_eq!(
        ids,
        [
            "aa000000-0000-0000-0000-000000000002",
            "aa000000-0000-0000-0000-000000000001",
            "aa000000-0000-0000-0000-000000000003",
        ]
    );
    assert!(full.next_cursor.is_none());
    let UnifiedSearchResponseItem::Company(company) = &full.results[0] else {
        panic!("expected a company");
    };
    assert_eq!(company.name.as_deref(), Some("North Directory"));
    assert_eq!(
        company.name_highlighted.as_deref(),
        Some("<macro_em>North</macro_em> Directory")
    );
    assert_eq!(
        company.description.as_deref(),
        Some("Primary directory entry")
    );
    assert_eq!(
        company
            .domains
            .iter()
            .map(|domain| domain.domain.as_str())
            .collect::<Vec<_>>(),
        ["directory.example.com", "alias.example.com"]
    );
    let UnifiedSearchResponseItem::Company(domain_only) = &full.results[2] else {
        panic!("expected a company found by domain");
    };
    assert_eq!(domain_only.domains[0].domain, "north.example.com");

    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    assert_eq!(first.results[0].entity_id(), full.results[0].entity_id());
    let next = format!(
        "/?page_size=50&cursor={}",
        first.next_cursor.expect("company page has more")
    );
    let rest = page(&ctx, &next, &request, VIEWER).await?;
    assert_eq!(
        rest.results
            .iter()
            .map(|item| item.entity_id().to_string())
            .collect::<Vec<_>>(),
        ids[1..]
    );
    assert!(rest.next_cursor.is_none());

    let outside = page(&ctx, "/?page_size=50", &request, OUTSIDER).await?;
    assert_eq!(outside.results.len(), 1);
    assert_eq!(
        outside.results[0].entity_id().to_string(),
        "aa000000-0000-0000-0000-000000000005"
    );
    let outside_replay = page(&ctx, &next, &request, OUTSIDER).await?;
    assert!(outside_replay.results.is_empty());
    assert!(outside_replay.next_cursor.is_none());
    assert!(
        page(&ctx, "/?page_size=50", &request, UNAFFILIATED)
            .await?
            .results
            .is_empty()
    );
    let mut scoped = request.clone();
    scoped["filters"]["crm_company_filters"]["company_ids"] = json!([ids[0]]);
    assert!(page(&ctx, "/", &scoped, OUTSIDER).await?.results.is_empty());
    scoped["filters"]["crm_company_filters"]["company_ids"] = json!(["not-a-uuid"]);
    assert_eq!(
        post(&ctx, "/", &scoped, Some(VIEWER)).await?.status(),
        StatusCode::BAD_REQUEST
    );

    let mut archived = request.clone();
    archived["filters"]["crm_company_filters"]["hidden"] = json!(true);
    assert!(page(&ctx, "/", &archived, VIEWER).await?.results.is_empty());
    let owner_archived = page(&ctx, "/", &archived, OWNER).await?;
    assert_eq!(owner_archived.results.len(), 1);
    assert_eq!(
        owner_archived.results[0].entity_id().to_string(),
        "aa000000-0000-0000-0000-000000000004"
    );

    sqlx::query!(
        "UPDATE team_user SET crm_access = false WHERE user_id = $1",
        VIEWER
    )
    .execute(&pool)
    .await?;
    for uri in ["/?page_size=50", &next] {
        let denied = page(&ctx, uri, &request, VIEWER).await?;
        assert!(denied.results.is_empty());
        assert!(denied.next_cursor.is_none());
    }
    assert_eq!(page(&ctx, "/", &request, OWNER).await?.results.len(), 3);
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "crm_company_search")
    )
)]
async fn company_search_continues_after_an_empty_window(pool: PgPool) -> anyhow::Result<()> {
    use entity_access::domain::service::EntityAccessServiceImpl;
    use entity_access::outbound::PgAccessRepository;
    use std::sync::Arc;

    sqlx::query!(
        r#"INSERT INTO crm_companies (id, team_id, custom_name, first_interaction, last_interaction)
           SELECT ('aa100000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
                  'b0000000-0000-0000-0000-000000000001', 'Different company',
                  '2026-02-01 00:00+00', '2026-02-01 00:00+00'
           FROM generate_series(1, 256) i"#
    )
    .execute(&pool)
    .await?;
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.crm_db = pool.clone();
    ctx.entity_access_service =
        Arc::new(EntityAccessServiceImpl::new(PgAccessRepository::new(pool)));
    ctx.opensearch_client = None;
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../fixtures/crm_company_request.json"
    ))?;
    let first = page(&ctx, "/?page_size=50", &request, VIEWER).await?;
    assert!(first.results.is_empty());
    let next = format!(
        "/?page_size=50&cursor={}",
        first.next_cursor.expect("scan has more company keys")
    );
    let full = page(&ctx, &next, &request, VIEWER).await?;
    assert_eq!(full.results.len(), 3);
    assert!(full.next_cursor.is_none());
    Ok(())
}
