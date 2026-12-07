use super::*;

#[test]
fn provider_sets_parse_and_default_to_upstream() {
    assert_eq!(
        CalendarProviderSet::parse("google,outlook"),
        CalendarProviderSet {
            google: true,
            outlook: true,
            caldav: false
        }
    );
    assert_eq!(
        CalendarProviderSet::parse(" CalDAV "),
        CalendarProviderSet {
            google: false,
            outlook: false,
            caldav: true
        }
    );
    assert_eq!(
        CalendarProviderSet::parse("teams"),
        CalendarProviderSet::default()
    );
}

#[test]
fn scheduling_overrides_parse_per_origin() {
    let overrides = scheduling_overrides(
        "https://calendar.example.org=server, https://dav.example.net/=client,https://x.example=auto,bad",
    );

    assert_eq!(
        overrides.get("https://calendar.example.org"),
        Some(&ConfiguredScheduling::Fixed(SchedulingMode::Server))
    );
    assert_eq!(
        overrides.get("https://dav.example.net"),
        Some(&ConfiguredScheduling::Fixed(SchedulingMode::Client))
    );
    assert_eq!(
        overrides.get("https://x.example"),
        Some(&ConfiguredScheduling::Auto)
    );
    assert_eq!(overrides.len(), 3);
}

#[test]
fn the_basic_header_encodes_user_and_password() {
    assert_eq!(basic_header("ana", "pw"), "Basic YW5hOnB3");
}

#[test]
fn a_request_never_prints_its_password() {
    let request = CalDavAccountRequest {
        user_id: "macro|ana@example.org".into(),
        provider: "mailbox-org".into(),
        username: "ana@example.org".into(),
        password: "secret-app-password".into(),
        collection_url: "https://dav.example.org/caldav/x/".into(),
    };

    assert!(!format!("{request:?}").contains("secret-app-password"));
}
