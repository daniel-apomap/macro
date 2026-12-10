use super::*;

fn attribute<'a>(message: &'a Message, name: &str) -> Option<&'a str> {
    message.message_attributes()?.get(name)?.string_value()
}

#[sqlx::test(migrations = "../../crates/macro_db/macro_db_client/migrations")]
async fn the_worker_receives_a_delete_in_its_sqs_attribute_shape(pool: PgPool) {
    let deletes = DocumentDeleteQueue::Postgres(queue(pool.clone()));
    let consumer = DocumentDeleteConsumer::Postgres {
        queue: queue(pool.clone()),
        receive_limit: 10,
        receive_wait: Duration::ZERO,
    };
    deletes
        .enqueue_for_owner("bot|01900000-0000-7000-8000-000000000002", "doc_1")
        .await
        .unwrap();

    let received = consumer.receive_messages().await.unwrap();
    assert_eq!(received.len(), 1);
    assert_eq!(attribute(&received[0], "document_id"), Some("doc_1"));
    assert_eq!(
        attribute(&received[0], "user_id"),
        Some("bot|01900000-0000-7000-8000-000000000002")
    );

    consumer.cleanup_message(&received[0]).await.unwrap();
    let pending = sqlx::query_scalar!("SELECT count(*) FROM workspace_queue.messages")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pending, Some(0));
}

#[sqlx::test(migrations = "../../crates/macro_db/macro_db_client/migrations")]
async fn a_delete_without_an_owner_leaves_the_owner_to_the_worker(pool: PgPool) {
    let consumer = DocumentDeleteConsumer::Postgres {
        queue: queue(pool.clone()),
        receive_limit: 10,
        receive_wait: Duration::ZERO,
    };
    queue(pool.clone())
        .send(&[
            OutgoingMessage::new(r#"{"document_id":"doc_2","user_id":null}"#.to_owned()),
            OutgoingMessage::new("not json".to_owned()),
        ])
        .await
        .unwrap();

    let received = consumer.receive_messages().await.unwrap();
    assert_eq!(received.len(), 2);
    assert_eq!(attribute(&received[0], "document_id"), Some("doc_2"));
    assert_eq!(attribute(&received[0], "user_id"), None);
    // The worker acknowledges a message without attributes as unusable.
    assert!(received[1].message_attributes().is_none());
}
