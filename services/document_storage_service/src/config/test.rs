use super::{BulkUploadRequestBackend, Config, SearchBackend};

#[test]
fn only_postgres_can_boot_without_a_bulk_upload_table() {
    assert!(
        BulkUploadRequestBackend::DynamoDb
            .dynamodb_table(None)
            .is_err()
    );
    assert_eq!(
        BulkUploadRequestBackend::DynamoDb
            .dynamodb_table(Some("uploads"))
            .unwrap(),
        Some("uploads")
    );
    assert_eq!(
        BulkUploadRequestBackend::Postgres
            .dynamodb_table(None)
            .unwrap(),
        None
    );
}

#[test]
fn missing_posthog_key_fails_config_loading() {
    let error = serde_json::from_value::<Config>(serde_json::json!({}))
        .err()
        .expect("missing PostHog configuration must fail startup");

    assert!(
        error
            .to_string()
            .contains("missing field `POSTHOG_API_KEY`")
    );
}

#[test]
fn only_postgres_mode_can_omit_opensearch_settings() {
    for setting in ["postgres", "postgres_with_channel_find"] {
        let backend: SearchBackend = serde_json::from_value(serde_json::json!(setting)).unwrap();
        assert!(
            backend
                .opensearch_config(None, None, None)
                .unwrap()
                .is_none()
        );
    }
    for (url, username, password, missing) in [
        (None, None, None, "OPENSEARCH_URL"),
        (
            Some("http://search.test"),
            None,
            None,
            "OPENSEARCH_USERNAME",
        ),
        (
            Some("http://search.test"),
            Some("operator"),
            None,
            "OPENSEARCH_PASSWORD",
        ),
    ] {
        let error = SearchBackend::OpenSearch
            .opensearch_config(url, username, password)
            .err()
            .expect("missing OpenSearch config must fail startup");
        assert!(error.to_string().contains(missing));
    }
}
