//! Port + domain types for CRM company search (name / domain).

use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::domain::model::{CrmCompanyForSoup, CrmError};

/// A single CRM company name/domain match.
#[derive(Debug, Clone)]
pub struct CrmCompanyNameMatch {
    /// The company id.
    pub id: Uuid,
    /// The company's display name.
    pub name: String,
    /// `name` with matched spans wrapped in `<macro_em>…</macro_em>`.
    pub name_highlighted: String,
    /// The company's last-interaction time (its "updated_at"), used as the
    /// sort + keyset-pagination key.
    pub updated_at: DateTime<Utc>,
}

/// Keyset cursor for company-name search. Seeks strictly past the last
/// row of the previous page under the `(updated_at DESC, id DESC)` sort.
/// `None` = first page.
#[derive(Debug, Clone, Copy)]
pub struct CrmCompanySearchCursor {
    /// `updated_at` of the previous page's last row.
    pub last_updated_at: DateTime<Utc>,
    /// Id of the previous page's last row; tiebreaks equal timestamps.
    pub last_id: Uuid,
}

/// A bounded request for live company names and domains.
pub struct CrmCompanyPageQuery<'a> {
    /// Literal, case-insensitive name or domain text.
    pub term: &'a str,
    /// Leave out companies matching any of these terms.
    pub excluded_terms: &'a [String],
    /// If nonempty, search only these company IDs in the authorized team.
    pub company_ids: &'a [Uuid],
    /// Search the archive instead of visible companies.
    pub hidden: bool,
    /// The maximum number of hits to emit.
    pub limit: u32,
    /// The previous page's scan or result key, scoped to its authorized team.
    pub after: Option<CrmCompanySearchCursor>,
}

/// One company with its live directory metadata and search highlight.
pub struct CrmCompanyPageHit {
    /// Company and its domains, primary domain first.
    pub company: CrmCompanyForSoup,
    /// Display name with matching spans marked.
    pub name_highlighted: String,
}

/// A page of company search results. Sparse windows can emit no hits.
#[derive(Default)]
pub struct CrmCompanyPage {
    /// Matches in descending last-interaction and company-ID order.
    pub hits: Vec<CrmCompanyPageHit>,
    /// Continue scanning after this key, even when the page has no hits.
    pub next: Option<CrmCompanySearchCursor>,
}

/// A bounded company search could not produce a complete page.
#[derive(Debug, thiserror::Error)]
pub enum CrmCompanyPageError {
    /// An inspected company exceeded the maximum number of searchable domains.
    #[error("company search domain scope is too large")]
    TooManyDomains,
    /// The underlying CRM read failed.
    #[error(transparent)]
    Read(#[from] CrmError),
}

/// Persistence port for CRM company search.
pub trait CrmSearchRepository:
    Clone + Send + Sync + 'static + super::auth::CrmMemberAccess
{
    /// Searches a team's CRM companies by `term` over the company name and
    /// its domains (`crm_domains.domain`), case-insensitive substring
    /// match, leaving out a company whose name or a domain holds one of
    /// `excluded_terms`. `company_ids` restricts to those ids when non-empty;
    /// `hidden` selects the visible (`None`/`Some(false)`) or hidden
    /// (`Some(true)`) set. Hidden rows are returned only when
    /// `include_hidden` is true (admin/owner); a non-admin requesting
    /// `Some(true)` gets no rows. Results are ordered `(updated_at DESC,
    /// id DESC)` and capped at `limit`; pass `cursor` to seek past a
    /// previous page.
    #[allow(clippy::too_many_arguments)]
    fn search_company_names(
        &self,
        team_id: &Uuid,
        term: &str,
        excluded_terms: &[String],
        company_ids: &[Uuid],
        hidden: Option<bool>,
        include_hidden: bool,
        limit: i64,
        cursor: Option<CrmCompanySearchCursor>,
    ) -> impl Future<Output = Result<Vec<CrmCompanyNameMatch>, CrmError>> + Send;

    /// Match and hydrate one bounded window from a team's company timeline.
    /// The read checks current access and hidden-company eligibility for
    /// `viewer` in the same primary snapshot as the company rows.
    fn search_company_page(
        &self,
        team_id: Uuid,
        viewer: &str,
        query: CrmCompanyPageQuery<'_>,
    ) -> impl Future<Output = Result<CrmCompanyPage, CrmCompanyPageError>> + Send;

    /// Hydrate a set of matched company ids (scoped to `team_id`) into the
    /// full listing shape — directory display name/description from the
    /// primary (earliest-created) domain plus the company's domains. This
    /// is the batch enrich step: same join shape as the single-company
    /// `get_company_for_team`, minus contacts. Companies not owned by the
    /// team are silently dropped, as are hidden companies unless
    /// `include_hidden` is true (admin/owner) — matching
    /// `get_company_for_team`'s gate, so a member can't enrich a hidden id.
    /// Result order is unspecified — callers re-order by the match results.
    fn enrich_companies(
        &self,
        team_id: &Uuid,
        company_ids: &[Uuid],
        include_hidden: bool,
    ) -> impl Future<Output = Result<Vec<CrmCompanyForSoup>, CrmError>> + Send;
}
