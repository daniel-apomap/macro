//! The CalDAV calendar sync use case (plan §7.3), shaped like the Outlook
//! sync: one leased step per claim, every step committed under the
//! credential fence, a heartbeat that aborts the step once the lease is lost.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use rootcause::Report;
use uuid::Uuid;

use super::{
    CalDavCalendarLease, CalDavCalendarReader, CalDavCalendarRepository, CalDavProgress,
    ChangeMode, Member, exceeds_round_bound,
};
use crate::domain::models::OccurrenceRange;
use crate::domain::ports::{
    CalendarAccessTokenProvider, CalendarProviderError, CalendarProviderErrorKind,
    CalendarRefreshNotifier, CalendarTokenError,
};
use crate::domain::sync_progress::{CalendarsChange, SyncCheckpoint, SyncQueueDepth};

#[cfg(test)]
mod test;

/// Hrefs fetched per step.
const FETCH_BATCH: usize = 50;
/// Hrefs fetched per step of a first import's near window, so the current
/// month arrives quickly.
const NEAR_WINDOW_BATCH: usize = 25;
/// Wait before retrying a deferred claim when the gate names none.
const DEFERRAL: Duration = Duration::from_secs(5);
/// Longest deferral, the same cap as a failure's backoff.
const MAX_DEFERRAL: Duration = Duration::from_secs(900);
/// Lease renewal interval.
const HEARTBEAT: Duration = Duration::from_secs(30);

/// Coordinates discovery and calendar rounds for CalDAV accounts.
pub struct CalDavCalendarSync<R, P, T, N> {
    repository: R,
    reader: P,
    tokens: T,
    notifier: N,
}

impl<R, P, T, N> CalDavCalendarSync<R, P, T, N>
where
    R: CalDavCalendarRepository,
    P: CalDavCalendarReader,
    T: CalendarAccessTokenProvider,
    N: CalendarRefreshNotifier,
{
    /// Compose the use case.
    pub fn new(repository: R, reader: P, tokens: T, notifier: N) -> Self {
        Self {
            repository,
            reader,
            tokens,
            notifier,
        }
    }

    /// Log how much claimable work is waiting.
    #[tracing::instrument(name = "calendar.caldav_queue_depth", skip_all, err)]
    pub async fn report_queue_depth(&self) -> Result<SyncQueueDepth, Report> {
        let depth = self.repository.caldav_queue_depth().await?;
        tracing::info!(
            due_items = depth.due_items,
            oldest_due_seconds = depth.oldest_due_seconds,
            "CalDAV calendar sync queue depth"
        );
        Ok(depth)
    }

    /// Claim and run one step. Returns whether work was found.
    pub async fn run_once(&self) -> Result<bool, Report> {
        let Some(lease) = self
            .repository
            .claim_caldav_calendar(
                Uuid::now_v7(),
                OccurrenceRange::maintenance_horizon(chrono::Utc::now()),
                P::READER_REVISION,
            )
            .await?
        else {
            return Ok(false);
        };
        match self.run_claim(&lease).await {
            Err(error) if error.kind() == CalendarProviderErrorKind::Deferred => {
                let delay = error
                    .retry_after()
                    .unwrap_or(DEFERRAL)
                    .clamp(Duration::from_secs(1), MAX_DEFERRAL);
                self.repository.defer_caldav_calendar(&lease, delay).await?;
            }
            Err(error) => {
                let auth_failure = error.kind() == CalendarProviderErrorKind::ReauthRequired;
                let outcome = self
                    .repository
                    .fail_caldav_calendar(&lease, error.kind(), auth_failure)
                    .await?;
                if outcome.badge_changed || outcome.reauth_now {
                    self.refresh(&lease, CalendarsChange::SYNC_ERROR_BADGE)
                        .await;
                }
                return Err(rootcause::report!(error).into());
            }
            Ok(Some(change)) => self.refresh(&lease, change).await,
            Ok(None) => {}
        }
        Ok(true)
    }

    async fn refresh(&self, lease: &CalDavCalendarLease, change: CalendarsChange) {
        if change.changed {
            self.notifier
                .calendar_changed(
                    &lease.owner_id,
                    lease.binding.link_id,
                    change.team_ooo_changed,
                )
                .await;
        }
    }

    #[tracing::instrument(
        name = "calendar.caldav_sync",
        skip_all,
        fields(
            work_id = %lease.id,
            account_id = %lease.account_id,
            calendar_id = lease.target.as_ref().map(|target| tracing::field::display(target.calendar_id)),
            step = tracing::field::Empty,
            fetched = tracing::field::Empty,
            unreadable = tracing::field::Empty,
            held_for_review = tracing::field::Empty,
        ),
        err(level = tracing::Level::DEBUG)
    )]
    async fn run_claim(
        &self,
        lease: &CalDavCalendarLease,
    ) -> Result<Option<CalendarsChange>, CalendarProviderError> {
        let token = self
            .tokens
            .fetch_access_token(&lease.token_identity)
            .await
            .map_err(|error| {
                CalendarProviderError::new(
                    match error {
                        CalendarTokenError::ReauthRequired(_) => {
                            CalendarProviderErrorKind::ReauthRequired
                        }
                        CalendarTokenError::Transient(_) => CalendarProviderErrorKind::Transient,
                    },
                    "CalDAV credential unavailable",
                )
            })?;
        let work = self.step(lease, &token);
        let heartbeat = async {
            loop {
                tokio::time::sleep(HEARTBEAT).await;
                if let Err(error) = self.repository.renew_caldav_calendar(lease).await {
                    return Err::<Option<CalendarsChange>, _>(storage_error(error));
                }
            }
        };
        futures::pin_mut!(work, heartbeat);
        match futures::future::select(work, heartbeat).await {
            futures::future::Either::Left((result, _))
            | futures::future::Either::Right((result, _)) => result,
        }
    }

    async fn step(
        &self,
        lease: &CalDavCalendarLease,
        token: &str,
    ) -> Result<Option<CalendarsChange>, CalendarProviderError> {
        let span = tracing::Span::current();
        let Some(target) = &lease.target else {
            span.record("step", "discover");
            let facts = self
                .reader
                .discover(token, &lease.server_origin, &lease.primary_collection)
                .await?;
            let change = self
                .repository
                .commit_caldav_discovery(lease, facts)
                .await
                .map_err(storage_error)?;
            return Ok(Some(change));
        };

        let progress = if !lease.pending_hrefs.is_empty() {
            span.record("step", "fetch");
            let batch = if lease.near_window_done {
                FETCH_BATCH
            } else {
                NEAR_WINDOW_BATCH
            };
            let hrefs: Vec<String> = lease.pending_hrefs.iter().take(batch).cloned().collect();
            let results = self
                .reader
                .read(token, &lease.server_origin, target, &lease.context, &hrefs)
                .await?;
            span.record("fetched", results.len() as i64);
            let unreadable = results
                .iter()
                .filter(|(_, read)| matches!(read, super::CalDavRead::Unreadable { .. }))
                .count();
            if unreadable > 0 {
                span.record("unreadable", unreadable as i64);
                for (_, read) in &results {
                    if let super::CalDavRead::Unreadable { field, .. } = read {
                        tracing::warn!(
                            calendar_id = %target.calendar_id,
                            rejected_field = %field,
                            "skipping a CalDAV resource Macro cannot read"
                        );
                    }
                }
            }
            CalDavProgress::Fetched { results }
        } else if lease.listed {
            span.record("step", "finish");
            CalDavProgress::Finish
        } else {
            span.record("step", "list");
            self.list(lease, target, token).await?
        };

        if matches!(progress, CalDavProgress::HoldForReview) {
            span.record("held_for_review", true);
            tracing::warn!(
                calendar_id = %target.calendar_id,
                "a CalDAV round would remove more events than allowed; holding the calendar for review"
            );
        }
        let checkpoint = self
            .repository
            .checkpoint_caldav_calendar(lease, progress)
            .await
            .map_err(storage_error)?;
        let cleared = matches!(
            checkpoint,
            SyncCheckpoint::RoundFinished {
                cleared_sync_error: true,
                ..
            }
        );
        Ok(cleared.then_some(CalendarsChange::SYNC_ERROR_BADGE))
    }

    /// List the calendar's changes (plan §7.3 step 3). A listing that fails
    /// or is oversized is an error, never an empty calendar.
    async fn list(
        &self,
        lease: &CalDavCalendarLease,
        target: &crate::domain::models::ProviderCalendarTarget,
        token: &str,
    ) -> Result<CalDavProgress, CalendarProviderError> {
        let origin = &lease.server_origin;
        let mode = if lease.features.sync_collection {
            ChangeMode::SyncCollection
        } else {
            ChangeMode::Query
        };
        let stored: StoredEtags = self
            .repository
            .caldav_members(lease)
            .await
            .map_err(storage_error)?
            .into_iter()
            .map(|member| (member.href, member.etag))
            .collect();
        let (members, removed, token_out, ctag) = match mode {
            ChangeMode::SyncCollection if !lease.full_scan && lease.sync_token.is_some() => {
                let page = match self
                    .reader
                    .changes(token, origin, target, lease.sync_token.as_deref())
                    .await
                {
                    Ok(page) => page,
                    Err(error) if error.kind() == CalendarProviderErrorKind::SyncTokenExpired => {
                        return Ok(CalDavProgress::Reset);
                    }
                    Err(error) => return Err(error),
                };
                if page.members.is_empty() && page.removed.is_empty() {
                    return Ok(CalDavProgress::Unchanged {
                        token: page.token,
                        ctag: None,
                    });
                }
                if exceeds_round_bound(page.removed.len(), stored.len()) {
                    return Ok(CalDavProgress::HoldForReview);
                }
                (page.members, page.removed, page.token, None)
            }
            ChangeMode::SyncCollection => {
                let page = self.reader.changes(token, origin, target, None).await?;
                (page.members, Vec::new(), page.token, None)
            }
            ChangeMode::Query => {
                let state = self.reader.collection_state(token, origin, target).await?;
                if !lease.full_scan
                    && lease.features.ctag
                    && state.ctag.is_some()
                    && state.ctag == lease.ctag
                {
                    return Ok(CalDavProgress::Unchanged {
                        token: None,
                        ctag: state.ctag,
                    });
                }
                let members = self
                    .reader
                    .window(token, origin, target, &target.range)
                    .await?;
                // The projection covers only the window, so a member missing
                // from the window listing is removed.
                let listed: HashSet<&str> = members.iter().map(|m| m.href.as_str()).collect();
                let removed: Vec<String> = stored
                    .keys()
                    .filter(|href| !listed.contains(href.as_str()))
                    .cloned()
                    .collect();
                (members, removed, None, state.ctag)
            }
        };

        // A full listing removes by omission at Finish; bound that too.
        if (lease.full_scan || mode == ChangeMode::Query)
            && exceeds_round_bound(omitted(&stored, &members), stored.len())
        {
            return Ok(CalDavProgress::HoldForReview);
        }

        // A first import reads this month and next first.
        let near_window = !lease.near_window_done;
        let soon = if near_window {
            let near = crate::domain::models::ProviderCalendarTarget {
                range: OccurrenceRange::near_window(chrono::Utc::now()),
                ..target.clone()
            };
            self.reader
                .window(token, origin, &near, &near.range)
                .await?
        } else {
            Vec::new()
        };
        let fetch = fetch_order(&soon, &members, &stored);

        Ok(CalDavProgress::Listed {
            members,
            removed,
            fetch,
            token: token_out,
            ctag,
            mode,
            near_window,
        })
    }
}

/// Stored members as `href → ETag`.
type StoredEtags = HashMap<String, Option<String>>;

/// Whether a listed member must be read: new, never fetched, listed without
/// an ETag, or with a different one.
fn differs(stored: &StoredEtags, member: &Member) -> bool {
    match (stored.get(&member.href), &member.etag) {
        (Some(Some(known)), Some(listed)) => known != listed,
        _ => true,
    }
}

/// The hrefs to read, near-window ones first, each once.
fn fetch_order(near: &[Member], members: &[Member], stored: &StoredEtags) -> Vec<String> {
    let mut fetch = Vec::new();
    let mut queued = HashSet::new();
    for member in near.iter().chain(members) {
        if differs(stored, member) && queued.insert(member.href.clone()) {
            fetch.push(member.href.clone());
        }
    }
    fetch
}

/// Stored members a full listing no longer names.
fn omitted(stored: &StoredEtags, members: &[Member]) -> usize {
    let listed: HashSet<&str> = members.iter().map(|m| m.href.as_str()).collect();
    stored
        .keys()
        .filter(|href| !listed.contains(href.as_str()))
        .count()
}

fn storage_error(_error: Report) -> CalendarProviderError {
    CalendarProviderError::new(
        CalendarProviderErrorKind::Transient,
        "CalDAV calendar persistence or lease is unavailable",
    )
}
