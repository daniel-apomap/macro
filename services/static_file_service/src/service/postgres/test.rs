use super::*;
use chrono::TimeZone;
use entity_access_core::service::EntityAccessServiceImpl;
use entity_access_outbound::PgAccessRepository;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use macro_user_id::user_id::MacroUserIdStr;

use crate::service::private_reads::PrivateFileReads;

fn metadata(id: Uuid) -> MetadataObject {
    MetadataObject {
        file_id: id.to_string(),
        owner_id: "macro|owner@example.com".to_string(),
        content_type: "image/png".to_string(),
        is_uploaded: true,
        last_accessed: Utc.with_ymd_and_hms(2026, 1, 2, 3, 4, 5).unwrap(),
        extension_data: Some(serde_json::json!({"width": 10})),
        file_name: "avatar.png".to_string(),
        s3_key: format!("file/{id}"),
    }
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_reserved_file_reads_back_pending_until_its_bytes_are_recorded(pool: PgPool) {
    let client = PgMetadataClient::new(pool);
    let id = Uuid::from_u128(1);
    client
        .put_metadata(metadata(id), Some(5), Purpose::Private)
        .await
        .unwrap();

    // A reservation is never uploaded, whatever the caller sent.
    let stored = client.get_metadata(&id.to_string()).await.unwrap().unwrap();
    assert!(!stored.is_uploaded);
    assert_eq!(stored.owner_id, "macro|owner@example.com");
    assert_eq!(stored.s3_key, format!("file/{id}"));
    assert_eq!(
        stored.extension_data,
        Some(serde_json::json!({"width": 10}))
    );

    let pending = client.pending_upload(id).await.unwrap().unwrap();
    assert_eq!(pending.content_length, Some(5));
    assert_eq!(pending.sha256, None);

    let digest = [7u8; 32];
    assert!(client.mark_uploaded(id, &digest).await.unwrap());
    // Recording the same bytes again succeeds; other bytes do not.
    assert!(client.mark_uploaded(id, &digest).await.unwrap());
    assert!(!client.mark_uploaded(id, &[8u8; 32]).await.unwrap());

    let stored = client.get_metadata(&id.to_string()).await.unwrap().unwrap();
    assert!(stored.is_uploaded);
    assert_eq!(
        client.pending_upload(id).await.unwrap().unwrap().sha256,
        Some(digest.to_vec())
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn unknown_and_malformed_ids_name_no_file(pool: PgPool) {
    let client = PgMetadataClient::new(pool);
    assert!(client.get_metadata("not-a-uuid").await.unwrap().is_none());
    assert!(
        client
            .get_metadata(&Uuid::from_u128(9).to_string())
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        !client
            .mark_uploaded(Uuid::from_u128(9), &[1u8; 32])
            .await
            .unwrap()
    );
    client.delete_metadata("not-a-uuid").await.unwrap();
    client
        .delete_metadata(&Uuid::from_u128(9).to_string())
        .await
        .unwrap();
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn bulk_reads_and_deletes_touch_only_the_named_files(pool: PgPool) {
    let client = PgMetadataClient::new(pool);
    let kept = Uuid::from_u128(1);
    let deleted = Uuid::from_u128(2);
    client
        .put_metadata(metadata(kept), None, Purpose::Private)
        .await
        .unwrap();
    client
        .put_metadata(metadata(deleted), None, Purpose::Private)
        .await
        .unwrap();

    let found = client
        .bulk_get_metadata(&[
            kept.to_string(),
            deleted.to_string(),
            "not-a-uuid".to_string(),
            Uuid::from_u128(3).to_string(),
        ])
        .await
        .unwrap();
    assert_eq!(found.len(), 2);
    assert_eq!(found[&kept.to_string()].file_name, "avatar.png");

    let deleted_id = deleted.to_string();
    let results = client
        .bulk_delete_metadata(&[deleted_id.as_str(), "not-a-uuid"])
        .await;
    assert_eq!(results.len(), 2);
    assert!(results.iter().all(Result::is_ok));
    assert!(client.get_metadata(&deleted_id).await.unwrap().is_none());
    assert!(
        client
            .get_metadata(&kept.to_string())
            .await
            .unwrap()
            .is_some()
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn channel_file_keeps_its_source_after_reposts_and_revocation(
    pool: PgPool,
) -> anyhow::Result<()> {
    sqlx::raw_sql(
        r#"
        ALTER TABLE comms_attachments ENABLE TRIGGER workspace_static_message_file;
        INSERT INTO comms_channels (id, name, channel_type, owner_id) VALUES
            ('10000000-0000-7000-8000-000000000001', 'Original', 'private', 'macro|owner@example.com'),
            ('10000000-0000-7000-8000-000000000002', 'Other room', 'private', 'macro|other@example.com');
        INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
            ('10000000-0000-7000-8000-000000000001', 'macro|owner@example.com', 'member'),
            ('10000000-0000-7000-8000-000000000001', 'macro|viewer@example.com', 'member'),
            ('10000000-0000-7000-8000-000000000002', 'macro|other@example.com', 'owner'),
            ('10000000-0000-7000-8000-000000000002', 'macro|owner@example.com', 'member');
        INSERT INTO comms_messages (id, sender_id, content, parent_entity_type, parent_entity_id) VALUES
            ('20000000-0000-7000-8000-000000000001', 'macro|owner@example.com', '', 'channel', '10000000-0000-7000-8000-000000000001'),
            ('20000000-0000-7000-8000-000000000002', 'macro|other@example.com', '', 'channel', '10000000-0000-7000-8000-000000000002'),
            ('20000000-0000-7000-8000-000000000003', 'macro|owner@example.com', '', 'channel', '10000000-0000-7000-8000-000000000002');
        "#,
    )
    .execute(&pool)
    .await?;
    let file = Uuid::from_u128(1);
    let id = file.to_string();
    let client = PgMetadataClient::new(pool.clone());
    client
        .put_metadata(metadata(file), Some(5), Purpose::Private)
        .await?;
    client.mark_uploaded(file, &[1; 32]).await?;
    let reads = PrivateFileReads::new(
        PgReadRepository::new(pool.clone(), "https://workspace.example.test/static-file"),
        EntityAccessServiceImpl::new(
            PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
        ),
    );
    let owner = MacroUserIdStr::try_from("macro|owner@example.com").unwrap();
    let viewer = MacroUserIdStr::try_from("macro|viewer@example.com").unwrap();
    let other = MacroUserIdStr::try_from("macro|other@example.com").unwrap();

    sqlx::query!(
        r#"INSERT INTO comms_attachments (id, message_id, entity_type, entity_id)
           VALUES ($1, '20000000-0000-7000-8000-000000000002', 'static/image', $2)"#,
        Uuid::now_v7(),
        id
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &other, None).await?.is_none());
    assert!(reads.read(&id, &viewer, None).await?.is_none());

    sqlx::query!(
        r#"INSERT INTO comms_attachments (id, message_id, entity_type, entity_id) VALUES
           ($1, '20000000-0000-7000-8000-000000000001', 'static/image', $3),
           ($2, '20000000-0000-7000-8000-000000000003', 'static/image', $3)"#,
        Uuid::now_v7(),
        Uuid::now_v7(),
        id
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &owner, None).await?.is_some());
    assert!(reads.read(&id, &viewer, None).await?.is_some());
    assert!(reads.read(&id, &other, None).await?.is_none());

    sqlx::query!(
        r#"UPDATE comms_channel_participants SET left_at = now()
           WHERE channel_id = '10000000-0000-7000-8000-000000000001'"#,
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_none());
    assert!(reads.read(&id, &owner, None).await?.is_none());
    assert!(reads.read(&id, &other, None).await?.is_none());
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn document_file_requires_live_access_and_a_live_source(pool: PgPool) -> anyhow::Result<()> {
    sqlx::raw_sql(
        r#"
        ALTER TABLE comms_attachments ENABLE TRIGGER workspace_static_message_file;
        INSERT INTO "Document" (id, name, "fileType", owner)
            VALUES ('10000000-0000-7000-8000-000000000001', 'Private note', 'md', 'macro|owner@example.com');
        INSERT INTO comms_messages (id, sender_id, content, parent_entity_type, parent_entity_id)
            VALUES ('20000000-0000-7000-8000-000000000001', 'macro|owner@example.com', '',
                    'document', '10000000-0000-7000-8000-000000000001');
        INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
            VALUES ('10000000-0000-7000-8000-000000000001', 'document', 'macro|viewer@example.com', 'user', 'view');
        "#,
    )
    .execute(&pool)
    .await?;

    let file = Uuid::from_u128(1);
    let id = file.to_string();
    let client = PgMetadataClient::new(pool.clone());
    client
        .put_metadata(metadata(file), None, Purpose::Private)
        .await?;
    client.mark_uploaded(file, &[1; 32]).await?;
    let reads = PrivateFileReads::new(
        PgReadRepository::new(pool.clone(), "https://workspace.example.test/static-file"),
        EntityAccessServiceImpl::new(
            PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
        ),
    );
    let viewer = MacroUserIdStr::try_from("macro|viewer@example.com").unwrap();

    sqlx::query!(
        r#"INSERT INTO comms_attachments (id, message_id, entity_type, entity_id)
           VALUES ($1, '20000000-0000-7000-8000-000000000001', 'static/image', $2)"#,
        Uuid::now_v7(),
        id
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_some());

    sqlx::query!(
        r#"UPDATE "Document" SET "deletedAt" = now()
           WHERE id = '10000000-0000-7000-8000-000000000001'"#,
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_none());

    sqlx::query!(
        r#"UPDATE "Document" SET "deletedAt" = NULL
           WHERE id = '10000000-0000-7000-8000-000000000001'"#,
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"DELETE FROM entity_access WHERE entity_id = '10000000-0000-7000-8000-000000000001'
             AND source_id = 'macro|viewer@example.com'"#,
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_none());

    sqlx::query!(
        r#"DELETE FROM comms_attachments WHERE message_id = '20000000-0000-7000-8000-000000000001'"#,
    )
    .execute(&pool)
    .await?;
    let owner = MacroUserIdStr::try_from("macro|owner@example.com").unwrap();
    assert!(reads.read(&id, &owner, None).await?.is_none());
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn only_the_current_picture_of_its_bound_profile_is_workspace_visible(
    pool: PgPool,
) -> anyhow::Result<()> {
    sqlx::raw_sql(
        r#"
        ALTER TABLE comms_channels ENABLE TRIGGER workspace_static_channel_picture;
        INSERT INTO macro_user (id, username, email, stripe_customer_id)
        VALUES ('10000000-0000-7000-8000-000000000001', 'owner', 'owner@example.com', 'fixture');
        INSERT INTO "User" (id, email, macro_user_id)
        VALUES ('macro|owner@example.com', 'owner@example.com', '10000000-0000-7000-8000-000000000001');
        INSERT INTO macro_user_email_verification (macro_user_id, email, is_verified)
        VALUES ('10000000-0000-7000-8000-000000000001', 'owner@example.com', true);
        INSERT INTO comms_channels (id, name, channel_type, owner_id)
        VALUES ('20000000-0000-7000-8000-000000000001', 'Private', 'private', 'macro|owner@example.com');
        "#,
    )
    .execute(&pool)
    .await?;
    let subject = Uuid::parse_str("10000000-0000-7000-8000-000000000001")?;
    let file = Uuid::from_u128(1);
    let id = file.to_string();
    let client = PgMetadataClient::new(pool.clone());
    client
        .put_metadata(metadata(file), None, Purpose::ProfilePicture(subject))
        .await?;
    let reads = PrivateFileReads::new(
        PgReadRepository::new(pool.clone(), "https://workspace.example.test/static-file"),
        EntityAccessServiceImpl::new(
            PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
        ),
    );
    let owner = MacroUserIdStr::try_from("macro|owner@example.com").unwrap();
    let viewer = MacroUserIdStr::try_from("macro|viewer@example.com").unwrap();
    let picture_url = format!("https://workspace.example.test/static-file/file/{id}");

    sqlx::query!(
        "INSERT INTO macro_user_info (macro_user_id, profile_picture) VALUES ($1, $2)",
        subject,
        picture_url
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_none());
    client.mark_uploaded(file, &[1; 32]).await?;
    assert!(reads.read(&id, &viewer, None).await?.is_some());

    let reuse = sqlx::query!(
        "UPDATE comms_channels SET profile_picture_id = $1 WHERE id = '20000000-0000-7000-8000-000000000001'",
        file
    )
    .execute(&pool)
    .await
    .unwrap_err();
    assert!(
        reuse
            .as_database_error()
            .is_some_and(|db| db.is_check_violation())
    );

    sqlx::query!(
        "UPDATE macro_user_info SET profile_picture = '' WHERE macro_user_id = $1",
        subject,
    )
    .execute(&pool)
    .await?;
    assert!(reads.read(&id, &viewer, None).await?.is_none());
    assert!(reads.read(&id, &owner, None).await?.is_none());
    assert!(reads.read(&id, &owner, Some(subject)).await?.is_some());
    Ok(())
}
