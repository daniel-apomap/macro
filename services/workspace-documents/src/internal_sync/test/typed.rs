use super::*;
use crate::store::kind::{RoomKind, test::add_rectangle};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

const SHEET: &str = "018f0000-0000-7000-8000-000000000021";
const SHEET_COPY: &str = "018f0000-0000-7000-8000-000000000022";
const CANVAS: &str = "018f0000-0000-7000-8000-000000000023";
const CANVAS_COPY: &str = "018f0000-0000-7000-8000-000000000024";
const LEGACY_CANVAS: &str = "018f0000-0000-7000-8000-000000000025";

fn browser_cookie(user: &str, subject: &str) -> anyhow::Result<String> {
    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::HS256);
    header.kid = Some("workspace-session".to_owned());
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let token = jsonwebtoken::encode(
        &header,
        &serde_json::json!({
            "sub": subject,
            "aud": "workspace-test",
            "exp": now + 60,
            "tid": "workspace-test",
            "iss": "http://127.0.0.1",
            "email": user.strip_prefix("macro|"),
            "fusion_user_id": subject,
            "macro_user_id": user,
            "root_macro_id": subject,
        }),
        &jsonwebtoken::EncodingKey::from_secret(b"unused-cookie-key-for-loopback-test"),
    )?;
    let name = macro_auth::credential::access_token_cookie_name();
    Ok(format!("{name}={token}"))
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms", "typed_rooms"))
)]
async fn native_editors_share_history_but_never_enqueue_markdown(
    pool: PgPool,
) -> anyhow::Result<()> {
    let app = workspace(pool.clone()).await?;
    let private = Server::start(router(app.clone(), KEY)).await?;
    let public = Server::start(crate::api::router(app)).await?;
    let client = private.client()?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    let owner_cookie = browser_cookie(OWNER, "018f0000-0000-7000-8000-000000000011")?;
    let reader_cookie = browser_cookie(READER, "018f0000-0000-7000-8000-000000000012")?;
    let canvas_seed = RoomKind::Canvas.creation_seed().context("Canvas seed")?;
    assert!(
        client
            .initialize_from_snapshot(LEGACY_CANVAS, canvas_seed)
            .await
            .is_err()
    );
    assert!(!client.exists(LEGACY_CANVAS).await?);
    assert!(
        client
            .initialize_from_snapshot(SHEET, canvas_seed)
            .await
            .is_err()
    );
    assert!(!client.exists(SHEET).await?);

    for (id, copy, kind) in [
        (SHEET, SHEET_COPY, RoomKind::Spreadsheet),
        (CANVAS, CANVAS_COPY, RoomKind::Canvas),
    ] {
        let seed = kind.creation_seed().context("native seed")?;
        client.initialize_from_snapshot(id, seed).await?;
        assert!(client.exists(id).await?);
        let duplicate = client
            .initialize_from_snapshot(id, seed)
            .await
            .expect_err("duplicate seed");
        assert!(duplicate.is::<SnapshotAlreadyExists>());

        let direct = format!("http://{}/sync/document/{id}", public.address);
        assert_eq!(
            http.head(format!("{direct}/exists"))
                .header(header::COOKIE, &owner_cookie)
                .send()
                .await?
                .status(),
            StatusCode::OK
        );
        assert_eq!(
            http.head(format!("{direct}/exists"))
                .header(header::COOKIE, &reader_cookie)
                .send()
                .await?
                .status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            http.post(format!("{direct}/initialize"))
                .header(header::COOKIE, &owner_cookie)
                .send()
                .await?
                .status(),
            StatusCode::NOT_FOUND
        );

        let token = encode_permission_token(
            Some(OWNER.to_owned()),
            id.into(),
            AccessLevel::Edit,
            SIGNING_KEY,
            None,
        )?;
        let mut request = format!(
            "ws://{}/sync/document/{id}/connect?token={}",
            public.address,
            token.as_str()
        )
        .into_client_request()?;
        request
            .headers_mut()
            .insert(header::ORIGIN, HeaderValue::from_static("http://127.0.0.1"));
        request
            .headers_mut()
            .insert(header::COOKIE, HeaderValue::from_str(&owner_cookie)?);
        let (mut socket, _) = connect_async(request).await?;
        let doc = initial_sync(&mut socket).await?;
        let vv = doc.oplog_vv();
        doc.set_peer_id(57)?;
        match kind {
            RoomKind::Spreadsheet => doc
                .get_map("spreadsheetValues")
                .insert("A1", "=SUM(B1:B3)")?,
            RoomKind::Canvas => add_rectangle(&doc)?,
            RoomKind::Markdown => anyhow::bail!("expected a non-Markdown room"),
        }
        doc.commit();
        send_update(&mut socket, &store::delta(&doc, &vv)?, "native-edit").await?;
        let Message::Binary(ack) = receive(&mut socket).await? else {
            anyhow::bail!("expected update acknowledgment");
        };
        assert_eq!(ack.first(), Some(&1));
        assert!(matches!(
            FromRemote::deserialize(&ack[1..])?,
            FromRemote::RemoteUpdateAck { id: "native-edit" }
        ));

        let snapshot = http
            .get(format!("{direct}/snapshot"))
            .header(header::COOKIE, &owner_cookie)
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?;
        let loaded = LoroDoc::from_snapshot(&snapshot)?;
        assert_eq!(loaded.oplog_vv(), doc.oplog_vv());
        assert_eq!(loaded.get_deep_value(), doc.get_deep_value());
        let metadata = client.get_metadata(id).await?;
        assert!(
            metadata
                .peers
                .iter()
                .any(|peer| peer.peer_id == "57" && peer.user_id == OWNER)
        );
        assert!(store::indexing_state(&pool, id).await.is_err());
        let version = if kind == RoomKind::Canvas {
            let frontier = doc
                .state_frontiers()
                .iter()
                .find(|op| op.peer == 57)
                .context("Canvas edit frontier")?;
            Some(SyncServiceVersionID {
                peer: "57".to_owned(),
                counter: frontier.counter,
            })
        } else {
            None
        };
        client.copy_document(id, copy, version).await?;
        let copied: serde_json::Value = serde_json::from_str(&client.get_raw(copy).await?)?;
        assert_eq!(
            copied,
            serde_json::from_str::<serde_json::Value>(&doc.get_deep_value().to_json())?
        );
        assert_eq!(
            client.get_metadata(copy).await?.version_id,
            metadata.version_id
        );
        let vv = doc.oplog_vv();
        doc.get_map("root").insert("not-native", true)?;
        doc.commit();
        send_update(&mut socket, &store::delta(&doc, &vv)?, "wrong-format").await?;
        // A wakeup can deliver the writer's own accepted edit before close.
        while !matches!(receive(&mut socket).await?, Message::Close(_)) {}
        assert_eq!(
            client.get_metadata(id).await?.version_id,
            metadata.version_id
        );
        assert!(client.delete(id).await.is_err());
    }
    assert!(
        client
            .copy_document(SHEET, CANVAS_COPY, None)
            .await
            .is_err()
    );
    let jobs =
        sqlx::query_scalar!(r#"SELECT count(*) AS "count!" FROM workspace_sync.search_documents"#)
            .fetch_one(&pool)
            .await?;
    assert_eq!(jobs, 0);

    sqlx::query!(r#"DELETE FROM "Document" WHERE id = $1"#, CANVAS)
        .execute(&pool)
        .await?;
    client.delete(CANVAS).await?;
    sqlx::query!(r#"INSERT INTO "Document" (id, name, "fileType", owner, "contentLocation") VALUES ($1, 'Reused', 'canvas', $2, 'sync_service')"#, CANVAS, OWNER).execute(&pool).await?;
    assert!(
        client
            .initialize_from_snapshot(CANVAS, canvas_seed)
            .await
            .is_err()
    );
    assert!(!client.exists(CANVAS).await?);
    Ok(())
}
