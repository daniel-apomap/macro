use super::*;
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const FILE: &[u8] = b"0123456789abcdefghij";

fn client(server: &MockServer) -> StaticFileServiceClient {
    StaticFileServiceClient::new("key".into(), server.uri())
}

#[tokio::test]
async fn private_bytes_require_the_actor_and_respect_the_size_bound() {
    let server = MockServer::start().await;
    let actor = "macro|viewer@example.com";
    Mock::given(method("GET"))
        .and(path("/file/f"))
        .and(header("x-internal-auth-key", "key"))
        .and(header("x-internal-macro-user-id", actor))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(FILE))
        .expect(2)
        .mount(&server)
        .await;
    let files = client(&server);
    let bytes = files
        .read_file_bounded_as("f", actor, FILE.len())
        .await
        .unwrap();
    assert_eq!(bytes.as_ref(), FILE);
    assert!(files.read_file_bounded_as("f", actor, 3).await.is_err());
    assert!(files.read_file_bounded("f", FILE.len()).await.is_err());
}

#[tokio::test]
async fn private_reads_do_not_follow_redirects() {
    let server = MockServer::start().await;
    let target = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(302).insert_header("location", target.uri()))
        .mount(&server)
        .await;
    assert!(
        client(&server)
            .read_file_bounded_as("f", "macro|viewer@example.com", 100)
            .await
            .is_err()
    );
    assert!(target.received_requests().await.unwrap().is_empty());
}

#[test]
fn content_range_names_the_whole_length() {
    assert_eq!(content_range_total("bytes 0-9/20"), Some(20));
    assert_eq!(content_range_total("bytes */20"), Some(20));
    assert_eq!(content_range_total("bytes 0-9/*"), None);
    assert_eq!(content_range_total("items 0-9/20"), None);
}

#[tokio::test]
async fn a_range_reads_only_that_part() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/file/f"))
        .and(header("range", "bytes=4-7"))
        .respond_with(
            ResponseTemplate::new(206)
                .insert_header("content-range", "bytes 4-7/20")
                .set_body_bytes(&FILE[4..8]),
        )
        .mount(&server)
        .await;
    let range = client(&server).read_file_range("f", 4, 4).await.unwrap();
    assert_eq!(range.bytes.as_ref(), b"4567");
    assert_eq!(range.total_len, Some(20));
}

#[tokio::test]
async fn a_server_that_ignores_ranges_is_read_only_as_far_as_the_range() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/file/f"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(FILE))
        .mount(&server)
        .await;
    let range = client(&server).read_file_range("f", 4, 4).await.unwrap();
    assert_eq!(range.bytes.as_ref(), b"4567");
    assert_eq!(range.total_len, Some(20));
}

#[tokio::test]
async fn a_range_past_the_end_is_empty() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/file/f"))
        .respond_with(ResponseTemplate::new(416).insert_header("content-range", "bytes */20"))
        .mount(&server)
        .await;
    let range = client(&server).read_file_range("f", 40, 4).await.unwrap();
    assert!(range.bytes.is_empty());
    assert_eq!(range.total_len, Some(20));
}

#[tokio::test]
async fn a_missing_file_is_an_error() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    assert!(client(&server).read_file_range("f", 0, 4).await.is_err());
}
