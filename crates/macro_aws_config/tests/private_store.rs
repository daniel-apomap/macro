//! Run against a disposable, private S3-compatible bucket. The caller supplies
//! credentials and an HTTPS endpoint reachable by the signer and consumer.
#![cfg(feature = "s3")]

use aws_sdk_s3::presigning::PresigningConfig;
use aws_sdk_s3::primitives::ByteStream;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[tokio::test]
#[ignore = "requires AWS_ENDPOINT_URL_S3 and a dedicated SELFHOST_TEST_BUCKET"]
async fn private_store_preserves_signed_host_and_object_contents() {
    let endpoint = macro_aws_config::s3_endpoint().expect("set AWS_ENDPOINT_URL_S3");
    let bucket = macro_env_var::read_env("SELFHOST_TEST_BUCKET").expect("set SELFHOST_TEST_BUCKET");
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let key = format!("integration/{nonce}/name with space");
    let client = macro_aws_config::s3_client().await;
    client
        .put_object()
        .bucket(&bucket)
        .key(&key)
        .body(ByteStream::from_static(b"content"))
        .send()
        .await
        .unwrap();
    let signed = client
        .get_object()
        .bucket(&bucket)
        .key(&key)
        .presigned(PresigningConfig::expires_in(Duration::from_secs(60)).unwrap())
        .await
        .unwrap();
    let public = macro_aws_config::transform_aws_url(signed.uri());
    let internal = macro_aws_config::transform_aws_url_for_internal_fetch(&public);
    let url = url::Url::parse(&public).unwrap();
    assert_eq!(url.origin(), url::Url::parse(&endpoint).unwrap().origin());
    assert_eq!(
        url.path(),
        format!("/{bucket}/integration/{nonce}/name%20with%20space")
    );
    assert!(url.query_pairs().any(|(k, _)| k == "X-Amz-Signature"));
    assert!(
        public == signed.uri() && internal == public,
        "do not rewrite signed URLs"
    );
    let bytes = client
        .get_object()
        .bucket(&bucket)
        .key(&key)
        .send()
        .await
        .unwrap()
        .body
        .collect()
        .await
        .unwrap()
        .into_bytes();
    assert_eq!(bytes.as_ref(), b"content");
    client
        .delete_object()
        .bucket(&bucket)
        .key(&key)
        .send()
        .await
        .unwrap();
}
