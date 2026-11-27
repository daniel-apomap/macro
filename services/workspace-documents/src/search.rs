//! A coalescing, leased index job committed with each Loro change. Search
//! walks bounded pages of the caller's grant IDs and rechecks live access
//! before returning a name or excerpt. Indexing never grants access.
use crate::{api::Member, service::Workspace, store};
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use entity_access::domain::ports::EntityAccessService;
use models_search::{
    MatchType, SearchHighlight, SearchOn,
    document::{
        DocumentMetadata, DocumentSearchResponseItem, DocumentSearchResponseItemWithMetadata,
        DocumentSearchResult,
    },
    unified::{
        SearchEntityFilters, UnifiedSearchRequest, UnifiedSearchResponse, UnifiedSearchResponseItem,
    },
};
use sqlx::{PgPool, Postgres, Transaction};
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

pub async fn enqueue(tx: &mut Transaction<'_, Postgres>, id: &str, seq: i64) -> sqlx::Result<()> {
    sqlx::query!("INSERT INTO workspace_sync.search_documents(document_id,wanted) VALUES ($1,$2) ON CONFLICT(document_id) DO UPDATE SET wanted=EXCLUDED.wanted",id,seq)
        .execute(&mut **tx).await?;
    Ok(())
}
async fn index_one(app: &Workspace) -> anyhow::Result<bool> {
    let lease = Uuid::new_v4();
    let job=sqlx::query!(r#"WITH next AS (SELECT document_id FROM workspace_sync.search_documents
        WHERE indexed<wanted AND available_at<=now() ORDER BY available_at,document_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE workspace_sync.search_documents s SET lease=$1,available_at=now()+interval '30 seconds'
        FROM next WHERE s.document_id=next.document_id RETURNING s.document_id"#,lease)
        .fetch_optional(&app.pool).await?;
    let Some(job) = job else { return Ok(false) };
    let (seq, state) = store::indexing_state(&app.pool, &job.document_id).await?;
    let text = app.lexical.plaintext(state).await?;
    // Writes during conversion leave wanted ahead of indexed. Don't publish a
    // stale projection or let an expired worker complete another worker's job.
    sqlx::query!("UPDATE workspace_sync.search_documents SET body=CASE WHEN wanted=$3 THEN $4 ELSE body END,indexed=CASE WHEN wanted=$3 THEN $3 ELSE indexed END,lease=NULL,available_at=now() WHERE document_id=$1 AND lease=$2",
        job.document_id,lease,seq,text).execute(&app.pool).await?;
    Ok(true)
}
pub async fn run_indexer(app: Arc<Workspace>) {
    loop {
        match index_one(&app).await {
            Ok(true) => continue,
            Err(e) => {
                tracing::warn!(error=%e,"private document indexing failed; lease will expire")
            }
            Ok(false) => {}
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

#[derive(serde::Deserialize)]
pub struct Page {
    page_size: Option<usize>,
    cursor: Option<Uuid>,
    /// Set only on the private browse endpoint; search uses document_filters.
    project_id: Option<Uuid>,
    #[serde(default)]
    tasks: bool,
}

// Return a bounded excerpt around the actual match without splitting UTF-8.
fn highlight(text: &str, term: &str, partial: bool) -> Option<String> {
    if term.is_empty() {
        return None;
    }
    let re = regex::RegexBuilder::new(&regex::escape(term))
        .case_insensitive(partial)
        .build()
        .ok()?;
    let m = re.find(text)?;
    let start = text[..m.start()]
        .char_indices()
        .rev()
        .nth(80)
        .map_or(0, |(i, _)| i);
    let end = text[m.end()..]
        .char_indices()
        .nth(120)
        .map_or(text.len(), |(i, _)| m.end() + i);
    Some(format!(
        "{}<macro_em>{}</macro_em>{}",
        &text[start..m.start()],
        m.as_str(),
        &text[m.end()..end]
    ))
}

#[tracing::instrument(skip_all, err)]
pub async fn handle(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<Page>,
    Json(req): Json<UnifiedSearchRequest>,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    if req.query.trim().is_empty() || req.query.len() > 512 {
        return Err(StatusCode::BAD_REQUEST);
    }
    page_results(app, member, page, req).await
}

/// List visible private notes using the same cursor and grant checks as search.
/// No search index lookup of document bodies is needed when browsing by name.
pub async fn browse(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<Page>,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    let mut req = UnifiedSearchRequest {
        query: String::new(),
        match_type: MatchType::Partial,
        search_on: SearchOn::Name,
        filters: Default::default(),
        include_crm: false,
        calendar_event_scope: Default::default(),
        term_matching: Default::default(),
        collapse: None,
        time_zone: None,
    };
    if let Some(project) = page.project_id {
        req.filters
            .document_filters
            .project_ids
            .push(project.to_string());
    }
    if page.tasks {
        req.filters.document_filters.sub_types.push("task".into());
    }
    page_results(app, member, page, req).await
}

async fn page_results(
    app: Arc<Workspace>,
    member: Member,
    page: Page,
    req: UnifiedSearchRequest,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    let term = req.query.trim();
    let empty = || Json(UnifiedSearchResponse::default());
    let partial = match req.match_type {
        MatchType::Partial => true,
        MatchType::Exact => false,
        _ => return Err(StatusCode::UNPROCESSABLE_ENTITY),
    };
    if req.filters.favorites_only == Some(true)
        || !req.filters.tag_option_ids.is_empty()
        || !req.filters.property_filters.is_empty()
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let requested_types = !req.filters.document_filters.file_types.is_empty();
    let filters = SearchEntityFilters::from(req.filters);
    let docs = filters.document_filters;
    if !filters.should_include_documents
        || docs.is_email_attachment == Some(true)
        || docs.importance == Some(false)
        || (requested_types && !docs.file_types.iter().any(|ft| ft == "md"))
    {
        return Ok(empty());
    }
    if !docs.notification_filters.is_empty() || docs.task_filters != Default::default() {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let size = page.page_size.unwrap_or(30).clamp(1, 100);
    let after = page.cursor.unwrap_or(Uuid::nil());
    let ids = entity_access::outbound::get_user_source_ids(&app.pool, Some(&member.user))
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .0;
    let candidates = granted_page(
        &app.pool,
        &ids,
        entity_access::domain::models::EntityType::Document,
        after,
    )
    .await?;
    let window: Vec<String> = candidates
        .iter()
        .take(WINDOW)
        .map(ToString::to_string)
        .collect();
    let check_name = matches!(req.search_on, SearchOn::Name | SearchOn::NameContent);
    let check_body = matches!(req.search_on, SearchOn::Content | SearchOn::NameContent);
    let rows=sqlx::query!(r#"SELECT s.document_id,d.name,d.owner,d."projectId" AS project,
        d."createdAt"::timestamptz AS created,d."updatedAt"::timestamptz AS updated,
        subtype.sub_type AS "subtype?:document_sub_type::DocumentSubType",
        CASE WHEN $4 AND s.indexed=s.wanted THEN
          substr(s.body,greatest(1,strpos(CASE WHEN $5 THEN lower(s.body) ELSE s.body END,$2)-100),850)
        END AS excerpt
        FROM unnest($1::text[]) candidate(id) JOIN workspace_sync.search_documents s ON s.document_id=candidate.id
        JOIN "Document" d ON d.id=candidate.id
        LEFT JOIN document_sub_type subtype ON subtype.document_id=d.id WHERE d."deletedAt" IS NULL
        AND (($3 AND strpos(CASE WHEN $5 THEN lower(d.name) ELSE d.name END,$2)>0)
          OR ($4 AND s.indexed=s.wanted AND strpos(CASE WHEN $5 THEN lower(s.body) ELSE s.body END,$2)>0))
        ORDER BY s.document_id"#,&window,if partial{term.to_lowercase()}else{term.to_owned()},check_name,check_body,partial)
        .fetch_all(&app.pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
    let mut response = UnifiedSearchResponse::default();
    // The search table is a projection. Fetch live receipts once for the
    // bounded page rather than making one authorization query per match.
    let matches: Vec<String> = rows.iter().map(|row| row.document_id.clone()).collect();
    let mut receipts = app
        .access
        .generate_document_view_access_receipts(&member.user, &matches)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    for row in rows {
        if !docs.sub_types.is_empty()
            && !row
                .subtype
                .is_some_and(|s| docs.sub_types.contains(&s.to_string()))
        {
            continue;
        }
        if (!docs.document_ids.is_empty() && !docs.document_ids.contains(&row.document_id))
            || (!docs.owners.is_empty() && !docs.owners.contains(&row.owner))
            || (!docs.project_ids.is_empty()
                && !row
                    .project
                    .as_ref()
                    .is_some_and(|id| docs.project_ids.contains(id)))
        {
            continue;
        }
        let id = row
            .document_id
            .parse()
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        if !receipts.contains_key(&row.document_id) {
            continue;
        }
        let name = if check_name {
            highlight(&row.name, term, partial)
        } else {
            None
        };
        let content = row
            .excerpt
            .as_deref()
            .and_then(|s| highlight(s, term, partial))
            .into_iter()
            .collect();
        let metadata = row
            .created
            .zip(row.updated)
            .map(|(created_at, updated_at)| DocumentMetadata {
                created_at,
                updated_at,
                viewed_at: None,
                project_id: row.project,
                deleted_at: None,
            });
        response.results.push(UnifiedSearchResponseItem::Document(
            DocumentSearchResponseItemWithMetadata {
                metadata,
                properties: None,
                extra: DocumentSearchResponseItem {
                    id,
                    name: row.name.clone(),
                    owner_id: row.owner,
                    document_id: id,
                    document_name: row.name,
                    file_type: Some("md".into()),
                    sub_type: row.subtype,
                    document_search_results: vec![DocumentSearchResult {
                        node_id: None,
                        highlight: SearchHighlight {
                            name,
                            content,
                            ..Default::default()
                        },
                        raw_content: None,
                        score: None,
                    }],
                },
            },
        ));
        if response.results.len() == size {
            response.next_cursor = Some(id.to_string());
            break;
        }
    }
    if response.next_cursor.is_none() && candidates.len() > WINDOW {
        response.next_cursor = window.last().cloned();
    }
    // Only the task board requests properties. Resolve one page in bulk and
    // pass the live receipts for exactly the rows returned, never arbitrary IDs.
    if docs.sub_types.as_slice() == ["task"] && !response.results.is_empty() {
        use properties::{PropertiesService, PropertyTargetKey};
        let access = response
            .results
            .iter()
            .filter_map(|item| match item {
                UnifiedSearchResponseItem::Document(doc) => {
                    receipts.remove(&doc.extra.id.to_string())
                }
                _ => None,
            })
            .collect::<Vec<_>>();
        let mut statuses = app
            .properties
            .get_bulk_entity_properties(
                &access,
                vec![system_properties::SystemPropertyKey::STATUS_UUID],
            )
            .await
            .map_err(|err| {
                tracing::error!(error=%err,"task board lookup failed");
                StatusCode::SERVICE_UNAVAILABLE
            })?;
        for item in &mut response.results {
            if let UnifiedSearchResponseItem::Document(doc) = item {
                doc.properties = statuses
                    .remove(&PropertyTargetKey {
                        entity_id: doc.extra.id.to_string(),
                        entity_type: entity_access::domain::models::EntityType::Document,
                    })
                    .map(|props| props.into_iter().map(Into::into).collect());
            }
        }
    }
    Ok(Json(response))
}

pub(crate) const WINDOW: usize = 256;
pub(crate) async fn granted_page(
    pool: &PgPool,
    sources: &[String],
    kind: entity_access::domain::models::EntityType,
    after: Uuid,
) -> Result<Vec<Uuid>, StatusCode> {
    sqlx::query_scalar!(
        r#"SELECT DISTINCT candidates.entity_id FROM unnest($1::text[]) source(id)
        CROSS JOIN LATERAL (SELECT DISTINCT ea.entity_id FROM entity_access ea
        WHERE ea.source_id=source.id AND ea.entity_type=$3 AND ea.entity_id>$2
        ORDER BY ea.entity_id LIMIT $4) candidates ORDER BY candidates.entity_id LIMIT $4"#,
        sources,
        after,
        kind.as_ref(),
        (WINDOW + 1) as i64
    )
    .fetch_all(pool)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}
