use super::{Config, SearchBackend};

#[test]
fn existing_workspace_policy_does_not_enable_authoring() {
    use super::WorkspaceEmailPolicy;

    for (setting, workers) in [("true", false), ("false", false), ("workers", true)] {
        let profile: WorkspaceEmailPolicy = serde_json::from_value(serde_json::json!(setting))
            .expect("supported deployment profile");
        assert_eq!(matches!(profile, WorkspaceEmailPolicy::Workers), workers);
    }
    assert!(serde_json::from_value::<WorkspaceEmailPolicy>(serde_json::json!("")).is_err());
}

#[test]
fn private_task_vectors_keep_cosine_geometry_and_reject_invalid_responses() {
    use crate::outbound::workspace_tasks::store_vector;
    let mut fields = [0.0; 1024];
    assert!(store_vector(&fields).is_err());
    fields[0] = 3.0;
    fields[1023] = 4.0;
    let stored = store_vector(&fields).expect("valid embedding");
    assert_eq!(stored.iter().map(|v| v * v).sum::<f32>(), 25.0);
    assert_eq!(stored[1023], 4.0);
    assert!(store_vector(&fields[..1023]).is_err());
    fields[1] = f32::NAN;
    assert!(store_vector(&fields).is_err());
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
