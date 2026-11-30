use documents::domain::private_file::copy::NativeCopySource;
use entity_access::domain::models::EditAccessLevel;
use loro::{Container, LoroMap, LoroText, ValueOrContainer};
use macro_sync_service_jwt::folder_copy::{CopyBinding, issue};
use projects::domain::duplicate::folders_only::FolderSnapshot;

use super::*;

const ROOT: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74def");

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms"))
)]
async fn stage_and_publish_only_current_plain_note(pool: PgPool) -> anyhow::Result<()> {
    let mut app = workspace(pool.clone()).await?;
    Arc::get_mut(&mut app)
        .context("fixture workspace was shared")?
        .native_folder_copy_enabled = true;
    let server = Server::start(router(app.clone(), KEY)).await?;
    let client = server.client()?;
    let staging_client = sync_service_client::FolderCopyClient::new(
        &format!("http://{}", server.address),
        KEY.to_str()?,
    )?;
    let owner = crate::service::User::try_from(OWNER.to_owned())?;
    let source = Uuid::parse_str(SOURCE)?;
    sqlx::query!(
        r#"INSERT INTO "Project" (id, name, "userId") VALUES ($1, 'Source folder', $2)"#,
        ROOT.to_string(),
        OWNER
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
        VALUES ($1, 'project', $2, 'user', 'owner'), ($1, 'project', $3, 'user', 'view')"#,
        ROOT,
        OWNER,
        READER
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"UPDATE "Document" SET "projectId" = $2, uploaded = true,
        "contentState" = 'ready', "contentLocation" = 'sync_service' WHERE id = $1"#,
        SOURCE,
        ROOT.to_string()
    )
    .execute(&pool)
    .await?;
    client.initialize_from_snapshot(SOURCE, store::SEED).await?;

    let doc = LoroDoc::from_snapshot(store::SEED)?;
    doc.set_peer_id(77)?;
    let initial = doc.oplog_vv();
    let Some(ValueOrContainer::Container(Container::MovableList(paragraphs))) =
        doc.get_map("root").get("children")
    else {
        anyhow::bail!("expected paragraphs")
    };
    let Some(ValueOrContainer::Container(Container::Map(paragraph))) = paragraphs.get(0) else {
        anyhow::bail!("expected paragraph")
    };
    let Some(ValueOrContainer::Container(Container::MovableList(runs))) = paragraph.get("children")
    else {
        anyhow::bail!("expected text runs")
    };
    let run = runs.push_container(LoroMap::new())?;
    run.insert_container("$", LoroMap::new())?
        .insert("id", "original-text-node")?;
    run.insert("type", "text")?;
    run.insert("version", 1)?;
    run.insert("mode", "normal")?;
    let text = run.insert_container("text", LoroText::new())?;
    text.insert(0, "Deleted fixture text")?;
    doc.commit();
    text.delete(0, text.len_unicode())?;
    text.insert(0, "Persisted in the update tail")?;
    let mut replica = store::Replica::new();
    let edit = app.receipt::<EditAccessLevel>(&owner, source).await?;
    store::append(
        &pool,
        store::Writer::Full(edit),
        &mut replica,
        &[&store::delta(&doc, &initial)?],
        &app.lexical,
    )
    .await?;

    let stage = |actor: &str, destination: Uuid, copy: Uuid| {
        issue(
            CopyBinding {
                caller: actor.into(),
                root: ROOT.to_string(),
                source: SOURCE.into(),
                source_folder: ROOT.to_string(),
                destination: destination.to_string(),
                copy: copy.to_string(),
            },
            SIGNING_KEY,
        )
        .context("issue fixture permit")
    };
    let denied = stage(READER, Uuid::now_v7(), Uuid::now_v7())?;
    assert!(
        staging_client
            .stage_folder_copy(source, &denied, Default::default())
            .await?
            .is_none()
    );

    let stale = (Uuid::now_v7(), Uuid::now_v7());
    let permit = stage(OWNER, stale.0, stale.1)?;
    let ticket = staging_client
        .stage_folder_copy(source, &permit, Default::default())
        .await?
        .context("stage before edit")?;
    assert!(
        staging_client
            .stage_folder_copy(source, &permit, Default::default())
            .await?
            .is_none()
    );
    let before = doc.oplog_vv();
    text.insert(text.len_unicode(), " and edited")?;
    // Hold the same durable row lock an append transaction uses. A publish
    // must fail immediately rather than wait with destination metadata locks.
    let mut writer = pool.begin().await?;
    sqlx::query!(
        "UPDATE workspace_sync.rooms SET head=head WHERE document_id=$1",
        SOURCE
    )
    .execute(&mut *writer)
    .await?;
    let lock_error = publish(&app, &owner, ticket, stale)
        .await
        .expect_err("copy during room write");
    assert_eq!(
        lock_error
            .downcast_ref::<sqlx::Error>()
            .and_then(sqlx::Error::as_database_error)
            .and_then(|error| error.code())
            .as_deref(),
        Some("55P03")
    );
    writer.rollback().await?;
    let edit = app.receipt::<EditAccessLevel>(&owner, source).await?;
    store::append(
        &pool,
        store::Writer::Full(edit),
        &mut replica,
        &[&store::delta(&doc, &before)?],
        &app.lexical,
    )
    .await?;
    assert!(!publish(&app, &owner, ticket, stale).await?);

    let media_copy = (Uuid::now_v7(), Uuid::now_v7());
    let media_permit = stage(OWNER, media_copy.0, media_copy.1)?;
    let ticket = staging_client
        .stage_folder_copy(source, &media_permit, Default::default())
        .await?
        .context("stage before attachment reservation")?;
    let media = Uuid::now_v7();
    sqlx::query!(
        "INSERT INTO workspace_sync.media(id,document_id,uploader,sha256,content_type,size)
         VALUES ($1,$2,$3,$4,'image/png',1)",
        media,
        SOURCE,
        OWNER,
        &[0u8; 32][..],
    )
    .execute(&pool)
    .await?;
    assert!(!publish(&app, &owner, ticket, media_copy).await?);
    assert!(
        staging_client
            .stage_folder_copy(
                source,
                &stage(OWNER, Uuid::now_v7(), Uuid::now_v7())?,
                Default::default()
            )
            .await?
            .is_none()
    );
    sqlx::query!("DELETE FROM workspace_sync.media WHERE id=$1", media)
        .execute(&pool)
        .await?;

    let expired = (Uuid::now_v7(), Uuid::now_v7());
    let ticket = staging_client
        .stage_folder_copy(
            source,
            &stage(OWNER, expired.0, expired.1)?,
            Default::default(),
        )
        .await?
        .context("stage before expiry")?;
    sqlx::query!(
        "UPDATE workspace_sync.folder_copy_tickets SET expires_at = now() WHERE ticket = $1",
        ticket
    )
    .execute(&pool)
    .await?;
    assert!(!publish(&app, &owner, ticket, expired).await?);

    let current = (Uuid::now_v7(), Uuid::now_v7());
    let ticket = staging_client
        .stage_folder_copy(
            source,
            &stage(OWNER, current.0, current.1)?,
            Default::default(),
        )
        .await?
        .context("stage current revision")?;
    let wrong_target = Uuid::now_v7();
    assert!(!publish(&app, &owner, ticket, (wrong_target, current.1)).await?);
    assert!(publish(&app, &owner, ticket, current).await?);
    assert!(!publish(&app, &owner, ticket, (Uuid::now_v7(), current.1)).await?);
    let copied = client.get_raw(&current.0.to_string()).await?;
    assert!(copied.contains("Persisted in the update tail and edited"));
    assert!(!copied.contains("Deleted fixture text") && !copied.contains("original-text-node"));
    let metadata = client.get_metadata(&current.0.to_string()).await?;
    assert_eq!(metadata.peers.len(), 1);
    assert_ne!(metadata.peers[0].peer_id, "77");
    assert_eq!(metadata.peers[0].user_id, "system");
    let viewer = crate::service::User::try_from(READER.to_owned())?;
    assert!(
        app.receipt::<entity_access::domain::models::ViewAccessLevel>(&viewer, current.0)
            .await
            .is_err()
    );
    assert_eq!(
        sqlx::query_scalar!(
            "SELECT wanted FROM workspace_sync.search_documents WHERE document_id = $1",
            current.0.to_string(),
        )
        .fetch_one(&pool)
        .await?,
        0,
    );
    assert_eq!(
        sqlx::query_scalar!(r#"SELECT count(*) AS "count!" FROM "Project""#)
            .fetch_one(&pool)
            .await?,
        2
    );
    for rejected in [stale.0, media_copy.0, expired.0, wrong_target] {
        assert!(
            !sqlx::query_scalar!(
                r#"SELECT EXISTS(SELECT 1 FROM "Document" WHERE id=$1) AS "exists!""#,
                rejected.to_string()
            )
            .fetch_one(&pool)
            .await?
        );
    }
    Ok(())
}

async fn publish(
    app: &Workspace,
    owner: &crate::service::User,
    ticket: Uuid,
    (destination, copy): (Uuid, Uuid),
) -> anyhow::Result<bool> {
    let mut tx = app.pool.begin().await?;
    // Exercise the same concrete project repository used by the DSS
    // publication transaction, rather than exposing service internals here.
    use bots::outbound::pg_bots_repo::PgBotsRepo;
    use entity_registry::OwnerGrantPolicy;
    use entity_registry_db_utils::OwnedEntityRegistrar;
    let repo = projects::outbound::PgProjectRepo::new(
        app.pool.clone(),
        OwnedEntityRegistrar::new(OwnerGrantPolicy::new(PgBotsRepo::new(app.pool.clone()))),
    );
    let (_, folders) = repo
        .insert_folders_in(
            &mut tx,
            owner,
            vec![FolderSnapshot {
                id: ROOT.to_string(),
                parent_id: None,
                name: "New folder".into(),
                owner: owner.to_string(),
                depth: 0,
                pending: false,
                has_documents: true,
                has_other_items: false,
            }],
        )
        .await?;
    let source = NativeCopySource {
        id: Uuid::parse_str(SOURCE)?,
        name: "New note".into(),
        project_id: ROOT.to_string(),
    };
    app.repo
        .insert_private_note_copy(
            &mut tx,
            owner,
            Uuid::parse_str(&folders[0].id)?,
            &source,
            destination,
        )
        .await?;
    let installed = sqlx::query_scalar!(
        r#"SELECT workspace_sync.install_folder_copy_room($1,$2,$3,$4,$5,$6) AS "installed!""#,
        ticket,
        copy,
        OWNER,
        ROOT,
        source.id,
        destination,
    )
    .fetch_one(&mut *tx)
    .await?;
    if installed {
        tx.commit().await?;
    } else {
        tx.rollback().await?;
    }
    Ok(installed)
}
