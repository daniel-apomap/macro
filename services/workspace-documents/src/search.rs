//! Private search walks bounded grant and membership windows. Only documents
//! need an index; a leased job coalesces their Loro edits. Indexing never grants
//! access.
mod conversations;
#[cfg(test)]
mod test;

use crate::{
    api::Member,
    service::{User, Workspace},
    store,
};
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use conversations::MessageCursor;
use entity_access::{
    domain::{
        models::EntityType,
        ports::{AccessRepository, EntityAccessService},
    },
    outbound::PgAccessRepository,
};
use models_search::{
    MatchType, SearchHighlight, SearchOn,
    document::{
        DocumentMetadata, DocumentSearchResponseItem, DocumentSearchResponseItemWithMetadata,
        DocumentSearchResult,
    },
    project::ProjectSearchResult,
    unified::{
        SearchEntityFilters, UnifiedSearchIndex, UnifiedSearchRequest, UnifiedSearchResponse,
        UnifiedSearchResponseItem, entity_filters_from_include,
    },
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};
use std::{collections::HashSet, sync::Arc, time::Duration};
use uuid::Uuid;

pub async fn enqueue(tx: &mut Transaction<'_, Postgres>, id: &str, seq: i64) -> sqlx::Result<()> {
    sqlx::query!("INSERT INTO workspace_sync.search_documents(document_id,wanted) VALUES ($1,$2) ON CONFLICT(document_id) DO UPDATE SET wanted=EXCLUDED.wanted",id,seq)
        .execute(&mut **tx).await?;
    Ok(())
}
pub(crate) async fn index_one(app: &Workspace) -> anyhow::Result<bool> {
    let lease = Uuid::new_v4();
    let job=sqlx::query!(r#"WITH next AS (SELECT document_id FROM workspace_sync.search_documents
        WHERE indexed<wanted AND available_at<=now() ORDER BY available_at,document_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE workspace_sync.search_documents s SET lease=$1,available_at=now()+interval '30 seconds'
        FROM next WHERE s.document_id=next.document_id RETURNING s.document_id"#,lease)
        .fetch_optional(&app.pool).await?;
    let Some(job) = job else { return Ok(false) };
    let (seq, content) = store::indexing_state(&app.pool, &job.document_id).await?;
    let text = match content {
        store::SearchContent::Markdown(state) => app.lexical.plaintext(state).await?,
        store::SearchContent::Native(text) => text,
    };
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

#[derive(Deserialize)]
pub(crate) struct BrowsePage {
    page_size: Option<usize>,
    cursor: Option<Uuid>,
    project_id: Option<Uuid>,
    #[serde(default)]
    tasks: bool,
}

#[derive(Deserialize)]
pub(crate) struct SearchPage {
    page_size: Option<usize>,
    cursor: Option<String>,
}

/// A position for each source. `None` means the source is finished, not that
/// its next page should start over. The wire cursor holds no names or text.
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SearchCursor {
    documents: Option<Uuid>,
    projects: Option<Uuid>,
    channels: Option<Uuid>,
    messages: Option<MessageCursor>,
}

impl Default for SearchCursor {
    fn default() -> Self {
        Self {
            documents: Some(Uuid::nil()),
            projects: Some(Uuid::nil()),
            channels: Some(Uuid::nil()),
            messages: Some(MessageCursor::default()),
        }
    }
}

impl SearchCursor {
    fn decode(cursor: Option<&str>) -> Result<Self, StatusCode> {
        let Some(cursor) = cursor else {
            return Ok(Self::default());
        };
        if let Ok(document) = Uuid::parse_str(cursor) {
            // Older private search cursors only track documents.
            return Ok(Self {
                documents: Some(document),
                ..Self::default()
            });
        }
        if cursor.len() > 512 {
            return Err(StatusCode::BAD_REQUEST);
        }
        let bytes = URL_SAFE_NO_PAD
            .decode(cursor)
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_REQUEST)
    }

    fn open_sources(&self) -> usize {
        [
            self.documents.is_some(),
            self.projects.is_some(),
            self.channels.is_some(),
            self.messages.is_some(),
        ]
        .into_iter()
        .filter(|open| *open)
        .count()
    }

    fn encode(&self) -> Result<Option<String>, StatusCode> {
        if self.open_sources() == 0 {
            return Ok(None);
        }
        let bytes = serde_json::to_vec(self).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        Ok(Some(URL_SAFE_NO_PAD.encode(bytes)))
    }
}

struct SearchText {
    needle: String,
    partial: bool,
    name: bool,
    content: bool,
    pattern: Option<regex::Regex>,
}

impl SearchText {
    fn new(query: &str, match_type: MatchType, search_on: SearchOn) -> Result<Self, StatusCode> {
        let partial = match match_type {
            MatchType::Partial => true,
            MatchType::Exact => false,
            _ => return Err(StatusCode::UNPROCESSABLE_ENTITY),
        };
        let term = query.trim();
        let pattern = if term.is_empty() {
            None
        } else {
            Some(
                regex::RegexBuilder::new(&regex::escape(term))
                    .case_insensitive(partial)
                    .build()
                    .map_err(|_| StatusCode::BAD_REQUEST)?,
            )
        };
        let needle = if partial {
            term.to_lowercase()
        } else {
            term.to_owned()
        };
        Ok(Self {
            needle,
            partial,
            name: matches!(search_on, SearchOn::Name | SearchOn::NameContent),
            content: matches!(search_on, SearchOn::Content | SearchOn::NameContent),
            pattern,
        })
    }

    // Return a bounded excerpt around the actual match without splitting UTF-8.
    fn highlight(&self, text: &str) -> Option<String> {
        let m = self.pattern.as_ref()?.find(text)?;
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
}

#[tracing::instrument(skip_all, fields(term_bytes = req.query.len() as i64), err)]
pub(crate) async fn handle(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<SearchPage>,
    Json(req): Json<UnifiedSearchRequest>,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    if req.query.trim().is_empty() || req.query.len() > 512 {
        return Err(StatusCode::BAD_REQUEST);
    }
    app.search(&member.user, page, req).await.map(Json)
}

/// List visible private notes using search's document windows and grant checks.
/// No search index lookup of document bodies is needed when browsing by name.
#[tracing::instrument(skip_all, err)]
pub(crate) async fn browse(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<BrowsePage>,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    let mut filters = SearchEntityFilters::from(entity_filters_from_include(
        vec![UnifiedSearchIndex::Documents],
        Default::default(),
    ));
    if let Some(project) = page.project_id {
        filters
            .document_filters
            .project_ids
            .push(project.to_string());
    }
    if page.tasks {
        filters.document_filters.sub_types.push("task".into());
    }
    let text = SearchText::new("", MatchType::Partial, SearchOn::Name)?;
    let batch = app
        .search_documents(
            &member.user,
            &text,
            &filters,
            page.cursor.unwrap_or_default(),
        )
        .await?;
    let mut window = SearchWindow {
        documents: Some(batch),
        ..Default::default()
    };
    app.apply_live_search_access(&member.user, &mut window)
        .await?;
    let mut results = Vec::new();
    let mut cursor = None;
    if let Some(batch) = window.documents {
        batch.append_to(&mut results, &mut cursor, page_size(page.page_size));
    }
    if page.tasks {
        app.attach_task_statuses(&member.user, &mut results).await?;
    }
    Ok(Json(UnifiedSearchResponse {
        results,
        next_cursor: cursor.map(|id| id.to_string()),
        ..Default::default()
    }))
}

fn page_size(requested: Option<usize>) -> usize {
    requested.unwrap_or(30).clamp(1, 100)
}

struct SearchBatch<K> {
    hits: Vec<(K, UnifiedSearchResponseItem)>,
    scanned_through: Option<K>,
}

#[derive(Default)]
struct SearchWindow {
    documents: Option<SearchBatch<Uuid>>,
    projects: Option<SearchBatch<Uuid>>,
    channels: Option<SearchBatch<Uuid>>,
    messages: Option<SearchBatch<MessageCursor>>,
}

impl SearchWindow {
    fn entity_ids<K>(batch: &Option<SearchBatch<K>>) -> Vec<Uuid> {
        batch
            .iter()
            .flat_map(|batch| batch.hits.iter().map(|(_, hit)| hit.entity_id()))
            .collect()
    }

    fn retain(&mut self, keep: impl Fn(&UnifiedSearchResponseItem) -> bool) {
        for batch in [&mut self.documents, &mut self.projects, &mut self.channels]
            .into_iter()
            .flatten()
        {
            batch.hits.retain(|(_, hit)| keep(hit));
        }
        if let Some(batch) = &mut self.messages {
            batch.hits.retain(|(_, hit)| keep(hit));
        }
    }
}

impl<K> SearchBatch<K> {
    fn append_to(
        self,
        items: &mut Vec<UnifiedSearchResponseItem>,
        cursor: &mut Option<K>,
        size: usize,
    ) {
        let mut hits = self.hits.into_iter();
        let mut last = None;
        for (key, hit) in hits.by_ref().take(size) {
            items.push(hit);
            last = Some(key);
        }
        // A sparse window advances even with no matches. A full page stops
        // before undisplayed hits and a source with no room does not advance.
        *cursor = if hits.next().is_some() {
            last.or_else(|| cursor.take())
        } else {
            self.scanned_through
        };
    }
}

/// Split the remaining response budget between the sources yet to run. A
/// source with no matches leaves room for the others. Never spin through more
/// windows to try to fill a short page.
fn source_limit(size: usize, emitted: usize, sources: &mut usize) -> usize {
    let limit = (size - emitted).div_ceil(*sources);
    *sources -= 1;
    limit
}

impl Workspace {
    #[tracing::instrument(skip_all, fields(search_on = %req.search_on), err)]
    async fn search(
        &self,
        user: &User,
        page: SearchPage,
        req: UnifiedSearchRequest,
    ) -> Result<UnifiedSearchResponse, StatusCode> {
        let text = SearchText::new(&req.query, req.match_type, req.search_on)?;
        let mut cursor = SearchCursor::decode(page.cursor.as_deref())?;
        if req.filters.favorites_only == Some(true)
            || !req.filters.tag_option_ids.is_empty()
            || !req.filters.property_filters.is_empty()
        {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }
        let requested_file_types = !req.filters.document_filters.file_types.is_empty();
        let filters = SearchEntityFilters::from(req.filters);
        let docs = &filters.document_filters;
        let projects = &filters.project_filters;
        let channels = &filters.channel_filters;

        if !filters.should_include_documents
            || docs.is_email_attachment == Some(true)
            || docs.importance == Some(false)
            || (requested_file_types && !docs.file_types.iter().any(|ft| ft == "md"))
        {
            cursor.documents = None;
        } else if !docs.notification_filters.is_empty() || docs.task_filters != Default::default() {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }

        if !filters.should_include_projects || !text.name || projects.importance == Some(false) {
            cursor.projects = None;
        } else if !projects.notification_filters.is_empty() {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }

        if !filters.should_include_channels
            || channels.importance == Some(false)
            || channels.is_participant == Some(false)
        {
            cursor.channels = None;
            cursor.messages = None;
        } else if !channels.notification_filters.is_empty()
            || !channels.mentions.is_empty()
            || channels.org_id.is_some()
            || channels.team_id.is_some()
        {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }
        if !text.name || !channels.thread_ids.is_empty() || !channels.sender_ids.is_empty() {
            cursor.channels = None;
        }
        if !text.content {
            cursor.messages = None;
        }

        // Read one bounded window per included source. Recheck access for the
        // complete window before consuming the result budget or cursor.
        let mut window = SearchWindow::default();
        if let Some(after) = cursor.documents {
            window.documents = Some(self.search_documents(user, &text, &filters, after).await?);
        }
        if let Some(after) = cursor.projects {
            window.projects = Some(self.search_projects(user, &text, &filters, after).await?);
        }
        if let Some(after) = cursor.channels {
            window.channels =
                Some(conversations::names(&self.pool, user, &text, &filters, after).await?);
        }
        if let Some(after) = cursor.messages {
            window.messages =
                Some(conversations::messages(&self.pool, user, &text, &filters, after).await?);
        }
        self.apply_live_search_access(user, &mut window).await?;

        let mut sources = cursor.open_sources();
        let size = page_size(page.page_size);
        let mut response = UnifiedSearchResponse::default();
        for (batch, position) in [
            (window.documents, &mut cursor.documents),
            (window.projects, &mut cursor.projects),
            (window.channels, &mut cursor.channels),
        ] {
            if let Some(batch) = batch {
                let limit = source_limit(size, response.results.len(), &mut sources);
                batch.append_to(&mut response.results, position, limit);
            }
        }
        if let Some(batch) = window.messages {
            let limit = size - response.results.len();
            batch.append_to(&mut response.results, &mut cursor.messages, limit);
        }
        if docs.sub_types.as_slice() == ["task"] {
            self.attach_task_statuses(user, &mut response.results)
                .await?;
        }
        response.next_cursor = cursor.encode()?;
        Ok(response)
    }

    #[tracing::instrument(skip_all, err)]
    async fn search_documents(
        &self,
        user: &User,
        text: &SearchText,
        filters: &SearchEntityFilters,
        after: Uuid,
    ) -> Result<SearchBatch<Uuid>, StatusCode> {
        let docs = &filters.document_filters;
        let sources = entity_access::outbound::get_user_source_ids(&self.pool, Some(user))
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        let candidates = granted_page(&self.pool, &sources.0, EntityType::Document, after).await?;
        let window: Vec<String> = candidates
            .iter()
            .take(WINDOW)
            .map(ToString::to_string)
            .collect();
        let rows=sqlx::query!(r#"SELECT s.document_id,d.name,d.owner,d."projectId" AS project,
        d."createdAt"::timestamptz AS created,d."updatedAt"::timestamptz AS updated,
        subtype.sub_type AS "subtype?:document_sub_type::DocumentSubType",
        CASE WHEN $4 AND s.indexed=s.wanted THEN
          substr(s.body,greatest(1,strpos(CASE WHEN $5 THEN lower(s.body) ELSE s.body END,$2)-100),850)
        END AS excerpt
        FROM unnest($1::text[]) candidate(id) JOIN workspace_sync.search_documents s ON s.document_id=candidate.id
        JOIN "Document" d ON d.id=candidate.id
        LEFT JOIN document_sub_type subtype ON subtype.document_id=d.id
        WHERE d."deletedAt" IS NULL AND d."fileType" = 'md'
        AND (($3 AND strpos(CASE WHEN $5 THEN lower(d.name) ELSE d.name END,$2)>0)
          OR ($4 AND s.indexed=s.wanted AND strpos(CASE WHEN $5 THEN lower(s.body) ELSE s.body END,$2)>0))
        ORDER BY s.document_id"#,&window,&text.needle,text.name,text.content,text.partial)
        .fetch_all(&self.pool).await.map_err(|_|StatusCode::SERVICE_UNAVAILABLE)?;
        let hits = rows
            .into_iter()
            .filter_map(|row| {
                if (!docs.document_ids.is_empty() && !docs.document_ids.contains(&row.document_id))
                    || (!docs.owners.is_empty() && !docs.owners.contains(&row.owner))
                    || (!docs.project_ids.is_empty()
                        && !row
                            .project
                            .as_ref()
                            .is_some_and(|id| docs.project_ids.contains(id)))
                    || (!docs.sub_types.is_empty()
                        && !row
                            .subtype
                            .is_some_and(|sub| docs.sub_types.contains(&sub.to_string())))
                {
                    return None;
                }
                let id = row.document_id.parse().ok()?;
                let name = text.name.then(|| text.highlight(&row.name)).flatten();
                let content = row.excerpt.as_deref().and_then(|s| text.highlight(s));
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
                let item = DocumentSearchResponseItemWithMetadata {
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
                                content: content.into_iter().collect(),
                                ..Default::default()
                            },
                            raw_content: None,
                            score: None,
                        }],
                    },
                };
                Some((id, UnifiedSearchResponseItem::Document(item)))
            })
            .collect();
        let scanned_through = (candidates.len() > WINDOW).then(|| candidates[WINDOW - 1]);
        Ok(SearchBatch {
            hits,
            scanned_through,
        })
    }

    #[tracing::instrument(skip_all, err)]
    async fn search_projects(
        &self,
        user: &User,
        text: &SearchText,
        filters: &SearchEntityFilters,
        after: Uuid,
    ) -> Result<SearchBatch<Uuid>, StatusCode> {
        // Reuse the folder listing's live, uploaded, granted project read.
        let folders = self.folder_page(user, after, false).await?;
        let project_filters = &filters.project_filters;
        let hits = folders
            .results
            .into_iter()
            .filter_map(|item| {
                let UnifiedSearchResponseItem::Project(mut project) = item else {
                    return None;
                };
                let id = project.extra.id;
                if !project_filters.owners.is_empty()
                    && !project_filters.owners.contains(&project.extra.owner_id)
                {
                    return None;
                }
                if !project_filters.project_ids.is_empty() {
                    let ids = &project_filters.project_ids;
                    let include_root =
                        project_filters.include_root && ids.contains(&id.to_string());
                    let include_child = project
                        .metadata
                        .as_ref()
                        .and_then(|meta| meta.parent_project_id.as_ref())
                        .is_some_and(|parent| ids.contains(parent));
                    if !include_root && !include_child {
                        return None;
                    }
                }
                let name = text.highlight(&project.extra.name)?;
                project.extra.project_search_results = vec![ProjectSearchResult {
                    highlight: SearchHighlight {
                        name: Some(name),
                        ..Default::default()
                    },
                    score: None,
                }];
                Some((id, UnifiedSearchResponseItem::Project(project)))
            })
            .collect();
        let scanned_through = folders.next_cursor.and_then(|cursor| cursor.parse().ok());
        Ok(SearchBatch {
            hits,
            scanned_through,
        })
    }

    #[tracing::instrument(skip_all, err)]
    async fn attach_task_statuses(
        &self,
        user: &User,
        items: &mut Vec<UnifiedSearchResponseItem>,
    ) -> Result<(), StatusCode> {
        use properties::{PropertiesService, PropertyTargetKey};
        let document_ids: Vec<_> = items
            .iter()
            .filter_map(|item| match item {
                UnifiedSearchResponseItem::Document(doc) => Some(doc.extra.id.to_string()),
                _ => None,
            })
            .collect();
        if document_ids.is_empty() {
            return Ok(());
        }
        let receipts = self
            .access
            .generate_document_view_access_receipts(user, &document_ids)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        items.retain(|item| match item {
            UnifiedSearchResponseItem::Document(doc) => {
                receipts.contains_key(&doc.extra.id.to_string())
            }
            _ => true,
        });
        if receipts.is_empty() {
            return Ok(());
        }
        let access: Vec<_> = receipts.into_values().collect();
        let mut statuses = self
            .properties
            .get_bulk_entity_properties(
                &access,
                vec![system_properties::SystemPropertyKey::STATUS_UUID],
            )
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        for item in items {
            if let UnifiedSearchResponseItem::Document(doc) = item {
                doc.properties = statuses
                    .remove(&PropertyTargetKey {
                        entity_id: doc.extra.id.to_string(),
                        entity_type: EntityType::Document,
                    })
                    .map(|props| props.into_iter().map(Into::into).collect());
            }
        }
        Ok(())
    }

    #[tracing::instrument(skip_all, err)]
    async fn apply_live_search_access(
        &self,
        user: &User,
        window: &mut SearchWindow,
    ) -> Result<(), StatusCode> {
        let documents = SearchWindow::entity_ids(&window.documents);
        let projects = SearchWindow::entity_ids(&window.projects);
        let mut channels = SearchWindow::entity_ids(&window.channels);
        channels.extend(SearchWindow::entity_ids(&window.messages));
        channels.sort_unstable();
        channels.dedup();
        let messages: Vec<_> = window
            .messages
            .iter()
            .flat_map(|batch| &batch.hits)
            .filter_map(|(_, hit)| match hit {
                UnifiedSearchResponseItem::ChannelMessage(hit) => Some(hit.message_id),
                _ => None,
            })
            .collect();

        // Candidate lookup can use cached team/channel source IDs. Require
        // current grants and participation before returning any hit.
        let (live, members) = tokio::try_join!(
            live_search_hits(&self.pool, user.as_ref(), &documents, &projects, &messages,),
            async {
                if channels.is_empty() {
                    return Ok(Vec::new());
                }
                PgAccessRepository::new(self.pool.clone())
                    .check_user_channel_membership(Some(user), &channels)
                    .await
                    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
            },
        )?;
        window.retain(|item| match item {
            UnifiedSearchResponseItem::Document(doc) => {
                live.contains(&(EntityType::Document, doc.extra.id))
            }
            UnifiedSearchResponseItem::Project(project) => {
                live.contains(&(EntityType::Project, project.extra.id))
            }
            UnifiedSearchResponseItem::Channel(channel) => members.contains(&channel.channel_id),
            UnifiedSearchResponseItem::ChannelMessage(message) => {
                members.contains(&message.channel_id)
                    && live.contains(&(EntityType::ChannelMessage, message.message_id))
            }
            _ => false,
        });
        Ok(())
    }
}

#[tracing::instrument(skip_all, err)]
async fn live_search_hits(
    pool: &PgPool,
    user: &str,
    documents: &[Uuid],
    projects: &[Uuid],
    messages: &[Uuid],
) -> Result<HashSet<(EntityType, Uuid)>, StatusCode> {
    if documents.is_empty() && projects.is_empty() && messages.is_empty() {
        return Ok(HashSet::new());
    }
    sqlx::query_file!(
        "src/search/live_hits.sql",
        documents,
        projects,
        user,
        messages,
    )
    .fetch_all(pool)
    .await
    .map(|rows| {
        rows.into_iter()
            .filter_map(|row| Some((row.kind.parse().ok()?, row.id)))
            .collect()
    })
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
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
