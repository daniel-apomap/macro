//! CalDAV persistence (plan §15.3): credential custody, the fenced claim and
//! its checkpoints, failures, and the scheduling-mail outbox.
use super::changes::{counter, ops_after};
use super::*;
use calendar_events_core::caldav::{
    CalDavAccountFacts, CalDavCalendarLease, CalDavCalendarRepository, CalDavCollectionFacts,
    CalDavCredentialRepository, CalDavFailureOutcome, CalDavItipOutbox, CalDavProgress, CalDavRead,
    CalDavServerFeatures, CalDavWriteFactsReader, ChangeMode, CredentialState, Member,
    NewCredential, OutboxMessage, OutboxMethod, SchedulingMode, StoredGeneration, StoredMember,
};
use calendar_events_core::changes::CalendarChangeLogPruner;
use calendar_events_core::invitations::{
    CalendarInvitationRepository, InvitationIdentity, InvitationRevision,
};
use calendar_events_core::outlook::CalendarProjectionOutbox;
use calendar_events_core::ports::{CalendarProviderErrorKind, CalendarSyncHealthReader};
use calendar_events_core::sync_progress::SyncCheckpoint;

/// The reader revision of the tests' worker.
const READER_REVISION: i16 = 1;
/// The collection the administrator chose.
const PRIMARY: &str = "/calendars/user/default/";

async fn imap_link(pool: &PgPool, owner: &str) -> Uuid {
    let link = insert_link(pool, owner).await;
    sqlx::query!(
        "UPDATE email_links SET provider='IMAP',sync_generation=1,is_sync_active=true WHERE id=$1",
        link
    )
    .execute(pool)
    .await
    .unwrap();
    link
}
async fn managed(pool: &PgPool) -> (PgCalendarRepository, Uuid, String) {
    let owner = "macro|caldav-owner@example.com".to_owned();
    insert_user(pool, &owner).await;
    let link = imap_link(pool, &owner).await;
    (PgCalendarRepository::new(pool.clone()), link, owner)
}
fn features() -> CalDavServerFeatures {
    CalDavServerFeatures {
        sync_collection: true,
        multiget: true,
        ctag: true,
        auto_schedule: true,
        schedule_outbox: true,
        trusts_query_filters: true,
        stable_put_href: true,
    }
}
fn collection(path: &str) -> CalDavCollectionFacts {
    CalDavCollectionFacts {
        path: path.into(),
        name: "Calendar".into(),
        description: None,
        color: Some("#3366ff".into()),
        time_zone: Some("Europe/Berlin".into()),
        writable: true,
        in_home: true,
        subscription: false,
        ctag: None,
        sync_token: None,
    }
}
fn facts(paths: &[&str]) -> CalDavAccountFacts {
    CalDavAccountFacts {
        principal_path: "/principals/user/".into(),
        calendar_home_path: "/calendars/user/".into(),
        addresses: vec!["user@example.com".into()],
        collections: paths.iter().map(|path| collection(path)).collect(),
        features: features(),
    }
}
fn credential(link: Uuid, owner: &str, password: &[u8]) -> NewCredential {
    NewCredential {
        link_id: link,
        user_id: owner.into(),
        provider: "test-profile".into(),
        server_origin: "https://caldav.example.com".into(),
        username: "user@example.com".into(),
        password_ciphertext: password.to_vec(),
        key_id: 1,
        facts: facts(&[PRIMARY]),
        primary_collection_path: PRIMARY.into(),
        scheduling_mode: SchedulingMode::Server,
    }
}
async fn connect(repo: &PgCalendarRepository, link: Uuid, owner: &str) -> i64 {
    repo.store_caldav_credential(credential(link, owner, b"sealed"), false)
        .await
        .unwrap()
        .unwrap()
        .generation
}
async fn claim(repo: &PgCalendarRepository) -> Option<CalDavCalendarLease> {
    repo.claim_caldav_calendar(
        Uuid::now_v7(),
        OccurrenceRange::maintenance_horizon(Utc::now()),
        READER_REVISION,
    )
    .await
    .unwrap()
}
/// Connect the inbox, discover `paths` and lease the first calendar.
async fn discovered(
    repo: &PgCalendarRepository,
    link: Uuid,
    owner: &str,
    paths: &[&str],
) -> CalDavCalendarLease {
    connect(repo, link, owner).await;
    let discovery = claim(repo).await.unwrap();
    assert!(discovery.target.is_none());
    assert_eq!(discovery.primary_collection, PRIMARY);
    repo.commit_caldav_discovery(&discovery, facts(paths))
        .await
        .unwrap();
    let lease = claim(repo).await.unwrap();
    assert!(lease.target.is_some());
    lease
}
async fn calendar(repo: &PgCalendarRepository, link: Uuid, owner: &str) -> CalDavCalendarLease {
    discovered(repo, link, owner, &[PRIMARY]).await
}
/// Make a work row due before every other.
async fn make_due(pool: &PgPool, work_id: Uuid) {
    sqlx::query!(
        "UPDATE calendar_caldav_work SET next_run_at=now()-interval '1 hour' WHERE id=$1",
        work_id
    )
    .execute(pool)
    .await
    .unwrap();
}
fn listed(members: &[(&str, &str)], fetch: &[&str]) -> CalDavProgress {
    CalDavProgress::Listed {
        members: members
            .iter()
            .map(|(href, etag)| Member {
                href: (*href).into(),
                etag: Some((*etag).into()),
            })
            .collect(),
        removed: vec![],
        fetch: fetch.iter().map(|href| (*href).into()).collect(),
        token: Some("token-1".into()),
        ctag: None,
        mode: ChangeMode::SyncCollection,
        near_window: false,
    }
}
fn resource(lease: &CalDavCalendarLease, href: &str, uid: &str) -> CalendarEventUpsert {
    let target = lease.target.as_ref().unwrap();
    let mut upsert = timed_upsert(
        &lease.owner_id,
        lease.binding.link_id,
        (lease.account_id, target.calendar_id),
        uid,
        "CalDAV meeting",
        0,
    );
    let mut source = upsert.source.details().clone();
    source.binding = Some(lease.binding);
    source.observed_access_role = target.observed_access_role.clone();
    source.provider_event_id = href.into();
    upsert.source = CalendarEventSource::CalDav(source);
    upsert.event.is_read_only = false;
    upsert
}
fn refreshed(
    lease: &CalDavCalendarLease,
    href: &str,
    etag: &str,
    uid: &str,
) -> (String, CalDavRead) {
    (
        href.into(),
        CalDavRead::Refreshed {
            etag: Some(etag.into()),
            ical_uid: uid.into(),
            upsert: Box::new(resource(lease, href, uid)),
            skipped: vec![],
        },
    )
}
/// Run one whole round from a fresh lease: list every resource, read each
/// (`href`, `etag`, `uid`), and finish.
async fn round(
    repo: &PgCalendarRepository,
    lease: &CalDavCalendarLease,
    resources: &[(&str, &str, &str)],
) -> SyncCheckpoint {
    let members: Vec<_> = resources
        .iter()
        .map(|(href, etag, _)| (*href, *etag))
        .collect();
    let fetch: Vec<_> = resources.iter().map(|(href, _, _)| *href).collect();
    repo.checkpoint_caldav_calendar(lease, listed(&members, &fetch))
        .await
        .unwrap();
    let mut next = claim(repo).await.unwrap();
    assert_eq!(next.id, lease.id);
    assert!(next.listed);
    if !fetch.is_empty() {
        let results = resources
            .iter()
            .map(|(href, etag, uid)| refreshed(&next, href, etag, uid))
            .collect();
        repo.checkpoint_caldav_calendar(&next, CalDavProgress::Fetched { results })
            .await
            .unwrap();
        next = claim(repo).await.unwrap();
        assert_eq!(next.id, lease.id);
    }
    assert!(next.pending_hrefs.is_empty());
    repo.checkpoint_caldav_calendar(&next, CalDavProgress::Finish)
        .await
        .unwrap()
}
async fn sources(pool: &PgPool, calendar_id: Uuid) -> Vec<String> {
    sqlx::query_scalar!("SELECT provider_event_id AS \"provider_event_id!\" FROM calendar_event_sources WHERE calendar_id=$1 AND source_kind='caldav' ORDER BY provider_event_id",calendar_id)
        .fetch_all(pool).await.unwrap()
}
async fn account_status(pool: &PgPool, link: Uuid) -> String {
    sqlx::query_scalar!(
        "SELECT sync_status FROM calendar_accounts WHERE email_link_id=$1",
        link
    )
    .fetch_one(pool)
    .await
    .unwrap()
}
fn calendar_id(lease: &CalDavCalendarLease) -> Uuid {
    lease.target.as_ref().unwrap().calendar_id
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn storing_a_credential_creates_the_account_and_its_discovery(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let stored = repo
        .store_caldav_credential(credential(link, &owner, b"one"), false)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        stored,
        StoredGeneration {
            generation: 1,
            changed: true
        }
    );
    let account = sqlx::query!("SELECT id,owner_id,provider,provider_account_id,sync_status FROM calendar_accounts WHERE email_link_id=$1",link)
        .fetch_one(&pool).await.unwrap();
    assert_eq!(account.owner_id, owner);
    assert_eq!(account.provider, "caldav");
    assert_eq!(account.provider_account_id, "user@example.com");
    assert_eq!(account.sync_status, "pending");
    let work = sqlx::query!("SELECT calendar_id,sync_generation,credential_generation FROM calendar_caldav_work WHERE account_id=$1",account.id)
        .fetch_all(&pool).await.unwrap();
    assert_eq!(work.len(), 1);
    assert!(work[0].calendar_id.is_none());
    assert_eq!(
        (work[0].sync_generation, work[0].credential_generation),
        (1, 1)
    );
    let stored = repo.caldav_credential(link).await.unwrap().unwrap();
    assert_eq!(stored.state, CredentialState::Valid);
    assert_eq!(stored.features, features());
    assert_eq!(stored.addresses, vec!["user@example.com".to_owned()]);
    assert_eq!(stored.primary_collection_path, PRIMARY);

    // The same login again writes nothing; a replacement raises the
    // generation and rebinds the work.
    assert_eq!(
        repo.store_caldav_credential(credential(link, &owner, b"one"), true)
            .await
            .unwrap(),
        Some(StoredGeneration {
            generation: 1,
            changed: false
        })
    );
    assert_eq!(
        repo.store_caldav_credential(credential(link, &owner, b"two"), false)
            .await
            .unwrap(),
        Some(StoredGeneration {
            generation: 2,
            changed: true
        })
    );
    let generation = sqlx::query_scalar!(
        "SELECT credential_generation FROM calendar_caldav_work WHERE account_id=$1",
        account.id
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(generation, 2);

    // Only the inbox's owner, and only for an IMAP inbox.
    assert!(
        repo.store_caldav_credential(credential(link, "macro|someone@example.com", b"x"), false)
            .await
            .unwrap()
            .is_none()
    );
    let gmail = insert_link(&pool, &owner).await;
    assert!(
        repo.store_caldav_credential(credential(gmail, &owner, b"x"), false)
            .await
            .unwrap()
            .is_none()
    );

    let status = repo.caldav_account_status(link).await.unwrap().unwrap();
    assert_eq!(status.state, CredentialState::Valid);
    assert_eq!(status.sync_status, "pending");
    assert_eq!(status.failure, None);
    assert_eq!(status.scheduling_mode, SchedulingMode::Server);
    assert_eq!(repo.caldav_accounts_of(&owner).await.unwrap(), vec![status]);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn an_imap_inbox_without_credentials_has_no_calendar(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    assert!(
        repo.list_visible_calendars(&owner)
            .await
            .unwrap()
            .is_empty()
    );
    let health = repo.calendar_sync_health(&owner).await.unwrap();
    assert!(health.calendars.is_empty());
    assert!(health.unlisted_inboxes.is_empty());
    assert!(repo.owned_inboxes(&owner).await.unwrap().is_empty());
    assert!(claim(&repo).await.is_none());
    assert!(repo.caldav_account_status(link).await.unwrap().is_none());
    assert!(repo.caldav_accounts_of(&owner).await.unwrap().is_empty());
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_replaced_credential_fences_the_old_lease(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    assert_eq!(lease.binding.grant_generation, 1);
    assert_eq!(lease.token_identity.provider, CalendarProvider::CalDav);
    assert_eq!(lease.context.link_email, lease.token_identity.email_address);
    assert_eq!(
        lease.context.calendar_time_zone,
        Some(chrono_tz::Europe::Berlin)
    );

    // The administrator replaces the password while the old lease runs.
    assert_eq!(
        repo.store_caldav_credential(credential(link, &owner, b"replacement"), false)
            .await
            .unwrap()
            .unwrap()
            .generation,
        2
    );
    assert!(
        repo.checkpoint_caldav_calendar(&lease, listed(&[("/a.ics", "e1")], &["/a.ics"]))
            .await
            .is_err()
    );
    assert!(
        repo.upsert_event(CalendarEventWrite::CalDavSync {
            lease: Box::new(lease.clone()),
            upsert: resource(&lease, "/a.ics", "uid-a"),
        })
        .await
        .is_err()
    );
    assert!(repo.renew_caldav_calendar(&lease).await.is_err());
    assert_eq!(
        repo.fail_caldav_calendar(&lease, CalendarProviderErrorKind::Transient, false)
            .await
            .unwrap(),
        CalDavFailureOutcome::default()
    );
    assert!(repo.caldav_members(&lease).await.unwrap().is_empty());
    assert!(sources(&pool, calendar_id(&lease)).await.is_empty());

    let replacement = claim(&repo).await.unwrap();
    assert_eq!(replacement.binding.grant_generation, 2);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_new_inbox_generation_or_a_stopped_inbox_fences_the_lease(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;

    // A mail password change advances the inbox's generation.
    sqlx::query!("UPDATE email_links SET sync_generation=2 WHERE id=$1", link)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        repo.checkpoint_caldav_calendar(&lease, listed(&[("/a.ics", "e1")], &["/a.ics"]))
            .await
            .is_err()
    );
    let rebound = claim(&repo).await.unwrap();
    assert_eq!(rebound.binding.sync_generation, 2);
    repo.renew_caldav_calendar(&rebound).await.unwrap();

    sqlx::query!(
        "UPDATE email_links SET is_sync_active=false WHERE id=$1",
        link
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(repo.renew_caldav_calendar(&rebound).await.is_err());
    assert!(claim(&repo).await.is_none());
    assert_eq!(account_status(&pool, link).await, "disabled");
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn an_account_holds_one_lease_at_a_time(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let first = discovered(&repo, link, &owner, &[PRIMARY, "/calendars/user/team/"]).await;
    assert!(first.is_primary);
    assert!(claim(&repo).await.is_none(), "one lease per account");

    // Another inbox's account is claimable meanwhile.
    let other_owner = "macro|caldav-other@example.com";
    insert_user(&pool, other_owner).await;
    let other_link = imap_link(&pool, other_owner).await;
    connect(&repo, other_link, other_owner).await;
    let other = claim(&repo).await.unwrap();
    assert_eq!(other.binding.link_id, other_link);

    repo.checkpoint_caldav_calendar(&first, listed(&[], &[]))
        .await
        .unwrap();
    let second = claim(&repo).await.unwrap();
    assert_eq!(second.account_id, first.account_id);
    assert_ne!(calendar_id(&second), calendar_id(&first));
    assert!(claim(&repo).await.is_none());
    let work = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM calendar_caldav_work WHERE account_id=$1"#,
        first.account_id
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(work, 3);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_full_scan_prunes_what_it_did_not_list(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    assert!(lease.full_scan);
    assert!(!lease.near_window_done);
    let finished = round(
        &repo,
        &lease,
        &[("/a.ics", "e1", "uid-a"), ("/b.ics", "e1", "uid-b")],
    )
    .await;
    assert!(matches!(
        finished,
        SyncCheckpoint::RoundFinished {
            first_sync: true,
            ..
        }
    ));
    assert_eq!(
        sources(&pool, calendar_id(&lease)).await,
        ["/a.ics", "/b.ics"]
    );
    assert_eq!(account_status(&pool, link).await, "ready");

    // The token expired: a full scan keeps every copy until it finishes.
    make_due(&pool, lease.id).await;
    let next = claim(&repo).await.unwrap();
    assert!(!next.full_scan);
    assert!(next.near_window_done);
    assert_eq!(next.sync_token.as_deref(), Some("token-1"));
    repo.checkpoint_caldav_calendar(&next, CalDavProgress::Reset)
        .await
        .unwrap();
    let scan = claim(&repo).await.unwrap();
    assert!(scan.full_scan);
    assert!(scan.sync_token.is_none());
    repo.checkpoint_caldav_calendar(&scan, listed(&[("/a.ics", "e1")], &[]))
        .await
        .unwrap();
    assert_eq!(
        sources(&pool, calendar_id(&lease)).await,
        ["/a.ics", "/b.ics"]
    );
    let finish = claim(&repo).await.unwrap();
    repo.checkpoint_caldav_calendar(&finish, CalDavProgress::Finish)
        .await
        .unwrap();
    assert_eq!(sources(&pool, calendar_id(&lease)).await, ["/a.ics"]);
    assert_eq!(
        repo.caldav_members(&finish).await.unwrap(),
        vec![StoredMember {
            href: "/a.ics".into(),
            etag: Some("e1".into()),
            ical_uid: Some("uid-a".into()),
        }]
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn an_unreadable_resource_retires_its_stored_copy(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    round(&repo, &lease, &[("/a.ics", "e1", "uid-a")]).await;
    assert_eq!(sources(&pool, calendar_id(&lease)).await, ["/a.ics"]);

    make_due(&pool, lease.id).await;
    let next = claim(&repo).await.unwrap();
    repo.checkpoint_caldav_calendar(&next, listed(&[("/a.ics", "e2")], &["/a.ics"]))
        .await
        .unwrap();
    let fetching = claim(&repo).await.unwrap();
    repo.checkpoint_caldav_calendar(
        &fetching,
        CalDavProgress::Fetched {
            results: vec![(
                "/a.ics".into(),
                CalDavRead::Unreadable {
                    etag: Some("e2".into()),
                    field: "DTSTART.TZID".into(),
                },
            )],
        },
    )
    .await
    .unwrap();
    assert!(sources(&pool, calendar_id(&lease)).await.is_empty());
    // The member keeps its ETag, so it is not read again until it changes.
    assert_eq!(
        repo.caldav_members(&fetching).await.unwrap(),
        vec![StoredMember {
            href: "/a.ics".into(),
            etag: Some("e2".into()),
            ical_uid: None,
        }]
    );
    let events = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM calendar_events WHERE owner_id=$1"#,
        owner
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(events, 0);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn caldav_events_reach_the_projection_relay_and_the_change_log(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    let before = counter(&pool, link).await;
    round(&repo, &lease, &[("/a.ics", "e1", "uid-a")]).await;
    let event_id = sqlx::query_scalar!("SELECT event_id FROM calendar_event_sources WHERE calendar_id=$1 AND provider_event_id='/a.ics'",calendar_id(&lease))
        .fetch_one(&pool).await.unwrap();
    let projected = repo.claim_projections(Uuid::now_v7(), 10).await.unwrap();
    assert!(projected.iter().any(|change| change.event_id == event_id));
    assert!(
        ops_after(&pool, link, before)
            .await
            .contains(&CalendarChangeOp::UpsertEvent(event_id))
    );
    let member = repo
        .caldav_member_by_uid(calendar_id(&lease), "uid-a")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(member.href, "/a.ics");
    assert_eq!(
        repo.caldav_member_by_href(calendar_id(&lease), "/a.ics")
            .await
            .unwrap(),
        Some(member)
    );

    // The resource was deleted at the server.
    let deleted = counter(&pool, link).await;
    make_due(&pool, lease.id).await;
    let next = claim(&repo).await.unwrap();
    repo.checkpoint_caldav_calendar(&next, listed(&[("/a.ics", "e2")], &["/a.ics"]))
        .await
        .unwrap();
    let fetching = claim(&repo).await.unwrap();
    repo.checkpoint_caldav_calendar(
        &fetching,
        CalDavProgress::Fetched {
            results: vec![("/a.ics".into(), CalDavRead::Gone)],
        },
    )
    .await
    .unwrap();
    assert!(
        ops_after(&pool, link, deleted)
            .await
            .contains(&CalendarChangeOp::DeleteEvent(event_id))
    );
    assert!(repo.caldav_members(&fetching).await.unwrap().is_empty());
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn two_rejected_logins_in_a_row_reject_the_credential(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    let first = repo
        .fail_caldav_calendar(&lease, CalendarProviderErrorKind::ReauthRequired, true)
        .await
        .unwrap();
    assert!(!first.reauth_now);
    assert_eq!(
        repo.caldav_credential(link).await.unwrap().unwrap().state,
        CredentialState::Valid
    );
    assert_ne!(account_status(&pool, link).await, "reauth_required");

    make_due(&pool, lease.id).await;
    let again = claim(&repo).await.unwrap();
    let second = repo
        .fail_caldav_calendar(&again, CalendarProviderErrorKind::ReauthRequired, true)
        .await
        .unwrap();
    assert!(second.reauth_now);
    assert_eq!(
        repo.caldav_credential(link).await.unwrap().unwrap().state,
        CredentialState::Rejected
    );
    assert_eq!(account_status(&pool, link).await, "reauth_required");
    assert_eq!(
        repo.caldav_account_status(link)
            .await
            .unwrap()
            .unwrap()
            .failure
            .as_deref(),
        Some("credentials_rejected")
    );
    make_due(&pool, lease.id).await;
    assert!(claim(&repo).await.is_none());

    // A new credential syncs again, and a success between two rejected
    // logins clears the first.
    connect(&repo, link, &owner).await;
    assert_eq!(account_status(&pool, link).await, "pending");
    let discovery = claim(&repo).await.unwrap();
    assert!(discovery.target.is_none());
    assert!(
        !repo
            .fail_caldav_calendar(&discovery, CalendarProviderErrorKind::ReauthRequired, true)
            .await
            .unwrap()
            .reauth_now
    );
    let calendar = claim(&repo).await.unwrap();
    assert!(calendar.target.is_some());
    repo.checkpoint_caldav_calendar(&calendar, listed(&[], &[]))
        .await
        .unwrap();
    make_due(&pool, discovery.id).await;
    let rediscovery = claim(&repo).await.unwrap();
    assert_eq!(rediscovery.id, discovery.id);
    assert!(
        !repo
            .fail_caldav_calendar(
                &rediscovery,
                CalendarProviderErrorKind::ReauthRequired,
                true
            )
            .await
            .unwrap()
            .reauth_now
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn the_third_failure_in_a_row_shows_the_badge(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let mut current = calendar(&repo, link, &owner).await;
    for attempt in 1..=3 {
        let outcome = repo
            .fail_caldav_calendar(&current, CalendarProviderErrorKind::Transient, false)
            .await
            .unwrap();
        assert_eq!(outcome.badge_changed, attempt == 3, "attempt {attempt}");
        assert!(!outcome.reauth_now);
        if attempt < 3 {
            make_due(&pool, current.id).await;
            current = claim(&repo).await.unwrap();
        }
    }
    let status = repo.caldav_account_status(link).await.unwrap().unwrap();
    assert_eq!(status.failure.as_deref(), Some("sync_failed"));
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn invitation_resolution_finds_a_caldav_copy(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    round(&repo, &lease, &[("/a.ics", "e1", "meeting-uid")]).await;
    let candidates = repo
        .invitation_candidates(
            &owner,
            &[InvitationIdentity {
                uid: "meeting-uid".into(),
                preferred_link_id: link,
                occurrence_key: None,
                unresolved_instance: false,
                revision: InvitationRevision {
                    sequence: 0,
                    last_modified: None,
                    cancelled: false,
                },
                series_revision: None,
                organizer_email: Some("organizer@example.com".into()),
            }],
        )
        .await
        .unwrap();
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].len(), 1);
    assert_eq!(candidates[0][0].inbox.link_id, link);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn owners_stay_apart_and_a_foreign_credential_fails_the_fence(pool: PgPool) {
    let (repo, link_a, owner_a) = managed(&pool).await;
    let lease_a = calendar(&repo, link_a, &owner_a).await;
    round(&repo, &lease_a, &[("/a.ics", "e1", "uid-a")]).await;
    let owner_b = "macro|caldav-second@example.com";
    insert_user(&pool, owner_b).await;
    let link_b = imap_link(&pool, owner_b).await;
    connect(&repo, link_b, owner_b).await;

    let accounts_b = repo.caldav_accounts_of(owner_b).await.unwrap();
    assert_eq!(accounts_b.len(), 1);
    assert_eq!(accounts_b[0].link_id, link_b);
    let accounts_a = repo.caldav_accounts_of(&owner_a).await.unwrap();
    assert_eq!(accounts_a.len(), 1);
    assert_eq!(accounts_a[0].link_id, link_a);
    assert!(
        repo.list_visible_calendars(owner_b)
            .await
            .unwrap()
            .iter()
            .all(|visible| visible.id != calendar_id(&lease_a))
    );
    assert!(
        repo.caldav_write_facts(link_a, calendar_id(&lease_a))
            .await
            .unwrap()
            .is_some()
    );

    // A credential row naming another user is never honored.
    make_due(&pool, lease_a.id).await;
    let next = claim(&repo).await.unwrap();
    assert_eq!(next.id, lease_a.id);
    sqlx::query!(
        "UPDATE calendar_caldav_credentials SET user_id=$2 WHERE link_id=$1",
        link_a,
        owner_b
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        repo.checkpoint_caldav_calendar(&next, listed(&[("/a.ics", "e1")], &[]))
            .await
            .is_err()
    );
    assert!(
        repo.caldav_write_facts(link_a, calendar_id(&lease_a))
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        repo.caldav_itip_target(link_a, "uid-a", lease_a.target.clone().unwrap().range)
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn an_itip_target_is_the_calendar_holding_the_uid(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    round(&repo, &lease, &[("/a.ics", "e1", "uid-a")]).await;
    let range = OccurrenceRange::maintenance_horizon(Utc::now());
    let held = repo
        .caldav_itip_target(link, "uid-a", range.clone())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(held.target.calendar_id, calendar_id(&lease));
    assert_eq!(held.target.binding, Some(lease.binding));
    assert_eq!(held.member.unwrap().href, "/a.ics");
    let unknown = repo
        .caldav_itip_target(link, "uid-unknown", range)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(unknown.target.provider_calendar_id, PRIMARY);
    assert!(unknown.member.is_none());
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn the_itip_outbox_is_idempotent_per_id(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let message = OutboxMessage {
        id: Uuid::now_v7(),
        link_id: link,
        user_id: owner.clone(),
        ical_uid: "uid-a".into(),
        method: OutboxMethod::Request,
        recipients: vec!["guest@example.com".into()],
        subject: "Invitation".into(),
        body_text: "Join us".into(),
        ics: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".into(),
    };
    repo.enqueue_itip(vec![message.clone()]).await.unwrap();
    repo.enqueue_itip(vec![message.clone()]).await.unwrap();
    let rows = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM calendar_caldav_itip_outbox WHERE link_id=$1"#,
        link
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(rows, 1);

    let claimed = repo.claim_itip(Uuid::now_v7(), 10).await.unwrap();
    assert_eq!(claimed.len(), 1);
    assert_eq!(claimed[0].message, message);
    assert!(
        repo.claim_itip(Uuid::now_v7(), 10)
            .await
            .unwrap()
            .is_empty()
    );
    repo.fail_itip(&claimed[0], "permanent").await.unwrap();
    let failures = repo.delivery_failures(&owner).await.unwrap();
    assert_eq!(failures.len(), 1);
    assert_eq!(failures[0].recipient_count, 1);
    assert_eq!(failures[0].method, OutboxMethod::Request);

    assert!(
        !repo
            .retry_delivery_failure("macro|stranger@example.com", message.id)
            .await
            .unwrap()
    );
    assert!(
        repo.retry_delivery_failure(&owner, message.id)
            .await
            .unwrap()
    );
    let retried = repo.claim_itip(Uuid::now_v7(), 10).await.unwrap();
    assert_eq!(retried.len(), 1);
    repo.complete_itip(&retried[0]).await.unwrap();
    assert!(repo.delivery_failures(&owner).await.unwrap().is_empty());
    assert!(
        repo.claim_itip(Uuid::now_v7(), 10)
            .await
            .unwrap()
            .is_empty()
    );

    // The change-log retention deletes it 30 days after it was sent.
    sqlx::query!(
        "UPDATE calendar_caldav_itip_outbox SET sent_at=now()-interval '31 days' WHERE id=$1",
        message.id
    )
    .execute(&pool)
    .await
    .unwrap();
    repo.prune_change_log(Utc::now() - Duration::days(30), 100)
        .await
        .unwrap();
    let rows = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM calendar_caldav_itip_outbox WHERE link_id=$1"#,
        link
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(rows, 0);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_calendar_held_for_review_is_not_claimed(pool: PgPool) {
    let (repo, link, owner) = managed(&pool).await;
    let lease = calendar(&repo, link, &owner).await;
    repo.checkpoint_caldav_calendar(&lease, CalDavProgress::HoldForReview)
        .await
        .unwrap();
    make_due(&pool, lease.id).await;
    assert!(claim(&repo).await.is_none());
    assert_eq!(repo.caldav_queue_depth().await.unwrap().due_items, 0);
    assert_eq!(account_status(&pool, link).await, "error");
    assert_eq!(
        repo.caldav_account_status(link)
            .await
            .unwrap()
            .unwrap()
            .failure
            .as_deref(),
        Some("sync_failed")
    );

    // A new credential releases it.
    connect(&repo, link, &owner).await;
    let held = sqlx::query_scalar!(
        r#"SELECT held_for_review_at IS NOT NULL AS "held!" FROM calendar_caldav_work WHERE id=$1"#,
        lease.id
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!held);
}
