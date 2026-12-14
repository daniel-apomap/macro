use super::*;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use axum::response::Response;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use search_types::unified::{UnifiedSearchResponse, UnifiedSearchResponseItem};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt as _;

const VIEWER: &str = "macro|viewer@example.com";
const OWNER: &str = "macro|owner@example.com";
const OUTSIDER: &str = "macro|outsider@example.com";

async fn post(
    ctx: &SearchHandlerState<TestSearchAdapters>,
    uri: &str,
    request: &Value,
    user: Option<&str>,
) -> anyhow::Result<Response> {
    let mut http = Request::post(uri).header("content-type", "application/json");
    if let Some(user) = user {
        http = http
            .header(
                macro_auth::constant::INTERNAL_API_KEY_HEADER,
                "test-internal-key",
            )
            .header(macro_auth::constant::INTERNAL_MACRO_USER_ID_HEADER, user);
    }
    Ok(crate::api::router()
        .with_state(ctx.clone())
        .oneshot(http.body(Body::from(serde_json::to_vec(request)?))?)
        .await?)
}

async fn page(
    ctx: &SearchHandlerState<TestSearchAdapters>,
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
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "private_drive_search_text")
    )
)]
async fn private_upload_hits_require_a_live_grant_session_and_revision(
    pool: PgPool,
) -> anyhow::Result<()> {
    use axum::http::HeaderMap;
    use macro_authorization_core::models::CredentialOrigin;

    async fn search(
        ctx: &SearchHandlerState<TestSearchAdapters>,
        viewer: &str,
        headers: &HeaderMap,
        query: &str,
    ) -> anyhow::Result<UnifiedSearchResponse> {
        let mut user = caller(CredentialOrigin::Session);
        user.macro_user_id = macro_user_id::user_id::MacroUserIdStr::try_from(viewer.to_owned())?;
        user.user_context.user_id = viewer.to_owned();
        let req = serde_json::from_value(json!({
            "query": query, "search_on": "name_content", "match_type": "partial",
            "filters": { "document_filters": { "is_email_attachment": false } }
        }))?;
        Ok(super::super::postgres::search_unified(ctx, &user, no_paging(), req, headers).await?)
    }

    let mut ctx = unreachable_state(one_at_a_time());
    ctx.primary_db = pool.clone();
    ctx.opensearch_client = None;
    let headers = HeaderMap::new();
    let term = "fixturetoken";
    assert!(
        search(&ctx, OWNER, &headers, term)
            .await?
            .results
            .is_empty()
    );
    ctx.private_drive_search_store = Some(crate::PrivateDriveSearchStore {
        origin: "https://objects.example.test".into(),
        bucket: "fixture".into(),
    });
    let hits = search(&ctx, OWNER, &headers, term).await?;
    assert_eq!(
        names(&hits),
        ["Fixture PDF", "Fixture DOCX", "Fixture PPTX"]
    );
    for hit in hits.results {
        let UnifiedSearchResponseItem::Document(doc) = hit else {
            panic!("expected a document");
        };
        let result = &doc.extra.document_search_results[0];
        assert!(result.raw_content.is_none());
        assert!(result.highlight.content[0].contains(term));
    }
    let mut program = HeaderMap::new();
    program.insert("x-macro-code-execution", "1".parse()?);
    assert!(
        search(&ctx, OWNER, &program, term)
            .await?
            .results
            .is_empty()
    );
    assert!(
        search(&ctx, VIEWER, &headers, term)
            .await?
            .results
            .is_empty()
    );

    let pdf = "f1000000-0000-0000-0000-000000000001";
    sqlx::query!(
        "INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
         VALUES ($1, 'document', $2, 'user', 'view')",
        uuid::Uuid::parse_str(pdf)?,
        VIEWER,
    )
    .execute(&pool)
    .await?;
    assert_eq!(
        names(&search(&ctx, VIEWER, &headers, term).await?),
        ["Fixture PDF"]
    );
    sqlx::query!("DELETE FROM entity_access WHERE source_id = $1", VIEWER)
        .execute(&pool)
        .await?;
    assert!(
        search(&ctx, VIEWER, &headers, term)
            .await?
            .results
            .is_empty()
    );

    sqlx::query!(
        r#"INSERT INTO "DocumentInstance" ("documentId", sha) VALUES ($1, 'replacement')"#,
        pdf,
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        "UPDATE private_drive_file_versions SET preview_version = 'new' WHERE file_type = 'docx'"
    )
    .execute(&pool)
    .await?;
    assert_eq!(
        names(&search(&ctx, OWNER, &headers, term).await?),
        ["Fixture PPTX"]
    );
    // Neither stale body can exclude its otherwise matching title.
    let titles = search(&ctx, OWNER, &headers, "fixture -fixturetoken").await?;
    assert_eq!(names(&titles), ["Fixture PDF", "Fixture DOCX"]);
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../../../../fixtures", scripts("document_titles"))
)]
async fn title_search_uses_live_grants_on_both_routes(pool: PgPool) -> anyhow::Result<()> {
    // Only the primary is reachable. None of these documents has a private
    // room or body projection. They must still match by title.
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.primary_db = pool.clone();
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
    ctx.primary_db = pool.clone();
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
    ctx.primary_db = pool;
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

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../fixtures",
        scripts("document_titles", "mail_search")
    )
)]
async fn mail_rechecks_link_authority_and_omits_sign_in_codes(pool: PgPool) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.primary_db = pool.clone();
    ctx.opensearch_client = None;
    let request = json!({
        "query": "type:email invoice",
        "match_type": "partial",
        "search_on": "name_content",
        "filters": { "email_filters": { "importance": true } }
    });
    assert!(
        page(&ctx, "/", &request, OUTSIDER)
            .await?
            .results
            .is_empty()
    );
    let first = page(&ctx, "/?page_size=1", &request, VIEWER).await?;
    let UnifiedSearchResponseItem::Email(hit) = &first.results[0] else {
        panic!("expected email");
    };
    assert_eq!(hit.extra.user_id, OWNER);
    assert_eq!(hit.extra.subject.as_deref(), Some("Invoice total"));
    let next = format!("/?cursor={}", first.next_cursor.expect("older mail"));
    let second = page(&ctx, &next, &request, VIEWER).await?;
    assert_eq!(second.results.len(), 1);
    let UnifiedSearchResponseItem::Email(hit) = &second.results[0] else {
        panic!("expected email");
    };
    assert!(
        hit.snippet
            .as_deref()
            .is_some_and(|s| s.contains("invoice"))
    );
    let simple = post(&ctx, "/simple", &request, Some(VIEWER)).await?;
    let body = to_bytes(simple.into_body(), 64 * 1024).await?;
    assert_eq!(
        serde_json::from_slice::<SimpleSearchResponse>(&body)?
            .results
            .len(),
        2
    );
    assert!(!String::from_utf8_lossy(&body).contains("private-code"));

    // The only matching message is more than 32 replies and 16 KiB back.
    let mut scoped = request.clone();
    for (query, expected) in [
        ("type:email historic-reference", 1),
        ("type:email cc:buyer@example.test invoice", 1),
        ("type:email to:buyer@example.test invoice", 1),
        ("type:email bcc:buyer@example.test invoice", 0),
        ("type:email label:purchases invoice", 1),
        ("type:email -label:purchases invoice", 1),
        ("type:email label:other invoice", 0),
        ("type:email before:2022/01/01 invoice", 1),
        ("type:email after:2022/01/01 invoice", 0),
        ("type:email subject:receipt", 1),
        ("type:email private-code", 0),
    ] {
        scoped["query"] = json!(query);
        assert_eq!(
            page(&ctx, "/", &scoped, VIEWER).await?.results.len(),
            expected,
            "{query}"
        );
        assert!(page(&ctx, "/", &scoped, OUTSIDER).await?.results.is_empty());
    }
    scoped["query"] = request["query"].clone();
    scoped["filters"]["email_filters"]["project_ids"] =
        json!(["a1000000-0000-0000-0000-000000000001"]);
    assert_eq!(page(&ctx, "/", &scoped, VIEWER).await?.results.len(), 1);
    scoped["filters"]["email_filters"]["project_ids"] = json!([Uuid::from_u128(123)]);
    assert!(page(&ctx, "/", &scoped, VIEWER).await?.results.is_empty());

    // The agent's ContentSearch supplies an include list and an optional
    // resolved inbox, not a type: operator. NameSearch must not match bodies.
    let filters = search_types::unified::entity_filters_from_include(
        vec![search_types::unified::UnifiedSearchIndex::Emails],
        item_filters::EntityFilters {
            email_filters: item_filters::EmailFilters {
                importance: Some(true),
                link_ids: vec![hit.extra.link_id.to_string()],
                ..Default::default()
            },
            ..Default::default()
        },
    );
    let mut agent = json!({
        "query": "invoice",
        "match_type": "partial",
        "search_on": "content",
        "filters": filters,
        "term_matching": search_types::TermMatching::All
    });
    assert_eq!(page(&ctx, "/", &agent, VIEWER).await?.results.len(), 2);
    assert!(page(&ctx, "/", &agent, OUTSIDER).await?.results.is_empty());
    agent["search_on"] = json!("name");
    assert_eq!(page(&ctx, "/", &agent, VIEWER).await?.results.len(), 1);
    agent["filters"]["email_filters"]["link_ids"] = json!([Uuid::from_u128(123)]);
    assert!(page(&ctx, "/", &agent, VIEWER).await?.results.is_empty());

    sqlx::query!(
        "DELETE FROM macro_user_links WHERE primary_macro_id = $1",
        VIEWER
    )
    .execute(&pool)
    .await?;
    assert!(
        page(&ctx, &next, &request, VIEWER)
            .await?
            .results
            .is_empty()
    );
    assert_eq!(page(&ctx, "/", &request, OWNER).await?.results.len(), 2);
    // A mail-only tool call still sees old mail past an empty recent window.
    sqlx::query!(
        r#"INSERT INTO email_threads (id, link_id, updated_at, is_signal)
           SELECT gen_random_uuid(), $1, now() + n * interval '1 minute', true
           FROM generate_series(1,64) n"#,
        hit.extra.link_id
    )
    .execute(&pool)
    .await?;
    agent["filters"]["email_filters"]["link_ids"] = json!([hit.extra.link_id]);
    assert_eq!(page(&ctx, "/", &agent, OWNER).await?.results.len(), 1);
    agent["search_on"] = json!("content");
    assert_eq!(page(&ctx, "/", &agent, OWNER).await?.results.len(), 2);
    assert!(page(&ctx, "/", &agent, VIEWER).await?.results.is_empty());

    // Selective terms use the index even beyond the former four-window budget.
    sqlx::query!(
        r#"INSERT INTO email_threads (id, link_id, updated_at, is_signal)
           SELECT gen_random_uuid(), $1, now() + n * interval '1 minute', true
           FROM generate_series(65,256) n"#,
        hit.extra.link_id
    )
    .execute(&pool)
    .await?;
    assert_eq!(page(&ctx, "/", &request, OWNER).await?.results.len(), 2);
    assert_eq!(page(&ctx, "/", &agent, OWNER).await?.results.len(), 2);
    sqlx::query!(
        r#"INSERT INTO email_messages (id, thread_id, link_id, subject, mailbox_state)
           SELECT gen_random_uuid(), id, link_id, 'Invoice received', '{}'::jsonb
           FROM email_threads WHERE link_id = $1 ORDER BY updated_at DESC LIMIT 1"#,
        hit.extra.link_id
    )
    .execute(&pool)
    .await?;
    assert_eq!(page(&ctx, "/", &request, OWNER).await?.results.len(), 3);
    sqlx::query!(
        "UPDATE email_links SET deleting_at = now() WHERE macro_id = $1",
        OWNER
    )
    .execute(&pool)
    .await?;
    assert!(page(&ctx, "/", &request, OWNER).await?.results.is_empty());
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
    request["query"] = json!("type:email in:shared road");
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
    ctx.primary_db = pool.clone();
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
    ctx.primary_db = pool.clone();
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
    use properties_types::service::property_value::PropertyValue;
    use system_properties_core::model::SystemPropertyKey;

    let mut ctx = unreachable_state(one_at_a_time());
    ctx.primary_db = pool.clone();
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
    ctx.primary_db = pool.clone();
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
