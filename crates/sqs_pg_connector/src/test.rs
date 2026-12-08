use std::time::Duration;

use aws_sdk_sqs::config::{BehaviorVersion, Credentials, Region};
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use sqlx::PgPool;

use super::*;

const URL: &str = "https://sqs.invalid/000000000000/email-test";

const SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(60),
    max_receives: 3,
};

fn client(pool: PgPool) -> aws_sdk_sqs::Client {
    PgSqsConnector::new(
        pool,
        [QueueRoute {
            url: URL.to_owned(),
            queue: "email_test",
            settings: SETTINGS,
        }],
    )
    .client(
        aws_sdk_sqs::config::Builder::new()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new("eu-north-1"))
            .credentials_provider(Credentials::new("test", "test", None, None, "test")),
    )
}

#[tokio::test]
async fn an_unrouted_queue_does_not_exist() {
    // The request never reaches the pool: the URL has no route.
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://unused@127.0.0.1:1/unused")
        .unwrap();
    let error = client(pool)
        .send_message()
        .queue_url("https://sqs.invalid/000000000000/elsewhere")
        .message_body("{}")
        .send()
        .await
        .unwrap_err()
        .into_service_error();
    assert!(error.is_queue_does_not_exist(), "{error:?}");
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn the_sdk_sends_receives_and_deletes_through_postgres(pool: PgPool) {
    let sqs = client(pool.clone());
    sqs.send_message()
        .queue_url(URL)
        .message_body(r#"{"link_id":"a"}"#)
        .send()
        .await
        .unwrap();

    let received = sqs
        .receive_message()
        .queue_url(URL)
        .max_number_of_messages(10)
        .wait_time_seconds(0)
        .message_system_attribute_names(
            aws_sdk_sqs::types::MessageSystemAttributeName::ApproximateReceiveCount,
        )
        .send()
        .await
        .unwrap();
    let messages = received.messages();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].body(), Some(r#"{"link_id":"a"}"#));
    assert_eq!(sqs_worker::receive_count(&messages[0]), Some(1));

    sqs.delete_message()
        .queue_url(URL)
        .receipt_handle(messages[0].receipt_handle().unwrap())
        .send()
        .await
        .unwrap();
    let left = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM workspace_queue.messages WHERE queue = 'email_test'"#,
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(left, 0);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_delayed_message_stays_hidden(pool: PgPool) {
    let sqs = client(pool);
    sqs.send_message()
        .queue_url(URL)
        .message_body("later")
        .delay_seconds(60)
        .send()
        .await
        .unwrap();
    let received = sqs
        .receive_message()
        .queue_url(URL)
        .wait_time_seconds(0)
        .send()
        .await
        .unwrap();
    assert!(received.messages().is_empty());
}

/// Workers long-poll with a wait above the SDK's stalled-stream grace period
/// (5 s). An empty queue answers only when the wait ends, and the client must
/// not treat that quiet as a stalled request.
#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_long_poll_on_an_empty_queue_returns_nothing(pool: PgPool) {
    let started = std::time::Instant::now();
    let received = client(pool)
        .receive_message()
        .queue_url(URL)
        .max_number_of_messages(10)
        .wait_time_seconds(8)
        .send()
        .await
        .unwrap();
    assert!(received.messages().is_empty());
    assert!(
        started.elapsed() >= Duration::from_secs(7),
        "{:?}",
        started.elapsed()
    );
}
