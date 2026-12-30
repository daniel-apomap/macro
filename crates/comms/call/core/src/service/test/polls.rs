use super::access::TeamAccessService;
use super::*;
use crate::polls::{
    CallPollChange, CallPollVote, NewCallPoll, PollBallots, PollCaller, PollVoter, StoredCallPoll,
    StoredPollVote,
};
use entity_access_core::models::TeamRole;

const POLL_ID: Uuid = Uuid::from_u128(0x0198a1b2_c3d4_7e5f_8061_728394a5b701);

fn stored_poll(room_name: &str, votes: Vec<StoredPollVote>) -> StoredCallPoll {
    StoredCallPoll {
        id: POLL_ID,
        room_name: room_name.to_string(),
        question: "Which date works?".to_string(),
        options: vec!["Monday".to_string(), "Tuesday".to_string()],
        multiple_choice: false,
        anonymous: false,
        created_at: started_event_timestamp(),
        closed_at: None,
        votes,
    }
}

fn live_room() -> String {
    started_event_call(STARTED_EVENT_CREATOR).room_name
}

fn team_service(actor: &MacroUserIdStr<'static>, role: TeamRole) -> TeamAccessService {
    let team_id = Uuid::now_v7();
    TeamAccessService {
        teams: [
            (STARTED_EVENT_CREATOR.to_owned(), team_id),
            (actor.to_string(), team_id),
        ]
        .into(),
        roles: [(actor.to_string(), role)].into(),
        ..Default::default()
    }
}

#[tokio::test]
async fn only_the_organizer_and_workspace_admins_ask_polls_and_the_room_is_told() {
    for (actor, role, allowed) in [
        (user("creator@example.com"), TeamRole::Member, true),
        (user("admin@example.com"), TeamRole::Admin, true),
        (user("member@example.com"), TeamRole::Member, false),
    ] {
        let mut repo = MockCallRepository::new();
        repo.expect_get_call_by_id()
            .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
        repo.expect_is_participant()
            .returning(|_, _| Box::pin(async { Ok(true) }));
        let mut rtc = MockCallRtcClient::new();
        if allowed {
            let creator = actor.to_string();
            repo.expect_create_call_poll()
                .times(1)
                .returning(move |_, room, created_by, poll| {
                    assert_eq!(room, live_room());
                    assert_eq!(created_by, creator);
                    assert_eq!(poll.question, "Which date works?");
                    Box::pin(async { Ok(true) })
                });
            repo.expect_list_call_polls().returning(|_, ballots| {
                assert!(matches!(ballots, PollBallots::All));
                Box::pin(async { Ok(vec![stored_poll(&live_room(), Vec::new())]) })
            });
            rtc.expect_announce_poll_change()
                .times(1)
                .returning(|_, change| {
                    assert_eq!(change, CallPollChange::Polls);
                    Box::pin(async { Ok(()) })
                });
        } else {
            repo.expect_create_call_poll().never();
            rtc.expect_announce_poll_change().never();
        }
        let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
            repo,
            rtc,
            StubConnectionService,
            team_service(&actor, role),
            StubNotificationIngress,
            StubRecordingStorage,
            "wss://example.test",
        );

        let asked = service
            .create_call_poll(
                STARTED_EVENT_CALL_ID,
                actor.clone(),
                true,
                NewCallPoll {
                    id: POLL_ID,
                    question: " Which date works? ".to_string(),
                    options: vec!["Monday".to_string(), "Tuesday".to_string()],
                    multiple_choice: false,
                    anonymous: false,
                },
            )
            .await;
        if allowed {
            let polls = asked.expect("manager asks");
            assert!(polls.can_manage);
            assert_eq!(
                polls.polls[0].results.as_ref().map(|r| r.voter_count),
                Some(0)
            );
        } else {
            assert!(matches!(asked, Err(CallError::Forbidden(_))));
        }
    }
}

#[tokio::test]
async fn a_ballot_counts_only_while_its_poll_is_open_in_the_session_it_was_asked_in() {
    let voter = user("member@example.com");
    for (room, recorded) in [("an-earlier-session", false), ("live", true)] {
        let poll_room = if room == "live" {
            live_room()
        } else {
            room.to_string()
        };
        let mut repo = MockCallRepository::new();
        repo.expect_get_call_by_id()
            .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
        repo.expect_is_participant()
            .returning(|_, _| Box::pin(async { Ok(true) }));
        let listed_room = poll_room.clone();
        let voted = Arc::new(Mutex::new(false));
        let seen = voted.clone();
        repo.expect_list_call_polls().returning(move |_, ballots| {
            assert!(matches!(ballots, PollBallots::Of(PollVoter::User(_))));
            let votes = if *seen.lock().unwrap() {
                vec![StoredPollVote {
                    voter: PollVoter::User("macro|member@example.com".to_string()),
                    choices: vec![1],
                }]
            } else {
                Vec::new()
            };
            let poll = stored_poll(&listed_room, votes);
            Box::pin(async move { Ok(vec![poll]) })
        });
        let mut rtc = MockCallRtcClient::new();
        if recorded {
            let record = voted.clone();
            repo.expect_record_call_poll_vote().times(1).returning(
                move |_, poll_id, room, voter, choices| {
                    assert_eq!(poll_id, POLL_ID);
                    assert_eq!(room, live_room());
                    assert_eq!(
                        voter,
                        &PollVoter::User("macro|member@example.com".to_string())
                    );
                    assert_eq!(choices, [1]);
                    *record.lock().unwrap() = true;
                    Box::pin(async { Ok(true) })
                },
            );
            rtc.expect_announce_poll_change()
                .times(1)
                .returning(|_, change| {
                    assert_eq!(change, CallPollChange::Votes(POLL_ID));
                    Box::pin(async { Ok(()) })
                });
        } else {
            repo.expect_record_call_poll_vote().never();
            rtc.expect_announce_poll_change().never();
        }
        let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
            repo,
            rtc,
            StubConnectionService,
            team_service(&voter, TeamRole::Member),
            StubNotificationIngress,
            StubRecordingStorage,
            "wss://example.test",
        );

        let ballot = service
            .vote_in_call_poll(
                STARTED_EVENT_CALL_ID,
                POLL_ID,
                PollCaller::Member {
                    user: voter.clone(),
                    human_session: true,
                },
                CallPollVote { choices: vec![1] },
            )
            .await;
        if recorded {
            let polls = ballot.expect("ballot recorded");
            assert!(!polls.can_manage);
            assert_eq!(polls.polls[0].my_choices, vec![1]);
            assert_eq!(polls.polls[0].results, None);
        } else {
            assert!(matches!(ballot, Err(CallError::Conflict(_))));
        }
    }
}

#[tokio::test]
async fn programs_and_absent_members_take_no_part_in_polls() {
    for (human_session, present) in [(false, true), (true, false)] {
        let mut repo = MockCallRepository::new();
        repo.expect_get_call_by_id()
            .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
        repo.expect_is_participant()
            .returning(move |_, _| Box::pin(async move { Ok(present) }));
        repo.expect_list_call_polls().never();
        let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
            repo,
            MockCallRtcClient::new(),
            StubConnectionService,
            team_service(&user("creator@example.com"), TeamRole::Owner),
            StubNotificationIngress,
            StubRecordingStorage,
            "wss://example.test",
        );
        let polls = service
            .call_polls(
                STARTED_EVENT_CALL_ID,
                PollCaller::Member {
                    user: user("creator@example.com"),
                    human_session,
                },
            )
            .await;
        assert!(matches!(polls, Err(CallError::Forbidden(_))));
    }
}

#[tokio::test]
async fn record_results_are_empty_for_viewers_who_do_not_run_the_calls_polls() {
    let mut repo = MockCallRepository::new();
    repo.expect_get_call_record_by_call_id().returning(|_| {
        let mut record = summarized_call_record(None);
        record.channel_id = None;
        Box::pin(async move { Ok(Some(record)) })
    });
    repo.expect_list_call_polls().never();
    let reader = user("reader@example.com");
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        repo,
        MockCallRtcClient::new(),
        StubConnectionService,
        team_service(&reader, TeamRole::Member),
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    );
    let receipt = EntityAccessReceipt::dangerously_assert_authenticated_user(
        reader,
        &SUMMARIZED_EVENT_CALL_ID.to_string(),
        EntityType::Call,
    );

    let results = service.call_poll_results(receipt).await.expect("results");
    assert!(!results.can_manage);
    assert!(results.polls.is_empty());
}
