use super::*;

#[tokio::test]
async fn mounted_keys_cannot_escape_the_secret_volume() {
    let dir = Path::new("/run/secrets");
    for name in [
        "",
        "sub/key",
        "../outside",
        "/outside",
        "..data",
        r"..\outside",
    ] {
        assert!(matches!(
            mounted_secret(dir, name).await,
            Err(SecretErr::InvalidPath)
        ));
    }
    assert!(matches!(
        mounted_secret(Path::new("relative"), "key").await,
        Err(SecretErr::InvalidPath)
    ));
}

#[tokio::test]
async fn mounted_values_preserve_bytes_and_missing_keys_do_not_fall_back() {
    // A tracked, non-secret file, including its final newline.
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    assert_eq!(
        &*mounted_secret(dir, "Cargo.toml").await.unwrap(),
        include_str!("../Cargo.toml")
    );
    assert!(matches!(
        mounted_secret(dir, "missing-entry").await,
        Err(SecretErr::Read(_))
    ));
}
