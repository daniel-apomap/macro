//! Credential custody for managed inboxes (plan §5.1) and the account facts a
//! CalDAV write reads.
use super::*;
use calendar_events_core::caldav::{
    CalDavAccountStatus, CalDavCredentialRepository, CalDavItipTarget, CalDavWriteFacts,
    CalDavWriteFactsReader, CredentialState, ManagedLink, NewCredential, SchedulingMode,
    StoredCredential, StoredGeneration,
};

/// An account's status as stored, before its failure class is named.
struct AccountStatusRow {
    link_id: Uuid,
    email_address: String,
    state: String,
    sync_status: String,
    scheduling_mode: String,
    last_synced_at: Option<DateTime<Utc>>,
    sync_failed: bool,
}

impl TryFrom<AccountStatusRow> for CalDavAccountStatus {
    type Error = Report;

    fn try_from(row: AccountStatusRow) -> Result<Self, Report> {
        let state = CredentialState::parse(&row.state)
            .ok_or_else(|| rootcause::report!("unknown CalDAV credential state"))?;
        let failure = if state == CredentialState::Rejected {
            Some("credentials_rejected")
        } else if row.sync_failed {
            Some("sync_failed")
        } else {
            None
        };
        Ok(Self {
            link_id: row.link_id,
            email_address: row.email_address,
            state,
            sync_status: row.sync_status,
            last_synced_at: row.last_synced_at,
            failure: failure.map(str::to_owned),
            scheduling_mode: parse_scheduling_mode(&row.scheduling_mode)?,
        })
    }
}

fn parse_scheduling_mode(value: &str) -> Result<SchedulingMode, Report> {
    SchedulingMode::parse(value).ok_or_else(|| rootcause::report!("unknown CalDAV scheduling mode"))
}

impl CalDavCredentialRepository for PgCalendarRepository {
    async fn managed_link(&self, link_id: Uuid) -> Result<Option<ManagedLink>, Report> {
        let row = sqlx::query!(
            r#"SELECT macro_id,email_address::text AS "email_address!",
                (provider='IMAP' AND is_sync_active AND disconnect_requested_at IS NULL AND deleting_at IS NULL) AS "active_imap!"
            FROM email_links WHERE id=$1"#,
            link_id
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(report)?;
        Ok(row.map(|row| ManagedLink {
            user_id: row.macro_id,
            email_address: row.email_address,
            active_imap: row.active_imap,
        }))
    }

    async fn caldav_credential(&self, link_id: Uuid) -> Result<Option<StoredCredential>, Report> {
        let row = sqlx::query!(
            r#"SELECT c.link_id,c.user_id,l.email_address::text AS "link_email!",c.generation,c.provider,c.server_origin,c.username,
                c.password_ciphertext,c.key_id,c.primary_collection_path,c.calendar_user_addresses,c.scheduling_mode,c.server_features,c.state
            FROM calendar_caldav_credentials c JOIN email_links l ON l.id=c.link_id WHERE c.link_id=$1"#,
            link_id
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(report)?;
        let Some(row) = row else {
            return Ok(None);
        };
        Ok(Some(StoredCredential {
            link_id: row.link_id,
            user_id: row.user_id,
            link_email: row.link_email,
            generation: row.generation,
            provider: row.provider,
            server_origin: row.server_origin,
            username: row.username,
            password_ciphertext: row.password_ciphertext,
            key_id: u8::try_from(row.key_id)
                .map_err(|_| rootcause::report!("CalDAV credential key id is out of range"))?,
            primary_collection_path: row.primary_collection_path,
            addresses: row.calendar_user_addresses,
            scheduling_mode: parse_scheduling_mode(&row.scheduling_mode)?,
            features: serde_json::from_value(row.server_features).map_err(report)?,
            state: CredentialState::parse(&row.state)
                .ok_or_else(|| rootcause::report!("unknown CalDAV credential state"))?,
        }))
    }

    async fn store_caldav_credential(
        &self,
        credential: NewCredential,
        unchanged: bool,
    ) -> Result<Option<StoredGeneration>, Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        // The inbox is locked first, as every sync fence locks it, so a
        // replacement and a sync commit serialize.
        let link=sqlx::query!(r#"SELECT macro_id,sync_generation FROM email_links
            WHERE id=$1 AND provider='IMAP' AND is_sync_active AND disconnect_requested_at IS NULL AND deleting_at IS NULL FOR UPDATE"#,credential.link_id)
            .fetch_optional(&mut *tx).await.map_err(report)?;
        let Some(link) = link.filter(|link| link.macro_id == credential.user_id) else {
            return Ok(None);
        };
        if unchanged {
            let stored = sqlx::query_scalar!(
                "SELECT generation FROM calendar_caldav_credentials WHERE link_id=$1 AND user_id=$2 FOR UPDATE",
                credential.link_id,
                credential.user_id
            )
            .fetch_optional(&mut *tx)
            .await
            .map_err(report)?;
            if let Some(generation) = stored {
                tx.commit().await.map_err(report)?;
                return Ok(Some(StoredGeneration {
                    generation,
                    changed: false,
                }));
            }
        }
        let features = serde_json::to_value(&credential.facts.features).map_err(report)?;
        let generation=sqlx::query_scalar!(r#"INSERT INTO calendar_caldav_credentials(link_id,user_id,generation,provider,server_origin,username,password_ciphertext,key_id,
                principal_path,calendar_home_path,primary_collection_path,calendar_user_addresses,scheduling_mode,server_features,state,consecutive_auth_failures,verified_at,rejected_at,updated_at)
            VALUES($1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'valid',0,now(),NULL,now())
            ON CONFLICT(link_id) DO UPDATE SET user_id=EXCLUDED.user_id,generation=calendar_caldav_credentials.generation+1,provider=EXCLUDED.provider,
                server_origin=EXCLUDED.server_origin,username=EXCLUDED.username,password_ciphertext=EXCLUDED.password_ciphertext,key_id=EXCLUDED.key_id,
                principal_path=EXCLUDED.principal_path,calendar_home_path=EXCLUDED.calendar_home_path,primary_collection_path=EXCLUDED.primary_collection_path,
                calendar_user_addresses=EXCLUDED.calendar_user_addresses,scheduling_mode=EXCLUDED.scheduling_mode,server_features=EXCLUDED.server_features,
                state='valid',consecutive_auth_failures=0,verified_at=now(),rejected_at=NULL,updated_at=now()
            RETURNING generation"#,
            credential.link_id,credential.user_id,credential.provider,credential.server_origin,credential.username,&credential.password_ciphertext,
            i16::from(credential.key_id),credential.facts.principal_path,credential.facts.calendar_home_path,credential.primary_collection_path,
            &credential.facts.addresses,credential.scheduling_mode.as_str(),features)
            .fetch_one(&mut *tx).await.map_err(report)?;
        // A disabled account stays disabled here; the claim enables it again
        // once its inbox is active under the credential's owner.
        let account_id=sqlx::query_scalar!(r#"INSERT INTO calendar_accounts(id,owner_id,email_link_id,provider,provider_account_id) VALUES($1,$2,$3,'caldav',$4)
            ON CONFLICT(email_link_id) DO UPDATE SET owner_id=EXCLUDED.owner_id,provider_account_id=EXCLUDED.provider_account_id,
                sync_status=CASE WHEN calendar_accounts.sync_status='disabled' THEN 'disabled' ELSE 'pending' END,
                last_sync_error=CASE WHEN calendar_accounts.sync_status='disabled' THEN calendar_accounts.last_sync_error END,updated_at=now()
            RETURNING id"#,Uuid::now_v7(),credential.user_id,credential.link_id,credential.username)
            .fetch_one(&mut *tx).await.map_err(report)?;
        let range = OccurrenceRange::maintenance_horizon(Utc::now());
        sqlx::query!(r#"INSERT INTO calendar_caldav_work(id,account_id,calendar_id,sync_generation,credential_generation,scan_id,starts_at,ends_at)
            VALUES($1,$2,NULL,$3,$4,$5,$6,$7) ON CONFLICT(account_id) WHERE calendar_id IS NULL DO NOTHING"#,
            Uuid::now_v7(),account_id,link.sync_generation,generation,Uuid::now_v7(),range.starts_at,range.ends_at)
            .execute(&mut *tx).await.map_err(report)?;
        // Every old lease and token is void; projections stay until the new
        // scans prune what they do not list.
        sqlx::query!(r#"UPDATE calendar_caldav_work SET sync_generation=$2,credential_generation=$3,sync_token=NULL,ctag=NULL,full_scan=true,scan_id=$4,
                listed=false,pending_hrefs='{}',pending_token=NULL,pending_ctag=NULL,lease_id=NULL,lease_until=NULL,held_for_review_at=NULL,
                next_run_at=now(),attempts=0,last_error=NULL
            WHERE account_id=$1"#,account_id,link.sync_generation,generation,Uuid::now_v7())
            .execute(&mut *tx).await.map_err(report)?;
        tx.commit().await.map_err(report)?;
        Ok(Some(StoredGeneration {
            generation,
            changed: true,
        }))
    }

    async fn remove_caldav_credential(&self, link_id: Uuid) -> Result<bool, Report> {
        let mut tx = self.pool.begin().await.map_err(report)?;
        let mut log = ChangeLogBatch::default();
        sqlx::query!("SELECT id FROM email_links WHERE id=$1 FOR UPDATE", link_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(report)?;
        let removed = sqlx::query_scalar!(
            "DELETE FROM calendar_caldav_credentials WHERE link_id=$1 RETURNING link_id",
            link_id
        )
        .fetch_optional(&mut *tx)
        .await
        .map_err(report)?
        .is_some();
        let caldav_account = sqlx::query_scalar!(
            "SELECT id FROM calendar_accounts WHERE email_link_id=$1 AND provider='caldav' AND sync_status<>'disabled'",
            link_id
        )
        .fetch_optional(&mut *tx)
        .await
        .map_err(report)?;
        if caldav_account.is_some() {
            disable_caldav_account(&mut tx, &mut log, link_id).await?;
        }
        log.commit(tx).await?;
        Ok(removed)
    }

    async fn reseal_caldav_credential(
        &self,
        link_id: Uuid,
        generation: i64,
        password_ciphertext: Vec<u8>,
        key_id: u8,
    ) -> Result<bool, Report> {
        // The generation stays: the password is the same, so no lease or
        // token is fenced off.
        let updated = sqlx::query!(
            "UPDATE calendar_caldav_credentials SET password_ciphertext=$3,key_id=$4,updated_at=now() WHERE link_id=$1 AND generation=$2",
            link_id,
            generation,
            &password_ciphertext,
            i16::from(key_id)
        )
        .execute(&self.pool)
        .await
        .map_err(report)?
        .rows_affected();
        Ok(updated > 0)
    }

    async fn caldav_credentials_to_reseal(&self, current: u8) -> Result<Vec<Uuid>, Report> {
        // One row per managed inbox; a rotation reads the set once.
        sqlx::query_scalar!(
            "SELECT link_id FROM calendar_caldav_credentials WHERE key_id<>$1 ORDER BY link_id",
            i16::from(current)
        )
        .fetch_all(&self.pool)
        .await
        .map_err(report)
    }

    async fn caldav_account_status(
        &self,
        link_id: Uuid,
    ) -> Result<Option<CalDavAccountStatus>, Report> {
        let row = sqlx::query_as!(
            AccountStatusRow,
            r#"SELECT c.link_id,l.email_address::text AS "email_address!",c.state,COALESCE(a.sync_status,'pending') AS "sync_status!",c.scheduling_mode,
                (SELECT CASE WHEN bool_and(cal.synced_at IS NOT NULL) THEN min(cal.synced_at) END FROM calendars cal WHERE cal.account_id=a.id AND NOT cal.is_deleted) AS last_synced_at,
                (COALESCE(a.sync_status='error',false) OR EXISTS(SELECT 1 FROM calendars cal WHERE cal.account_id=a.id AND NOT cal.is_deleted AND cal.consecutive_sync_failures>=$2)) AS "sync_failed!"
            FROM calendar_caldav_credentials c JOIN email_links l ON l.id=c.link_id
            LEFT JOIN calendar_accounts a ON a.email_link_id=c.link_id AND a.provider='caldav'
            WHERE c.link_id=$1"#,
            link_id,
            CALENDAR_SYNC_FAILURE_BADGE_THRESHOLD
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(report)?;
        row.map(CalDavAccountStatus::try_from).transpose()
    }

    async fn caldav_accounts_of(&self, user_id: &str) -> Result<Vec<CalDavAccountStatus>, Report> {
        let rows = sqlx::query_as!(
            AccountStatusRow,
            r#"SELECT c.link_id,l.email_address::text AS "email_address!",c.state,COALESCE(a.sync_status,'pending') AS "sync_status!",c.scheduling_mode,
                (SELECT CASE WHEN bool_and(cal.synced_at IS NOT NULL) THEN min(cal.synced_at) END FROM calendars cal WHERE cal.account_id=a.id AND NOT cal.is_deleted) AS last_synced_at,
                (COALESCE(a.sync_status='error',false) OR EXISTS(SELECT 1 FROM calendars cal WHERE cal.account_id=a.id AND NOT cal.is_deleted AND cal.consecutive_sync_failures>=$2)) AS "sync_failed!"
            FROM email_links l JOIN calendar_caldav_credentials c ON c.link_id=l.id AND c.user_id=l.macro_id
            LEFT JOIN calendar_accounts a ON a.email_link_id=l.id AND a.provider='caldav'
            WHERE l.macro_id=$1
            ORDER BY l.email_address,c.link_id"#,
            user_id,
            CALENDAR_SYNC_FAILURE_BADGE_THRESHOLD
        )
        .fetch_all(&self.pool)
        .await
        .map_err(report)?;
        rows.into_iter()
            .map(CalDavAccountStatus::try_from)
            .collect()
    }
}

impl CalDavWriteFactsReader for PgCalendarRepository {
    async fn caldav_itip_target(
        &self,
        link_id: Uuid,
        ical_uid: &str,
        range: OccurrenceRange,
    ) -> Result<Option<CalDavItipTarget>, Report> {
        // The writable calendar whose members hold the UID, else the
        // account's primary calendar; members with a read ETag first.
        let row=sqlx::query!(r#"SELECT a.id AS "account_id!",a.owner_id AS "owner_id!",l.sync_generation AS "sync_generation!",c.generation AS "generation!",
                l.email_address::text AS "email_address!",l.fusionauth_user_id AS "fusionauth_user_id!",
                target.calendar_id AS "calendar_id!",target.provider_calendar_id AS "provider_calendar_id!",target.access_role,
                target.href AS "href?",target.etag AS "etag?",target.ical_uid AS "ical_uid?"
            FROM email_links l JOIN calendar_caldav_credentials c ON c.link_id=l.id AND c.user_id=l.macro_id
            JOIN calendar_accounts a ON a.email_link_id=l.id AND a.provider='caldav' AND a.owner_id=l.macro_id
            CROSS JOIN LATERAL(SELECT * FROM(
                (SELECT cal.id AS calendar_id,cal.provider_calendar_id,cal.access_role,m.href,m.etag,m.ical_uid,0 AS preference
                    FROM calendars cal JOIN calendar_caldav_work w ON w.account_id=cal.account_id AND w.calendar_id=cal.id
                    JOIN calendar_caldav_members m ON m.work_id=w.id
                    WHERE cal.account_id=a.id AND NOT cal.is_deleted AND cal.access_role IN ('owner','writer') AND m.ical_uid=$2
                    ORDER BY m.etag IS NULL,cal.is_primary DESC,cal.id,m.href LIMIT 1)
                UNION ALL
                (SELECT cal.id,cal.provider_calendar_id,cal.access_role,NULL,NULL,NULL,1
                    FROM calendars cal WHERE cal.account_id=a.id AND NOT cal.is_deleted AND cal.is_primary LIMIT 1)) found
                ORDER BY found.preference LIMIT 1) target
            WHERE l.id=$1 AND l.provider='IMAP' AND l.is_sync_active AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL
              AND c.state<>'rejected' AND a.sync_status<>'disabled'"#,link_id,ical_uid)
            .fetch_optional(&self.pool).await.map_err(report)?;
        let Some(row) = row else {
            return Ok(None);
        };
        let binding = CalendarGrantBinding {
            link_id,
            sync_generation: row.sync_generation,
            grant_generation: row.generation,
        };
        let member = row.href.map(|href| StoredMember {
            href,
            etag: row.etag,
            ical_uid: row.ical_uid,
        });
        Ok(Some(CalDavItipTarget {
            target: ProviderCalendarTarget {
                binding: Some(binding),
                provider: CalendarProvider::CalDav,
                owner_id: row.owner_id,
                email_link_id: link_id,
                account_id: row.account_id,
                calendar_id: row.calendar_id,
                provider_calendar_id: row.provider_calendar_id,
                is_read_only: !matches!(row.access_role.as_deref(), Some("writer" | "owner")),
                observed_access_role: row.access_role,
                range,
            },
            token_identity: CalendarLinkTokenIdentity {
                binding: Some(binding),
                fusionauth_user_id: row.fusionauth_user_id,
                email_address: row.email_address,
                provider: CalendarProvider::CalDav,
            },
            member,
        }))
    }

    async fn caldav_is_teammate(&self, user_id: &str, email: &str) -> Result<bool, Report> {
        sqlx::query_scalar!(
            r#"SELECT EXISTS(SELECT 1 FROM team_user viewer JOIN team_user mate ON mate.team_id=viewer.team_id
                WHERE viewer.user_id=$1 AND mate.user_id='macro|'||lower($2)) AS "teammate!""#,
            user_id,
            email
        )
        .fetch_one(&self.pool)
        .await
        .map_err(report)
    }

    async fn caldav_write_facts(
        &self,
        link_id: Uuid,
        calendar_id: Uuid,
    ) -> Result<Option<CalDavWriteFacts>, Report> {
        let row=sqlx::query!(r#"SELECT c.server_origin,c.provider,c.scheduling_mode,c.server_features,c.calendar_user_addresses,c.user_id,
                l.email_address::text AS "link_email!",cal.time_zone
            FROM calendar_caldav_credentials c JOIN email_links l ON l.id=c.link_id AND l.macro_id=c.user_id
            JOIN calendar_accounts a ON a.email_link_id=l.id AND a.provider='caldav'
            JOIN calendars cal ON cal.account_id=a.id AND cal.id=$2
            WHERE c.link_id=$1 AND c.state<>'rejected'"#,link_id,calendar_id)
            .fetch_optional(&self.pool).await.map_err(report)?;
        let Some(row) = row else {
            return Ok(None);
        };
        Ok(Some(CalDavWriteFacts {
            server_origin: row.server_origin,
            provider: row.provider,
            scheduling_mode: parse_scheduling_mode(&row.scheduling_mode)?,
            features: serde_json::from_value(row.server_features).map_err(report)?,
            context: NormalizeContext {
                addresses: row.calendar_user_addresses,
                link_email: row.link_email,
                calendar_time_zone: row
                    .time_zone
                    .as_deref()
                    .and_then(|zone| zone.parse::<chrono_tz::Tz>().ok()),
            },
            user_id: row.user_id,
            // Inboxes store no display name; `ORGANIZER` then carries the
            // address alone.
            display_name: None,
        }))
    }

    async fn caldav_member_by_href(
        &self,
        calendar_id: Uuid,
        href: &str,
    ) -> Result<Option<StoredMember>, Report> {
        let row = sqlx::query!(
            r#"SELECT m.href,m.etag,m.ical_uid FROM calendars cal
            JOIN calendar_caldav_work w ON w.account_id=cal.account_id AND w.calendar_id=cal.id
            JOIN calendar_caldav_members m ON m.work_id=w.id AND m.href=$2
            WHERE cal.id=$1"#,
            calendar_id,
            href
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(report)?;
        Ok(row.map(|row| StoredMember {
            href: row.href,
            etag: row.etag,
            ical_uid: row.ical_uid,
        }))
    }

    async fn caldav_member_by_uid(
        &self,
        calendar_id: Uuid,
        ical_uid: &str,
    ) -> Result<Option<StoredMember>, Report> {
        // A UID several members hold resolves to one with a read ETag.
        let row = sqlx::query!(
            r#"SELECT m.href,m.etag,m.ical_uid FROM calendars cal
            JOIN calendar_caldav_work w ON w.account_id=cal.account_id AND w.calendar_id=cal.id
            JOIN calendar_caldav_members m ON m.work_id=w.id
            WHERE cal.id=$1 AND m.ical_uid=$2 ORDER BY m.etag IS NULL,m.href LIMIT 1"#,
            calendar_id,
            ical_uid
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(report)?;
        Ok(row.map(|row| StoredMember {
            href: row.href,
            etag: row.etag,
            ical_uid: row.ical_uid,
        }))
    }
}
