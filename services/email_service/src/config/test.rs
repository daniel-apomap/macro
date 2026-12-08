use super::*;

#[test]
fn dss_calls_use_the_dss_key_when_one_is_set() {
    assert_eq!(document_storage_key(Some("dss"), "internal"), "dss");
    assert_eq!(document_storage_key(None, "internal"), "internal");
    assert_eq!(document_storage_key(Some(" "), "internal"), "internal");
}
