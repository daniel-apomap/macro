//! CalDAV calendar leases, fenced by the inbox's custody generation and the
//! stored credential's generation (plan §5.3), with the durable round state of
//! plan §7. Shaped like `outlook.rs`: this file holds the claim, checkpoints
//! and failures; `credentials` the administrator's credential custody and the
//! facts writes read; `outbox` the scheduling-mail outbox.
mod credentials;
mod outbox;
mod round;

use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use super::*;
use calendar_events_core::caldav::{
    CalDavAccountFacts, CalDavCalendarLease, CalDavCalendarRepository, CalDavFailureOutcome,
    CalDavProgress, CalDavRead, CalDavServerFeatures, ChangeMode, StoredMember,
    normalize::NormalizeContext,
};
use calendar_events_core::models::ProviderCalendarTarget;
use calendar_events_core::ports::CalendarProviderErrorKind;
use calendar_events_core::sync_progress::{CalendarsChange, SyncCheckpoint, SyncQueueDepth};
use round::{
    finish_round, log_account_calendars, record_credential_success, rescan_for_verification,
    reset_scan, restart_calendar_scan, retire_hrefs, retire_unobserved, update_account_status,
};

/// How soon a writable collection's next round starts after one finishes
/// (`CALDAV_POLL_INTERVAL_SECS`).
pub(super) const DEFAULT_POLL_INTERVAL: Duration = Duration::from_secs(120);
/// The shortest writable round interval a host may configure.
const MIN_POLL_INTERVAL: Duration = Duration::from_secs(30);
/// Read-only and subscribed collections: people's schedules, not Macro's
/// daily system calendars, so not `SYSTEM_CALENDAR_SYNC_INTERVAL`.
const READ_ONLY_INTERVAL: Duration = Duration::from_secs(900);
/// How often an account's collections, addresses and capabilities are read
/// again.
const DISCOVERY_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
/// Fixed text of a calendar held for review (plan §6.5); never provider text.
const HELD_FOR_REVIEW: &str = "CalDAV calendar held for review";
/// A second consecutive rejected login rejects the credential.
const AUTH_FAILURE_STRIKES: i32 = 2;

impl PgCalendarRepository {
    /// Set how soon a writable CalDAV collection's next round starts after
    /// one finishes (`CALDAV_POLL_INTERVAL_SECS`, at least 30 seconds).
    pub fn with_caldav_poll_interval(mut self, interval: Duration) -> Self {
        self.caldav_poll_interval = interval.max(MIN_POLL_INTERVAL);
        self
    }

    /// The wait after a finished round of the leased calendar.
    fn caldav_round_interval(&self, lease: &CalDavCalendarLease) -> Duration {
        if lease.read_only {
            READ_ONLY_INTERVAL
        } else {
            self.caldav_poll_interval
        }
    }

    /// Persist fetched resources through the fenced shared upsert, each in
    /// its own transaction as Outlook's echoes are, and return what the
    /// checkpoint acknowledges. A projection committed before a later fence
    /// fails is read again, unchanged, next round.
    async fn store_fetched(
        &self,
        lease: &CalDavCalendarLease,
        results: Vec<(String, CalDavRead)>,
    ) -> Result<Vec<(String, Fetched)>, Report> {
        let mut fetched = Vec::with_capacity(results.len());
        for (href, read) in results {
            if !lease.listed || !lease.pending_hrefs.contains(&href) {
                return Err(rootcause::report!(
                    "CalDAV fetch does not match the round's pending work"
                ));
            }
            let acknowledged = match read {
                CalDavRead::Refreshed {
                    etag,
                    ical_uid,
                    upsert,
                    ..
                } => {
                    if upsert.source.details().provider_event_id != href {
                        return Err(rootcause::report!(
                            "CalDAV resource projection does not match its href"
                        ));
                    }
                    self.upsert_event(CalendarEventWrite::CalDavSync {
                        lease: Box::new(lease.clone()),
                        upsert: *upsert,
                    })
                    .await?;
                    Fetched::Stored { etag, ical_uid }
                }
                CalDavRead::Gone => Fetched::Gone,
                CalDavRead::NotAnEvent { etag } | CalDavRead::Unreadable { etag, .. } => {
                    Fetched::Skipped { etag }
                }
            };
            fetched.push((href, acknowledged));
        }
        Ok(fetched)
    }
}

/// A fetched resource as its checkpoint records it.
enum Fetched {
    /// Stored as an event.
    Stored {
        etag: Option<String>,
        ical_uid: String,
    },
    /// No longer exists: its source retires and its member goes.
    Gone,
    /// A task, journal entry or resource Macro cannot read: its source
    /// retires and its member keeps the ETag, so it is not read again until
    /// it changes.
    Skipped { etag: Option<String> },
}

/// Lock the inbox and its credential at the binding's generations: an
/// active IMAP link whose owner still holds the unrejected credential.
pub(super) async fn fence_caldav_binding(
    tx: &mut Transaction<'_, Postgres>,
    binding: CalendarGrantBinding,
) -> Result<(), Report> {
    let row=sqlx::query!(r#"SELECT l.id FROM email_links l JOIN calendar_caldav_credentials c ON c.link_id=l.id
        WHERE l.id=$1 AND l.provider='IMAP' AND l.is_sync_active AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL
        AND l.sync_generation=$2 AND c.generation=$3 AND c.state<>'rejected' AND c.user_id=l.macro_id FOR UPDATE OF l,c"#,
        binding.link_id,binding.sync_generation,binding.grant_generation).fetch_optional(&mut **tx).await.map_err(report)?;
    if row.is_none() {
        return Err(rootcause::report!(
            "CalDAV calendar binding is no longer active"
        ));
    }
    Ok(())
}

/// The binding fence, then the live lease on the work row at the same
/// generations, for an account its inbox's owner still owns.
pub(super) async fn fence_caldav(
    tx: &mut Transaction<'_, Postgres>,
    lease: &CalDavCalendarLease,
) -> Result<(), Report> {
    fence_caldav_binding(tx, lease.binding).await?;
    let row=sqlx::query!(r#"SELECT w.id FROM calendar_caldav_work w JOIN calendar_accounts a ON a.id=w.account_id JOIN email_links l ON l.id=a.email_link_id
        WHERE w.id=$1 AND w.lease_id=$2 AND w.lease_until>now() AND w.sync_generation=$3 AND w.credential_generation=$4 AND w.held_for_review_at IS NULL
        AND a.id=$5 AND a.email_link_id=$6 AND a.provider='caldav' AND a.sync_status NOT IN ('disabled','reauth_required')
        AND a.owner_id=l.macro_id AND a.owner_id=$7 FOR UPDATE OF w"#,
        lease.id,lease.lease_id,lease.binding.sync_generation,lease.binding.grant_generation,lease.account_id,lease.binding.link_id,lease.owner_id)
        .fetch_optional(&mut **tx).await.map_err(report)?;
    if row.is_none() {
        return Err(rootcause::report!(
            "CalDAV calendar lease is no longer active"
        ));
    }
    Ok(())
}

/// Delete the change-log retention's share of the outbox: messages sent or
/// given up before `cutoff`, at most `limit` per call.
pub(super) async fn prune_itip_outbox(
    pool: &PgPool,
    cutoff: DateTime<Utc>,
    limit: i64,
) -> Result<u64, Report> {
    sqlx::query!(r#"WITH doomed AS(SELECT id FROM calendar_caldav_itip_outbox WHERE sent_at<$1 OR failed_at<$1 LIMIT $2)
        DELETE FROM calendar_caldav_itip_outbox o USING doomed WHERE o.id=doomed.id"#,cutoff,limit)
        .execute(pool).await.map(|done| done.rows_affected()).map_err(report)
}

impl CalDavCalendarRepository for PgCalendarRepository {
    async fn claim_caldav_calendar(
        &self,
        lease_id: Uuid,
        range: OccurrenceRange,
        reader_revision: i16,
    ) -> Result<Option<CalDavCalendarLease>, Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        let mut log = ChangeLogBatch::default();
        // Maintenance runs on every claim. An account whose inbox stopped,
        // changed owner or lost its credential is disabled, which retires
        // its events.
        let disabled=sqlx::query_scalar!(r#"SELECT a.email_link_id FROM calendar_accounts a JOIN email_links l ON l.id=a.email_link_id
            WHERE a.provider='caldav' AND a.sync_status<>'disabled' AND(NOT l.is_sync_active OR l.disconnect_requested_at IS NOT NULL OR l.deleting_at IS NOT NULL
                OR a.owner_id<>l.macro_id OR NOT EXISTS(SELECT 1 FROM calendar_caldav_credentials c WHERE c.link_id=l.id AND c.user_id=l.macro_id))
            FOR UPDATE OF l SKIP LOCKED"#).fetch_all(&mut *tx).await.map_err(report)?;
        for link_id in disabled {
            disable_caldav_account(&mut tx, &mut log, link_id).await?;
        }
        // A disabled account whose inbox is active again under the
        // credential's owner syncs again from scratch: its events were
        // retired and its members forgotten when it was disabled.
        sqlx::query!(r#"WITH enabled AS(UPDATE calendar_accounts a SET sync_status='pending',last_sync_error=NULL,updated_at=now()
                FROM email_links l JOIN calendar_caldav_credentials c ON c.link_id=l.id
                WHERE l.id=a.email_link_id AND a.provider='caldav' AND a.sync_status='disabled' AND a.owner_id=l.macro_id AND c.user_id=l.macro_id
                  AND c.state<>'rejected' AND l.is_sync_active AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL RETURNING a.id)
            UPDATE calendar_caldav_work w SET sync_token=NULL,ctag=NULL,full_scan=true,scan_id=$1,listed=false,pending_hrefs='{}',pending_token=NULL,pending_ctag=NULL,
                lease_id=NULL,lease_until=NULL,next_run_at=now(),attempts=0,last_error=NULL FROM enabled WHERE w.account_id=enabled.id"#,Uuid::now_v7())
            .execute(&mut *tx).await.map_err(report)?;
        // Replacement credentials are the only automatic exit from
        // reauthorization. Storing them resets the account already; this
        // catches an account whose work still holds an older generation.
        sqlx::query!(r#"UPDATE calendar_accounts a SET sync_status='pending',last_sync_error=NULL
            FROM calendar_caldav_credentials c WHERE c.link_id=a.email_link_id AND a.provider='caldav' AND a.sync_status='reauth_required' AND c.state<>'rejected'
              AND EXISTS(SELECT 1 FROM calendar_caldav_work w WHERE w.account_id=a.id AND w.credential_generation<>c.generation)"#)
            .execute(&mut *tx).await.map_err(report)?;
        // Work bound to an older inbox or credential generation restarts at
        // the current ones (a mail password change advances the inbox's
        // generation), and sliding windows advance on month boundaries. A
        // credential change also releases a calendar held for review.
        sqlx::query!(r#"UPDATE calendar_caldav_work w SET held_for_review_at=CASE WHEN w.sync_generation<>l.sync_generation OR w.credential_generation<>c.generation THEN NULL ELSE w.held_for_review_at END,
                sync_generation=l.sync_generation,credential_generation=c.generation,sync_token=NULL,ctag=NULL,full_scan=true,scan_id=$3,listed=false,
                pending_hrefs='{}',pending_token=NULL,pending_ctag=NULL,starts_at=$1,ends_at=$2,lease_id=NULL,lease_until=NULL,next_run_at=now(),attempts=0
            FROM calendar_accounts a JOIN email_links l ON l.id=a.email_link_id JOIN calendar_caldav_credentials c ON c.link_id=l.id
            WHERE a.id=w.account_id AND a.provider='caldav' AND a.sync_status<>'disabled' AND l.is_sync_active
              AND(w.sync_generation<>l.sync_generation OR w.credential_generation<>c.generation OR w.ends_at<$2)"#,
            range.starts_at,range.ends_at,Uuid::now_v7()).execute(&mut *tx).await.map_err(report)?;
        // Each claimable account's first due row, as Outlook's claim takes
        // it: an account with a live lease gives none, so one account never
        // holds two of the server's connections.
        let row=sqlx::query!(r#"WITH candidate AS(SELECT w.id FROM(SELECT due.id,due.next_run_at,due.calendar_id FROM calendar_accounts a JOIN email_links l ON l.id=a.email_link_id
                JOIN calendar_caldav_credentials c ON c.link_id=l.id
                CROSS JOIN LATERAL(SELECT x.id,x.next_run_at,x.calendar_id FROM calendar_caldav_work x LEFT JOIN calendars cal ON cal.id=x.calendar_id
                    WHERE x.account_id=a.id AND x.next_run_at<=now() AND(x.lease_until IS NULL OR x.lease_until<now()) AND x.held_for_review_at IS NULL
                      AND x.sync_generation=l.sync_generation AND x.credential_generation=c.generation AND(x.calendar_id IS NULL OR NOT cal.is_deleted)
                    ORDER BY x.next_run_at,x.calendar_id NULLS FIRST LIMIT 1) due
                WHERE a.provider='caldav' AND a.sync_status NOT IN ('disabled','reauth_required') AND a.owner_id=l.macro_id
                  AND l.is_sync_active AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL AND c.state<>'rejected' AND c.user_id=l.macro_id
                  AND NOT EXISTS(SELECT 1 FROM calendar_caldav_work y WHERE y.account_id=a.id AND y.lease_until>=now())
                ORDER BY due.next_run_at,due.calendar_id NULLS FIRST) due JOIN calendar_caldav_work w ON w.id=due.id
                WHERE w.next_run_at<=now() AND(w.lease_until IS NULL OR w.lease_until<now())
                ORDER BY due.next_run_at,due.calendar_id NULLS FIRST LIMIT 1 FOR UPDATE OF w SKIP LOCKED)
            UPDATE calendar_caldav_work w SET lease_id=$1,lease_until=now()+interval '3 minutes'
            FROM candidate,calendar_accounts a,email_links l,calendar_caldav_credentials c
            WHERE w.id=candidate.id AND a.id=w.account_id AND l.id=a.email_link_id AND c.link_id=l.id
            RETURNING w.id,w.account_id,w.calendar_id,w.sync_generation,w.credential_generation,w.change_mode,w.sync_token,w.ctag,w.scan_id,w.full_scan,
                w.near_window_done,w.listed,w.pending_hrefs,w.pending_token,w.starts_at,w.ends_at,a.owner_id AS "owner_id!",l.id AS "link_id!",
                l.email_address::text AS "email_address!",l.fusionauth_user_id AS "fusionauth_user_id!",c.server_origin AS "server_origin!",
                c.primary_collection_path AS "primary_collection_path!",c.calendar_user_addresses AS "addresses!",c.server_features AS "server_features!""#,lease_id)
            .fetch_optional(&mut *tx).await.map_err(report)?;
        let Some(row) = row else {
            log.commit(tx).await?;
            return Ok(None);
        };
        let binding = CalendarGrantBinding {
            link_id: row.link_id,
            sync_generation: row.sync_generation,
            grant_generation: row.credential_generation,
        };
        let token_identity = CalendarLinkTokenIdentity {
            binding: Some(binding),
            fusionauth_user_id: row.fusionauth_user_id,
            email_address: row.email_address.clone(),
            provider: CalendarProvider::CalDav,
        };
        let features: CalDavServerFeatures =
            serde_json::from_value(row.server_features).map_err(report)?;
        let (target, is_primary, time_zone) = if let Some(id) = row.calendar_id {
            let c = sqlx::query!(
                "SELECT provider_calendar_id,access_role,is_primary,time_zone FROM calendars WHERE id=$1",
                id
            )
            .fetch_one(&mut *tx)
            .await
            .map_err(report)?;
            (
                Some(ProviderCalendarTarget {
                    binding: Some(binding),
                    provider: CalendarProvider::CalDav,
                    owner_id: row.owner_id.clone(),
                    email_link_id: row.link_id,
                    account_id: row.account_id,
                    calendar_id: id,
                    provider_calendar_id: c.provider_calendar_id,
                    is_read_only: !matches!(c.access_role.as_deref(), Some("writer" | "owner")),
                    observed_access_role: c.access_role,
                    range: OccurrenceRange {
                        starts_at: row.starts_at,
                        ends_at: row.ends_at,
                        start_date: row.starts_at.date_naive(),
                        end_date: row.ends_at.date_naive(),
                    },
                }),
                c.is_primary,
                c.time_zone,
            )
        } else {
            (None, false, None)
        };
        // Writes only when the status changes: every claim runs it.
        sqlx::query!(
            "UPDATE calendar_accounts SET sync_status='syncing' WHERE id=$1 AND sync_status='pending'",
            row.account_id
        )
        .execute(&mut *tx)
        .await
        .map_err(report)?;
        log.commit(tx).await?;
        Ok(Some(CalDavCalendarLease {
            id: row.id,
            lease_id,
            binding,
            account_id: row.account_id,
            owner_id: row.owner_id,
            token_identity,
            read_only: target.as_ref().is_some_and(|target| target.is_read_only),
            target,
            is_primary,
            change_mode: row.change_mode.as_deref().and_then(parse_change_mode),
            sync_token: row.sync_token,
            ctag: row.ctag,
            full_scan: row.full_scan,
            near_window_done: row.near_window_done,
            listed: row.listed,
            pending_hrefs: row.pending_hrefs,
            pending_token: row.pending_token,
            scan_id: row.scan_id,
            reader_revision,
            features,
            context: NormalizeContext {
                addresses: row.addresses,
                link_email: row.email_address,
                calendar_time_zone: time_zone
                    .as_deref()
                    .and_then(|zone| zone.parse::<chrono_tz::Tz>().ok()),
            },
            server_origin: row.server_origin,
            primary_collection: row.primary_collection_path,
        }))
    }

    async fn renew_caldav_calendar(&self, lease: &CalDavCalendarLease) -> Result<(), Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        fence_caldav(&mut tx, lease).await?;
        sqlx::query!(
            "UPDATE calendar_caldav_work SET lease_until=now()+interval '3 minutes' WHERE id=$1",
            lease.id
        )
        .execute(&mut *tx)
        .await
        .map_err(report)?;
        tx.commit().await.map_err(report)
    }

    async fn commit_caldav_discovery(
        &self,
        lease: &CalDavCalendarLease,
        facts: CalDavAccountFacts,
    ) -> Result<CalendarsChange, Report> {
        if lease.target.is_some() {
            return Err(rootcause::report!(
                "CalDAV discovery requires an account lease"
            ));
        }
        let mut tx = self.pool.begin().await.map_err(report)?;
        let mut log = ChangeLogBatch::default();
        fence_caldav(&mut tx, lease).await?;
        let link_id = lease.binding.link_id;
        let range = OccurrenceRange::maintenance_horizon(Utc::now());
        let change_mode = change_mode_str(if facts.features.sync_collection {
            ChangeMode::SyncCollection
        } else {
            ChangeMode::Query
        });
        let mut change = CalendarsChange::default();
        let mut observed = Vec::with_capacity(facts.collections.len());
        for collection in &facts.collections {
            observed.push(collection.path.clone());
            let upserted = upsert_calendar_tx(
                &mut tx,
                &mut log,
                link_id,
                lease.account_id,
                ProviderCalendar {
                    provider_calendar_id: collection.path.clone(),
                    name: collection.name.clone(),
                    description: collection.description.clone(),
                    time_zone: collection.time_zone.clone(),
                    color: collection.color.clone(),
                    access_role: Some(collection.access_role().to_owned()),
                    is_primary: collection.path == lease.primary_collection,
                    is_selected: true,
                    default_reminders: vec![],
                },
                Some(CalendarProvider::CalDav),
            )
            .await?;
            let calendar_id = upserted.row.id;
            change.team_ooo_changed |= upserted.team_ooo_changed;
            change.changed |= upserted.team_ooo_changed;
            // Viewers show it as a subscription, and their calendar caches
            // refetch a calendar only when the log names it.
            let subscription_changed = sqlx::query!(
                "UPDATE calendars SET web_subscription=$2 WHERE id=$1 AND web_subscription<>$2",
                calendar_id,
                collection.subscription
            )
            .execute(&mut *tx)
            .await
            .map_err(report)?
            .rows_affected()
                > 0;
            if subscription_changed {
                log.record(link_id, CalendarChangeOp::UpsertCalendar(calendar_id));
            }
            change.changed |= subscription_changed;
            sqlx::query!(r#"INSERT INTO calendar_caldav_work(id,account_id,calendar_id,sync_generation,credential_generation,change_mode,scan_id,starts_at,ends_at)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(account_id,calendar_id) WHERE calendar_id IS NOT NULL DO NOTHING"#,
                Uuid::now_v7(),lease.account_id,calendar_id,lease.binding.sync_generation,lease.binding.grant_generation,change_mode,Uuid::now_v7(),
                range.starts_at,range.ends_at).execute(&mut *tx).await.map_err(report)?;
            if upserted.role_changed || upserted.needs_verification {
                rescan_for_verification(
                    &mut tx,
                    lease.account_id,
                    calendar_id,
                    upserted.role_changed,
                )
                .await?;
            }
        }
        // A vanished collection's sources go, so its coverage and
        // certificate go with them, and a collection listed again later is a
        // first import read from scratch.
        let removed=sqlx::query_scalar!(r#"UPDATE calendars SET is_deleted=true,synced_at=NULL,materialized_starts_at=NULL,materialized_ends_at=NULL,materialized_start_date=NULL,materialized_end_date=NULL
            WHERE account_id=$1 AND NOT(provider_calendar_id=ANY($2::text[])) AND NOT is_deleted RETURNING id"#,lease.account_id,&observed)
            .fetch_all(&mut *tx).await.map_err(report)?;
        change.changed |= !removed.is_empty();
        for calendar_id in removed {
            tracing::info!(
                account_id = %lease.account_id,
                calendar_id = %calendar_id,
                "a CalDAV collection left its account"
            );
            log.record(link_id, CalendarChangeOp::DeleteCalendar(calendar_id));
            retire_unobserved(&mut tx, &mut log, calendar_id, &[]).await?;
            restart_calendar_scan(&mut tx, lease.account_id, calendar_id).await?;
        }
        // The scheduling mode is resolved with the host's configuration when
        // the credential is stored; discovery refreshes only what it read.
        let features = serde_json::to_value(&facts.features).map_err(report)?;
        sqlx::query!(r#"UPDATE calendar_caldav_credentials SET principal_path=$3,calendar_home_path=$4,calendar_user_addresses=$5,server_features=$6,
                state='valid',consecutive_auth_failures=0,verified_at=now(),updated_at=now()
            WHERE link_id=$1 AND generation=$2"#,
            link_id,lease.binding.grant_generation,facts.principal_path,facts.calendar_home_path,&facts.addresses,features)
            .execute(&mut *tx).await.map_err(report)?;
        sqlx::query!("UPDATE calendar_caldav_work SET lease_id=NULL,lease_until=NULL,next_run_at=now()+make_interval(secs=>$2),attempts=0,last_error=NULL WHERE id=$1",
            lease.id,DISCOVERY_INTERVAL.as_secs_f64()).execute(&mut *tx).await.map_err(report)?;
        update_account_status(&mut tx, lease.account_id).await?;
        log.commit(tx).await?;
        Ok(change)
    }

    async fn checkpoint_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        progress: CalDavProgress,
    ) -> Result<SyncCheckpoint, Report> {
        let target = lease
            .target
            .as_ref()
            .ok_or_else(|| rootcause::report!("CalDAV checkpoint requires a calendar"))?;
        // Fetched events commit first, each under the fence; the transaction
        // below acknowledges them.
        let (progress, fetched) = match progress {
            CalDavProgress::Fetched { results } => {
                (None, Some(self.store_fetched(lease, results).await?))
            }
            other => (Some(other), None),
        };
        let mut tx = self.pool.begin().await.map_err(report)?;
        let mut log = ChangeLogBatch::default();
        fence_caldav(&mut tx, lease).await?;
        let link_id = lease.binding.link_id;
        let calendar_id = target.calendar_id;
        let state = sqlx::query!(
            "SELECT scan_id,full_scan,listed,pending_hrefs FROM calendar_caldav_work WHERE id=$1",
            lease.id
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(report)?;
        // Until the next claim: none inside a round.
        let mut wait = Duration::ZERO;
        let mut checkpoint = SyncCheckpoint::Step {
            cleared_sync_error: false,
        };
        match (progress, fetched) {
            (_, Some(fetched)) => {
                let pending: HashSet<&str> =
                    state.pending_hrefs.iter().map(String::as_str).collect();
                if !state.listed
                    || fetched
                        .iter()
                        .any(|(href, _)| !pending.contains(href.as_str()))
                {
                    return Err(rootcause::report!(
                        "CalDAV fetch acknowledgment does not match pending work"
                    ));
                }
                let mut done = Vec::with_capacity(fetched.len());
                let mut retired = vec![];
                let mut gone = vec![];
                let mut hrefs = vec![];
                let mut etags: Vec<Option<String>> = vec![];
                let mut uids: Vec<Option<String>> = vec![];
                for (href, acknowledged) in fetched {
                    done.push(href.clone());
                    match acknowledged {
                        Fetched::Stored { etag, ical_uid } => {
                            hrefs.push(href);
                            etags.push(etag);
                            uids.push(Some(ical_uid));
                        }
                        Fetched::Skipped { etag } => {
                            retired.push(href.clone());
                            hrefs.push(href);
                            etags.push(etag);
                            uids.push(None);
                        }
                        Fetched::Gone => {
                            retired.push(href.clone());
                            gone.push(href);
                        }
                    }
                }
                retire_hrefs(&mut tx, &mut log, calendar_id, &retired).await?;
                sqlx::query!(r#"INSERT INTO calendar_caldav_members(work_id,href,etag,ical_uid,scan_id)
                    SELECT $1,rows.href,rows.etag,rows.ical_uid,$5 FROM unnest($2::text[],$3::text[],$4::text[]) rows(href,etag,ical_uid)
                    ON CONFLICT(work_id,href) DO UPDATE SET etag=EXCLUDED.etag,ical_uid=EXCLUDED.ical_uid"#,
                    lease.id,&hrefs,&etags as &[Option<String>],&uids as &[Option<String>],state.scan_id)
                    .execute(&mut *tx).await.map_err(report)?;
                sqlx::query!(
                    "DELETE FROM calendar_caldav_members WHERE work_id=$1 AND href=ANY($2::text[])",
                    lease.id,
                    &gone
                )
                .execute(&mut *tx)
                .await
                .map_err(report)?;
                sqlx::query!(r#"UPDATE calendar_caldav_work SET pending_hrefs=ARRAY(SELECT p.href FROM unnest(pending_hrefs) WITH ORDINALITY p(href,ord)
                    WHERE NOT(p.href=ANY($2::text[])) ORDER BY p.ord) WHERE id=$1"#,lease.id,&done)
                    .execute(&mut *tx).await.map_err(report)?;
            }
            (
                Some(CalDavProgress::Listed {
                    members,
                    removed,
                    fetch,
                    token,
                    ctag,
                    mode,
                    ..
                }),
                None,
            ) => {
                if state.listed || !state.pending_hrefs.is_empty() {
                    return Err(rootcause::report!(
                        "CalDAV listing still has unacknowledged work"
                    ));
                }
                let (hrefs, etags): (Vec<String>, Vec<Option<String>>) = members
                    .into_iter()
                    .map(|member| (member.href, member.etag))
                    .collect::<BTreeMap<_, _>>()
                    .into_iter()
                    .unzip();
                // A member listed with its stored ETag keeps it and its UID;
                // one whose ETag changed or was not listed is unread until
                // its fetch.
                sqlx::query!(r#"UPDATE calendar_caldav_members m SET scan_id=$4,etag=CASE WHEN m.etag=rows.etag THEN m.etag END
                    FROM unnest($2::text[],$3::text[]) rows(href,etag) WHERE m.work_id=$1 AND m.href=rows.href"#,
                    lease.id,&hrefs,&etags as &[Option<String>],state.scan_id).execute(&mut *tx).await.map_err(report)?;
                sqlx::query!(r#"INSERT INTO calendar_caldav_members(work_id,href,scan_id) SELECT $1,listed.href,$3 FROM unnest($2::text[]) listed(href)
                    ON CONFLICT(work_id,href) DO NOTHING"#,lease.id,&hrefs,state.scan_id).execute(&mut *tx).await.map_err(report)?;
                retire_hrefs(&mut tx, &mut log, calendar_id, &removed).await?;
                sqlx::query!(
                    "DELETE FROM calendar_caldav_members WHERE work_id=$1 AND href=ANY($2::text[])",
                    lease.id,
                    &removed
                )
                .execute(&mut *tx)
                .await
                .map_err(report)?;
                let mut queued = HashSet::new();
                let fetch: Vec<String> = fetch
                    .into_iter()
                    .filter(|href| queued.insert(href.clone()))
                    .collect();
                sqlx::query!("UPDATE calendar_caldav_work SET listed=true,pending_hrefs=$2,pending_token=$3,pending_ctag=$4,change_mode=$5 WHERE id=$1",
                    lease.id,&fetch,token,ctag,change_mode_str(mode)).execute(&mut *tx).await.map_err(report)?;
            }
            (Some(CalDavProgress::Finish), None) => {
                if !state.listed || !state.pending_hrefs.is_empty() {
                    return Err(rootcause::report!(
                        "CalDAV round still has unacknowledged work"
                    ));
                }
                if state.full_scan {
                    let observed = sqlx::query_scalar!(
                        "SELECT href FROM calendar_caldav_members WHERE work_id=$1 AND scan_id=$2",
                        lease.id,
                        state.scan_id
                    )
                    .fetch_all(&mut *tx)
                    .await
                    .map_err(report)?;
                    retire_unobserved(&mut tx, &mut log, calendar_id, &observed).await?;
                    sqlx::query!(
                        "DELETE FROM calendar_caldav_members WHERE work_id=$1 AND scan_id<>$2",
                        lease.id,
                        state.scan_id
                    )
                    .execute(&mut *tx)
                    .await
                    .map_err(report)?;
                }
                sqlx::query!(r#"UPDATE calendar_caldav_work SET sync_token=pending_token,ctag=pending_ctag,pending_token=NULL,pending_ctag=NULL,listed=false,
                    full_scan=false,near_window_done=true,scan_id=$2 WHERE id=$1"#,lease.id,Uuid::now_v7()).execute(&mut *tx).await.map_err(report)?;
                checkpoint =
                    finish_round(&mut tx, &mut log, lease, target, state.full_scan).await?;
                wait = self.caldav_round_interval(lease);
            }
            (Some(CalDavProgress::Unchanged { token, ctag }), None) => {
                if state.listed || !state.pending_hrefs.is_empty() {
                    return Err(rootcause::report!(
                        "CalDAV round still has unacknowledged work"
                    ));
                }
                sqlx::query!(
                    "UPDATE calendar_caldav_work SET sync_token=COALESCE($2,sync_token),ctag=COALESCE($3,ctag) WHERE id=$1",
                    lease.id,
                    token,
                    ctag
                )
                .execute(&mut *tx)
                .await
                .map_err(report)?;
                checkpoint = finish_round(&mut tx, &mut log, lease, target, false).await?;
                wait = self.caldav_round_interval(lease);
            }
            (Some(CalDavProgress::Reset), None) => reset_scan(&mut tx, lease.id).await?,
            (Some(CalDavProgress::HoldForReview), None) => {
                sqlx::query!("UPDATE calendar_caldav_work SET held_for_review_at=now(),listed=false,pending_hrefs='{}',pending_token=NULL,pending_ctag=NULL WHERE id=$1",
                    lease.id).execute(&mut *tx).await.map_err(report)?;
                let shown_before = visible_calendar_sync_error_tx(&mut tx, calendar_id).await?;
                let failures=sqlx::query_scalar!(r#"UPDATE calendars SET last_sync_error=$2,last_sync_error_kind=$3,last_sync_error_at=now(),
                    consecutive_sync_failures=GREATEST(consecutive_sync_failures+1,$4) WHERE id=$1 RETURNING consecutive_sync_failures"#,
                    calendar_id,HELD_FOR_REVIEW,super::sync_health::stored_sync_failure(CalendarSyncFailure::Permanent),CALENDAR_SYNC_FAILURE_BADGE_THRESHOLD)
                    .fetch_optional(&mut *tx).await.map_err(report)?;
                if failures.is_some_and(|failures| {
                    failure_changes_sync_error_badge(
                        shown_before.as_deref(),
                        failures,
                        HELD_FOR_REVIEW,
                    )
                }) {
                    log.record(link_id, CalendarChangeOp::UpsertCalendar(calendar_id));
                }
                // An account-wide error: sync health shows it on every
                // calendar until the operator or a new credential releases it.
                sqlx::query!(
                    "UPDATE calendar_accounts SET sync_status='error',last_sync_error=$2 WHERE id=$1",
                    lease.account_id,
                    HELD_FOR_REVIEW
                )
                .execute(&mut *tx)
                .await
                .map_err(report)?;
            }
            (Some(CalDavProgress::Fetched { .. }), None) | (None, None) => {
                return Err(rootcause::report!("CalDAV checkpoint has no progress"));
            }
        }
        record_credential_success(&mut tx, lease.binding).await?;
        sqlx::query!("UPDATE calendar_caldav_work SET lease_id=NULL,lease_until=NULL,next_run_at=now()+make_interval(secs=>$2),last_error=NULL,attempts=0 WHERE id=$1",
            lease.id,wait.as_secs_f64()).execute(&mut *tx).await.map_err(report)?;
        log.commit(tx).await?;
        Ok(checkpoint)
    }

    async fn fail_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        kind: CalendarProviderErrorKind,
        auth_failure: bool,
    ) -> Result<CalDavFailureOutcome, Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        let mut log = ChangeLogBatch::default();
        // An old worker must not alter the replacement credential's health.
        if fence_caldav(&mut tx, lease).await.is_err() {
            return Ok(CalDavFailureOutcome::default());
        }
        let link_id = lease.binding.link_id;
        let mut outcome = CalDavFailureOutcome::default();
        // Two strikes: one rejected login may be a provider blip, so it
        // counts as transient; a second with no success in between rejects
        // the credential until the administrator replaces it.
        let kind = if auth_failure || kind == CalendarProviderErrorKind::ReauthRequired {
            let failures=sqlx::query_scalar!(r#"UPDATE calendar_caldav_credentials SET consecutive_auth_failures=consecutive_auth_failures+1,updated_at=now()
                WHERE link_id=$1 AND generation=$2 RETURNING consecutive_auth_failures"#,link_id,lease.binding.grant_generation)
                .fetch_one(&mut *tx).await.map_err(report)?;
            if failures >= AUTH_FAILURE_STRIKES {
                sqlx::query!("UPDATE calendar_caldav_credentials SET state='rejected',rejected_at=now() WHERE link_id=$1 AND generation=$2",
                    link_id,lease.binding.grant_generation).execute(&mut *tx).await.map_err(report)?;
                outcome.reauth_now = true;
                CalendarProviderErrorKind::ReauthRequired
            } else {
                CalendarProviderErrorKind::Transient
            }
        } else {
            kind
        };
        let message = match kind {
            CalendarProviderErrorKind::ReauthRequired => "CalDAV credentials were rejected",
            CalendarProviderErrorKind::Permanent => {
                "The CalDAV server could not synchronize this calendar"
            }
            _ => "CalDAV calendar synchronization will retry",
        };
        sqlx::query!(r#"UPDATE calendar_caldav_work SET lease_id=NULL,lease_until=NULL,last_error=$2,attempts=attempts+1,
            next_run_at=now()+make_interval(secs=>LEAST(900,30*power(2,LEAST(attempts,5)))::int) WHERE id=$1"#,lease.id,message)
            .execute(&mut *tx).await.map_err(report)?;
        if let Some(target) = &lease.target {
            let shown_before = visible_calendar_sync_error_tx(&mut tx, target.calendar_id).await?;
            let failures = sqlx::query_scalar!("UPDATE calendars SET last_sync_error=$2,last_sync_error_kind=$3,last_sync_error_at=now(),consecutive_sync_failures=consecutive_sync_failures+1 WHERE id=$1 RETURNING consecutive_sync_failures",
                target.calendar_id,message,super::sync_health::stored_sync_failure(kind.into())).fetch_optional(&mut *tx).await.map_err(report)?;
            outcome.badge_changed = failures.is_some_and(|failures| {
                failure_changes_sync_error_badge(shown_before.as_deref(), failures, message)
            });
            if outcome.badge_changed {
                log.record(
                    link_id,
                    CalendarChangeOp::UpsertCalendar(target.calendar_id),
                );
            }
        } else if kind == CalendarProviderErrorKind::Permanent {
            // Discovery refused for good fails every calendar of the account
            // (`sync_health::account_failure`).
            let changed = sqlx::query!(
                "UPDATE calendar_accounts SET sync_status='error',last_sync_error=$2 WHERE id=$1 AND sync_status<>'error'",
                lease.account_id,
                message
            )
            .execute(&mut *tx)
            .await
            .map_err(report)?
            .rows_affected()
                > 0;
            if changed {
                log_account_calendars(&mut tx, &mut log, link_id, lease.account_id).await?;
                outcome.badge_changed = true;
            }
        }
        if outcome.reauth_now {
            sqlx::query!(
                "UPDATE calendar_accounts SET sync_status='reauth_required',last_sync_error=$2 WHERE id=$1",
                lease.account_id,
                message
            )
            .execute(&mut *tx)
            .await
            .map_err(report)?;
            log_account_calendars(&mut tx, &mut log, link_id, lease.account_id).await?;
        }
        log.commit(tx).await?;
        Ok(outcome)
    }

    async fn defer_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        delay: Duration,
    ) -> Result<(), Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        if fence_caldav(&mut tx, lease).await.is_err() {
            return Ok(());
        }
        sqlx::query!(
            "UPDATE calendar_caldav_work SET lease_id=NULL,lease_until=NULL,next_run_at=now()+make_interval(secs=>$2) WHERE id=$1",
            lease.id,
            delay.as_secs_f64()
        )
        .execute(&mut *tx)
        .await
        .map_err(report)?;
        tx.commit().await.map_err(report)
    }

    async fn caldav_queue_depth(&self) -> Result<SyncQueueDepth, Report> {
        // The rows a claim could take now, ignoring only the one-per-account
        // rule: those wait behind their account's lease, not for a loop.
        let depth = sqlx::query!(
            r#"SELECT count(*) AS "due_items!",
                floor(extract(epoch FROM now()-min(x.next_run_at)))::bigint AS oldest_due_seconds
            FROM calendar_accounts a JOIN email_links l ON l.id=a.email_link_id
            JOIN calendar_caldav_credentials c ON c.link_id=l.id
            JOIN calendar_caldav_work x ON x.account_id=a.id LEFT JOIN calendars cal ON cal.id=x.calendar_id
            WHERE a.provider='caldav' AND a.sync_status NOT IN ('disabled','reauth_required') AND l.is_sync_active AND c.state<>'rejected'
              AND x.held_for_review_at IS NULL AND x.next_run_at<=now() AND(x.lease_until IS NULL OR x.lease_until<now()) AND(x.calendar_id IS NULL OR NOT cal.is_deleted)"#
        )
        .fetch_one(&self.pool)
        .await
        .map_err(report)?;
        Ok(SyncQueueDepth {
            due_items: depth.due_items,
            oldest_due_seconds: depth.oldest_due_seconds,
        })
    }

    async fn caldav_members(
        &self,
        lease: &CalDavCalendarLease,
    ) -> Result<Vec<StoredMember>, Report> {
        let rows = sqlx::query!(
            "SELECT href,etag,ical_uid FROM calendar_caldav_members WHERE work_id=$1 ORDER BY href",
            lease.id
        )
        .fetch_all(&self.pool)
        .await
        .map_err(report)?;
        Ok(rows
            .into_iter()
            .map(|row| StoredMember {
                href: row.href,
                etag: row.etag,
                ical_uid: row.ical_uid,
            })
            .collect())
    }
}

/// The stored spelling of a change mode.
fn change_mode_str(mode: ChangeMode) -> &'static str {
    match mode {
        ChangeMode::SyncCollection => "sync_collection",
        ChangeMode::Query => "query",
    }
}

fn parse_change_mode(value: &str) -> Option<ChangeMode> {
    match value {
        "sync_collection" => Some(ChangeMode::SyncCollection),
        "query" => Some(ChangeMode::Query),
        _ => None,
    }
}

/// Disable the account (retiring its events) and forget its members, so a
/// later re-enable reads every resource again instead of trusting ETags of
/// copies that no longer exist.
async fn disable_caldav_account(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut ChangeLogBatch,
    link_id: Uuid,
) -> Result<(), Report> {
    disable_calendar_capability_tx(tx, log, link_id).await?;
    sqlx::query!(
        r#"DELETE FROM calendar_caldav_members m USING calendar_caldav_work w,calendar_accounts a
        WHERE m.work_id=w.id AND w.account_id=a.id AND a.email_link_id=$1 AND a.provider='caldav'"#,
        link_id
    )
    .execute(&mut **tx)
    .await
    .map_err(report)?;
    Ok(())
}
