//! Scheduling mail for client-scheduled CalDAV accounts: the outbox sender
//! (interface I4, `POST /internal/links/{linkId}/scheduling-messages` on
//! email_service) and the consumer of received iTIP (interface I5, queue
//! `calendar_caldav_itip`).

use std::time::Duration;

use base64::Engine;
use calendar_events::domain::caldav::{
    CalDavItipOutbox, CalDavWriteFactsReader, ClaimedOutboxMessage, OutboxMessage, OutboxMethod,
    SchedulingMailError, SchedulingMailSender, ical,
};
use calendar_events::domain::models::OccurrenceRange;
use calendar_events::domain::ports::{CalendarAccessTokenProvider, CalendarProviderErrorKind};
use calendar_events::outbound::caldav::client::CalDavClient;
use calendar_events::outbound::pg::PgCalendarRepository;
use macro_auth::credential::INTERNAL_API_KEY_HEADER;
use pg_queue::{PgQueue, QueueSettings};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// The received-iTIP queue and its settings (I5).
pub const ITIP_QUEUE: &str = "calendar_caldav_itip";
/// Visibility 60 s and five receives, as DSS's dispatch queues.
pub const ITIP_QUEUE_SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(60),
    max_receives: 5,
};
/// Messages a sender round claims.
const SEND_BATCH: i64 = 10;
/// Attempts before a message is given up (about a day of backoff).
const MAX_ATTEMPTS: i32 = 30;
/// Longest wait between attempts.
const MAX_BACKOFF: Duration = Duration::from_secs(3600);
/// Idle wait between rounds.
const IDLE: Duration = Duration::from_secs(5);

/// The mail service's scheduling route.
pub struct HttpSchedulingMail {
    client: reqwest::Client,
    base_url: String,
    internal_api_key: String,
}

impl HttpSchedulingMail {
    /// One client with a timeout for the process.
    pub fn new(base_url: String, internal_api_key: String) -> Result<Self, reqwest::Error> {
        Ok(Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .build()?,
            base_url: base_url.trim_end_matches('/').to_string(),
            internal_api_key,
        })
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SchedulingMessageBody<'a> {
    idempotency_key: Uuid,
    user_id: &'a str,
    to: &'a [String],
    subject: &'a str,
    text_body: &'a str,
    method: OutboxMethod,
    ics: &'a str,
}

impl SchedulingMailSender for HttpSchedulingMail {
    async fn send(&self, message: &OutboxMessage) -> Result<(), SchedulingMailError> {
        let mut headers = reqwest::header::HeaderMap::new();
        macro_tower_layers::inject_trace_headers(&mut headers);
        let response = self
            .client
            .post(format!(
                "{}/internal/links/{}/scheduling-messages",
                self.base_url, message.link_id
            ))
            .headers(headers)
            .header(INTERNAL_API_KEY_HEADER, &self.internal_api_key)
            .json(&SchedulingMessageBody {
                idempotency_key: message.id,
                user_id: &message.user_id,
                to: &message.recipients,
                subject: &message.subject,
                text_body: &message.body_text,
                method: message.method,
                ics: &message.ics,
            })
            .send()
            .await
            .map_err(|_| SchedulingMailError::Transient)?;
        let status = response.status();
        if status.is_success() {
            Ok(())
        } else if status.as_u16() == 429 || status.is_server_error() {
            Err(SchedulingMailError::Transient)
        } else {
            Err(SchedulingMailError::Permanent)
        }
    }
}

/// Send due outbox messages until cancelled.
pub async fn run_sender<O: CalDavItipOutbox, S: SchedulingMailSender>(
    outbox: O,
    sender: S,
    cancellation: CancellationToken,
) {
    loop {
        let claimed = tokio::select! {
            _ = cancellation.cancelled() => return,
            claimed = outbox.claim_itip(Uuid::now_v7(), SEND_BATCH) => claimed,
        };
        let claimed = match claimed {
            Ok(claimed) => claimed,
            Err(error) => {
                tracing::warn!(error = ?error, "CalDAV scheduling outbox claim will retry");
                Vec::new()
            }
        };
        let idle = claimed.is_empty();
        for message in &claimed {
            send_one(&outbox, &sender, message).await;
        }
        if idle {
            tokio::select! {
                _ = cancellation.cancelled() => return,
                _ = tokio::time::sleep(IDLE) => {}
            }
        }
    }
}

#[tracing::instrument(
    name = "calendar.caldav_itip_send",
    skip_all,
    fields(outbox_id = %claimed.message.id, attempts = claimed.attempts)
)]
async fn send_one<O: CalDavItipOutbox, S: SchedulingMailSender>(
    outbox: &O,
    sender: &S,
    claimed: &ClaimedOutboxMessage,
) {
    let result = match sender.send(&claimed.message).await {
        Ok(()) => outbox.complete_itip(claimed).await,
        Err(SchedulingMailError::Permanent) => outbox.fail_itip(claimed, "refused").await,
        Err(SchedulingMailError::Transient) if claimed.attempts + 1 >= MAX_ATTEMPTS => {
            outbox.fail_itip(claimed, "unavailable").await
        }
        Err(SchedulingMailError::Transient) => {
            let exponent = u32::try_from(claimed.attempts.clamp(0, 16)).unwrap_or(16);
            let delay = Duration::from_secs(30)
                .saturating_mul(2u32.saturating_pow(exponent))
                .min(MAX_BACKOFF);
            outbox.retry_itip(claimed, delay, "unavailable").await
        }
    };
    if let Err(error) = result {
        tracing::warn!(error = ?error, "CalDAV scheduling outbox update will retry");
    }
}

/// One received scheduling message (I5).
#[derive(serde::Deserialize)]
struct ReceivedItip {
    link_id: Uuid,
    #[expect(
        dead_code,
        reason = "part of the I5 contract; deduplication uses it upstream"
    )]
    message_id: Uuid,
    sender: Option<String>,
    ics_base64: String,
}

/// Apply received iTIP until cancelled. A message that cannot apply now is
/// left for redelivery (five receives); one that never can is dropped.
pub async fn run_consumer<T: CalendarAccessTokenProvider>(
    queue: PgQueue,
    facts: PgCalendarRepository,
    client: std::sync::Arc<CalDavClient<PgCalendarRepository, PgCalendarRepository>>,
    tokens: T,
    cancellation: CancellationToken,
) {
    loop {
        let received = tokio::select! {
            _ = cancellation.cancelled() => return,
            received = queue.receive(10, Duration::from_secs(20)) => received,
        };
        let received = match received {
            Ok(received) => received,
            Err(error) => {
                tracing::warn!(error = ?error, "CalDAV iTIP queue receive will retry");
                tokio::select! {
                    _ = cancellation.cancelled() => return,
                    _ = tokio::time::sleep(IDLE) => {}
                }
                continue;
            }
        };
        for message in received {
            let done = apply_one(&facts, &client, &tokens, &message.body).await;
            if done && let Err(error) = queue.delete(message.receipt).await {
                tracing::warn!(error = ?error, "CalDAV iTIP acknowledgement will retry");
            }
        }
    }
}

/// Apply one message; returns whether it is finished (applied or ignored).
#[tracing::instrument(name = "calendar.caldav_itip_receive", skip_all, fields(outcome = tracing::field::Empty))]
async fn apply_one<T: CalendarAccessTokenProvider>(
    facts: &PgCalendarRepository,
    client: &CalDavClient<PgCalendarRepository, PgCalendarRepository>,
    tokens: &T,
    body: &str,
) -> bool {
    let span = tracing::Span::current();
    let Ok(received) = serde_json::from_str::<ReceivedItip>(body) else {
        span.record("outcome", "malformed");
        return true;
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(received.ics_base64.trim())
    else {
        span.record("outcome", "malformed");
        return true;
    };
    let Ok(message) = ical::parse(&bytes) else {
        span.record("outcome", "unreadable");
        return true;
    };
    let Some(uid) = message
        .children("VEVENT")
        .find_map(|event| event.value("UID"))
        .map(|uid| uid.trim().to_string())
    else {
        span.record("outcome", "unreadable");
        return true;
    };
    // Mail only reports messages on IMAP inboxes; whether the inbox has a
    // CalDAV account is decided here.
    let place = match facts
        .caldav_itip_target(
            received.link_id,
            &uid,
            OccurrenceRange::maintenance_horizon(chrono::Utc::now()),
        )
        .await
    {
        Ok(Some(place)) => place,
        Ok(None) => {
            span.record("outcome", "no calendar");
            return true;
        }
        Err(error) => {
            tracing::warn!(error = ?error, "CalDAV iTIP target lookup will retry");
            return false;
        }
    };
    let token = match tokens.fetch_access_token(&place.token_identity).await {
        Ok(token) => token,
        Err(calendar_events::domain::ports::CalendarTokenError::ReauthRequired(_)) => {
            span.record("outcome", "credentials rejected");
            return true;
        }
        Err(_) => return false,
    };
    match client
        .receive_itip(&token, &place, &message, received.sender.as_deref())
        .await
    {
        Ok(outcome) => {
            span.record("outcome", outcome);
            true
        }
        Err(error) if error.kind() == CalendarProviderErrorKind::Transient => false,
        Err(error) => {
            tracing::warn!(error_kind = ?error.kind(), "a received CalDAV iTIP message was dropped");
            true
        }
    }
}
