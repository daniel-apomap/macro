use super::*;
use entity_access_core::service::EntityAccessServiceImpl;
use entity_access_outbound::PgAccessRepository;
use macro_event_broker_core::NoopMacroEventBroker;
use entity_kind::EntityType;
use notification_core::{
    models::{NotificationState, SendNotificationRequestBuilder},
    ports::NotificationRepository,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::uuid;
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{method, path},
};

const CHANNEL: Uuid = uuid!("12345678-1234-1234-1234-123456789abc");
const OWNER: &str = "macro|owner@example.com";
const ACTIVE: &str = "macro|member@example.com";
const LEFT: &str = "macro|former-member@example.com";
const OUTSIDE: &str = "macro|outside@example.com";

#[derive(Clone, Deserialize, Serialize)]
struct ChannelMessage {
    message_id: Uuid,
}

impl Notification for ChannelMessage {
    const TYPE_NAME: &'static str = "channel_message_send";
}

#[sqlx::test(migrations = "../../crates/macro_db/macro_db_client/migrations")]
async fn configured_in_app_ingress_uses_active_members_and_persists_before_delivery(db: PgPool) {
    sqlx::query!(
        "INSERT INTO comms_channels (id, name, channel_type, owner_id)
         VALUES ($1, 'Fixture channel', 'private', $2)",
        CHANNEL,
        OWNER,
    )
    .execute(&db)
    .await
    .unwrap();
    sqlx::query!(
        "INSERT INTO comms_channel_participants (channel_id, user_id, role, left_at)
         VALUES ($1, $2, 'owner', NULL), ($1, $3, 'member', NULL), ($1, $4, 'member', now())",
        CHANNEL,
        OWNER,
        ACTIVE,
        LEFT,
    )
    .execute(&db)
    .await
    .unwrap();

    let gateway = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/message/batch_send"))
        .respond_with(ResponseTemplate::new(503))
        .mount(&gateway)
        .await;
    let ingress = NotificationIngressAdapter::in_app(
        db.clone(),
        "test".to_owned(),
        gateway.uri(),
        NoopMacroEventBroker,
        Arc::new(EntityAccessServiceImpl::new(PgAccessRepository::new(
            db.clone(),
        ))),
    );
    let notification_id = Uuid::now_v7();
    let message_id = Uuid::now_v7();
    let builder = SendNotificationRequestBuilder {
        notification_entity: EntityType::Channel.with_entity_string(CHANNEL.to_string()),
        secondary_notification_entity: None,
        notification: ChannelMessage { message_id },
        sender_id: Some(MacroUserIdStr::parse_from_str(OWNER).unwrap()),
        recipient_ids: [OWNER, LEFT, OUTSIDE, ACTIVE]
            .into_iter()
            .map(|id| MacroUserIdStr::parse_from_str(id).unwrap())
            .collect(),
    };
    assert!(
        ingress
            .send_notification(
                builder
                    .clone()
                    .into_request_with_id(notification_id)
                    .with_conn_gateway(),
            )
            .await
            .is_err()
    );
    let repository = DbNotificationRepository::new(db.clone());
    let active = MacroUserIdStr::parse_from_str(ACTIVE).unwrap();
    let stored = repository
        .get_user_notification_by_id::<Value>(active.clone(), notification_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stored.state, NotificationState::Unseen);
    assert_eq!(
        stored.notification_metadata["message_id"],
        json!(message_id)
    );

    for id in [OWNER, LEFT, OUTSIDE] {
        assert!(
            repository
                .get_user_notification_by_id::<Value>(
                    MacroUserIdStr::parse_from_str(id).unwrap(),
                    notification_id,
                )
                .await
                .unwrap()
                .is_none()
        );
    }

    gateway.reset().await;
    Mock::given(method("POST"))
        .and(path("/message/batch_send"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "receipts": [] })))
        .expect(1)
        .mount(&gateway)
        .await;
    for _ in 0..2 {
        ingress
            .send_notification(
                builder
                    .clone()
                    .into_request_with_id(notification_id)
                    .with_conn_gateway(),
            )
            .await
            .unwrap();
    }
    let requests = gateway.received_requests().await.unwrap();
    assert_eq!(requests.len(), 1);
    let delivered: Value = requests[0].body_json().unwrap();
    assert_eq!(delivered["message_type"], "notification");
    assert_eq!(
        delivered["entities"],
        json!([{ "entity_type": "user", "entity_id": ACTIVE }])
    );
    assert_eq!(
        delivered["message"]["notification_id"],
        json!(notification_id)
    );
    assert_eq!(delivered["message"]["entity_id"], json!(CHANNEL));
    assert_eq!(delivered["message"]["state"], "unseen");
    assert_eq!(
        delivered["message"]["notification_metadata"]["tag"],
        "channel_message_send"
    );

    sqlx::query!(
        "UPDATE comms_channel_participants SET left_at = now() WHERE channel_id = $1 AND user_id = $2",
        CHANNEL,
        ACTIVE,
    )
    .execute(&db)
    .await
    .unwrap();
    let after_leaving = Uuid::now_v7();
    assert!(
        ingress
            .send_notification(
                builder
                    .into_request_with_id(after_leaving)
                    .with_conn_gateway(),
            )
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        repository
            .get_user_notification_by_id::<Value>(active, after_leaving)
            .await
            .unwrap()
            .is_none()
    );
}
