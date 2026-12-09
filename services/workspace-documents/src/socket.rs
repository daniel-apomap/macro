//! Macro's existing framed Bebop protocol over a native WebSocket.
use crate::{
    service::{RoomType, SocketAccess, Workspace},
    store::{self, Replica, Writer},
    workspace_session::CheckError,
};
use anyhow::{Context, ensure};
use axum::{
    extract::{
        WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    response::Response,
};
use bebop::{Record, SliceWrapper};
use entity_access::domain::models::{
    AccessLevel, EditAccessLevel, EntityAccessReceipt, EntityPermission, ViewAccessLevel,
};
use loro::{ExportMode, LoroDoc, VersionVector, awareness::EphemeralStore};
use std::{
    borrow::Cow,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use sync_service_bebop_schema::{FromPeer, FromRemote};
use tokio::time::{Instant, sleep_until, timeout, timeout_at};
use tracing::Instrument;
use uuid::Uuid;

const SESSION_RECHECK_INTERVAL: Duration = Duration::from_secs(10);

struct SessionWatch<'a> {
    app: &'a Workspace,
    access: &'a SocketAccess,
    recheck_at: Instant,
}

impl SessionWatch<'_> {
    /// Do not run the socket while a due check is in flight. This keeps an
    /// unrelated auth outage from being mistaken for a valid editor session.
    async fn check_due(&mut self) -> Result<(), CheckError> {
        let started = Instant::now();
        if started >= self.recheck_at {
            self.app.recheck_editor_session(self.access).await?;
            self.recheck_at = started + SESSION_RECHECK_INTERVAL;
        }
        Ok(())
    }
}

async fn send(
    ws: &mut WebSocket,
    session: &mut SessionWatch<'_>,
    msg: FromRemote<'_>,
) -> anyhow::Result<()> {
    let mut bytes = Vec::new();
    msg.serialize(&mut bytes)?;
    let mut chunks = bytes.chunks(900_000).peekable();
    while let Some(chunk) = chunks.next() {
        session.check_due().await?;
        let mut frame = Vec::with_capacity(chunk.len() + 1);
        frame.push(u8::from(chunks.peek().is_none()));
        frame.extend_from_slice(chunk);
        timeout(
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
    let span = match access.room {
        RoomType::Document => tracing::info_span!("workspace_sync.socket", document.id = %id),
        RoomType::Form => tracing::info_span!("workspace_sync.socket", form.id = %id),
        RoomType::InitiativeDescription => {
            tracing::info_span!("workspace_sync.socket", initiative.id = %id)
        }
    };
    upgrade
        .max_message_size(store::MAX_UPDATE)
        .on_upgrade(move |ws| serve(ws, app, id, access).instrument(span))
}

async fn serve(mut ws: WebSocket, app: Arc<Workspace>, id: Uuid, access: SocketAccess) {
    let deadline = UNIX_EPOCH
        .checked_add(Duration::from_secs(access.grant.expires_at() as u64))
        .and_then(|expires| expires.duration_since(SystemTime::now()).ok())
        .and_then(|remaining| Instant::now().checked_add(remaining));
    let close = match deadline {
        Some(deadline) if Instant::now() < deadline => {
            match timeout_at(deadline, run(&mut ws, &app, id, &access)).await {
                Err(_) | Ok(Ok(())) => None,
                Ok(Err(error)) => {
                    tracing::debug!(%id,%error,"room socket closed");
                    match error.downcast_ref::<CheckError>() {
                        Some(CheckError::Rejected) => Some(CloseFrame {
                            code: 4403,
                            reason: "Workspace session rejected".into(),
                        }),
                        Some(CheckError::Unavailable) => Some(CloseFrame {
                            code: 1013,
                            reason: "Workspace session check unavailable".into(),
                        }),
                        None => None,
                    }
                }
            }
        }
        _ => None,
    };
    let _ = timeout(Duration::from_secs(1), ws.send(Message::Close(close))).await;
}

enum Room {
    Document(Replica),
    Form(store::form::Replica),
    Description(store::description::Replica),
}

enum Receipt {
    Document(EntityAccessReceipt<ViewAccessLevel>),
    Form(EntityAccessReceipt<EditAccessLevel>),
    Description(EntityAccessReceipt<ViewAccessLevel>),
}

async fn receipt(app: &Workspace, id: Uuid, access: &SocketAccess) -> anyhow::Result<Receipt> {
    Ok(match access.room {
        RoomType::Document => Receipt::Document(app.socket_receipt(id, access).await?),
        RoomType::Form => Receipt::Form(app.form_socket_receipt(id, access).await?),
        RoomType::InitiativeDescription => {
            Receipt::Description(app.description_socket_receipt(id, access).await?)
        }
    })
}

/// A description write needs Edit on the project now, within the grant's
/// ceiling. Viewers and commenters only read.
fn description_writer(
    view: EntityAccessReceipt<ViewAccessLevel>,
    ceiling: AccessLevel,
) -> anyhow::Result<EntityAccessReceipt<EditAccessLevel>> {
    let EntityPermission::AccessLevel { access_level } = view.entity_permission() else {
        anyhow::bail!("not a project grant")
    };
    ensure!(
        ceiling.min(*access_level) >= AccessLevel::Edit,
        "read-only connection"
    );
    Ok(view.try_into_requirement()?)
}

impl Room {
    fn doc(&self) -> &LoroDoc {
        match self {
            Self::Document(replica) => &replica.doc,
            Self::Form(replica) => &replica.doc,
            Self::Description(replica) => &replica.doc,
        }
    }

    async fn refresh(&mut self, app: &Workspace, receipt: &Receipt) -> anyhow::Result<()> {
        match (self, receipt) {
            (Self::Document(replica), Receipt::Document(view)) => {
                store::refresh(&app.pool, view, replica).await?;
            }
            (Self::Form(replica), Receipt::Form(edit)) => replica.refresh(&app.pool, edit).await?,
            (Self::Description(replica), Receipt::Description(view)) => {
                let id = view.entity().entity_id.parse()?;
                replica.refresh(&app.pool, id).await?;
            }
            _ => anyhow::bail!("room receipt kind mismatch"),
        }
        Ok(())
    }

    fn wake_channel(&self) -> &'static str {
        match self {
            Self::Document(_) => store::WAKE_CHANNEL,
            Self::Form(_) => store::form::WAKE_CHANNEL,
            Self::Description(_) => store::description::WAKE_CHANNEL,
        }
    }
}

async fn run(
    ws: &mut WebSocket,
    app: &Workspace,
    id: Uuid,
    access: &SocketAccess,
) -> anyhow::Result<()> {
    let mut session = SessionWatch {
        app,
        access,
        recheck_at: Instant::now(),
    };
    session.check_due().await?;
    let (mut local, mut notifications) = match access.room {
        RoomType::Document => (Room::Document(Replica::new()), app.wake.subscribe()),
        RoomType::Form => (
            Room::Form(store::form::Replica::default()),
            app.surface_wake.subscribe(),
        ),
        RoomType::InitiativeDescription => (
            Room::Description(store::description::Replica::default()),
            app.surface_wake.subscribe(),
        ),
    };
    local.refresh(app, &receipt(app, id, access).await?).await?;
    let mut sent = local.doc().oplog_vv();
    let seed = local.doc().export(ExportMode::Snapshot)?;
    let empty = EphemeralStore::new(5000).encode_all();
    send(
        ws,
        &mut session,
        FromRemote::RemoteInitialSync {
            snapshot: SliceWrapper::Raw(&seed),
            awareness: SliceWrapper::Raw(&empty),
        },
    )
    .await?;
    if let (Some(cache), Room::Document(replica)) = (&app.seeds, &local)
        && let Some(key) = replica.seed_key(id)
    {
        let shallow = replica.doc.export(ExportMode::ShallowSnapshot(Cow::Owned(
            replica.doc.state_frontiers(),
        )))?;
        if let Err(error) = cache.publish(&key, &shallow).await {
            tracing::debug!(%error,"optional seed was not published");
        }
    }
    let mut buffer = Vec::new();
    // NOTIFY is a latency optimization. Recheck the ACL and durable head on
    // the timer even after a dropped wakeup or database listener reconnect.
    let mut tick = tokio::time::interval_at(
        Instant::now() + SESSION_RECHECK_INTERVAL,
        SESSION_RECHECK_INTERVAL,
    );
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        let awareness = tokio::select! {
            biased;
            _=sleep_until(session.recheck_at)=>{
                session.check_due().await?;
                continue;
            },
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
                        let grant = receipt(app, id, access).await?;
                        session.check_due().await?;
                        process(ws,&mut session,grant,id,&mut local,decode(&buffer)?).await?;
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
        let grant = receipt(app, id, access).await?;
        if let Some(bytes) = awareness {
            send(
                ws,
                &mut session,
                FromRemote::RemoteAwareness {
                    awareness: SliceWrapper::Raw(&bytes),
                },
            )
            .await?;
        } else {
            local.refresh(app, &grant).await?;
            if local.doc().oplog_vv() != sent {
                let update = store::delta(local.doc(), &sent)?;
                send(
                    ws,
                    &mut session,
                    FromRemote::RemoteUpdate {
                        update: SliceWrapper::Raw(&update),
                    },
                )
                .await?;
                sent = local.doc().oplog_vv();
            }
        }
    }
}

async fn process(
    ws: &mut WebSocket,
    session: &mut SessionWatch<'_>,
    grant: Receipt,
    id: Uuid,
    local: &mut Room,
    msg: FromPeer<'_>,
) -> anyhow::Result<()> {
    let app = session.app;
    match msg {
        // Bind peers from accepted operations, not client assertions.
        FromPeer::PeerRegisterId { .. } => {}
        FromPeer::PeerAwareness { awareness } => {
            if awareness.len() <= 3800 {
                EphemeralStore::new(5000)
                    .apply(&awareness)
                    .map_err(|_| anyhow::anyhow!("invalid presence"))?;
                let payload = format!("{id}:{}", hex::encode(*awareness));
                sqlx::query!("SELECT pg_notify($1,$2)", local.wake_channel(), &payload)
                    .execute(&app.pool)
                    .await?;
            }
        }
        FromPeer::PeerRequestSince { vv } => {
            local.refresh(app, &grant).await?;
            let delta = store::delta(local.doc(), &VersionVector::decode(&vv)?)?;
            send(
                ws,
                session,
                FromRemote::RemoteUpdateSince {
                    update: SliceWrapper::Raw(&delta),
                    vv,
                },
            )
            .await?;
        }
        FromPeer::PeerRequestSnapshot {} => {
            local.refresh(app, &grant).await?;
            let doc = local.doc();
            let snapshot = doc.export(ExportMode::shallow_snapshot(&doc.state_frontiers()))?;
            send(
                ws,
                session,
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
            let comment = matches!(msg, FromPeer::PeerCommentUpdate { .. });
            let updates: Vec<&[u8]> = updates.iter().map(|u| &u[..]).collect();
            match (local, grant) {
                (Room::Document(replica), Receipt::Document(view)) => {
                    let writer = Writer::authorize(view, session.access.grant.ceiling(), comment)?;
                    store::append(&app.pool, writer, replica, &updates, &app.lexical, None).await?;
                }
                (Room::Form(_), Receipt::Form(edit)) => {
                    ensure!(!comment, "form drafts do not support comments");
                    store::form::write_editor(&app.pool, &edit, &updates).await?;
                }
                (Room::Description(_), Receipt::Description(view)) => {
                    ensure!(!comment, "project descriptions do not support comments");
                    let edit = description_writer(view, session.access.grant.ceiling())?;
                    store::description::write_editor(&app.pool, &edit, &updates).await?;
                }
                _ => anyhow::bail!("room receipt kind mismatch"),
            }
            send(ws, session, FromRemote::RemoteUpdateAck { id: op }).await?;
        }
        FromPeer::Unknown => anyhow::bail!("unsupported message"),
    }
    Ok(())
}
