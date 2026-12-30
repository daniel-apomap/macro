use super::*;

fn new_poll(options: &[&str]) -> NewCallPoll {
    NewCallPoll {
        id: Uuid::nil(),
        question: "  Which date works?  ".to_string(),
        options: options.iter().map(|option| option.to_string()).collect(),
        multiple_choice: false,
        anonymous: false,
    }
}

fn guest(id: u128, name: &str) -> PollVoter {
    PollVoter::Guest {
        id: GuestId::from_uuid(Uuid::from_u128(id)),
        name: name.to_string(),
    }
}

fn stored_poll(anonymous: bool, multiple_choice: bool) -> StoredCallPoll {
    StoredCallPoll {
        id: Uuid::from_u128(7),
        room_name: "room-1".to_string(),
        question: "Which date works?".to_string(),
        options: vec![
            "Monday".to_string(),
            "Tuesday".to_string(),
            "Friday".to_string(),
        ],
        multiple_choice,
        anonymous,
        created_at: DateTime::<Utc>::UNIX_EPOCH,
        closed_at: None,
        votes: vec![
            StoredPollVote {
                voter: PollVoter::User("macro|owner@example.com".to_string()),
                choices: vec![0, 2],
            },
            StoredPollVote {
                voter: guest(1, "Kim"),
                choices: vec![2],
            },
        ],
    }
}

#[test]
fn validation_trims_text_and_refuses_repeated_or_missing_answers() {
    let poll = new_poll(&[" Monday ", "Tuesday"])
        .validate()
        .expect("valid poll");
    assert_eq!(poll.question, "Which date works?");
    assert_eq!(poll.options, vec!["Monday", "Tuesday"]);

    for options in [
        vec!["Monday"],
        vec!["Monday", "  "],
        vec!["Monday", "monday "],
        vec!["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"],
    ] {
        assert!(matches!(
            new_poll(&options).validate(),
            Err(CallError::InvalidRequest(_))
        ));
    }

    let mut blank = new_poll(&["Monday", "Tuesday"]);
    blank.question = " ".to_string();
    assert!(matches!(
        blank.validate(),
        Err(CallError::InvalidRequest(_))
    ));
}

#[test]
fn ballots_name_existing_distinct_answers_and_respect_single_choice() {
    let single = stored_poll(false, false);
    assert_eq!(single.check_choices(&[1]).expect("one answer"), vec![1]);
    let refused: [&[u16]; 4] = [&[], &[0, 1], &[3], &[1, 1]];
    for choices in refused {
        assert!(matches!(
            single.check_choices(choices),
            Err(CallError::InvalidRequest(_))
        ));
    }

    let multiple = stored_poll(false, true);
    assert_eq!(
        multiple.check_choices(&[2, 0]).expect("two answers"),
        vec![0, 2]
    );
    assert!(matches!(
        multiple.check_choices(&[2, 2]),
        Err(CallError::InvalidRequest(_))
    ));
}

#[test]
fn only_managers_see_tallies_and_anonymous_polls_hide_names() {
    let poll = stored_poll(false, true);
    let kim = guest(1, "Kim (renamed)");

    let voter_view = poll.view(Some(&kim), false, Some("room-1"));
    assert_eq!(voter_view.my_choices, vec![2]);
    assert_eq!(voter_view.results, None);
    assert!(voter_view.open);

    let manager = PollVoter::User("macro|owner@example.com".to_string());
    let results = poll
        .view(Some(&manager), true, Some("room-1"))
        .results
        .expect("manager results");
    assert_eq!(results.voter_count, 2);
    assert_eq!(results.votes, vec![1, 0, 2]);
    assert_eq!(
        results.voters[1],
        CallPollBallot {
            voter: PollVoterView::Guest {
                name: "Kim".to_string()
            },
            choices: vec![2],
        }
    );

    let anonymous = stored_poll(true, true)
        .view(Some(&manager), true, Some("room-1"))
        .results
        .expect("anonymous results");
    assert_eq!(anonymous.votes, vec![1, 0, 2]);
    assert!(anonymous.voters.is_empty());
}

#[test]
fn a_poll_accepts_votes_only_in_its_own_live_session_until_closed() {
    let mut poll = stored_poll(false, false);
    assert!(poll.is_open(Some("room-1")));
    assert!(!poll.is_open(Some("resumed-room")));
    assert!(!poll.is_open(None));

    poll.closed_at = Some(DateTime::<Utc>::UNIX_EPOCH);
    assert!(!poll.is_open(Some("room-1")));
}
