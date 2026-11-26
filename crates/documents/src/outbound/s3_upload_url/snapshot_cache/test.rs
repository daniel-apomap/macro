use super::SnapshotCache;

#[tokio::test]
#[ignore = "requires a dedicated Dragonfly at SNAPSHOT_CACHE_URL"]
async fn two_replicas_share_seeds_but_oversized_publication_retires_the_previous_seed() {
    let uri = macro_env_var::read_env("SNAPSHOT_CACHE_URL").expect("set SNAPSHOT_CACHE_URL");
    let writer = SnapshotCache::new(&uri).unwrap();
    let reader = SnapshotCache::new(&uri).unwrap();
    let id = macro_uuid::generate_uuid_v7().to_string();
    assert!(reader.read(&id).await.unwrap().is_none());
    writer.publish(&id, b"first").await.unwrap();
    assert_eq!(
        reader.read(&id).await.unwrap().as_deref(),
        Some(b"first".as_slice())
    );
    writer
        .publish(&id, &vec![0; super::MAX_SEED_BYTES + 1])
        .await
        .unwrap();
    assert!(reader.read(&id).await.unwrap().is_none());
}
