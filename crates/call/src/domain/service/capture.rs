//! Participant authorization, one-way capture startup, and participant notice.

use super::*;
use crate::domain::capture::{CaptureSelection, CaptureState, CaptureStatus, TranscriberStatus};
use entity_access::domain::models::TeamRole;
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
                && attempt.is_none()
                && (recording_available || transcription_available),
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
        if self
            .repo
            .claim_capture(call_id, actor.as_ref(), selection)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
        {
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
        let call = self
            .repo
            .get_call_by_room_name(&room_name.to_string())
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .ok_or(CallError::Ended)?;
        let (expected, next) = match status {
            TranscriberStatus::Ready => (&[CaptureState::Starting][..], CaptureState::Active),
            TranscriberStatus::Finished => (&[CaptureState::Active][..], CaptureState::Finished),
            TranscriberStatus::Failed => (&[CaptureState::Active][..], CaptureState::Unknown),
        };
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
