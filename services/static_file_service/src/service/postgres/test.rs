use super::*;
use chrono::TimeZone;
use entity_access_core::service::EntityAccessServiceImpl;
use entity_access_outbound::PgAccessRepository;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use macro_user_id::user_id::MacroUserIdStr;

use crate::service::cleanup::{self, UploadObjects};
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
async fn cleanup_skips_live_bound_recent_and_misdirected_files(pool: PgPool) -> Result<()> {
    let client = PgMetadataClient::new(pool.clone());
    let live = Uuid::now_v7();
    let bound = Uuid::now_v7();
    let recent = Uuid::now_v7();
    let wrong_key = Uuid::now_v7();
    let abandoned = Uuid::now_v7();
    for id in [live, bound, recent, wrong_key, abandoned] {
        let mut file = metadata(id);
        if id == wrong_key {
            file.s3_key = format!("file/{live}/variant");
        }
        client.put_metadata(file, None, Purpose::Private).await?;
    }
    sqlx::query!(
        r#"UPDATE workspace_static_files.files
           SET created_at = now() - interval '2 days',
               source_kind = CASE WHEN file_id = $1 THEN 'message' END,
               source_id = CASE WHEN file_id = $1 THEN 'source' END
           WHERE file_id <> $2"#,
        bound,
        recent,
    )
    .execute(&pool)
    .await?;

    // Completion wins first. Cleanup must not even request this object's deletion.
    assert!(client.mark_uploaded(live, &[1; 32]).await?);
    let alias = MetadataObject {
        s3_key: format!("file/{live}"),
        ..metadata(Uuid::now_v7())
    };
    assert!(
        client
            .put_metadata(alias, None, Purpose::Private)
            .await
            .is_err()
    );

    assert_eq!(client.claim_abandoned().await?, [abandoned]);
    assert!(client.claim_abandoned().await?.is_empty());
    client
        .finish_cleanup(&[live, bound, recent, wrong_key, abandoned])
        .await?;
    for id in [live, bound, recent, wrong_key] {
        assert!(client.pending_upload(id).await?.is_some());
    }
    assert!(client.mark_uploaded(live, &[1; 32]).await?);
    assert!(client.get_metadata(&abandoned.to_string()).await?.is_none());
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn cleanup_fences_an_inflight_put_and_retries_only_failed_deletes(
    pool: PgPool,
) -> Result<()> {
    struct Objects {
        fail: Option<Uuid>,
        deleted: std::sync::Mutex<Vec<Uuid>>,
    }
    impl UploadObjects for Objects {
        async fn delete_original(&self, id: Uuid) -> Result<()> {
            anyhow::ensure!(Some(id) != self.fail, "object storage unavailable");
            self.deleted.lock().unwrap().push(id);
            Ok(())
        }
    }
    let client = PgMetadataClient::new(pool.clone());
    let failed = Uuid::now_v7();
    let absent = Uuid::now_v7();
    for id in [failed, absent] {
        client
            .put_metadata(metadata(id), None, Purpose::ProfilePicture(Uuid::now_v7()))
            .await?;
    }
    // The PUT has read the reservation, but has not yet recorded its digest.
    assert!(client.pending_upload(failed).await?.is_some());
    sqlx::query!("UPDATE workspace_static_files.files SET created_at = now() - interval '2 days'")
        .execute(&pool)
        .await?;
    let mut objects = Objects {
        fail: Some(failed),
        deleted: Default::default(),
    };
    cleanup::sweep(&client, &objects).await?;
    assert_eq!(*objects.deleted.lock().unwrap(), [absent]);
    assert!(client.get_metadata(&absent.to_string()).await?.is_none());
    assert!(client.get_metadata(&failed.to_string()).await?.is_some());
    assert!(client.pending_upload(failed).await?.is_none());
    assert!(!client.mark_uploaded(failed, &[1; 32]).await?);
    // Even a pre-upgrade writer cannot record success after a claim.
    let error = sqlx::query!(
        "UPDATE workspace_static_files.files SET is_uploaded = true, sha256 = $2 WHERE file_id = $1",
        failed,
        &[1u8; 32][..],
    )
    .execute(&pool)
    .await
    .unwrap_err();
    assert!(
        error
            .as_database_error()
            .is_some_and(|db| db.is_check_violation())
    );

    objects.fail = None;
    cleanup::sweep(&client, &objects).await?;
    assert!(client.get_metadata(&failed.to_string()).await?.is_some());
    sqlx::query!(
        "UPDATE workspace_static_files.files SET cleanup_claimed_at = now() - interval '2 days' WHERE file_id = $1",
        failed,
    )
    .execute(&pool)
    .await?;
    cleanup::sweep(&client, &objects).await?;
    assert_eq!(*objects.deleted.lock().unwrap(), [absent, failed]);
    assert!(client.get_metadata(&failed.to_string()).await?.is_none());
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn cleanup_caps_each_page_and_skips_a_locked_completion(pool: PgPool) -> Result<()> {
    let client = PgMetadataClient::new(pool.clone());
    for i in 1..=34 {
        client
            .put_metadata(metadata(Uuid::from_u128(i)), None, Purpose::Private)
            .await?;
    }
    sqlx::query!("UPDATE workspace_static_files.files SET created_at = now() - interval '2 days'")
        .execute(&pool)
        .await?;
    let mut upload = pool.begin().await?;
    sqlx::query!(
        "UPDATE workspace_static_files.files SET is_uploaded = true, sha256 = $2 WHERE file_id = $1",
        Uuid::from_u128(1),
        &[1u8; 32][..],
    )
    .execute(&mut *upload)
    .await?;
    let page =
        tokio::time::timeout(std::time::Duration::from_secs(5), client.claim_abandoned()).await??;
    assert_eq!(page.len(), 31);
    assert!(!page.contains(&Uuid::from_u128(1)));
    upload.commit().await?;
    assert_eq!(client.claim_abandoned().await?.len(), 2);
    assert!(client.claim_abandoned().await?.is_empty());
    Ok(())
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
