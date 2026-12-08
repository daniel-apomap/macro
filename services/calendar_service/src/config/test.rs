use super::*;

/// A Macro write to an Outlook event reaches its viewers only through the
/// projection relay, so pausing Outlook sync must not stop the relay while
/// writes stay on.
#[test]
fn the_relay_runs_whenever_outlook_events_can_change() {
    let sync_paused_writes_on = OutlookLoops::new(true, false, true);
    assert_eq!(
        sync_paused_writes_on,
        OutlookLoops {
            sync: false,
            relay: true
        }
    );
    assert_eq!(
        OutlookLoops::new(true, true, false),
        OutlookLoops {
            sync: true,
            relay: true
        }
    );
    assert_eq!(
        OutlookLoops::new(true, false, false),
        OutlookLoops {
            sync: false,
            relay: false
        }
    );
}

#[test]
fn the_calendar_sync_switch_stops_every_outlook_loop() {
    assert_eq!(
        OutlookLoops::new(false, true, true),
        OutlookLoops {
            sync: false,
            relay: false
        }
    );
}

#[test]
fn caldav_loops_follow_the_sync_switch_and_the_provider() {
    let all = CalDavLoops {
        sync: true,
        relay: true,
        itip: true,
    };
    let none = CalDavLoops {
        sync: false,
        relay: false,
        itip: false,
    };

    assert_eq!(CalDavLoops::new(true, true), all);
    assert_eq!(CalDavLoops::new(false, true), none);
    assert_eq!(CalDavLoops::new(true, false), none);
}

#[test]
fn dss_calls_use_the_dss_key_when_one_is_set() {
    assert_eq!(document_storage_key(Some("dss"), "internal"), "dss");
    assert_eq!(document_storage_key(None, "internal"), "internal");
    assert_eq!(document_storage_key(Some(" "), "internal"), "internal");
}
