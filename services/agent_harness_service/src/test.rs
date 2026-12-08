use super::{is_own_listener, macro_mcp_endpoint};
use macro_service_urls::McpServiceUrl;

#[test]
fn macro_mcp_endpoint_preserves_the_gateway_prefix() {
    for (base, expected) in [
        (McpServiceUrl::local(), "http://localhost:8101/mcp"),
        (
            McpServiceUrl::dev(),
            "https://dev-gateway.macro.com/mcp/mcp",
        ),
        (McpServiceUrl::prod(), "https://gateway.macro.com/mcp/mcp"),
    ] {
        assert_eq!(macro_mcp_endpoint(&base).unwrap().as_str(), expected);
    }
}

#[test]
fn macro_mcp_endpoint_appends_to_overridden_bases_with_or_without_a_trailing_slash() {
    for base in ["http://mcp-service:8080", "http://mcp-service:8080/"] {
        assert_eq!(
            macro_mcp_endpoint(&McpServiceUrl::from_static(base))
                .unwrap()
                .as_str(),
            "http://mcp-service:8080/mcp"
        );
    }
    assert_eq!(
        macro_mcp_endpoint(&McpServiceUrl::from_static(
            "https://example.com/proxy/mcp/"
        ))
        .unwrap()
        .as_str(),
        "https://example.com/proxy/mcp/mcp"
    );
}

#[test]
fn macro_mcp_endpoint_rejects_an_invalid_base_url() {
    assert!(macro_mcp_endpoint(&McpServiceUrl::from_static("not a url")).is_err());
}

/// Only this process's own port on IPv4 loopback over http counts; a name,
/// another port or https does not.
#[test]
fn only_the_own_loopback_listener_counts_as_the_own_listener() {
    let endpoint =
        |base: &'static str| macro_mcp_endpoint(&McpServiceUrl::from_static(base)).unwrap();
    assert!(is_own_listener(&endpoint("http://127.0.0.1:8101"), 8101));
    for base in [
        "http://127.0.0.1:8102",
        "http://localhost:8101",
        "https://127.0.0.1:8101",
        "http://workspace-agents:8101",
        "https://gateway.macro.com/mcp",
    ] {
        assert!(!is_own_listener(&endpoint(base), 8101), "{base}");
    }
}
