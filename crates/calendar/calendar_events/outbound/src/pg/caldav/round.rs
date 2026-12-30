//! The steps a round's checkpoints share: finishing a round, certifying the
//! calendar for team reads, and retiring sources.
use super::*;

/// Commit a finished round: the calendar is synced over the lease's window,
/// keeps or earns its team certificate, and the account is ready once every
/// calendar is.
pub(super) async fn finish_round(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut ChangeLogBatch,
    lease: &CalDavCalendarLease,
    target: &ProviderCalendarTarget,
    full_scan: bool,
) -> Result<SyncCheckpoint, Report> {
    let calendar_id = target.calendar_id;
    let cleared_sync_error = visible_calendar_sync_error_tx(tx, calendar_id)
        .await?
        .is_some();
    if cleared_sync_error {
        log.record(
            lease.binding.link_id,
            CalendarChangeOp::UpsertCalendar(calendar_id),
        );
    }
    let first_sync = sqlx::query_scalar!(
        r#"SELECT synced_at IS NULL AS "first_sync!" FROM calendars WHERE id=$1"#,
        calendar_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(report)?;
    let previously_verified = source_access::snapshot_is_verified(
        tx,
        lease.account_id,
        calendar_id,
        source_access::CALDAV_SNAPSHOT_NORMALIZATION_VERSION,
    )
    .await?;
    let stale_role = holds_stale_role(tx, calendar_id).await?;
    sqlx::query!(r#"UPDATE calendars SET synced_at=now(),last_sync_error=NULL,last_sync_error_at=NULL,last_sync_error_kind=NULL,consecutive_sync_failures=0,
        materialized_starts_at=$2,materialized_ends_at=$3,materialized_start_date=$4,materialized_end_date=$5 WHERE id=$1"#,
        calendar_id,target.range.starts_at,target.range.ends_at,target.range.start_date,target.range.end_date).execute(&mut **tx).await.map_err(report)?;
    // The update above withdrew the certificate (the database trigger). As
    // on Outlook, a full scan earns it and an incremental round keeps one
    // the calendar had, but never while a listed resource has no stored
    // copy: team availability would read the gap as free time.
    if (previously_verified || full_scan)
        && !has_unstored_members(tx, lease.id, lease.account_id, calendar_id).await?
    {
        source_access::verify_calendar_snapshot(
            tx,
            lease.account_id,
            calendar_id,
            source_access::CALDAV_SNAPSHOT_NORMALIZATION_VERSION,
        )
        .await?;
    }
    if stale_role {
        reset_scan(tx, lease.id).await?;
    }
    sqlx::query!(r#"UPDATE calendar_accounts a SET last_synced_at=now(),
            sync_status=CASE WHEN EXISTS(SELECT 1 FROM calendar_caldav_work w WHERE w.account_id=a.id AND w.held_for_review_at IS NOT NULL) THEN 'error'
                WHEN EXISTS(SELECT 1 FROM calendars c WHERE c.account_id=a.id AND NOT c.is_deleted AND c.synced_at IS NULL) THEN 'syncing' ELSE 'ready' END,
            last_sync_error=CASE WHEN EXISTS(SELECT 1 FROM calendar_caldav_work w WHERE w.account_id=a.id AND w.held_for_review_at IS NOT NULL) THEN a.last_sync_error END
        WHERE a.id=$1"#,lease.account_id).execute(&mut **tx).await.map_err(report)?;
    Ok(SyncCheckpoint::RoundFinished {
        first_sync,
        cleared_sync_error,
    })
}

/// The account's status after discovery: an error while a calendar is held
/// for review, syncing while a listed calendar has not finished its first
/// round, ready otherwise.
pub(super) async fn update_account_status(
    tx: &mut Transaction<'_, Postgres>,
    account_id: Uuid,
) -> Result<(), Report> {
    sqlx::query!(r#"UPDATE calendar_accounts a SET
            sync_status=CASE WHEN EXISTS(SELECT 1 FROM calendar_caldav_work w WHERE w.account_id=a.id AND w.held_for_review_at IS NOT NULL) THEN 'error'
                WHEN EXISTS(SELECT 1 FROM calendars c WHERE c.account_id=a.id AND NOT c.is_deleted AND c.synced_at IS NULL) THEN 'syncing' ELSE 'ready' END,
            last_sync_error=CASE WHEN EXISTS(SELECT 1 FROM calendar_caldav_work w WHERE w.account_id=a.id AND w.held_for_review_at IS NOT NULL) THEN a.last_sync_error END,
            last_synced_at=CASE WHEN EXISTS(SELECT 1 FROM calendars c WHERE c.account_id=a.id AND NOT c.is_deleted) THEN a.last_synced_at ELSE now() END
        WHERE a.id=$1 AND a.sync_status IN ('pending','syncing','ready','error')"#,account_id).execute(&mut **tx).await.map_err(report)?;
    Ok(())
}

/// A successful step clears the first strike of a rejected login.
pub(super) async fn record_credential_success(
    tx: &mut Transaction<'_, Postgres>,
    binding: CalendarGrantBinding,
) -> Result<(), Report> {
    sqlx::query!(r#"UPDATE calendar_caldav_credentials SET consecutive_auth_failures=0,state='valid',verified_at=now(),updated_at=now()
        WHERE link_id=$1 AND generation=$2 AND(consecutive_auth_failures<>0 OR state<>'valid')"#,binding.link_id,binding.grant_generation)
        .execute(&mut **tx).await.map_err(report)?;
    Ok(())
}

/// Every calendar of the account shows a changed sync state.
pub(super) async fn log_account_calendars(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut ChangeLogBatch,
    link_id: Uuid,
    account_id: Uuid,
) -> Result<(), Report> {
    let calendars = sqlx::query_scalar!(
        "SELECT id FROM calendars WHERE account_id=$1 AND NOT is_deleted",
        account_id
    )
    .fetch_all(&mut **tx)
    .await
    .map_err(report)?;
    for calendar_id in calendars {
        log.record(link_id, CalendarChangeOp::UpsertCalendar(calendar_id));
    }
    Ok(())
}

/// Retire the calendar's CalDAV sources at `hrefs`.
pub(super) async fn retire_hrefs(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut ChangeLogBatch,
    calendar_id: Uuid,
    hrefs: &[String],
) -> Result<(), Report> {
    if hrefs.is_empty() {
        return Ok(());
    }
    let ids=sqlx::query_scalar!(r#"WITH removed AS(DELETE FROM calendar_event_sources WHERE source_kind='caldav' AND calendar_id=$1 AND provider_event_id=ANY($2::text[]) RETURNING event_id)
        SELECT DISTINCT event_id AS "event_id!" FROM removed"#,calendar_id,hrefs).fetch_all(&mut **tx).await.map_err(report)?;
    for id in ids {
        restore_best_source_or_delete(tx, log, id).await?;
    }
    Ok(())
}

/// Retire every CalDAV source of the calendar not at one of `observed`.
pub(super) async fn retire_unobserved(
    tx: &mut Transaction<'_, Postgres>,
    log: &mut ChangeLogBatch,
    calendar_id: Uuid,
    observed: &[String],
) -> Result<(), Report> {
    let ids=sqlx::query_scalar!(r#"WITH removed AS(DELETE FROM calendar_event_sources WHERE source_kind='caldav' AND calendar_id=$1 AND NOT(provider_event_id=ANY($2::text[])) RETURNING event_id)
        SELECT DISTINCT event_id AS "event_id!" FROM removed"#,calendar_id,observed).fetch_all(&mut **tx).await.map_err(report)?;
    for id in ids {
        restore_best_source_or_delete(tx, log, id).await?;
    }
    Ok(())
}

/// Whether a member of the calendar's listing has no stored copy: a
/// resource Macro could not read, or a task or journal entry (the members
/// table cannot tell those apart, so a calendar holding tasks stays
/// uncertified for team reads).
pub(super) async fn has_unstored_members(
    tx: &mut Transaction<'_, Postgres>,
    work_id: Uuid,
    account_id: Uuid,
    calendar_id: Uuid,
) -> Result<bool, Report> {
    // One probe of the source key per member, as Outlook's check; `OFFSET 0`
    // keeps it a per-member subplan. The timeout lasts for the rest of the
    // transaction, whose other statements touch one calendar's rows at most.
    sqlx::query!("SET LOCAL statement_timeout = '60s'")
        .execute(&mut **tx)
        .await
        .map_err(report)?;
    sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM calendar_caldav_members m WHERE m.work_id=$1
            AND NOT EXISTS(SELECT 1 FROM calendar_event_sources s
                WHERE s.account_id=$2 AND s.calendar_id=$3 AND s.provider_event_id=m.href AND s.source_kind='caldav' OFFSET 0)) AS "unstored!""#,
        work_id,
        account_id,
        calendar_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(report)
}

/// Whether a copy written since the calendar's last committed sync holds a
/// role other than the calendar's (an edit's echo that observed the role
/// before a change). The round that would hide it schedules the full scan
/// that verifies it instead.
pub(super) async fn holds_stale_role(
    tx: &mut Transaction<'_, Postgres>,
    calendar_id: Uuid,
) -> Result<bool, Report> {
    sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM calendar_event_sources source JOIN calendars calendar ON calendar.id=source.calendar_id
            WHERE source.calendar_id=$1 AND source.provider_access_role<>calendar.access_role
              AND source.last_seen_at>=COALESCE(calendar.synced_at,'-infinity')) AS "stale!""#,
        calendar_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(report)
}

/// Schedule the full scan that certifies a calendar for team reads. A role
/// change discards a scan in progress; otherwise a scan in progress
/// certifies it, and a calendar holding a resource without a copy gets none,
/// since no scan would certify it.
pub(super) async fn rescan_for_verification(
    tx: &mut Transaction<'_, Postgres>,
    account_id: Uuid,
    calendar_id: Uuid,
    restart: bool,
) -> Result<(), Report> {
    let work = sqlx::query!(
        "SELECT id,full_scan FROM calendar_caldav_work WHERE account_id=$1 AND calendar_id=$2",
        account_id,
        calendar_id
    )
    .fetch_optional(&mut **tx)
    .await
    .map_err(report)?;
    let Some(work) = work else {
        return Ok(());
    };
    let rescan = restart
        || (!work.full_scan && !has_unstored_members(tx, work.id, account_id, calendar_id).await?);
    if rescan {
        reset_scan(tx, work.id).await?;
    }
    Ok(())
}

/// A removed collection's next listing reads every resource again.
pub(super) async fn restart_calendar_scan(
    tx: &mut Transaction<'_, Postgres>,
    account_id: Uuid,
    calendar_id: Uuid,
) -> Result<(), Report> {
    let work = sqlx::query_scalar!(
        "SELECT id FROM calendar_caldav_work WHERE account_id=$1 AND calendar_id=$2",
        account_id,
        calendar_id
    )
    .fetch_optional(&mut **tx)
    .await
    .map_err(report)?;
    let Some(work_id) = work else {
        return Ok(());
    };
    sqlx::query!(
        "DELETE FROM calendar_caldav_members WHERE work_id=$1",
        work_id
    )
    .execute(&mut **tx)
    .await
    .map_err(report)?;
    reset_scan(tx, work_id).await
}

/// Start a full scan: the token goes, members and projections stay until the
/// scan's finish prunes what it did not list.
pub(super) async fn reset_scan(
    tx: &mut Transaction<'_, Postgres>,
    work_id: Uuid,
) -> Result<(), Report> {
    sqlx::query!(r#"UPDATE calendar_caldav_work SET sync_token=NULL,ctag=NULL,full_scan=true,scan_id=$2,listed=false,pending_hrefs='{}',
        pending_token=NULL,pending_ctag=NULL WHERE id=$1"#,work_id,Uuid::now_v7()).execute(&mut **tx).await.map_err(report)?;
    Ok(())
}
