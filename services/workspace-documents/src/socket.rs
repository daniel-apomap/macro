//! Macro's existing framed Bebop protocol over a native WebSocket.
use crate::{
    service::{SocketAccess, Workspace},
    store::{self, Replica, Writer},
};
use anyhow::{Context, ensure};
use axum::{
    extract::{
        WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use bebop::{Record, SliceWrapper};
use entity_access::domain::models::{EntityAccessReceipt, ViewAccessLevel};
use loro::{ExportMode, VersionVector, awareness::EphemeralStore};
use std::{
    borrow::Cow,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use sync_service_bebop_schema::{FromPeer, FromRemote};
use tracing::Instrument;
use uuid::Uuid;

async fn send(ws: &mut WebSocket, msg: FromRemote<'_>) -> anyhow::Result<()> {
    let mut bytes = Vec::new();
    msg.serialize(&mut bytes)?;
    let mut chunks = bytes.chunks(900_000).peekable();
    while let Some(chunk) = chunks.next() {
        let mut frame = Vec::with_capacity(chunk.len() + 1);
        frame.push(u8::from(chunks.peek().is_none()));
        frame.extend_from_slice(chunk);
        tokio::time::timeout(
            Duration::from_secs(5),
            ws.send(Message::Binary(frame.into())),
        )
        .await??;
    }
    Ok(())
}
fn decode(raw: &[u8]) -> anyhow::Result<FromPeer<'_>> {
    // Validate lengths before handing any allocation to the generated decoder.
    ensure!(
        raw.len() >= 5
            && usize::try_from(u32::from_le_bytes(raw[..4].try_into()?))? == raw.len() - 5,
        "invalid envelope"
    );
    if matches!(raw[4], 1 | 6) {
        let count = u32::from_le_bytes(raw.get(5..9).context("missing batch")?.try_into()?);
        ensure!((1..=256).contains(&count), "invalid batch length");
    }
    Ok(FromPeer::deserialize(raw)?)
}
pub(crate) fn upgrade(
    upgrade: WebSocketUpgrade,
    app: Arc<Workspace>,
    id: Uuid,
    access: SocketAccess,
) -> Response {
    let span = tracing::info_span!("workspace_sync.socket", document.id = %id);
    upgrade
        .max_message_size(store::MAX_UPDATE)
        .on_upgrade(move |ws| serve(ws, app, id, access).instrument(span))
}

async fn serve(mut ws: WebSocket, app: Arc<Workspace>, id: Uuid, access: SocketAccess) {
    if let Err(error) = run(&mut ws, &app, id, &access).await {
        tracing::debug!(%id,%error,"document socket closed");
    }
    let _ = ws.send(Message::Close(None)).await;
}
async fn run(
    ws: &mut WebSocket,
    app: &Workspace,
    id: Uuid,
    access: &SocketAccess,
) -> anyhow::Result<()> {
    let expires = access.grant.expires_at() as u64;
    let deadline = tokio::time::Instant::now()
        + Duration::from_secs(
            expires.saturating_sub(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs()),
        );
    let mut notifications = app.wake.subscribe();
    let mut local = Replica::new();
    let view = app.socket_receipt(id, access).await?;
    store::refresh(&app.pool, &view, &mut local).await?;
    ensure!(
        tokio::time::Instant::now() < deadline,
        "expired document grant"
    );
    let mut sent = local.doc.oplog_vv();
    let seed = local.doc.export(ExportMode::Snapshot)?;
    let empty = EphemeralStore::new(5000).encode_all();
    send(
        ws,
        FromRemote::RemoteInitialSync {
            snapshot: SliceWrapper::Raw(&seed),
            awareness: SliceWrapper::Raw(&empty),
        },
    )
    .await?;
    if let (Some(cache), Some(key)) = (&app.seeds, local.seed_key(id)) {
        let shallow = local.doc.export(ExportMode::ShallowSnapshot(Cow::Owned(
            local.doc.state_frontiers(),
        )))?;
        if let Err(error) = cache.publish(&key, &shallow).await {
            tracing::debug!(%error,"optional seed was not published");
        }
    }
    let mut buffer = Vec::new();
    // NOTIFY is a latency optimization. Recheck the ACL and durable head on
    // the timer even after a dropped wakeup or database listener reconnect.
    let mut tick = tokio::time::interval(Duration::from_secs(10));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        let awareness = tokio::select! {
            biased;
            _=tokio::time::sleep_until(deadline)=>return Ok(()),
            _=tick.tick()=>None,
            event=notifications.recv()=>match event {
                Ok((doc,_)) if doc!=id=>continue,
                Ok((_,awareness))=>awareness,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_))=>None,
                Err(_)=>return Ok(()),
            },
            message=ws.recv()=>match message.transpose()? {
                Some(Message::Binary(frame))=>{
                    let (&last,data)=frame.split_first().context("empty frame")?;
                    ensure!(last<=1 && buffer.len()+data.len()<=store::MAX_UPDATE,"frame limit");
                    buffer.extend_from_slice(data);
                    if last==1 {
                        let view = app.socket_receipt(id, access).await?;
                        process(ws,app,view,id,access,&mut local,decode(&buffer)?).await?;
                        buffer.clear();
                    }
                    continue;
                }
                Some(Message::Text(text)) if text=="ping"=>{
                    ws.send(Message::Text("pong".into())).await?;
                    continue;
                }
                Some(Message::Ping(_)|Message::Pong(_))=>continue,
                _=>return Ok(()),
            },
        };
        let view = app.socket_receipt(id, access).await?;
        if let Some(bytes) = awareness {
            send(
                ws,
                FromRemote::RemoteAwareness {
                    awareness: SliceWrapper::Raw(&bytes),
                },
            )
            .await?;
        } else {
            store::refresh(&app.pool, &view, &mut local).await?;
            if local.doc.oplog_vv() != sent {
                let update = store::delta(&local.doc, &sent)?;
                send(
                    ws,
                    FromRemote::RemoteUpdate {
                        update: SliceWrapper::Raw(&update),
                    },
                )
                .await?;
                sent = local.doc.oplog_vv();
            }
        }
    }
}

async fn process(
    ws: &mut WebSocket,
    app: &Workspace,
    view: EntityAccessReceipt<ViewAccessLevel>,
    id: Uuid,
    access: &SocketAccess,
    local: &mut Replica,
    msg: FromPeer<'_>,
) -> anyhow::Result<()> {
    match msg {
        // Bind peers from accepted operations, not client assertions.
        FromPeer::PeerRegisterId { .. } => {}
        FromPeer::PeerAwareness { awareness } => {
            if awareness.len() <= 3800 {
                EphemeralStore::new(5000)
                    .apply(&awareness)
                    .map_err(|_| anyhow::anyhow!("invalid presence"))?;
                let payload = format!("{id}:{}", hex::encode(*awareness));
                sqlx::query!("SELECT pg_notify($1,$2)", store::WAKE_CHANNEL, &payload)
                    .execute(&app.pool)
                    .await?;
            }
        }
        FromPeer::PeerRequestSince { vv } => {
            store::refresh(&app.pool, &view, local).await?;
            let delta = store::delta(&local.doc, &VersionVector::decode(&vv)?)?;
            send(
                ws,
                FromRemote::RemoteUpdateSince {
                    update: SliceWrapper::Raw(&delta),
                    vv,
                },
            )
            .await?;
        }
        FromPeer::PeerRequestSnapshot {} => {
            store::refresh(&app.pool, &view, local).await?;
            let snapshot = local.doc.export(ExportMode::ShallowSnapshot(Cow::Owned(
                local.doc.state_frontiers(),
            )))?;
            send(
                ws,
                FromRemote::RemoteSnapshot {
                    snapshot: SliceWrapper::Raw(&snapshot),
                },
            )
            .await?;
        }
        FromPeer::PeerUpdate {
            ref updates,
            id: op,
        }
        | FromPeer::PeerCommentUpdate {
            ref updates,
            id: op,
        } => {
            ensure!(op.len() <= 256 && !op.is_empty(), "invalid operation id");
            let writer = Writer::authorize(
                view,
                access.grant.ceiling(),
                matches!(msg, FromPeer::PeerCommentUpdate { .. }),
            )?;
            let updates: Vec<&[u8]> = updates.iter().map(|u| &u[..]).collect();
            store::append(&app.pool, writer, local, &updates, &app.lexical).await?;
            send(ws, FromRemote::RemoteUpdateAck { id: op }).await?;
        }
        FromPeer::Unknown => anyhow::bail!("unsupported message"),
    }
    Ok(())
}
