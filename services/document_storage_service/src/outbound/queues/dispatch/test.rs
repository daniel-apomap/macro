use calendar_events_core::models::CalendarReminderDispatchOperation;
use reminders_core::models::ReminderDispatchOperation;

use super::*;

#[test]
fn both_dispatch_workers_read_the_scheduled_tick_as_a_sweep() {
    let reminder: ReminderDispatchMessage = serde_json::from_str(SWEEP_PAYLOAD).unwrap();
    let calendar: CalendarReminderDispatchMessage = serde_json::from_str(SWEEP_PAYLOAD).unwrap();

    assert_eq!(reminder.operation, ReminderDispatchOperation::Sweep);
    assert_eq!(calendar.operation, CalendarReminderDispatchOperation::Sweep);
}

#[test]
fn ticks_fall_on_the_next_minute_boundary() {
    let mid_minute: DateTime<Utc> = "2026-11-30T10:00:30.250Z".parse().unwrap();
    let on_boundary: DateTime<Utc> = "2026-11-30T10:01:00Z".parse().unwrap();

    assert_eq!(next_minute(mid_minute), Some(on_boundary));
    assert_eq!(
        next_minute(on_boundary),
        Some("2026-11-30T10:02:00Z".parse().unwrap())
    );
}

#[sqlx::test(migrations = "../../crates/macro_db/macro_db_client/migrations")]
async fn fanned_out_firings_come_back_to_the_worker(pool: PgPool) {
    let queue = ReminderQueue::Postgres(PgQueue::new(
        pool,
        REMINDER_DISPATCH_QUEUE,
        DISPATCH_SETTINGS,
    ));
    let firing = ReminderDispatchMessage::deliver(reminders_core::models::DueFiring {
        reminder_id: uuid::Uuid::now_v7(),
        scheduled_for: "2026-11-30T10:01:00Z".parse().unwrap(),
    });

    queue
        .publish_batch(std::slice::from_ref(&firing))
        .await
        .unwrap();
    let received = queue.receive_messages().await.unwrap();

    assert_eq!(received.len(), 1);
    assert_eq!(
        serde_json::from_str::<ReminderDispatchMessage>(&received[0].body).unwrap(),
        firing
    );
    queue
        .delete_message(&received[0].receipt_handle)
        .await
        .unwrap();
}
