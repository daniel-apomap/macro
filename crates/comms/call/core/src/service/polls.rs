//! Polls during a live call: who may ask, who may vote, and who sees results.
//!
//! Every write is checked against the call's live session, then announced to
//! the room as a bare "refresh" message; clients read the polls back through
//! these same checks, so the message itself discloses nothing.

use super::*;
use crate::meetings::GuestId;
use crate::polls::{
    CallPollChange, CallPollVote, CallPolls, MAX_POLLS_PER_CALL, NewCallPoll, PollBallots,
    PollCaller, PollVoter,
};
use messages_core::service::guest_chat::GuestCallAuthorizer;

const NOT_IN_CALL: &str = "Join the call to take part in its polls";
const NOT_A_MANAGER: &str = "Only the call's organizer or a workspace admin can run polls";
const POLL_CLOSED: &str = "This poll is closed";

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
    pub(super) async fn list_polls(
        &self,
        call_id: Uuid,
        caller: PollCaller<'_>,
    ) -> Result<CallPolls, CallError> {
        let call = self.live_poll_call(call_id).await?;
        let (viewer, manages) = self.poll_voter(&call, caller).await?;
        self.read_polls(call_id, &viewer, manages, Some(&call.room_name))
            .await
    }

    pub(super) async fn ask_poll(
        &self,
        call_id: Uuid,
        actor: MacroUserIdStr<'_>,
        human_session: bool,
        poll: NewCallPoll,
    ) -> Result<CallPolls, CallError> {
        let poll = poll.validate()?;
        let created_by = actor.as_ref().to_string();
        let (call, manager) = self.poll_manager(call_id, actor, human_session).await?;
        let added = self
            .repo
            .create_call_poll(call_id, &call.room_name, &created_by, &poll)
            .await
            .map_err(|error| CallError::Internal(error.into()))?;

        // Nothing was added either because a retry already asked this poll,
        // which then shows in the list, or because the call is full.
        let polls = self
            .read_polls(call_id, &manager, true, Some(&call.room_name))
            .await?;
        if !polls.polls.iter().any(|listed| listed.id == poll.id) {
            return Err(CallError::Conflict(format!(
                "A call keeps at most {MAX_POLLS_PER_CALL} polls"
            )));
        }
        if added {
            self.announce_polls(&call.room_name, CallPollChange::Polls)
                .await;
        }
        Ok(polls)
    }

    pub(super) async fn end_poll(
        &self,
        call_id: Uuid,
        poll_id: Uuid,
        actor: MacroUserIdStr<'_>,
        human_session: bool,
    ) -> Result<CallPolls, CallError> {
        let (call, manager) = self.poll_manager(call_id, actor, human_session).await?;
        let closed = self
            .repo
            .close_call_poll(call_id, poll_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))?;
        let polls = self
            .read_polls(call_id, &manager, true, Some(&call.room_name))
            .await?;
        if !polls.polls.iter().any(|listed| listed.id == poll_id) {
            return Err(CallError::NotFound(format!("poll {poll_id}")));
        }
        if closed {
            self.announce_polls(&call.room_name, CallPollChange::Polls)
                .await;
        }
        Ok(polls)
    }

    pub(super) async fn cast_vote(
        &self,
        call_id: Uuid,
        poll_id: Uuid,
        caller: PollCaller<'_>,
        vote: CallPollVote,
    ) -> Result<CallPolls, CallError> {
        let call = self.live_poll_call(call_id).await?;
        let (voter, manages) = self.poll_voter(&call, caller).await?;
        let polls = self
            .repo
            .list_call_polls(call_id, PollBallots::Of(&voter))
            .await
            .map_err(|error| CallError::Internal(error.into()))?;
        let poll = polls
            .iter()
            .find(|poll| poll.id == poll_id)
            .ok_or_else(|| CallError::NotFound(format!("poll {poll_id}")))?;
        if !poll.is_open(Some(&call.room_name)) {
            return Err(CallError::Conflict(POLL_CLOSED.to_string()));
        }
        let choices = poll.check_choices(&vote.choices)?;

        // The write repeats the open check, so a close or hangup that lands
        // after the read above still refuses the ballot.
        let recorded = self
            .repo
            .record_call_poll_vote(call_id, poll_id, &call.room_name, &voter, &choices)
            .await
            .map_err(|error| CallError::Internal(error.into()))?;
        if !recorded {
            return Err(CallError::Conflict(POLL_CLOSED.to_string()));
        }
        self.announce_polls(&call.room_name, CallPollChange::Votes(poll_id))
            .await;
        self.read_polls(call_id, &voter, manages, Some(&call.room_name))
            .await
    }

    /// The record page's results. Whoever does not run the call's polls
    /// sees none, rather than an error, so the page simply omits them.
    pub(super) async fn poll_results(
        &self,
        receipt: EntityAccessReceipt<ViewAccessLevel>,
    ) -> Result<CallPolls, CallError> {
        let record = authorized_call_record(&self.repo, &receipt).await?;
        let actor = receipt
            .get_authenticated_user()
            .map_err(|_| CallError::Auth)?;
        if !leads_call(&self.entity_access_service, &record.created_by, actor).await? {
            return Ok(CallPolls {
                can_manage: false,
                polls: Vec::new(),
            });
        }

        let live_room = if record.is_active {
            self.repo
                .get_call_by_id(&record.call_id)
                .await
                .map_err(|error| CallError::Internal(error.into()))?
                .map(|call| call.room_name)
        } else {
            None
        };
        let viewer = PollVoter::User(actor.as_ref().to_string());
        self.read_polls(record.call_id, &viewer, true, live_room.as_deref())
            .await
    }

    /// The call's live session; polls change only while it runs.
    async fn live_poll_call(&self, call_id: Uuid) -> Result<Call, CallError> {
        self.repo
            .get_call_by_id(&call_id)
            .await
            .map_err(|error| CallError::Internal(error.into()))?
            .ok_or(CallError::Ended)
    }

    /// Who the caller votes as in the live call, and whether they run its
    /// polls. Members must be people connected to the call; guests prove
    /// their place with their own call credential and never run polls.
    async fn poll_voter(
        &self,
        call: &Call,
        caller: PollCaller<'_>,
    ) -> Result<(PollVoter, bool), CallError> {
        match caller {
            PollCaller::Member {
                user,
                human_session,
            } => {
                if !human_session {
                    return Err(CallError::Forbidden(
                        "A person must take part in polls, not a program".to_string(),
                    ));
                }
                let present = self
                    .repo
                    .is_participant(&call.id, user.as_ref())
                    .await
                    .map_err(|error| CallError::Internal(error.into()))?;
                if !present {
                    return Err(CallError::Forbidden(NOT_IN_CALL.to_string()));
                }
                let manages =
                    leads_call(&self.entity_access_service, &call.created_by, &user).await?;
                Ok((PollVoter::User(user.as_ref().to_string()), manages))
            }
            PollCaller::Guest { token } => {
                let access = GuestCallAuthorizer::authorize(self, call.id, &token)
                    .await
                    .map_err(|_| CallError::Forbidden(NOT_IN_CALL.to_string()))?;
                let voter = PollVoter::Guest {
                    id: GuestId::from_uuid(access.guest_id),
                    name: access.name,
                };
                Ok((voter, false))
            }
        }
    }

    /// The live call and the connected manager asking to change its polls.
    async fn poll_manager(
        &self,
        call_id: Uuid,
        actor: MacroUserIdStr<'_>,
        human_session: bool,
    ) -> Result<(Call, PollVoter), CallError> {
        let call = self.live_poll_call(call_id).await?;
        let caller = PollCaller::Member {
            user: actor,
            human_session,
        };
        let (manager, manages) = self.poll_voter(&call, caller).await?;
        if !manages {
            return Err(CallError::Forbidden(NOT_A_MANAGER.to_string()));
        }
        Ok((call, manager))
    }

    /// The polls as `viewer` sees them; only managers read every ballot.
    async fn read_polls(
        &self,
        call_id: Uuid,
        viewer: &PollVoter,
        manages: bool,
        live_room: Option<&str>,
    ) -> Result<CallPolls, CallError> {
        let ballots = if manages {
            PollBallots::All
        } else {
            PollBallots::Of(viewer)
        };
        let polls = self
            .repo
            .list_call_polls(call_id, ballots)
            .await
            .map_err(|error| CallError::Internal(error.into()))?;
        Ok(CallPolls {
            can_manage: manages,
            polls: polls
                .iter()
                .map(|poll| poll.view(Some(viewer), manages, live_room))
                .collect(),
        })
    }

    /// A lost announcement only delays clients until their next read, so it
    /// never fails the write that caused it.
    async fn announce_polls(&self, room_name: &str, change: CallPollChange) {
        if let Err(error) = self
            .rtc_client
            .announce_poll_change(room_name, change)
            .await
        {
            tracing::warn!(?error, "could not announce a call poll change");
        }
    }
}
