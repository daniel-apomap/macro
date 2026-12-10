//! The scheduling-mail outbox of client-scheduled accounts (plan §9.3). The
//! change-log retention deletes sent and failed rows after 30 days
//! (`prune_itip_outbox`).
use super::*;
use calendar_events_core::caldav::{
    CalDavItipOutbox, ClaimedOutboxMessage, DeliveryFailure, OutboxMessage, OutboxMethod,
};

/// Most failed messages one warning read returns.
const MAX_DELIVERY_FAILURES: i64 = 100;

fn method_str(method: OutboxMethod) -> &'static str {
    match method {
        OutboxMethod::Request => "REQUEST",
        OutboxMethod::Cancel => "CANCEL",
        OutboxMethod::Reply => "REPLY",
    }
}

fn parse_method(value: &str) -> Result<OutboxMethod, Report> {
    match value {
        "REQUEST" => Ok(OutboxMethod::Request),
        "CANCEL" => Ok(OutboxMethod::Cancel),
        "REPLY" => Ok(OutboxMethod::Reply),
        _ => Err(rootcause::report!("unsupported scheduling message method")),
    }
}

impl CalDavItipOutbox for PgCalendarRepository {
    async fn enqueue_itip(&self, messages: Vec<OutboxMessage>) -> Result<(), Report> {
        if messages.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await.map_err(report)?;
        for message in messages {
            sqlx::query!(r#"INSERT INTO calendar_caldav_itip_outbox(id,link_id,user_id,ical_uid,method,recipients,subject,body_text,ics)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING"#,
                message.id,message.link_id,message.user_id,message.ical_uid,method_str(message.method),&message.recipients,
                message.subject,message.body_text,message.ics).execute(&mut *tx).await.map_err(report)?;
        }
        tx.commit().await.map_err(report)
    }

    async fn claim_itip(
        &self,
        lease_id: Uuid,
        limit: i64,
    ) -> Result<Vec<ClaimedOutboxMessage>, Report> {
        let rows=sqlx::query!(r#"WITH candidate AS(SELECT id FROM calendar_caldav_itip_outbox
                WHERE sent_at IS NULL AND failed_at IS NULL AND next_run_at<=now() AND(lease_until IS NULL OR lease_until<now())
                ORDER BY next_run_at LIMIT $2 FOR UPDATE SKIP LOCKED)
            UPDATE calendar_caldav_itip_outbox o SET lease_id=$1,lease_until=now()+interval '2 minutes' FROM candidate c WHERE o.id=c.id
            RETURNING o.id,o.link_id,o.user_id,o.ical_uid,o.method,o.recipients,o.subject,o.body_text,o.ics,o.attempts"#,lease_id,limit)
            .fetch_all(&self.pool).await.map_err(report)?;
        rows.into_iter()
            .map(|row| {
                Ok(ClaimedOutboxMessage {
                    message: OutboxMessage {
                        id: row.id,
                        link_id: row.link_id,
                        user_id: row.user_id,
                        ical_uid: row.ical_uid,
                        method: parse_method(&row.method)?,
                        recipients: row.recipients,
                        subject: row.subject,
                        body_text: row.body_text,
                        ics: row.ics,
                    },
                    lease_id,
                    attempts: row.attempts,
                })
            })
            .collect()
    }

    async fn complete_itip(&self, claimed: &ClaimedOutboxMessage) -> Result<(), Report> {
        sqlx::query!(
            "UPDATE calendar_caldav_itip_outbox SET sent_at=now(),lease_id=NULL,lease_until=NULL,last_error=NULL WHERE id=$1 AND lease_id=$2",
            claimed.message.id,
            claimed.lease_id
        )
        .execute(&self.pool)
        .await
        .map_err(report)?;
        Ok(())
    }

    async fn retry_itip(
        &self,
        claimed: &ClaimedOutboxMessage,
        delay: Duration,
        error_kind: &'static str,
    ) -> Result<(), Report> {
        sqlx::query!(r#"UPDATE calendar_caldav_itip_outbox SET next_run_at=now()+make_interval(secs=>$3),attempts=attempts+1,last_error=$4,lease_id=NULL,lease_until=NULL
            WHERE id=$1 AND lease_id=$2"#,claimed.message.id,claimed.lease_id,delay.as_secs_f64(),error_kind)
            .execute(&self.pool).await.map_err(report)?;
        Ok(())
    }

    async fn fail_itip(
        &self,
        claimed: &ClaimedOutboxMessage,
        error_kind: &'static str,
    ) -> Result<(), Report> {
        sqlx::query!(r#"UPDATE calendar_caldav_itip_outbox SET failed_at=now(),attempts=attempts+1,last_error=$3,lease_id=NULL,lease_until=NULL
            WHERE id=$1 AND lease_id=$2"#,claimed.message.id,claimed.lease_id,error_kind)
            .execute(&self.pool).await.map_err(report)?;
        Ok(())
    }

    async fn delivery_failures(&self, user_id: &str) -> Result<Vec<DeliveryFailure>, Report> {
        // A retried message has its failure cleared, so every failed row is
        // one still to show.
        let rows=sqlx::query!(r#"SELECT id,link_id,ical_uid,method,cardinality(recipients) AS "recipient_count!",failed_at AS "failed_at!"
            FROM calendar_caldav_itip_outbox WHERE user_id=$1 AND failed_at IS NOT NULL AND failed_at>now()-interval '30 days'
            ORDER BY failed_at DESC LIMIT $2"#,user_id,MAX_DELIVERY_FAILURES).fetch_all(&self.pool).await.map_err(report)?;
        rows.into_iter()
            .map(|row| {
                Ok(DeliveryFailure {
                    id: row.id,
                    link_id: row.link_id,
                    ical_uid: row.ical_uid,
                    method: parse_method(&row.method)?,
                    recipient_count: row.recipient_count,
                    failed_at: row.failed_at,
                })
            })
            .collect()
    }

    async fn retry_delivery_failure(&self, user_id: &str, id: Uuid) -> Result<bool, Report> {
        let updated=sqlx::query!(r#"UPDATE calendar_caldav_itip_outbox SET failed_at=NULL,next_run_at=now(),attempts=0,last_error=NULL,lease_id=NULL,lease_until=NULL
            WHERE id=$1 AND user_id=$2 AND failed_at IS NOT NULL"#,id,user_id).execute(&self.pool).await.map_err(report)?.rows_affected();
        Ok(updated > 0)
    }
}
