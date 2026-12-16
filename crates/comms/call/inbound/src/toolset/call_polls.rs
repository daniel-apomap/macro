//! Poll results an agent reads with a call record.

use call_core::polls::{CallPolls, PollVoterView};
use schemars::JsonSchema;
use serde::Serialize;

/// A poll asked during the call, with its results.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CallPollResult {
    /// What participants were asked.
    pub question: String,
    /// Whether a voter could pick more than one answer.
    pub multiple_choice: bool,
    /// Whether votes were anonymous; its answers then never name voters.
    pub anonymous: bool,
    /// Whether the poll still takes votes; it ends when the call ends.
    pub open: bool,
    /// How many people voted.
    pub voter_count: u32,
    /// The answers in their order, with their votes.
    pub answers: Vec<CallPollAnswer>,
}

/// One answer of a call poll.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CallPollAnswer {
    /// The answer's text.
    pub answer: String,
    /// How many voters chose it.
    pub votes: u32,
    /// Who chose it: Macro user ids, and `guest: <name>` for guests without
    /// a Macro account. Empty for anonymous polls.
    pub voters: Vec<String>,
}

/// The results of the polls the reader may see; only the call's organizer
/// and admins of the organizer's workspace receive any.
pub(super) fn poll_results(polls: CallPolls) -> Vec<CallPollResult> {
    polls
        .polls
        .into_iter()
        .filter_map(|poll| {
            let results = poll.results?;
            let answers = poll
                .options
                .into_iter()
                .enumerate()
                .map(|(index, answer)| {
                    let choice = u16::try_from(index).ok();
                    let voters = results
                        .voters
                        .iter()
                        .filter(|ballot| choice.is_some_and(|c| ballot.choices.contains(&c)))
                        .map(|ballot| match &ballot.voter {
                            PollVoterView::User { user_id } => user_id.clone(),
                            PollVoterView::Guest { name } => format!("guest: {name}"),
                        })
                        .collect();
                    CallPollAnswer {
                        answer,
                        votes: results.votes.get(index).copied().unwrap_or(0),
                        voters,
                    }
                })
                .collect();
            Some(CallPollResult {
                question: poll.question,
                multiple_choice: poll.multiple_choice,
                anonymous: poll.anonymous,
                open: poll.open,
                voter_count: results.voter_count,
                answers,
            })
        })
        .collect()
}
