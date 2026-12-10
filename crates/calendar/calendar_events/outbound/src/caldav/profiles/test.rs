use super::*;

fn detected() -> CalDavServerFeatures {
    CalDavServerFeatures {
        sync_collection: true,
        multiget: true,
        ctag: false,
        auto_schedule: true,
        schedule_outbox: true,
        trusts_query_filters: true,
        stable_put_href: true,
    }
}

#[test]
fn profiles_are_found_by_id_and_https_origin_only() {
    assert_eq!(profile("zoho-eu").map(|p| p.host), Some("calendar.zoho.eu"));
    assert_eq!(
        profile("mailbox-org").map(|p| p.host),
        Some("dav.mailbox.org")
    );
    assert_eq!(profile("other"), None);

    assert_eq!(
        profile_for_origin("https://calendar.zoho.eu").map(|p| p.id),
        Some("zoho-eu")
    );
    assert_eq!(
        profile_for_origin("https://DAV.mailbox.org").map(|p| p.id),
        Some("mailbox-org")
    );
    assert_eq!(profile_for_origin("http://dav.mailbox.org"), None);
    assert_eq!(profile_for_origin("https://dav.mailbox.org:8443"), None);
    assert_eq!(profile_for_origin("http://127.0.0.1:5232"), None);
}

#[test]
fn a_profile_only_turns_capabilities_off() {
    let zoho = profile("zoho-eu").unwrap();
    let restricted = zoho.restrict(detected());
    assert!(!restricted.trusts_query_filters);
    assert!(!restricted.stable_put_href);
    assert!(restricted.sync_collection && restricted.multiget && restricted.auto_schedule);

    let mailbox = profile("mailbox-org").unwrap();
    assert_eq!(mailbox.restrict(detected()), detected());

    let undetected = CalDavServerFeatures {
        stable_put_href: false,
        ..detected()
    };
    assert!(!mailbox.restrict(undetected).stable_put_href);
}
