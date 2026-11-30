use super::*;

#[derive(Deserialize)]
struct DocumentToken {
    token: String,
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms"))
)]
async fn browser_editors_converge_across_replicas_and_lose_revoked_grants(
    pool: PgPool,
) -> anyhow::Result<()> {
    let owner_cookie = browser_cookie(OWNER, "018f0000-0000-7000-8000-000000000011")?;
    let reader_cookie = browser_cookie(READER, "018f0000-0000-7000-8000-000000000012")?;
    let verifier = Verifier::start(&[&owner_cookie, &reader_cookie]).await?;
    let workspace_a = workspace_with_verifier(pool.clone(), false, verifier.client()?).await?;
    let workspace_b = workspace_with_verifier(pool, false, verifier.client()?).await?;
    let sync = Server::start(router(workspace_a.clone(), KEY)).await?;
    let a = Server::start(crate::api::router(workspace_a)).await?;
    let b = Server::start(crate::api::router(workspace_b)).await?;
    let sync_client = sync.client()?;
    // COPY starts with an owner grant but no second editor.
    sync_client
        .initialize_from_snapshot(COPY, store::SEED)
        .await?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    let token_for = |server: &Server, cookie: &str| {
        http.post(format!(
            "http://{}/dss/documents/permissions_token/{COPY}",
            server.address
        ))
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, cookie)
    };
    assert_eq!(
        token_for(&b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    let mut share = reqwest::Url::parse(&format!(
        "http://{}/dss/entities/document/{COPY}/direct-access",
        a.address
    ))?;
    share
        .path_segments_mut()
        .map_err(|_| anyhow::anyhow!("invalid share URL"))?
        .push(READER);
    http.put(share.clone())
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, &owner_cookie)
        .json(&serde_json::json!({"accessLevel": "edit"}))
        .send()
        .await?
        .error_for_status()?;

    let owner_token: DocumentToken = token_for(&a, &owner_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let reader_token: DocumentToken = token_for(&b, &reader_cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let Err(WsError::Http(response)) =
        connect_async(b.browser_socket(COPY, &owner_token.token, &reader_cookie)?).await
    else {
        anyhow::bail!("the direct socket accepted a grant issued to another user");
    };
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    let (mut owner, _) =
        connect_async(a.browser_socket(COPY, &owner_token.token, &owner_cookie)?).await?;
    let (mut reader, _) =
        connect_async(b.browser_socket(COPY, &reader_token.token, &reader_cookie)?).await?;
    let owner_doc = initial_sync(&mut owner).await?;
    let reader_doc = initial_sync(&mut reader).await?;
    let initial = owner_doc.oplog_vv();
    assert_eq!(reader_doc.oplog_vv(), initial);
    owner_doc.set_peer_id(31)?;
    reader_doc.set_peer_id(32)?;
    owner_doc
        .get_map("qualification")
        .insert("owner", "first")?;
    reader_doc
        .get_map("qualification")
        .insert("reader", "second")?;
    owner_doc.commit();
    reader_doc.commit();
    let owner_update = store::delta(&owner_doc, &initial)?;
    let reader_update = store::delta(&reader_doc, &initial)?;
    tokio::try_join!(
        send_update(&mut owner, &owner_update, "owner-edit"),
        send_update(&mut reader, &reader_update, "reader-edit"),
    )?;
    tokio::try_join!(
        converge(&mut owner, &owner_doc, "owner-edit", "reader"),
        converge(&mut reader, &reader_doc, "reader-edit", "owner"),
    )?;
    assert_eq!(owner_doc.oplog_vv(), reader_doc.oplog_vv());

    http.delete(share)
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, &owner_cookie)
        .send()
        .await?
        .error_for_status()?;
    assert_eq!(
        token_for(&b, &reader_cookie).send().await?.status(),
        StatusCode::FORBIDDEN
    );
    let version = reader_doc.oplog_vv();
    reader_doc
        .get_map("qualification")
        .insert("reader", "revoked edit")?;
    reader_doc.commit();
    send_update(
        &mut reader,
        &store::delta(&reader_doc, &version)?,
        "revoked",
    )
    .await?;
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
    let Err(WsError::Http(response)) =
        connect_async(b.browser_socket(COPY, &reader_token.token, &reader_cookie)?).await
    else {
        anyhow::bail!("the direct socket reused a revoked grant");
    };
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    let (mut cold_owner, _) =
        connect_async(b.browser_socket(COPY, &owner_token.token, &owner_cookie)?).await?;
    let cold_doc = initial_sync(&mut cold_owner).await?;
    assert_eq!(cold_doc.oplog_vv(), owner_doc.oplog_vv());
    assert_eq!(cold_doc.get_deep_value(), owner_doc.get_deep_value());
    Ok(())
}

async fn converge(
    socket: &mut Ws,
    doc: &LoroDoc,
    edit: &str,
    other_peer_key: &str,
) -> anyhow::Result<()> {
    let mut acknowledged = false;
    while !acknowledged || doc.get_map("qualification").get(other_peer_key).is_none() {
        let Message::Binary(frame) = receive(socket).await? else {
            anyhow::bail!("expected a durable update or acknowledgement");
        };
        assert_eq!(frame.first(), Some(&1));
        match FromRemote::deserialize(&frame[1..])? {
            FromRemote::RemoteUpdateAck { id } => acknowledged |= id == edit,
            FromRemote::RemoteUpdate { update } => {
                doc.import(&update)?;
            }
            _ => anyhow::bail!("unexpected editor frame"),
        }
    }
    Ok(())
}
