//! Polls asked during a live call.
//!
//! The call's owner, or an owner or admin of the owner's workspace, asks a
//! question while connected to the call. Connected participants and guests
//! vote while the poll is open, and may change their vote until it closes.
//! Only those who may run polls see the tallies, live and after the call.
//! A poll belongs to the call session (room) it was asked in, so a resumed
//! meeting never reopens an earlier session's poll.

#[cfg(test)]
mod test;

use chrono::{DateTime, Utc};
use macro_user_id::user_id::MacroUserIdStr;
use uuid::Uuid;

use crate::meetings::GuestId;
use crate::models::CallError;

/// The most polls one call keeps; a further poll is refused.
pub const MAX_POLLS_PER_CALL: i64 = 100;
const MAX_QUESTION_CHARS: usize = 300;
const MAX_OPTION_CHARS: usize = 150;
const MIN_OPTIONS: usize = 2;
const MAX_OPTIONS: usize = 10;

/// A poll as its manager writes it. The client picks the id, so a retried
/// request cannot ask the same question twice.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewCallPoll {
    /// Client-chosen identity of the poll.
    pub id: Uuid,
    /// What participants are asked.
    pub question: String,
    /// The answers, in display order.
    pub options: Vec<String>,
    /// Whether a voter may pick more than one answer.
    pub multiple_choice: bool,
    /// Whether managers see only tallies, never who voted for what.
    pub anonymous: bool,
}

impl NewCallPoll {
    /// Trim the text and refuse empty, overlong or repeated answers, which
    /// would split the votes for one answer.
    pub fn validate(self) -> Result<Self, CallError> {
        let question = self.question.trim().to_string();
        if question.is_empty() || question.chars().count() > MAX_QUESTION_CHARS {
            return Err(CallError::InvalidRequest(format!(
                "A poll question has 1 to {MAX_QUESTION_CHARS} characters"
            )));
        }

        let options: Vec<String> = self
            .options
            .iter()
            .map(|option| option.trim().to_string())
            .collect();
        if options.len() < MIN_OPTIONS || options.len() > MAX_OPTIONS {
            return Err(CallError::InvalidRequest(format!(
                "A poll has {MIN_OPTIONS} to {MAX_OPTIONS} answers"
            )));
        }
        if options
            .iter()
            .any(|option| option.is_empty() || option.chars().count() > MAX_OPTION_CHARS)
        {
            return Err(CallError::InvalidRequest(format!(
                "Each answer has 1 to {MAX_OPTION_CHARS} characters"
            )));
        }

        let mut distinct: Vec<String> = options.iter().map(|o| o.to_lowercase()).collect();
        distinct.sort();
        distinct.dedup();
        if distinct.len() != options.len() {
            return Err(CallError::InvalidRequest(
                "Each answer must be different".to_string(),
            ));
        }

        Ok(Self {
            question,
            options,
            ..self
        })
    }
}

/// A voter's choices, as positions in the poll's answers.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CallPollVote {
    /// Positions of the chosen answers.
    pub choices: Vec<u16>,
}

/// Who calls a poll endpoint.
pub enum PollCaller<'a> {
    /// A signed-in account; programs and agents may not take part.
    Member {
        /// The account.
        user: MacroUserIdStr<'a>,
        /// Whether a person, not a program, sent the request.
        human_session: bool,
    },
    /// A guest of a standalone meeting, proven by their call credential.
    Guest {
        /// The guest's RTC access token.
        token: String,
    },
}

/// One person who votes. Guests and Macro accounts never share an identity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PollVoter {
    /// A Macro account, by user id.
    User(String),
    /// A call guest, with the name they joined under.
    Guest {
        /// The guest's identity in this call.
        id: GuestId,
        /// The name the guest entered.
        name: String,
    },
}

impl PollVoter {
    /// Whether both describe the same person, whatever name a guest used.
    fn is(&self, other: &PollVoter) -> bool {
        match (self, other) {
            (Self::User(a), Self::User(b)) => a == b,
            (Self::Guest { id: a, .. }, Self::Guest { id: b, .. }) => a == b,
            _ => false,
        }
    }
}

/// A stored ballot.
#[derive(Debug, Clone)]
pub struct StoredPollVote {
    /// Who voted.
    pub voter: PollVoter,
    /// Positions of the chosen answers.
    pub choices: Vec<u16>,
}

/// A stored poll with the ballots its reader may see.
#[derive(Debug, Clone)]
pub struct StoredCallPoll {
    /// The poll's identity.
    pub id: Uuid,
    /// The call session the poll was asked in.
    pub room_name: String,
    /// What participants are asked.
    pub question: String,
    /// The answers, in display order.
    pub options: Vec<String>,
    /// Whether a voter may pick more than one answer.
    pub multiple_choice: bool,
    /// Whether managers see only tallies.
    pub anonymous: bool,
    /// When the poll was asked.
    pub created_at: DateTime<Utc>,
    /// When a manager closed it; unset if it ended with its session.
    pub closed_at: Option<DateTime<Utc>>,
    /// Every ballot for managers; otherwise only the reader's own.
    pub votes: Vec<StoredPollVote>,
}

/// Which ballots a poll read returns.
pub enum PollBallots<'a> {
    /// Every ballot, for someone who sees the results.
    All,
    /// Only this voter's ballot.
    Of(&'a PollVoter),
}

/// What the live-call clients refresh after a poll change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallPollChange {
    /// A poll was asked or closed: everyone refreshes the list.
    Polls,
    /// Someone voted in this poll: whoever sees results refreshes them.
    Votes(Uuid),
}

/// The polls of one call, as one viewer may see them.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallPolls {
    /// Whether the viewer may ask and close polls and sees results.
    pub can_manage: bool,
    /// Newest first.
    pub polls: Vec<CallPoll>,
}

/// A poll as one viewer sees it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallPoll {
    /// The poll's identity.
    pub id: Uuid,
    /// What participants are asked.
    pub question: String,
    /// The answers, in display order.
    pub options: Vec<String>,
    /// Whether a voter may pick more than one answer.
    pub multiple_choice: bool,
    /// Whether managers see only tallies.
    pub anonymous: bool,
    /// Whether votes are accepted now.
    pub open: bool,
    /// When the poll was asked.
    pub created_at: DateTime<Utc>,
    /// When a manager closed it; unset if it is open or ended with the call.
    pub closed_at: Option<DateTime<Utc>>,
    /// The viewer's own choices; empty before they vote.
    pub my_choices: Vec<u16>,
    /// Tallies, for managers only.
    pub results: Option<CallPollResults>,
}

/// The tallies of one poll.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallPollResults {
    /// How many people voted.
    pub voter_count: u32,
    /// Votes per answer, in the answers' order.
    pub votes: Vec<u32>,
    /// Who chose what, oldest ballot first; empty for anonymous polls.
    pub voters: Vec<CallPollBallot>,
}

/// One named ballot in a poll's results.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallPollBallot {
    /// Who voted.
    pub voter: PollVoterView,
    /// Positions of the chosen answers.
    pub choices: Vec<u16>,
}

/// A voter as the results show them.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PollVoterView {
    /// A Macro account; the client shows its profile.
    #[serde(rename_all = "camelCase")]
    User {
        /// The account's user id.
        user_id: String,
    },
    /// A guest, by the name they joined under.
    Guest {
        /// The guest's name.
        name: String,
    },
}

impl StoredCallPoll {
    /// Whether the poll accepts votes while `live_room` is the call's session.
    pub fn is_open(&self, live_room: Option<&str>) -> bool {
        self.closed_at.is_none() && live_room == Some(self.room_name.as_str())
    }

    /// Check a ballot against the answers: at least one, distinct, existing
    /// answers, and only one unless the poll allows several. Returns the
    /// positions sorted.
    pub fn check_choices(&self, choices: &[u16]) -> Result<Vec<u16>, CallError> {
        let mut checked = choices.to_vec();
        checked.sort_unstable();
        checked.dedup();
        if checked.is_empty() || checked.len() != choices.len() {
            return Err(CallError::InvalidRequest(
                "Choose each answer at most once".to_string(),
            ));
        }
        if !self.multiple_choice && checked.len() > 1 {
            return Err(CallError::InvalidRequest(
                "This poll takes one answer".to_string(),
            ));
        }
        if checked
            .iter()
            .any(|choice| usize::from(*choice) >= self.options.len())
        {
            return Err(CallError::InvalidRequest(
                "Choose one of the poll's answers".to_string(),
            ));
        }
        Ok(checked)
    }

    /// The poll as `viewer` sees it: their own ballot, and for managers the
    /// tallies, with names unless the poll is anonymous.
    pub fn view(
        &self,
        viewer: Option<&PollVoter>,
        manages: bool,
        live_room: Option<&str>,
    ) -> CallPoll {
        let my_choices = viewer
            .and_then(|viewer| self.votes.iter().find(|vote| vote.voter.is(viewer)))
            .map(|vote| vote.choices.clone())
            .unwrap_or_default();
        let results = manages.then(|| self.results());
        CallPoll {
            id: self.id,
            question: self.question.clone(),
            options: self.options.clone(),
            multiple_choice: self.multiple_choice,
            anonymous: self.anonymous,
            open: self.is_open(live_room),
            created_at: self.created_at,
            closed_at: self.closed_at,
            my_choices,
            results,
        }
    }

    fn results(&self) -> CallPollResults {
        let mut votes = vec![0_u32; self.options.len()];
        for choice in self.votes.iter().flat_map(|vote| &vote.choices) {
            if let Some(count) = votes.get_mut(usize::from(*choice)) {
                *count += 1;
            }
        }

        let voters = if self.anonymous {
            Vec::new()
        } else {
            self.votes
                .iter()
                .map(|vote| CallPollBallot {
                    voter: match &vote.voter {
                        PollVoter::User(user_id) => PollVoterView::User {
                            user_id: user_id.clone(),
                        },
                        PollVoter::Guest { name, .. } => {
                            PollVoterView::Guest { name: name.clone() }
                        }
                    },
                    choices: vote.choices.clone(),
                })
                .collect()
        };

        CallPollResults {
            voter_count: u32::try_from(self.votes.len()).unwrap_or(u32::MAX),
            votes,
            voters,
        }
    }
}
