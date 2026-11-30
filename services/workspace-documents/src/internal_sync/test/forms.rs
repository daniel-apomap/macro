use ::forms::domain::{
    collaboration::{read_layout, replace_layout, seed_layout},
    models::FormLayout,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use loro::{ExportMode, VersionVector};
use sync_service_client::document_state::{DocumentStateError, DocumentUpdate};

use super::*;

const FORM: &str = "018f0000-0000-7000-8000-000000000024";
const HOSTED: &str = "018f0000-0000-7000-8000-000000000025";

fn layout(title: &str, description: &str) -> anyhow::Result<FormLayout> {
    Ok(serde_json::from_value(serde_json::json!({
        "sections": [{
            "id": "018f0000-0000-7000-8000-000000000027",
            "kind": "questions",
            "title": title,
            "description": description,
            "questions": [],
        }],
    }))?)
}

#[derive(Deserialize)]
struct Token {
    token: String,
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms", "forms"))
)]
async fn form_drafts_share_durable_state_and_keep_document_and_user_grants_separate(
    pool: PgPool,
) -> anyhow::Result<()> {
    let owner_cookie = browser_cookie(OWNER, "018f0000-0000-7000-8000-000000000011")?;
    let reader_cookie = browser_cookie(READER, "018f0000-0000-7000-8000-000000000012")?;
    let verifier = Verifier::start(&[&owner_cookie, &reader_cookie]).await?;
    let a = workspace_with_verifier(pool.clone(), true, verifier.client()?).await?;
    let b = workspace_with_verifier(pool.clone(), true, verifier.client()?).await?;
    let private = Server::start(router(a.clone(), KEY)).await?;
    let public_a = Server::start(crate::api::router(a)).await?;
    let public_b = Server::start(crate::api::router(b)).await?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    let sync = private.client()?;
    let seed = seed_layout(&layout("Seed", "Start")?)?;
    sync.initialize_from_snapshot(FORM, &seed).await?;
    // An initialization lost after the write but before DSS marks ready is
    // safe to retry, even with a seed using a different Loro peer.
    assert!(
        sync.initialize_from_snapshot(FORM, &seed_layout(&layout("Other", "Seed")?)?)
            .await
            .unwrap_err()
            .is::<SnapshotAlreadyExists>()
    );
    assert!(sync.initialize_from_snapshot(HOSTED, &seed).await.is_err());
    assert!(sync.initialize_from_snapshot(MISSING, &seed).await.is_err());
    assert!(!sync.exists(FORM).await?);
    sqlx::query!(
        "UPDATE collab_surfaces SET state = 'ready' WHERE id = $1",
        FORM.parse::<Uuid>()?,
    )
    .execute(&pool)
    .await?;
    assert!(sync.exists(FORM).await?);

    let read = encode_permission_token(None, FORM.into(), AccessLevel::View, SIGNING_KEY, None)?;
    let write = encode_permission_token(None, FORM.into(), AccessLevel::Edit, SIGNING_KEY, None)?;
    let state = sync.document_state(FORM, &read).await?;
    assert_eq!(
        read_layout(&state.snapshot)?.layout,
        layout("Seed", "Start")?
    );
    assert_eq!(
        VersionVector::decode(&state.revision)?,
        VersionVector::decode(&read_layout(&state.snapshot)?.revision)?,
    );
    assert!(matches!(
        sync.document_state(HOSTED, &read).await,
        Err(DocumentStateError::Unauthorized)
    ));
    let state_path = format!("/document/{FORM}/state?shallow=true");
    assert_eq!(
        http.get(format!("http://{}{state_path}", private.address))
            .bearer_auth(read.as_str())
            .send()
            .await?
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        http.get(format!("http://{}{state_path}", public_a.address))
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );
    let token = |server: &Server, cookie: &str| {
        http.post(format!(
            "http://{}/dss/collab_surfaces/{FORM}/token",
            server.address
        ))
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, cookie)
    };
    assert_eq!(
        token(&public_b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    set_channel_access(&pool, "edit").await?;
    let owner_token: Token = token(&public_a, &owner_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let reader_token: Token = token(&public_b, &reader_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    assert!(matches!(
        sync.document_state(FORM, &owner_token.token.clone().into())
            .await,
        Err(DocumentStateError::Unauthorized)
    ));
    let legacy_human = encode_permission_token(
        Some(OWNER.into()),
        FORM.into(),
        AccessLevel::Edit,
        SIGNING_KEY,
        None,
    )?;
    assert!(matches!(
        sync.document_state(FORM, &legacy_human).await,
        Err(DocumentStateError::Unauthorized)
    ));
    for request in [
        public_b.browser_socket(FORM, &owner_token.token, &reader_cookie)?,
        public_a.browser_socket(FORM, legacy_human.as_str(), &owner_cookie)?,
        public_a.browser_socket(SOURCE, &owner_token.token, &owner_cookie)?,
        private
            .socket_url(FORM, &owner_token.token)
            .into_client_request()?,
    ] {
        assert!(matches!(
            connect_async(request).await,
            Err(WsError::Http(_))
        ));
    }

    let (mut owner, _) =
        connect_async(public_a.browser_socket(FORM, &owner_token.token, &owner_cookie)?).await?;
    let (mut reader, _) =
        connect_async(public_b.browser_socket(FORM, &reader_token.token, &reader_cookie)?).await?;
    let owner_doc = initial_sync(&mut owner).await?;
    let reader_doc = initial_sync(&mut reader).await?;
    let a_edit = replace_layout(&seed, &layout("Owner", "Start")?)?;
    let b_edit = replace_layout(&seed, &layout("Seed", "Editor")?)?;
    let stale = replace_layout(&state.snapshot, &layout("Stale", "Start")?)?;
    tokio::try_join!(
        send_update(&mut owner, &a_edit.update, "owner"),
        send_update(&mut reader, &b_edit.update, "editor"),
    )?;
    let merged = layout("Owner", "Editor")?;
    tokio::try_join!(
        converge(&mut owner, &owner_doc, Some("owner"), &merged),
        converge(&mut reader, &reader_doc, Some("editor"), &merged),
    )?;
    assert_eq!(
        sync.update_document(FORM, &write, &stale.expected_revision, &stale.update)
            .await?,
        DocumentUpdate::Conflict
    );
    let current = sync.document_state(FORM, &read).await?;
    assert_eq!(read_layout(&current.snapshot)?.layout, merged);
    let server_layout = layout("Owner", "Published by DSS")?;
    let replacement = replace_layout(&current.snapshot, &server_layout)?;
    assert!(matches!(
        sync.update_document(
            FORM,
            &read,
            &replacement.expected_revision,
            &replacement.update
        )
        .await,
        Err(DocumentStateError::Forbidden)
    ));
    let update = || {
        http.post(format!("http://{}/document/{FORM}/update", private.address))
            .header(KEY_HEADER, KEY)
            .bearer_auth(write.as_str())
            .json(&serde_json::json!({
                "expectedRevision": STANDARD.encode(&replacement.expected_revision),
                "update": STANDARD.encode(&replacement.update),
            }))
    };
    let (first, retry) = tokio::try_join!(update().send(), update().send())?;
    let first: serde_json::Value = first.error_for_status()?.json().await?;
    let retry: serde_json::Value = retry.error_for_status()?.json().await?;
    let revision = |body: &serde_json::Value| -> anyhow::Result<VersionVector> {
        let encoded = body["revision"].as_str().context("missing revision")?;
        Ok(VersionVector::decode(&STANDARD.decode(encoded)?)?)
    };
    assert_eq!(revision(&first)?, revision(&retry)?);
    assert_ne!(first["applied"].as_bool(), retry["applied"].as_bool());
    assert!(first["applied"].is_boolean() && retry["applied"].is_boolean());
    tokio::try_join!(
        converge(&mut owner, &owner_doc, None, &server_layout),
        converge(&mut reader, &reader_doc, None, &server_layout),
    )?;

    set_channel_access(&pool, "view").await?;
    assert_eq!(
        token(&public_b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    let current = sync.document_state(FORM, &read).await?;
    let denied = replace_layout(&current.snapshot, &layout("Revoked edit", "")?)?;
    send_update(&mut reader, &denied.update, "revoked").await?;
    loop {
        match receive(&mut reader).await? {
            Message::Close(_) => break,
            Message::Binary(frame) => assert!(!matches!(
                FromRemote::deserialize(&frame[1..])?,
                FromRemote::RemoteUpdateAck { id: "revoked" }
            )),
            _ => {}
        }
    }
    assert!(matches!(
        connect_async(public_b.browser_socket(FORM, &reader_token.token, &reader_cookie)?).await,
        Err(WsError::Http(_))
    ));
    let (mut cold, _) =
        connect_async(public_b.browser_socket(FORM, &owner_token.token, &owner_cookie)?).await?;
    let cold = initial_sync(&mut cold).await?;
    assert_eq!(
        read_layout(&cold.export(ExportMode::Snapshot)?)?.layout,
        server_layout
    );
    assert_eq!(cold.oplog_vv(), owner_doc.oplog_vv());
    Ok(())
}

async fn set_channel_access(pool: &PgPool, level: &str) -> anyhow::Result<()> {
    sqlx::query!(
        r#"UPDATE entity_access SET access_level = $2::text::"AccessLevel"
           WHERE entity_type = 'form' AND entity_id = $1
             AND source_type = 'channel' AND source_id = '018f0000-0000-7000-8000-000000000026'"#,
        FORM.parse::<Uuid>()?,
        level,
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn converge(
    socket: &mut Ws,
    doc: &LoroDoc,
    ack: Option<&str>,
    expected: &FormLayout,
) -> anyhow::Result<()> {
    let mut acknowledged = ack.is_none();
    while !acknowledged || &read_layout(&doc.export(ExportMode::Snapshot)?)?.layout != expected {
        let Message::Binary(frame) = receive(socket).await? else {
            anyhow::bail!("expected a form update or acknowledgment");
        };
        assert_eq!(frame.first(), Some(&1));
        match FromRemote::deserialize(&frame[1..])? {
            FromRemote::RemoteUpdateAck { id } => acknowledged |= Some(id) == ack,
            FromRemote::RemoteUpdate { update } => {
                doc.import(&update)?;
            }
            _ => anyhow::bail!("unexpected form editor frame"),
        }
    }
    Ok(())
}
