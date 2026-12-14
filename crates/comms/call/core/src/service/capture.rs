//! Participant authorization, capture start, stop and restart, and participant notice.

use super::*;
use crate::capture::{
    CaptureAttempt, CaptureSelection, CaptureState, CaptureStatus, TranscriberStatus,
};
use crate::models::ResumedCallRecording;
use entity_access_core::models::TeamRole;
use recording::RecordingChange;
use tracing::Instrument;

const NOTICE_TIME: std::time::Duration = std::time::Duration::from_secs(5);
const START_CONFIRMATION_LIMIT: chrono::TimeDelta = chrono::TimeDelta::seconds(60);

impl<R, C, Cn, E, N, S, Sm, V, Vr, B> CallServiceImpl<R, C, Cn, E, N, S, Sm, V, Vr, B>
where
    R: CallRepository + Clone,
    C: CallRtcClient,
    Cn: ConnectionService,
    E: EntityAccessService,
    N: NotificationIngress,
    S: RecordingStorage,
    Sm: CallSummarizer + Clone,
    V: VoipPushSender,
    Vr: VoiceRepository + Clone,
    B: MacroEventBroker + Clone,
{
    pub(super) async fn active_capture_call(
        &self,
        call_id: Uuid,
        actor: &MacroUserIdStr<'_>,
    ) -> Result<Call, CallError> {
        if self.organizer_capture.is_none() {
            return Err(CallError::NotFound("private call capture".into()));
        }
        let call = self
            .repo
            .get_call_by_id(&call_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .ok_or(CallError::Ended)?;
        if !self
            .repo
            .can_join_call(&call_id, actor.as_ref())
            .await
            .map_err(|error| CallError::Internal(error.into()))?
        {
            return Err(CallError::Forbidden("Call access is required".into()));
        }
        Ok(call)
    }

    pub(super) async fn read_capture(
        &self,
        call_id: Option<Uuid>,
        may_start: bool,
    ) -> Result<CaptureStatus, CallError> {
        let Some(transcription_available) = self.organizer_capture else {
            return Err(CallError::NotFound("private call capture".into()));
        };
        let recording_available = self.egress_s3_config.is_some();
        let attempt = match call_id {
            Some(id) => self
                .repo
                .get_capture_attempt(id)
                .await
                .map_err(|error| CallError::Internal(error.into()))?,
            None => None,
        };
        let confirm_overdue = attempt.as_ref().is_some_and(|attempt| {
            chrono::Utc::now() - attempt.requested_at >= START_CONFIRMATION_LIMIT
        });
        let display = |state: Option<CaptureState>, available: bool| match state {
            Some(CaptureState::Starting) if confirm_overdue => CaptureState::Unknown,
            Some(CaptureState::Off) | None if !available => CaptureState::Unavailable,
            Some(state) => state,
            None => CaptureState::Off,
        };

        let may_run = attempt
            .as_ref()
            .is_some_and(|attempt| attempt.recording.may_run() || attempt.transcription.may_run());
        let restartable = match (call_id, &attempt) {
            (Some(id), Some(attempt))
                if may_start
                    && !may_run
                    && (attempt.recording == CaptureState::Finished
                        || attempt.transcription == CaptureState::Finished) =>
            {
                self.repo
                    .get_call_recording(&id)
                    .await
                    .map_err(|error| CallError::Internal(error.into()))?
                    .is_some_and(|recording| recording.stopped_at.is_some())
            }
            _ => false,
        };

        Ok(CaptureStatus {
            call_id,
            recording: display(
                attempt.as_ref().map(|state| state.recording),
                recording_available,
            ),
            transcription: display(
                attempt.as_ref().map(|state| state.transcription),
                transcription_available,
            ),
            can_start: may_start
                && call_id.is_some()
                && (attempt.is_none() || restartable)
                && (recording_available || transcription_available),
            can_stop: may_start && call_id.is_some() && may_run,
        })
    }

    pub(super) async fn capture_summary_allowed(&self, call_id: Uuid) -> Result<bool, CallError> {
        if self.organizer_capture.is_none() {
            return Ok(true);
        }
        self.repo
            .has_retained_capture_transcript(call_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))
    }

    pub(super) async fn actor_may_capture(
        &self,
        call: &Call,
        actor: &MacroUserIdStr<'_>,
        human_session: bool,
    ) -> Result<bool, CallError> {
        if !human_session {
            return Ok(false);
        }
        actor_may_capture(&self.repo, &self.entity_access_service, call, actor).await
    }

    #[tracing::instrument(skip_all, fields(%call_id), err)]
    pub(super) async fn request_capture(
        &self,
        call_id: Uuid,
        actor: MacroUserIdStr<'_>,
        human_session: bool,
        selection: CaptureSelection,
    ) -> Result<CaptureStatus, CallError> {
        if !human_session {
            return Err(CallError::Forbidden(
                "A human workspace session is required".into(),
            ));
        }
        let call = self.active_capture_call(call_id, &actor).await?;
        if !self.actor_may_capture(&call, &actor, human_session).await? {
            return Err(CallError::Forbidden(
                "Only a participating call initiator or workspace admin can start capture".into(),
            ));
        }
        if (!selection.recording && !selection.transcription)
            || (selection.recording && self.egress_s3_config.is_none())
            || (selection.transcription && self.organizer_capture != Some(true))
        {
            return Err(CallError::InvalidRequest(
                "The selected capture features are not available".into(),
            ));
        }
        // A start must come from an eligible participant in this room.
        // A stored attendance row alone is not proof of a live connection.
        let connected = human_is_connected(self.rtc_client.as_ref(), &call.room_name, &actor)
            .await
            .map_err(CallError::Internal)?;
        if !connected {
            return Err(CallError::NotInCall);
        }
        if !self
            .repo
            .claim_capture(call_id, actor.as_ref(), selection)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
        {
            // A capture this call already had starts again only after a stop.
            if let Some(restarted) = self
                .repo
                .restart_capture(call_id)
                .await
                .map_err(|error| CallError::Internal(error.into()))?
            {
                self.resume_capture(call, actor, restarted).await?;
            }
        } else {
            let repo = self.repo.clone();
            let rtc = self.rtc_client.clone();
            let config = self.egress_s3_config.clone();
            let access = self.entity_access_service.clone();
            let actor = actor.into_owned();
            tokio::spawn(
                async move {
                    // Participant status reads see Starting before any external
                    // effect. Give their live banner time to refresh.
                    tokio::time::sleep(NOTICE_TIME).await;
                    let active = repo.get_call_by_id(&call_id).await;
                    let can_join = repo.can_join_call(&call_id, actor.as_ref()).await;
                    let can_capture = actor_may_capture(&repo, &access, &call, &actor).await;
                    let connected = human_is_connected(rtc.as_ref(), &call.room_name, &actor).await;
                    if !matches!(active, Ok(Some(_)))
                        || !matches!(can_join, Ok(true))
                        || !matches!(can_capture, Ok(true))
                        || !matches!(connected, Ok(true))
                    {
                        if selection.recording {
                            mark_unknown(&repo, call_id, true).await;
                        }
                        if selection.transcription {
                            mark_unknown(&repo, call_id, false).await;
                        }
                        return;
                    }
                    // A stop during the notice time finished what it stopped.
                    let still = repo.get_capture_attempt(call_id).await.ok().flatten();
                    let starting = |state: fn(&CaptureAttempt) -> CaptureState| {
                        still
                            .as_ref()
                            .is_some_and(|attempt| state(attempt) == CaptureState::Starting)
                    };
                    let selection = CaptureSelection {
                        recording: selection.recording && starting(|attempt| attempt.recording),
                        transcription: selection.transcription
                            && starting(|attempt| attempt.transcription),
                    };
                    let record = async {
                        if selection.recording
                            && !tokio::time::timeout(
                                std::time::Duration::from_secs(30),
                                meetings::start_meeting_recording(
                                    &repo,
                                    rtc.as_ref(),
                                    call_id,
                                    &call.room_name,
                                    config.as_ref(),
                                ),
                            )
                            .await
                            .unwrap_or(false)
                        {
                            mark_unknown(&repo, call_id, true).await;
                        }
                    };
                    let transcribe = async {
                        if selection.transcription
                            && !matches!(
                                tokio::time::timeout(
                                    std::time::Duration::from_secs(15),
                                    rtc.dispatch_transcription_agent(&call.room_name),
                                )
                                .await,
                                Ok(Ok(()))
                            )
                        {
                            tracing::warn!("transcription dispatch was not confirmed");
                            mark_unknown(&repo, call_id, false).await;
                        }
                    };
                    tokio::join!(record, transcribe);
                }
                .instrument(tracing::info_span!("call.capture.start_workers", %call_id)),
            );
        }
        let status = self.read_capture(Some(call_id), true).await?;
        if status.can_start {
            return Err(CallError::Forbidden(
                "Capture permission changed before start".into(),
            ));
        }
        Ok(status)
    }

    /// Stop the capture that runs, starts or may run. The stop is stored
    /// first: a start still waiting out its notice stands down, and a late
    /// transcriber finds no opt-in to claim. The owner recording's stop then
    /// ends the stretch, refuses a late recorder and stops the media. While
    /// a restart holds the recording, that restart sees the stop and stops
    /// what it started.
    #[tracing::instrument(skip_all, fields(%call_id, outcome = tracing::field::Empty), err)]
    pub(super) async fn stop_capture(
        &self,
        call_id: Uuid,
        actor: MacroUserIdStr<'_>,
        human_session: bool,
    ) -> Result<CaptureStatus, CallError> {
        if !human_session {
            return Err(CallError::Forbidden(
                "A human workspace session is required".into(),
            ));
        }
        let call = self.active_capture_call(call_id, &actor).await?;
        if !self.actor_may_capture(&call, &actor, human_session).await? {
            return Err(CallError::Forbidden(
                "Only a participating call initiator or workspace admin can stop capture".into(),
            ));
        }
        if self
            .repo
            .get_capture_attempt(call_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .is_none()
        {
            return Err(CallError::Conflict("Capture was not started".into()));
        }
        for recording in [true, false] {
            self.repo
                .update_capture_state(
                    call_id,
                    recording,
                    &[
                        CaptureState::Starting,
                        CaptureState::Active,
                        CaptureState::Unknown,
                    ],
                    CaptureState::Finished,
                )
                .await
                .map_err(|error| CallError::Internal(error.into()))?;
        }
        let already_stopped = self
            .repo
            .get_call_recording(&call_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .is_some_and(|recording| recording.stopped_at.is_some());
        let span = tracing::Span::current();
        match self.hold_recording(call, &span).await {
            Ok(change) => {
                let change_span = tracing::info_span!(
                    "call.capture.stop",
                    call.id = %call_id,
                    outcome = tracing::field::Empty,
                    recording.announced = tracing::field::Empty,
                    recording.egress = tracing::field::Empty,
                    recording.transcription = tracing::field::Empty,
                    recording.media_attempts = tracing::field::Empty,
                );
                change
                    .run(change_span, move |change, answer| async move {
                        change.stop(already_stopped, answer).await
                    })
                    .await?;
                span.record("outcome", "stopped");
            }
            // Only a restart holds an organizer capture's recording; it checks
            // the stored stop once its media started and stops them itself.
            Err(CallError::Conflict(_)) => {
                span.record("outcome", "restart_stops");
            }
            Err(error) => return Err(error),
        }
        self.read_capture(Some(call_id), true).await
    }

    /// Start a stopped capture again after the notice time, in a new part,
    /// with the features the organizer chose before.
    async fn resume_capture(
        &self,
        call: Call,
        actor: MacroUserIdStr<'_>,
        restarted: CaptureSelection,
    ) -> Result<(), CallError> {
        let call_id = call.id;
        let span = tracing::Span::current();
        let change = match self.hold_recording(call, &span).await {
            Ok(change) => change,
            Err(error) => {
                finish_capture(&self.repo, call_id, restarted, CaptureState::Finished).await;
                return Err(error);
            }
        };
        let access = self.entity_access_service.clone();
        let actor = actor.into_owned();
        let change_span = tracing::info_span!(
            "call.capture.restart",
            call.id = %call_id,
            outcome = tracing::field::Empty,
            recording.part = tracing::field::Empty,
            recording.announced = tracing::field::Empty,
            recording.egress = tracing::field::Empty,
            recording.transcription = tracing::field::Empty,
            recording.media_attempts = tracing::field::Empty,
        );
        change
            .run(change_span, move |change, answer| async move {
                answer.send(Ok(())).ok();
                change.restart_capture(&access, &actor, restarted).await;
            })
            .await
    }

    #[tracing::instrument(skip_all, fields(%room_name), err)]
    pub(super) async fn transcriber_report(
        &self,
        room_name: Uuid,
        status: TranscriberStatus,
    ) -> Result<(), CallError> {
        if self.organizer_capture != Some(true) {
            return Err(CallError::Forbidden(
                "Private transcription is not configured".into(),
            ));
        }
        let (expected, next) = match status {
            TranscriberStatus::Ready => (&[CaptureState::Starting][..], CaptureState::Active),
            TranscriberStatus::Finished => (&[CaptureState::Active][..], CaptureState::Finished),
            TranscriberStatus::Failed => (&[CaptureState::Active][..], CaptureState::Unknown),
            TranscriberStatus::CheckArchive => {
                return self.finish_transcription(room_name, None).await;
            }
            TranscriberStatus::Complete(segments) => {
                return self.finish_transcription(room_name, Some(segments)).await;
            }
        };
        let call = self
            .repo
            .get_call_by_room_name(&room_name.to_string())
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .ok_or(CallError::Ended)?;
        let changed = self
            .repo
            .update_capture_state(call.id, false, expected, next)
            .await
            .map_err(|error| CallError::Internal(error.into()))?;
        if !changed && matches!(status, TranscriberStatus::Ready) {
            return Err(CallError::Forbidden(
                "There is no unclaimed transcription opt-in".into(),
            ));
        }
        Ok(())
    }

    /// A private capture receipt belongs to the initial room (the call UUID).
    /// Resuming capture in that room adds parts; a rejoined meeting with a
    /// different room must never inherit the earlier room's authorization.
    async fn finish_transcription(
        &self,
        room: Uuid,
        segments: Option<Vec<crate::capture::FinalSegment>>,
    ) -> Result<(), CallError> {
        if self
            .repo
            .get_call_by_id(&room)
            .await
            .map_err(|e| CallError::Internal(e.into()))?
            .is_some()
        {
            return Err(CallError::Conflict("Call has not finished".into()));
        }
        if !self.capture_summary_allowed(room).await? {
            return Err(CallError::Ended);
        }
        let record = self
            .repo
            .get_call_record_by_call_id(&room)
            .await
            .map_err(|e| CallError::Internal(e.into()))?
            .ok_or(CallError::Ended)?;
        let ended_at = record.ended_at.ok_or(CallError::Ended)?;
        let room_name = room.to_string();
        if record.is_active
            || record.room_name.as_deref() != Some(room_name.as_str())
            || !record.transcript.is_empty()
            || record.summary.is_some()
        {
            return Err(CallError::Ended);
        }
        let Some(segments) = segments else {
            return Ok(());
        };
        if segments.is_empty()
            || segments.len() > 10_000
            || !segments.is_sorted_by_key(|s| s.started_at)
        {
            return Err(CallError::InvalidRequest("Invalid transcript batch".into()));
        }
        let speakers: std::collections::HashSet<_> = record
            .participants
            .iter()
            .map(|p| p.user_id.clone())
            .chain(record.guests.iter().map(|g| g.id.to_string()))
            .collect();
        for segment in &segments {
            if !speakers.contains(&segment.speaker_id)
                || segment.content.trim().is_empty()
                || segment.ended_at < segment.started_at
                || segment.started_at < record.started_at
                || segment.ended_at > ended_at + chrono::TimeDelta::seconds(2)
            {
                return Err(CallError::InvalidRequest(
                    "Invalid transcript segment".into(),
                ));
            }
        }
        if self
            .repo
            .save_final_transcript(room, &room_name, ended_at, &segments)
            .await
            .map_err(|e| CallError::Internal(e.into()))?
        {
            Self::notify_record_viewers(
                self.entity_access_service.clone(),
                Arc::clone(&self.connection_service),
                room,
                record.channel_id.is_some(),
                "call_record_updated",
            );
            self.spawn_summarize_call(room);
        }
        Ok(())
    }
}

impl<R: CallRepository + Clone, C: CallRtcClient, Cn: ConnectionService> RecordingChange<R, C, Cn> {
    /// Wait out the notice time, then open the next part and start its
    /// media, unless the organizer stopped again or lost the right first.
    /// A stop stored while the media started, or media that would not
    /// start, ends the part again with the owner recording's stop steps.
    async fn restart_capture<E: EntityAccessService>(
        &self,
        access: &E,
        actor: &MacroUserIdStr<'_>,
        restarted: CaptureSelection,
    ) {
        let span = tracing::Span::current();
        let call_id = self.call.id;
        tokio::time::sleep(NOTICE_TIME).await;
        let wanted = |attempt: Option<CaptureAttempt>| CaptureSelection {
            recording: restarted.recording
                && attempt
                    .as_ref()
                    .is_some_and(|attempt| attempt.recording == CaptureState::Starting),
            transcription: restarted.transcription
                && attempt
                    .as_ref()
                    .is_some_and(|attempt| attempt.transcription == CaptureState::Starting),
        };
        let selection = wanted(self.repo.get_capture_attempt(call_id).await.ok().flatten());
        if !selection.recording && !selection.transcription {
            span.record("outcome", "stopped_first");
            return;
        }
        let can_join = self.repo.can_join_call(&call_id, actor.as_ref()).await;
        let can_capture = actor_may_capture(&self.repo, access, &self.call, actor).await;
        let connected = human_is_connected(self.rtc.as_ref(), &self.call.room_name, actor).await;
        if !matches!(can_join, Ok(true))
            || !matches!(can_capture, Ok(true))
            || !matches!(connected, Ok(true))
        {
            span.record("outcome", "not_allowed");
            finish_capture(&self.repo, call_id, selection, CaptureState::Finished).await;
            return;
        }
        let (part, newly_resumed) = match self.repo.resume_recording(&call_id).await {
            Ok(Some(ResumedCallRecording::Resumed(part))) => (part, true),
            Ok(Some(ResumedCallRecording::AlreadyRecording(part))) => (part, false),
            Ok(Some(ResumedCallRecording::NeverStopped)) | Ok(None) => {
                span.record("outcome", "not_stopped");
                finish_capture(&self.repo, call_id, selection, CaptureState::Finished).await;
                return;
            }
            Err(error) => {
                span.record("outcome", "not_stored");
                tracing::error!(error=?error, "failed to store a capture restart");
                finish_capture(&self.repo, call_id, selection, CaptureState::Finished).await;
                return;
            }
        };
        span.record("recording.part", part.part_index);
        let started = self
            .start_media(
                &part,
                newly_resumed,
                selection.recording,
                selection.transcription,
            )
            .await;
        // A stop marks the features finished; a started recorder may already
        // have marked its feature active.
        let still = self.repo.get_capture_attempt(call_id).await.ok().flatten();
        let stopped_meanwhile = still.as_ref().is_none_or(|attempt| {
            (selection.recording && !attempt.recording.may_run())
                || (selection.transcription && !attempt.transcription.may_run())
        });
        if let Err(error) = &started {
            tracing::error!(error=?error, "failed to restart capture media");
        }
        if started.is_err() || stopped_meanwhile {
            let media_stopped = match self.store_stop().await {
                Ok(stopped) => self.stop_media(stopped.egress_id.as_deref()).await,
                Err(error) => {
                    tracing::error!(error=?error, "failed to stop a restarted capture");
                    false
                }
            };
            let next = if media_stopped {
                CaptureState::Finished
            } else {
                CaptureState::Unknown
            };
            finish_capture(&self.repo, call_id, selection, next).await;
            span.record(
                "outcome",
                if stopped_meanwhile {
                    "stopped_while_starting"
                } else {
                    "media_not_started"
                },
            );
            return;
        }
        span.record("outcome", "restarted");
    }
}

/// End the start of the selected features that has not been acknowledged.
async fn finish_capture<R: CallRepository>(
    repo: &R,
    call_id: Uuid,
    selection: CaptureSelection,
    next: CaptureState,
) {
    for (recording, selected) in [
        (true, selection.recording),
        (false, selection.transcription),
    ] {
        if !selected {
            continue;
        }
        if let Err(error) = repo
            .update_capture_state(
                call_id,
                recording,
                &[CaptureState::Starting, CaptureState::Active],
                next,
            )
            .await
        {
            tracing::warn!(?error, %call_id, "could not record the capture outcome");
        }
    }
}

async fn actor_may_capture<R: CallRepository, E: EntityAccessService>(
    repo: &R,
    access: &E,
    call: &Call,
    actor: &MacroUserIdStr<'_>,
) -> Result<bool, CallError> {
    let Some(team) = access
        .get_user_team(actor)
        .await
        .map_err(|error| CallError::Internal(error.into()))?
    else {
        return Ok(false);
    };
    if call.created_by != actor.as_ref() {
        if !matches!(team.role, TeamRole::Owner | TeamRole::Admin) {
            return Ok(false);
        }
        let initiator = MacroUserIdStr::parse_from_str(&call.created_by)
            .map_err(|error| CallError::Internal(error.into()))?;
        if !access
            .get_user_team(&initiator)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .is_some_and(|initiator_team| initiator_team.team_id == team.team_id)
        {
            return Ok(false);
        }
    }
    repo.capture_participant_is_verified(call.id, actor.as_ref())
        .await
        .map_err(|error| CallError::Internal(error.into()))
}

async fn human_is_connected<C: CallRtcClient>(
    rtc: &C,
    room_name: &str,
    actor: &MacroUserIdStr<'_>,
) -> anyhow::Result<bool> {
    Ok(rtc
        .list_live_participants(room_name)
        .await?
        .is_some_and(|participants| {
            participants.iter().any(|participant| {
                !participant.is_program && participant.user_id.as_deref() == Some(actor.as_ref())
            })
        }))
}

async fn mark_unknown<R: CallRepository>(repo: &R, call_id: Uuid, recording: bool) {
    if let Err(error) = repo
        .update_capture_state(
            call_id,
            recording,
            &[CaptureState::Starting],
            CaptureState::Unknown,
        )
        .await
    {
        tracing::warn!(?error, %call_id, "could not confirm capture startup");
    }
}
