use super::*;

#[test]
fn a_configured_mode_wins_over_detection() {
    let detected_server = CalDavServerFeatures {
        auto_schedule: true,
        schedule_outbox: true,
        ..CalDavServerFeatures::default()
    };

    assert_eq!(
        scheduling_mode(
            Some(ConfiguredScheduling::Fixed(SchedulingMode::Client)),
            &detected_server
        ),
        SchedulingMode::Client
    );
    assert_eq!(
        scheduling_mode(Some(ConfiguredScheduling::Auto), &detected_server),
        SchedulingMode::Server
    );
    assert_eq!(
        scheduling_mode(None, &detected_server),
        SchedulingMode::Server
    );
}

#[test]
fn detection_needs_auto_scheduling_and_an_outbox() {
    let only_auto = CalDavServerFeatures {
        auto_schedule: true,
        ..CalDavServerFeatures::default()
    };

    assert_eq!(scheduling_mode(None, &only_auto), SchedulingMode::Client);
    assert_eq!(
        scheduling_mode(None, &CalDavServerFeatures::default()),
        SchedulingMode::Client
    );
}

#[test]
fn a_round_stops_beyond_ten_changes_or_a_fifth_of_the_calendar() {
    assert!(!exceeds_round_bound(10, 0));
    assert!(exceeds_round_bound(11, 20));
    assert!(!exceeds_round_bound(20, 100));
    assert!(exceeds_round_bound(21, 100));
}

#[test]
fn access_roles_follow_writability_and_home() {
    let collection = |writable, in_home| CalDavCollectionFacts {
        path: "/cal/".into(),
        name: "Calendar".into(),
        description: None,
        color: None,
        time_zone: None,
        writable,
        in_home,
        subscription: false,
        ctag: None,
        sync_token: None,
    };

    assert_eq!(collection(true, true).access_role(), "owner");
    assert_eq!(collection(true, false).access_role(), "writer");
    assert_eq!(collection(false, true).access_role(), "reader");
}
