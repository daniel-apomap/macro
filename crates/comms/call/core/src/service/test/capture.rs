use super::access::TeamAccessService;
use super::*;
use crate::capture::{CaptureAttempt, CaptureSelection, CaptureState, TranscriberStatus};
use crate::models::{LiveCallParticipant, LiveParticipantKind};
use entity_access_core::models::TeamRole;

#[tokio::test]
async fn post_call_upload_waits_for_archive_and_requires_transcription_consent() {
    let mut repo = MockCallRepository::new();
    repo.expect_get_call_by_id()
        .once()
        .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
    repo.expect_get_call_by_id()
        .once()
        .returning(|_| Box::pin(async { Ok(None) }));
    repo.expect_has_retained_capture_transcript()
        .once()
        .returning(|_| Box::pin(async { Ok(false) }));
    repo.expect_save_final_transcript().never();
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        repo,
        MockCallRtcClient::new(),
        StubConnectionService,
        NoOpEntityAccessService,
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    )
    .with_organizer_capture(true);
    assert!(matches!(
        service
            .acknowledge_transcriber(STARTED_EVENT_CALL_ID, TranscriberStatus::CheckArchive)
            .await,
        Err(CallError::Conflict(_))
    ));
    assert!(matches!(
        service
            .acknowledge_transcriber(STARTED_EVENT_CALL_ID, TranscriberStatus::CheckArchive)
            .await,
        Err(CallError::Ended)
    ));
}

#[tokio::test]
async fn post_call_batch_checks_speakers_and_delivers_in_one_write() {
    let mut repo = MockCallRepository::new();
    repo.expect_get_call_by_id()
        .returning(|_| Box::pin(async { Ok(None) }));
    repo.expect_has_retained_capture_transcript()
        .returning(|_| Box::pin(async { Ok(true) }));
    repo.expect_get_call_record_by_call_id().returning(|id| {
        let mut record = summarized_call_record(None);
        record.room_name = Some(id.to_string());
        record.transcript.clear();
        record
            .participants
            .push(crate::models::CallRecordParticipant {
                user_id: record.created_by.clone(),
                joined_at: record.started_at,
                left_at: record.ended_at,
            });
        Box::pin(async move { Ok(Some(record)) })
    });
    repo.expect_save_final_transcript()
        .once()
        .returning(|id, room, end, lines| {
            assert_eq!(id, SUMMARIZED_EVENT_CALL_ID);
            assert_eq!(room, id.to_string());
            assert_eq!(end, started_event_timestamp());
            assert_eq!(lines.len(), 1);
            Box::pin(async { Ok(true) })
        });
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        repo,
        MockCallRtcClient::new(),
        StubConnectionService,
        NoOpEntityAccessService,
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    )
    .with_organizer_capture(true);
    let batch = |speaker| {
        serde_json::from_value::<TranscriberStatus>(json!({"complete": [{
            "speakerId": speaker, "content": "Hallo",
            "startedAt": started_event_timestamp(), "endedAt": started_event_timestamp()
        }]}))
        .expect("worker payload")
    };
    assert!(matches!(
        service
            .acknowledge_transcriber(SUMMARIZED_EVENT_CALL_ID, batch("unknown"))
            .await,
        Err(CallError::InvalidRequest(_))
    ));
    service
        .acknowledge_transcriber(SUMMARIZED_EVENT_CALL_ID, batch("macro|creator@example.com"))
        .await
        .expect("authorized speaker");
}

#[tokio::test]
async fn capture_rejects_programs_before_touching_an_active_room() {
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        MockCallRepository::new(),
        MockCallRtcClient::new(),
        StubConnectionService,
        NoOpEntityAccessService,
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    )
    .with_organizer_capture(true);
    assert!(matches!(
        service
            .start_call_capture(
                STARTED_EVENT_CALL_ID,
                user("organizer@example.test"),
                false,
                CaptureSelection {
                    recording: false,
                    transcription: true,
                },
            )
            .await,
        Err(CallError::Forbidden(_))
    ));
}

#[tokio::test]
async fn duplicate_start_reports_existing_opt_in_without_dispatching_again() {
    let mut repo = MockCallRepository::new();
    repo.expect_get_call_by_id()
        .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
    repo.expect_can_join_call()
        .returning(|_, _| Box::pin(async { Ok(true) }));
    repo.expect_capture_participant_is_verified()
        .returning(|_, _| Box::pin(async { Ok(true) }));
    repo.expect_claim_capture()
        .times(1)
        .returning(|_, _, selection| {
            assert!(selection.transcription);
            assert!(!selection.recording);
            Box::pin(async { Ok(false) })
        });
    // The capture is still running, so nothing restarts.
    repo.expect_restart_capture()
        .times(1)
        .returning(|_| Box::pin(async { Ok(None) }));
    repo.expect_get_capture_attempt().times(1).returning(|_| {
        Box::pin(async {
            Ok(Some(CaptureAttempt {
                requested_at: chrono::Utc::now(),
                recording: CaptureState::Off,
                transcription: CaptureState::Starting,
            }))
        })
    });
    let mut rtc = MockCallRtcClient::new();
    rtc.expect_list_live_participants().returning(|_| {
        Box::pin(async {
            Ok(Some(vec![LiveCallParticipant {
                identity: STARTED_EVENT_CREATOR.to_owned(),
                display_name: String::new(),
                kind: LiveParticipantKind::User,
                user_id: Some(STARTED_EVENT_CREATOR.to_owned()),
                is_program: false,
                joined_at: None,
                tracks: Vec::new(),
            }]))
        })
    });
    rtc.expect_dispatch_transcription_agent().never();
    rtc.expect_start_room_composite_egress().never();
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        repo,
        rtc,
        StubConnectionService,
        TeamAccessService {
            teams: [(STARTED_EVENT_CREATOR.to_owned(), Uuid::now_v7())].into(),
            ..Default::default()
        },
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    )
    .with_organizer_capture(true);

    let status = service
        .start_call_capture(
            STARTED_EVENT_CALL_ID,
            user("creator@example.com"),
            true,
            CaptureSelection {
                recording: false,
                transcription: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(status.transcription, CaptureState::Starting);
    assert!(!status.can_start);
}

#[tokio::test]
async fn capture_uses_current_workspace_role_and_person_attendance_after_admission() {
    let actor = user("member@example.com");
    let team_id = Uuid::now_v7();
    for (role, may_join, attending, can_start) in [
        (TeamRole::Member, true, true, false),
        (TeamRole::Admin, true, true, true),
        (TeamRole::Owner, true, true, true),
        (TeamRole::Admin, true, false, false),
        (TeamRole::Admin, false, true, false),
    ] {
        let mut repo = MockCallRepository::new();
        repo.expect_get_call_by_id()
            .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
        repo.expect_can_join_call()
            .returning(move |_, _| Box::pin(async move { Ok(may_join) }));
        repo.expect_get_capture_attempt()
            .returning(|_| Box::pin(async { Ok(None) }));
        if may_join && role != TeamRole::Member {
            repo.expect_capture_participant_is_verified()
                .times(1)
                .returning(move |_, _| Box::pin(async move { Ok(attending) }));
        }
        let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
            repo,
            MockCallRtcClient::new(),
            StubConnectionService,
            TeamAccessService {
                teams: [
                    (STARTED_EVENT_CREATOR.to_owned(), team_id),
                    (actor.to_string(), team_id),
                ]
                .into(),
                roles: [(actor.to_string(), role)].into(),
                ..Default::default()
            },
            StubNotificationIngress,
            StubRecordingStorage,
            "wss://example.test",
        )
        .with_organizer_capture(true);
        let status = service
            .call_capture_status(STARTED_EVENT_CALL_ID, actor.clone(), true)
            .await;
        if may_join {
            assert_eq!(status.unwrap().can_start, can_start);
        } else {
            assert!(matches!(status, Err(CallError::Forbidden(_))));
        }
    }
}

#[tokio::test]
async fn worker_may_not_open_audio_without_claiming_an_opt_in() {
    let mut repo = MockCallRepository::new();
    repo.expect_get_call_by_room_name()
        .returning(|_| Box::pin(async { Ok(Some(started_event_call(STARTED_EVENT_CREATOR))) }));
    repo.expect_update_capture_state()
        .times(1)
        .returning(|_, recording, expected, next| {
            assert!(!recording);
            assert_eq!(expected, [CaptureState::Starting]);
            assert_eq!(next, CaptureState::Active);
            Box::pin(async { Ok(false) })
        });
    let service = CallServiceImpl::<_, _, _, _, _, _, NoopCallSummarizer>::new(
        repo,
        MockCallRtcClient::new(),
        StubConnectionService,
        NoOpEntityAccessService,
        StubNotificationIngress,
        StubRecordingStorage,
        "wss://example.test",
    )
    .with_organizer_capture(true);
    assert!(matches!(
        service
            .acknowledge_transcriber(STARTED_EVENT_CALL_ID, TranscriberStatus::Ready)
            .await,
        Err(CallError::Forbidden(_))
    ));
}
