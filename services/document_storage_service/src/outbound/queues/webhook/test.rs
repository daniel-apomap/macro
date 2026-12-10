use serde_json::json;

use super::*;

fn event(event_id: &str) -> WebhookEventQueueMessage {
    serde_json::from_value(json!({
        "version": 1,
        "webhook_id": "wh_1",
        "event": {
            "event_id": event_id,
            "schema_version": 1,
            "event_name": "document.created",
            "entity_type": "document",
            "entity_id": "doc_1",
            "ordering_key": "doc_1",
            "occurred_at": "2026-11-30T12:00:00Z",
            "broker_envelope": {"event_id": event_id, "payload": {"document_id": "doc_1"}}
        }
    }))
    .unwrap()
}

#[sqlx::test(migrations = "../../crates/macro_db/macro_db_client/migrations")]
async fn a_webhook_receives_its_events_one_at_a_time_without_duplicates(pool: PgPool) {
    let queue = WebhookQueue::Postgres {
        queue: PgQueue::new(pool, WEBHOOK_EVENT_QUEUE, WEBHOOK_SETTINGS),
        receive_limit: 10,
        receive_wait: Duration::ZERO,
    };
    queue.enqueue(event("event_1")).await.unwrap();
    queue.enqueue(event("event_2")).await.unwrap();
    queue.enqueue(event("event_1")).await.unwrap();

    let first = queue.receive_messages().await.unwrap();
    assert_eq!(first.len(), 1);
    let body: WebhookEventQueueMessage =
        serde_json::from_str(first[0].body.as_deref().unwrap()).unwrap();
    assert_eq!(body, event("event_1"));

    // A retry delay keeps the rest of the webhook's events behind it.
    let receipt = first[0].receipt_handle.as_deref().unwrap();
    queue
        .delay_message(receipt, Duration::from_secs(30))
        .await
        .unwrap();
    assert!(queue.receive_messages().await.unwrap().is_empty());

    queue.delete_message(receipt).await.unwrap();
    let second = queue.receive_messages().await.unwrap();
    assert_eq!(second.len(), 1);
    let body: WebhookEventQueueMessage =
        serde_json::from_str(second[0].body.as_deref().unwrap()).unwrap();
    assert_eq!(body, event("event_2"));
}
