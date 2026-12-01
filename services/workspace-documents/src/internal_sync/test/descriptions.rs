use loro::ExportMode;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

use super::*;

const PROJECT: &str = "018f0000-0000-7000-8000-000000000031";

#[derive(Deserialize)]
struct Token {
    token: String,
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms"))
)]
async fn project_description_uses_live_access_and_survives_reconnect(
    owner: PgPool,
) -> anyhow::Result<()> {
    let dss_role = format!("fixture_dss_{}", Uuid::new_v4().simple());
    let room_role = format!("fixture_room_{}", Uuid::new_v4().simple());
    for role in [&dss_role, &room_role] {
        sqlx::raw_sql(&format!("CREATE ROLE {role} NOLOGIN NOINHERIT"))
            .execute(&owner)
            .await?;
    }
    let database = owner.connect_options();
    grant(
        &owner,
        include_str!("../../../../../infra/k8s/self-host/web/documents-grants.sql"),
        database.get_database().context("missing test database")?,
        &dss_role,
        &room_role,
    )
    .await?;
    let rooms = restricted_pool(&database, &room_role).await?;
    let owner_cookie = browser_cookie(OWNER, "018f0000-0000-7000-8000-000000000011")?;
    let reader_cookie = browser_cookie(READER, "018f0000-0000-7000-8000-000000000012")?;
    let verifier = Verifier::start(&[&owner_cookie, &reader_cookie]).await?;

    // Both listeners must tolerate the new migration without either opt-in
    // grant. The 404 is not a storage error masked by a successful seed.
    let off = workspace_with_verifier(rooms.clone(), false, verifier.client()?).await?;
    let disabled = Server::start(router(off.clone(), KEY)).await?;
    let public_disabled = Server::start(crate::api::router(off)).await?;
    let sync_disabled = disabled.client()?;
    assert!(!sync_disabled.exists(PROJECT).await?);
    assert!(
        sync_disabled
            .initialize_from_snapshot(PROJECT, store::SEED)
            .await
            .is_err()
    );
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    let token = |server: &Server, cookie: &str| {
        http.post(format!(
            "http://{}/dss/collab_surfaces/{PROJECT}/token",
            server.address
        ))
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, cookie)
    };
    assert_eq!(
        token(&public_disabled, &owner_cookie)
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );

    grant(
        &owner,
        include_str!(
            "../../../../../infra/k8s/self-host/storage-api/tasks-projects/descriptions/grants.sql"
        ),
        database.get_database().context("missing test database")?,
        &dss_role,
        &room_role,
    )
    .await?;
    let dss = restricted_pool(&database, &dss_role).await?;
    let mut a = workspace_with_verifier(rooms.clone(), false, verifier.client()?).await?;
    let mut b = workspace_with_verifier(rooms.clone(), false, verifier.client()?).await?;
    Arc::get_mut(&mut a)
        .context("unshared workspace")?
        .description_rooms_enabled = true;
    Arc::get_mut(&mut b)
        .context("unshared workspace")?
        .description_rooms_enabled = true;
    let private = Server::start(router(a.clone(), KEY)).await?;
    let public_a = Server::start(crate::api::router(a)).await?;
    let public_b = Server::start(crate::api::router(b)).await?;
    let sync = private.client()?;

    // DSS reserves the binding before its initiative exists, then seeds the
    // room over HTTP and marks the binding ready with its own restricted role.
    sqlx::query!(
        "INSERT INTO collab_surfaces (id, parent_entity_type, parent_entity_id, state, created_at, updated_at)
         VALUES ($1, 'initiative', $1, 'pending', now(), now())",
        PROJECT.parse::<Uuid>()?,
    )
    .execute(&dss)
    .await?;
    let seed = LoroDoc::from_snapshot(store::SEED)?;
    seed.get_map("root").insert("fixture", "Start")?;
    seed.commit();
    sync.initialize_from_snapshot(PROJECT, &seed.export(ExportMode::Snapshot)?)
        .await?;
    assert!(
        sync.initialize_from_snapshot(PROJECT, store::SEED)
            .await
            .unwrap_err()
            .is::<SnapshotAlreadyExists>()
    );
    assert!(!sync.exists(PROJECT).await?);
    assert!(sync.get_raw(PROJECT).await.is_err());
    assert!(sync.get_metadata(PROJECT).await.is_err());
    sqlx::query!(
        "UPDATE collab_surfaces SET state = 'ready' WHERE id = $1",
        PROJECT.parse::<Uuid>()?,
    )
    .execute(&dss)
    .await?;
    assert!(sync.exists(PROJECT).await?);
    assert!(!sync_disabled.exists(PROJECT).await?);
    assert_eq!(
        token(&public_disabled, &owner_cookie)
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );
    assert!(
        sqlx::query("SELECT snapshot FROM workspace_sync.initiative_description_rooms")
            .execute(&dss)
            .await
            .is_err()
    );

    let share = sqlx::query_scalar!(r#"INSERT INTO "SharePermission" DEFAULT VALUES RETURNING id"#)
        .fetch_one(&owner)
        .await?;
    sqlx::query!(
        "INSERT INTO initiative (id, name, owner_user_id, share_permission_id)
         VALUES ($1, 'Fixture project', $2, $3)",
        PROJECT.parse::<Uuid>()?,
        OWNER,
        share,
    )
    .execute(&owner)
    .await?;
    sqlx::query!(
        "INSERT INTO entity_access (entity_type, entity_id, source_type, source_id, access_level)
         VALUES ('initiative', $1, 'user', $2, 'owner')",
        PROJECT.parse::<Uuid>()?,
        OWNER,
    )
    .execute(&owner)
    .await?;
    assert_eq!(
        token(&public_b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    set_reader_level(&owner, "comment").await?;
    let reader_token: Token = token(&public_b, &reader_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let owner_token: Token = token(&public_a, &owner_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert!(matches!(
        connect_async(public_a.browser_socket(PROJECT, &owner_token.token, &reader_cookie)?).await,
        Err(WsError::Http(_))
    ));
    let (mut viewer, _) =
        connect_async(public_b.browser_socket(PROJECT, &reader_token.token, &reader_cookie)?)
            .await?;
    let doc = initial_sync(&mut viewer).await?;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&doc.get_deep_value().to_json())?["root"]["fixture"],
        "Start"
    );
    // Neither a commenter nor an old read-only grant promoted to Edit may write.
    set_reader_level(&owner, "edit").await?;
    let revision = doc.oplog_vv();
    doc.get_map("root").insert("fixture", "Denied")?;
    doc.commit();
    send_update(&mut viewer, &store::delta(&doc, &revision)?, "denied").await?;
    assert!(matches!(receive(&mut viewer).await?, Message::Close(_)));

    let editor_token: Token = token(&public_b, &reader_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let (mut editor, _) =
        connect_async(public_b.browser_socket(PROJECT, &editor_token.token, &reader_cookie)?)
            .await?;
    let (mut author, _) =
        connect_async(public_a.browser_socket(PROJECT, &owner_token.token, &owner_cookie)?).await?;
    let doc = initial_sync(&mut editor).await?;
    let observer = initial_sync(&mut author).await?;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&doc.get_deep_value().to_json())?["root"]["fixture"],
        "Start"
    );
    let revision = doc.oplog_vv();
    doc.get_map("root").insert("fixture", "Saved")?;
    doc.commit();
    let update = store::delta(&doc, &revision)?;
    send_update(&mut editor, &update, "allowed").await?;
    let Message::Binary(ack) = receive(&mut editor).await? else {
        anyhow::bail!("expected durable update acknowledgment");
    };
    assert!(matches!(
        FromRemote::deserialize(&ack[1..])?,
        FromRemote::RemoteUpdateAck { id: "allowed" }
    ));
    let Message::Binary(frame) = receive(&mut author).await? else {
        anyhow::bail!("expected update from the other replica");
    };
    let FromRemote::RemoteUpdate { update: relayed } = FromRemote::deserialize(&frame[1..])? else {
        anyhow::bail!("expected a room delta");
    };
    observer.import(&relayed)?;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&observer.get_deep_value().to_json())?["root"]["fixture"],
        "Saved"
    );

    set_reader_level(&owner, "view").await?;
    // A formerly editable socket must check the new level before committing.
    let revision = doc.oplog_vv();
    doc.get_map("root").insert("fixture", "Stale edit")?;
    doc.commit();
    send_update(&mut editor, &store::delta(&doc, &revision)?, "downgraded").await?;
    // The writer may first receive its previous update from NOTIFY.
    loop {
        match receive(&mut editor).await? {
            Message::Close(_) => break,
            Message::Binary(frame) => assert!(!matches!(
                FromRemote::deserialize(&frame[1..])?,
                FromRemote::RemoteUpdateAck { id: "downgraded" }
            )),
            _ => {}
        }
    }

    let (mut open_viewer, _) =
        connect_async(public_b.browser_socket(PROJECT, &reader_token.token, &reader_cookie)?)
            .await?;
    let cold = initial_sync(&mut open_viewer).await?;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&cold.get_deep_value().to_json())?["root"]["fixture"],
        "Saved"
    );
    sqlx::query!(
        "DELETE FROM entity_access WHERE entity_type = 'initiative' AND entity_id = $1
         AND source_type = 'user' AND source_id = $2",
        PROJECT.parse::<Uuid>()?,
        READER,
    )
    .execute(&owner)
    .await?;
    sqlx::query!(
        "SELECT pg_notify($1,$2)",
        store::description::WAKE_CHANNEL,
        PROJECT
    )
    .execute(&owner)
    .await?;
    assert!(matches!(
        receive(&mut open_viewer).await?,
        Message::Close(_)
    ));
    assert_eq!(
        token(&public_b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    assert!(matches!(
        connect_async(public_b.browser_socket(PROJECT, &reader_token.token, &reader_cookie)?).await,
        Err(WsError::Http(_))
    ));
    sqlx::query!(
        "UPDATE collab_surfaces SET deleted_at = now() WHERE id = $1",
        PROJECT.parse::<Uuid>()?,
    )
    .execute(&dss)
    .await?;
    assert!(!sync.exists(PROJECT).await?);
    assert!(
        sync.initialize_from_snapshot(PROJECT, store::SEED)
            .await
            .is_err()
    );

    drop((public_a, public_b, private, public_disabled, disabled));
    rooms.close().await;
    dss.close().await;
    for role in [dss_role, room_role] {
        sqlx::raw_sql(&format!("DROP OWNED BY {role}; DROP ROLE {role};"))
            .execute(&owner)
            .await?;
    }
    Ok(())
}

async fn set_reader_level(pool: &PgPool, level: &str) -> anyhow::Result<()> {
    sqlx::query!(
        r#"INSERT INTO entity_access (entity_type, entity_id, source_type, source_id, access_level)
           VALUES ('initiative', $1, 'user', $2, $3::text::"AccessLevel")
           ON CONFLICT (entity_id, entity_type, source_type, source_id)
             WHERE granted_from_project_id IS NULL
           DO UPDATE SET access_level = EXCLUDED.access_level"#,
        PROJECT.parse::<Uuid>()?,
        READER,
        level,
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn grant(
    pool: &PgPool,
    script: &str,
    database: &str,
    dss: &str,
    room: &str,
) -> anyhow::Result<()> {
    let sql = script
        .replace("\\set ON_ERROR_STOP on", "")
        .replace(":\"DBNAME\"", &format!("\"{database}\""))
        .replace(":\"storage_role\"", dss)
        .replace(":\"documents_role\"", room);
    sqlx::raw_sql(&sql).execute(pool).await?;
    Ok(())
}

async fn restricted_pool(options: &PgConnectOptions, role: &str) -> anyhow::Result<PgPool> {
    let assume = format!("SET SESSION AUTHORIZATION {role}");
    Ok(PgPoolOptions::new()
        .after_connect(move |conn, _| {
            let assume = assume.clone();
            Box::pin(async move {
                sqlx::query(&assume).execute(conn).await?;
                Ok(())
            })
        })
        .connect_with(options.clone())
        .await?)
}
