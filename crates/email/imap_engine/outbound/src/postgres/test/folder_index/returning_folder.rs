//! A folder missing from one LIST and listed again at the same epoch: some servers
//! leave folders out for a moment. Its mail is the same mail and keeps its ids.
use super::audit2::*;
use super::*;

/// Messages of the index that no location and no reservation refers to: a read of
/// one can only fail.
async fn unreachable_messages(pool: &PgPool, link: Uuid) -> Vec<String> {
    sqlx::query_scalar!(
        r#"SELECT key FROM imap_state_entries e
        WHERE link_id = $1 AND kind = 'message'
            AND NOT EXISTS (SELECT 1 FROM imap_message_locations l
                WHERE l.link_id = e.link_id AND l.message_id = e.key)
            AND NOT EXISTS (SELECT 1 FROM imap_move_reservations r
                WHERE r.link_id = e.link_id AND r.message_id = e.key)
        ORDER BY key"#,
        link
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn stored_messages(pool: &PgPool, link: Uuid) -> i64 {
    sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM imap_state_entries WHERE link_id = $1 AND kind = 'message'"#,
        link
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[sqlx::test(migrations = false)]
async fn a_folder_missing_from_one_listing_keeps_its_message_ids(pool: PgPool) {
    schema(&pool).await;
    let binding = binding(&pool).await;
    let server = two_folders(ServerCaps::default());
    server.with(|s| {
        for n in 100..=180 {
            s.append("Archive", FakeMessage::numbered(n));
        }
    });
    let engine = engine(Arc::new(PgRepository::new(pool.clone())), &server);
    settle(&engine, binding).await;
    let before = live_locations(&pool, binding.link_id).await;
    assert_eq!(before.len(), 82);
    let archive = server.with(|s| s.folders.remove("Archive").unwrap());
    pass(&engine, binding).await;
    assert_eq!(live_locations(&pool, binding.link_id).await.len(), 1);
    server.with(|s| s.folders.insert("Archive".into(), archive));
    settle(&engine, binding).await;
    assert_eq!(live_locations(&pool, binding.link_id).await, before);
    assert!(
        unreachable_messages(&pool, binding.link_id)
            .await
            .is_empty()
    );
    assert_eq!(stored_messages(&pool, binding.link_id).await, 82);
    assert!(reservations(&pool, binding.link_id).await.is_empty());
}

/// Servers that never change UIDVALIDITY reuse a deleted folder's UIDs: another
/// message at a known UID takes its own id, and the old one still expires.
#[sqlx::test(migrations = false)]
async fn another_message_at_a_returning_folders_uid_takes_its_own_id(pool: PgPool) {
    schema(&pool).await;
    let binding = binding(&pool).await;
    let server = two_folders(ServerCaps::default());
    server.with(|s| {
        s.append("Archive", FakeMessage::numbered(100));
    });
    let engine = engine(Arc::new(PgRepository::new(pool.clone())), &server);
    settle(&engine, binding).await;
    let old = live_locations(&pool, binding.link_id).await[0].2.clone();
    let mut archive = server.with(|s| s.folders.remove("Archive").unwrap());
    pass(&engine, binding).await;
    archive.messages.clear();
    archive.uid_next = 1;
    server.with(|s| {
        s.folders.insert("Archive".into(), archive);
        s.append("Archive", FakeMessage::numbered(200));
    });
    settle(&engine, binding).await;
    let new = live_locations(&pool, binding.link_id).await[0].2.clone();
    assert_ne!(new, old);
    assert!(
        unreachable_messages(&pool, binding.link_id)
            .await
            .is_empty()
    );
    engine
        .sync_at(
            binding,
            SyncScope::All,
            Utc::now() + chrono::Duration::days(2),
        )
        .await
        .unwrap();
    assert_eq!(stored_messages(&pool, binding.link_id).await, 2);
    assert!(reservations(&pool, binding.link_id).await.is_empty());
}
