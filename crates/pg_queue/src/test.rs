use std::{collections::HashSet, time::Duration};

use macro_db_migrator::MACRO_DB_MIGRATIONS;
use sqlx::PgPool;

use super::*;

const SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(60),
    max_receives: 3,
};

/// Every hidden message of every queue becomes visible, as if its timeout or
/// delay had lapsed.
async fn lapse_visibility(pool: &PgPool) {
    sqlx::query!("UPDATE workspace_queue.messages SET visible_at = now() - interval '1 second' WHERE visible_at IS NOT NULL")
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn concurrent_claims_never_deliver_a_message_twice(pool: PgPool) {
    let queue = PgQueue::new(pool, "concurrent", SETTINGS);
    let messages: Vec<OutgoingMessage> = (0..200)
        .map(|i| OutgoingMessage::new(format!("message {i}")))
        .collect();
    assert_eq!(queue.send(&messages).await.unwrap(), 200);

    let consumers = (0..8).map(|_| {
        let queue = queue.clone();
        tokio::spawn(async move {
            let mut bodies = Vec::new();
            loop {
                let claimed = queue.claim(7).await.unwrap();
                if claimed.is_empty() {
                    return bodies;
                }
                bodies.extend(claimed.into_iter().map(|message| message.body));
            }
        })
    });
    let received: Vec<String> = futures::future::join_all(consumers)
        .await
        .into_iter()
        .flat_map(|bodies| bodies.unwrap())
        .collect();

    let distinct: HashSet<&String> = received.iter().collect();
    assert_eq!(received.len(), 200);
    assert_eq!(distinct.len(), 200);
    assert!(queue.claim(10).await.unwrap().is_empty());
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn an_unacknowledged_message_is_delivered_again_after_its_timeout(pool: PgPool) {
    let queue = PgQueue::new(pool.clone(), "redelivery", SETTINGS);
    queue
        .send(&[OutgoingMessage::new("work".to_owned())])
        .await
        .unwrap();

    let first = queue.claim(10).await.unwrap();
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].receipt.receive_count(), 1);
    assert!(queue.claim(10).await.unwrap().is_empty());

    lapse_visibility(&pool).await;
    let second = queue.claim(10).await.unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].body, "work");
    assert_eq!(
        second[0].receipt.message_id(),
        first[0].receipt.message_id()
    );
    assert_eq!(second[0].receipt.receive_count(), 2);

    // The first consumer's receipt no longer touches the message.
    assert!(!queue.delete(first[0].receipt).await.unwrap());
    assert!(
        !queue
            .change_visibility(first[0].receipt, Duration::ZERO)
            .await
            .unwrap()
    );
    assert!(queue.claim(10).await.unwrap().is_empty());

    assert!(queue.delete(second[0].receipt).await.unwrap());
    lapse_visibility(&pool).await;
    assert!(queue.claim(10).await.unwrap().is_empty());
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn changing_visibility_reschedules_the_delivery(pool: PgPool) {
    let queue = PgQueue::new(pool, "visibility", SETTINGS);
    queue
        .send(&[OutgoingMessage::new("retry me".to_owned())])
        .await
        .unwrap();
    let first = queue.claim(10).await.unwrap();

    assert!(
        queue
            .change_visibility(first[0].receipt, Duration::from_secs(3600))
            .await
            .unwrap()
    );
    assert!(queue.claim(10).await.unwrap().is_empty());

    assert!(
        queue
            .change_visibility(first[0].receipt, Duration::ZERO)
            .await
            .unwrap()
    );
    let second = queue.claim(10).await.unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].receipt.receive_count(), 2);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_delayed_message_stays_hidden_until_its_delay_lapses(pool: PgPool) {
    let queue = PgQueue::new(pool.clone(), "delay", SETTINGS);
    queue
        .send(&[
            OutgoingMessage {
                delay: Duration::from_secs(3600),
                ..OutgoingMessage::new("later".to_owned())
            },
            OutgoingMessage::new("now".to_owned()),
        ])
        .await
        .unwrap();

    let first = queue.claim(10).await.unwrap();
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].body, "now");
    queue.delete(first[0].receipt).await.unwrap();
    assert!(queue.claim(10).await.unwrap().is_empty());

    lapse_visibility(&pool).await;
    let second = queue.claim(10).await.unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].body, "later");
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_message_is_dead_lettered_after_its_last_allowed_delivery(pool: PgPool) {
    let queue = PgQueue::new(pool.clone(), "dead_letter", SETTINGS);
    queue
        .send(&[OutgoingMessage::new("poison".to_owned())])
        .await
        .unwrap();

    for delivery in 1..=3 {
        let claimed = queue.claim(10).await.unwrap();
        assert_eq!(claimed.len(), 1);
        assert_eq!(claimed[0].receipt.receive_count(), delivery);
        lapse_visibility(&pool).await;
    }
    assert!(queue.claim(10).await.unwrap().is_empty());

    let dead = sqlx::query!("SELECT queue, body, receive_count FROM workspace_queue.dead_letters")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(dead.len(), 1);
    assert_eq!(dead[0].queue, "dead_letter");
    assert_eq!(dead[0].body, "poison");
    assert_eq!(dead[0].receive_count, 3);

    let pending = sqlx::query_scalar!("SELECT count(*) FROM workspace_queue.messages")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pending, Some(0));
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_group_delivers_one_message_at_a_time_in_send_order(pool: PgPool) {
    let queue = PgQueue::new(pool.clone(), "groups", SETTINGS);
    let grouped = |body: &str, group: &str| OutgoingMessage {
        group: Some(group.to_owned()),
        ..OutgoingMessage::new(body.to_owned())
    };
    queue
        .send(&[
            grouped("a1", "a"),
            grouped("a2", "a"),
            grouped("b1", "b"),
            OutgoingMessage::new("ungrouped".to_owned()),
        ])
        .await
        .unwrap();

    let first = queue.claim(10).await.unwrap();
    let bodies: Vec<&str> = first.iter().map(|m| m.body.as_str()).collect();
    assert_eq!(bodies, ["a1", "b1", "ungrouped"]);

    // An in-flight head holds back its group, also once it is rescheduled.
    assert!(queue.claim(10).await.unwrap().is_empty());
    queue
        .change_visibility(first[0].receipt, Duration::from_secs(3600))
        .await
        .unwrap();
    assert!(queue.claim(10).await.unwrap().is_empty());

    queue.delete(first[0].receipt).await.unwrap();
    let second = queue.claim(10).await.unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].body, "a2");
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn concurrent_sends_and_acknowledgements_keep_one_group_message_in_flight(pool: PgPool) {
    let queue = PgQueue::new(pool, "group_race", SETTINGS);
    let grouped = |body: String| OutgoingMessage {
        group: Some("g".to_owned()),
        ..OutgoingMessage::new(body)
    };

    // Eight senders race to start the same group.
    let senders = (0..8).map(|sender| {
        let queue = queue.clone();
        tokio::spawn(async move {
            for i in 0..10 {
                queue
                    .send(&[grouped(format!("{sender}-{i}"))])
                    .await
                    .unwrap();
            }
        })
    });
    for sender in futures::future::join_all(senders).await {
        sender.unwrap();
    }

    // Drain the group; the first twenty acknowledgements each race a send.
    let mut delivered = Vec::new();
    loop {
        let claimed = queue.claim(10).await.unwrap();
        assert!(
            claimed.len() <= 1,
            "two messages of one group were in flight"
        );
        let Some(message) = claimed.into_iter().next() else {
            break;
        };
        delivered.push(message.receipt.message_id());

        if delivered.len() <= 20 {
            let late = [grouped(format!("late-{}", delivered.len()))];
            let (deleted, sent) = tokio::join!(queue.delete(message.receipt), queue.send(&late));
            assert!(deleted.unwrap());
            sent.unwrap();
        } else {
            assert!(queue.delete(message.receipt).await.unwrap());
        }
    }

    assert_eq!(delivered.len(), 100);
    assert!(delivered.windows(2).all(|pair| pair[0] < pair[1]));
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_dead_lettered_head_releases_its_group(pool: PgPool) {
    let queue = PgQueue::new(pool.clone(), "group_dead_letter", SETTINGS);
    let grouped = |body: &str| OutgoingMessage {
        group: Some("g".to_owned()),
        ..OutgoingMessage::new(body.to_owned())
    };
    queue
        .send(&[grouped("stuck"), grouped("next")])
        .await
        .unwrap();

    for _ in 1..=3 {
        let claimed = queue.claim(10).await.unwrap();
        assert_eq!(claimed.len(), 1);
        assert_eq!(claimed[0].body, "stuck");
        lapse_visibility(&pool).await;
    }

    // This receive dead-letters the head; the next one gets its successor.
    assert!(queue.claim(10).await.unwrap().is_empty());
    let released = queue.claim(10).await.unwrap();
    assert_eq!(released.len(), 1);
    assert_eq!(released[0].body, "next");
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_duplicate_send_is_dropped_while_the_first_remains(pool: PgPool) {
    let queue = PgQueue::new(pool, "deduplication", SETTINGS);
    let tick = OutgoingMessage {
        deduplication_key: Some("tick:1".to_owned()),
        ..OutgoingMessage::new("tick".to_owned())
    };

    assert_eq!(queue.send(std::slice::from_ref(&tick)).await.unwrap(), 1);
    assert_eq!(queue.send(&[tick.clone(), tick.clone()]).await.unwrap(), 0);

    let claimed = queue.claim(10).await.unwrap();
    assert_eq!(claimed.len(), 1);
    queue.delete(claimed[0].receipt).await.unwrap();
    assert_eq!(queue.send(&[tick]).await.unwrap(), 1);
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn queues_are_isolated_from_each_other(pool: PgPool) {
    let reminders = PgQueue::new(pool.clone(), "reminders", SETTINGS);
    let webhooks = PgQueue::new(pool, "webhooks", SETTINGS);
    reminders
        .send(&[OutgoingMessage::new("reminder".to_owned())])
        .await
        .unwrap();

    assert!(webhooks.claim(10).await.unwrap().is_empty());
    let claimed = reminders.claim(10).await.unwrap();
    assert!(!webhooks.delete(claimed[0].receipt).await.unwrap());
    assert!(reminders.delete(claimed[0].receipt).await.unwrap());
}

#[test]
fn a_receipt_survives_its_handle_form() {
    let receipt = Receipt {
        message_id: 42,
        receive_count: 3,
    };

    assert_eq!(receipt.to_string().parse::<Receipt>().unwrap(), receipt);
    assert!(matches!(
        "42".parse::<Receipt>(),
        Err(QueueError::MalformedReceipt)
    ));
}
