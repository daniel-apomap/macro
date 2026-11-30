//! Bounded company-only search for the primary PostgreSQL backend.

use sqlx::PgPool;
use uuid::Uuid;

use crate::domain::{
    model::{CrmCompany, CrmCompanyForSoup, CrmDomain, CrmError},
    search_repo::{
        CrmCompanyPage, CrmCompanyPageError, CrmCompanyPageHit, CrmCompanyPageQuery,
        CrmCompanySearchCursor,
    },
};

use super::{escape_like, escape_regex};

const COMPANY_WINDOW: i64 = 256;
const MAX_DOMAINS: i64 = 128;
const MAX_PAGE_SIZE: u32 = 100;

#[tracing::instrument(name = "crm.pg.company_search_window", skip_all, fields(%team_id), err)]
pub(super) async fn search_company_page(
    pool: &PgPool,
    team_id: Uuid,
    viewer: &str,
    query: CrmCompanyPageQuery<'_>,
) -> Result<CrmCompanyPage, CrmCompanyPageError> {
    let limit = query.limit.min(MAX_PAGE_SIZE);
    if query.term.is_empty() || limit == 0 {
        return Ok(CrmCompanyPage::default());
    }
    let term = format!("%{}%", escape_like(query.term));
    let excluded: Vec<_> = query
        .excluded_terms
        .iter()
        .map(|term| format!("%{}%", escape_like(term)))
        .collect();
    let highlight = format!("({})", escape_regex(query.term));
    let mut ids: Vec<_> = query.company_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() > MAX_PAGE_SIZE as usize {
        return Err(CrmError::InvalidRequest("too many company IDs for search".into()).into());
    }

    let mut tx = pool
        .begin_with("BEGIN READ ONLY")
        .await
        .map_err(|e| CrmError::StorageLayerError(e.into()))?;
    sqlx::query!("SET LOCAL statement_timeout = '2s'")
        .execute(&mut *tx)
        .await
        .map_err(|e| CrmError::StorageLayerError(e.into()))?;
    let rows = sqlx::query_file!(
        "src/outbound/search_repo/company_page.sql",
        team_id,
        query.hidden,
        &ids,
        query.after.map(|after| after.last_updated_at),
        query.after.map(|after| after.last_id),
        COMPANY_WINDOW,
        MAX_DOMAINS + 1,
        term,
        &excluded,
        highlight,
        i64::from(limit) + 1,
        viewer,
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| CrmError::StorageLayerError(e.into()))?;
    tx.commit()
        .await
        .map_err(|e| CrmError::StorageLayerError(e.into()))?;

    let mut page = CrmCompanyPage::default();
    if let Some(first) = rows.first() {
        if first.domain_budget_exhausted {
            return Err(CrmCompanyPageError::TooManyDomains);
        }
        if first.more_companies {
            page.next = first.last_scanned_id.zip(first.last_scanned_at).map(
                |(last_id, last_updated_at)| CrmCompanySearchCursor {
                    last_id,
                    last_updated_at,
                },
            );
        }
    }
    for row in rows {
        let (
            Some(id),
            Some(created_at),
            Some(updated_at),
            Some(email_sync),
            Some(name_highlighted),
        ) = (
            row.company_id,
            row.company_created_at,
            row.company_updated_at,
            row.company_email_sync,
            row.name_highlighted,
        )
        else {
            continue;
        };
        if page
            .hits
            .last()
            .is_none_or(|hit| hit.company.company.id != id)
        {
            if page.hits.len() == limit as usize {
                page.next = page.hits.last().map(|hit| CrmCompanySearchCursor {
                    last_updated_at: hit.company.company.updated_at,
                    last_id: hit.company.company.id,
                });
                break;
            }
            page.hits.push(CrmCompanyPageHit {
                company: CrmCompanyForSoup {
                    company: CrmCompany {
                        id,
                        team_id,
                        email_sync,
                        hidden: query.hidden,
                        created_at,
                        updated_at,
                        domains: Vec::new(),
                    },
                    name: row.display_name,
                    description: row.description,
                    viewed_at: None,
                },
                name_highlighted,
            });
        }
        if let (Some(hit), Some(domain_id), Some(domain), Some(created_at)) = (
            page.hits.last_mut(),
            row.domain_id,
            row.domain,
            row.domain_created_at,
        ) {
            hit.company.company.domains.push(CrmDomain {
                id: domain_id,
                company_id: id,
                domain,
                created_at,
            });
        }
    }
    Ok(page)
}
