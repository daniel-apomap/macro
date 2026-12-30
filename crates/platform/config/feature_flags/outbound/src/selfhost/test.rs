use super::*;
use feature_flags_core::flags;

#[tokio::test]
async fn everyone_reads_the_listed_flags_and_nothing_else() {
    let flags = SelfHostedFeatureFlags::parse(" enable-activity-feed,\n enable-event-routines, ")
        .expect("declared flags");
    let user = MacroUserIdStr::parse_from_str("macro|person@example.com").expect("user id");
    for snapshot in [
        flags.load(&user).await.expect("user flags"),
        flags
            .load_service(ServiceContext::new("some-service"))
            .await
            .expect("service flags"),
    ] {
        assert!(snapshot.is_enabled(flags::ENABLE_ACTIVITY_FEED));
        assert!(snapshot.is_enabled(flags::ENABLE_EVENT_ROUTINES));
        assert!(!snapshot.is_enabled(flags::ENABLE_TIME_TRACKING));
    }
}

#[test]
fn an_undeclared_flag_is_refused_by_name() {
    let error = SelfHostedFeatureFlags::parse("enable-activity-feed, enable-retired-thing")
        .expect_err("an undeclared flag");
    assert!(error.to_string().contains("enable-retired-thing"));
    assert!(!error.to_string().contains("enable-activity-feed,"));
}

#[tokio::test]
async fn an_empty_list_leaves_every_flag_off() {
    let flags = SelfHostedFeatureFlags::parse("").expect("an empty list");
    assert!(
        flags
            .load_service(ServiceContext::new("some-service"))
            .await
            .expect("flags")
            .is_empty()
    );
}
