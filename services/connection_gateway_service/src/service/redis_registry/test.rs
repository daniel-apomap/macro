use super::*;
use crate::model::tracking::EntityConnectionExt;
use futures::StreamExt as _;
use macro_env_var::env_var;
use uuid::Uuid;

env_var! {
    struct ConnectionRegistryTestRedisUrl;
}

async fn repo() -> (redis::Client, RedisConnectionRepo) {
    let url = ConnectionRegistryTestRedisUrl::new().unwrap();
    let client = redis::Client::open(url.as_ref()).unwrap();
    assert!(matches!(
        client.get_connection_info().addr(),
        redis::ConnectionAddr::Unix(_)
    ));
    let repo = RedisConnectionRepo::new(client.get_connection_manager().await.unwrap());
    (client, repo)
}

#[tokio::test]
#[ignore = "requires a disposable local Redis or Dragonfly Unix socket"]
async fn two_gateways_track_refresh_and_remove_shared_entities() {
    let (client, first) = repo().await;
    let (_, second) = repo().await;
    let id = Uuid::new_v4().to_string();
    let second_id = Uuid::new_v4().to_string();
    let user = format!("macro|{id}@example.com");
    let channel = EntityType::Channel.with_entity_str(&id);
    let doc = EntityType::Document.with_entity_str(&id);
    let user_entity = EntityType::User.with_entity_str(&user);
    let entry = channel.clone().with_connection_str(&id);

    assert!(
        first
            .insert_connection_entry(entry.clone().with_user_str(&user))
            .await
            .is_err()
    );
    assert!(
        first
            .update_last_entity_ping(&entry, 42)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        first
            .remove_all_entries_for_by_connection_id(&id)
            .await
            .is_ok()
    );

    first
        .register_connection(
            user_entity
                .clone()
                .with_connection_str(&id)
                .with_user_str(&user),
        )
        .await
        .unwrap();
    second
        .register_connection(
            user_entity
                .clone()
                .with_connection_str(&second_id)
                .with_user_str(&user),
        )
        .await
        .unwrap();
    first
        .insert_connection_entry(entry.clone().with_user_str(&user))
        .await
        .unwrap();
    first
        .insert_connection_entry(doc.clone().with_connection_str(&id).with_user_str(&user))
        .await
        .unwrap();
    second
        .insert_connection_entry(
            channel
                .clone()
                .with_connection_str(&second_id)
                .with_user_str(&user),
        )
        .await
        .unwrap();
    assert_eq!(
        second.get_entries_by_entity(&channel).await.unwrap().len(),
        2
    );
    assert_eq!(second.get_entries_by_entity(&doc).await.unwrap().len(), 1);
    assert_eq!(
        second
            .get_entries_by_connection_id(&id)
            .await
            .unwrap()
            .len(),
        3
    );
    assert_eq!(second.get_connection(&id).await.unwrap().entity_id, user);

    let mut subscriber = client.get_async_pubsub().await.unwrap();
    let relay_channel = format!("gateway-registry-test:{id}");
    subscriber.subscribe(&relay_channel).await.unwrap();
    let redis_receipts = second.get_entries_by_entity(&channel).await.unwrap();
    let remote = redis_receipts
        .iter()
        .find(|r| r.connection_id == id)
        .unwrap();
    let _: usize = second
        .redis
        .clone()
        .publish(&relay_channel, &remote.connection_id)
        .await
        .unwrap();
    let message = tokio::time::timeout(
        std::time::Duration::from_secs(1),
        subscriber.on_message().next(),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(message.get_payload::<String>().unwrap(), id);

    let timestamp = 1_800_000_000_123;
    first
        .update_last_entity_ping(&entry, timestamp)
        .await
        .unwrap()
        .unwrap();
    first
        .update_user_connection_last_ping(&id, &user, timestamp)
        .await
        .unwrap();
    first.renew_connection_lease(&id).await.unwrap();
    assert_eq!(
        second
            .get_entry_for_connection_entity(entry.clone())
            .await
            .unwrap()
            .unwrap()
            .last_ping,
        Some(timestamp)
    );
    assert_eq!(
        second.get_connection(&id).await.unwrap().last_ping,
        Some(timestamp)
    );
    first.remove_entity(&entry).await.unwrap();
    first.remove_entity(&entry).await.unwrap();
    assert_eq!(
        second.get_entries_by_entity(&channel).await.unwrap()[0].connection_id,
        second_id
    );
    first
        .remove_all_entries_for_by_connection_id(&id)
        .await
        .unwrap();
    assert!(first.renew_connection_lease(&id).await.is_err());
    assert!(
        first
            .insert_connection_entry(entry.with_user_str(&user))
            .await
            .is_err()
    );
    assert!(second.get_entries_by_entity(&doc).await.unwrap().is_empty());
    assert_eq!(
        second.get_entries_by_entity(&user_entity).await.unwrap()[0].connection_id,
        second_id
    );
    second
        .remove_all_entries_for_by_connection_id(&second_id)
        .await
        .unwrap();
    assert!(
        first
            .get_entries_by_entity(&channel)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
#[ignore = "requires a disposable local Redis or Dragonfly Unix socket"]
async fn expired_connections_and_malformed_rows_do_not_hide_other_sockets() {
    let (_, repo) = repo().await;
    let first = Uuid::new_v4().to_string();
    let second = Uuid::new_v4().to_string();
    let channel = EntityType::Channel.with_entity_str(&first);
    let user = format!("macro|{first}@example.com");
    let user_entity = EntityType::User.with_entity_str(&user);
    for id in [&first, &second] {
        repo.register_connection(
            user_entity
                .clone()
                .with_connection_str(id)
                .with_user_str(&user),
        )
        .await
        .unwrap();
        repo.insert_connection_entry(channel.clone().with_connection_str(id).with_user_str(&user))
            .await
            .unwrap();
    }

    let channel_index = entity_key(EntityType::Channel, &first);
    let mut redis = repo.redis.clone();
    let hash = connection_key(&first);
    let _: () = redis
        .hset(&hash, &channel_index, "malformed")
        .await
        .unwrap();
    assert_eq!(
        repo.get_entries_by_entity(&channel).await.unwrap()[0].connection_id,
        second
    );
    let _: () = redis.pexpire_at(&hash, 1).await.unwrap();
    assert_eq!(
        repo.get_entries_by_entity(&channel).await.unwrap()[0].connection_id,
        second
    );
    assert!(repo.renew_connection_lease(&first).await.is_err());

    // A bad key type is an error for one pipelined HGET, not the whole entity.
    let _: () = redis.set(&hash, "wrong type").await.unwrap();
    assert_eq!(
        repo.get_entries_by_entity(&channel).await.unwrap()[0].connection_id,
        second
    );
    let _: () = redis.del(&hash).await.unwrap();

    let _: () = redis.zadd(&channel_index, &first, 0).await.unwrap();
    repo.renew_connection_lease(&second).await.unwrap();
    assert_eq!(
        redis
            .zrange::<_, Vec<String>>(&channel_index, 0, -1)
            .await
            .unwrap(),
        [second.clone()]
    );
    repo.remove_all_entries_for_by_connection_id(&second)
        .await
        .unwrap();
    assert!(!redis.exists::<_, bool>(&channel_index).await.unwrap());
}
