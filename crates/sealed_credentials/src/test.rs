use super::*;

const PURPOSE: &str = "test-credentials-v1";

fn file(current: u8, ids: &[u8]) -> String {
    let keys = ids
        .iter()
        .map(|id| format!(r#""{id}":"{}""#, STANDARD.encode([*id; 32])))
        .collect::<Vec<_>>()
        .join(",");
    format!(r#"{{"current":{current},"keys":{{{keys}}}}}"#)
}

#[test]
fn a_value_opens_only_for_its_purpose_object_and_owner() {
    let cipher = SealedCipher::from_secret_file(&file(1, &[1])).unwrap();
    let id = Uuid::now_v7();
    let sealed = cipher
        .seal(PURPOSE, id, "macro|a@example.com", b"secret")
        .unwrap();
    assert_eq!(
        cipher
            .open(
                PURPOSE,
                id,
                "macro|a@example.com",
                &sealed.bytes,
                sealed.key_id
            )
            .unwrap()
            .as_slice(),
        b"secret"
    );
    for (purpose, object, owner) in [
        ("other-v1", id, "macro|a@example.com"),
        (PURPOSE, Uuid::now_v7(), "macro|a@example.com"),
        (PURPOSE, id, "macro|b@example.com"),
    ] {
        assert_eq!(
            cipher.open(purpose, object, owner, &sealed.bytes, sealed.key_id),
            Err(CipherError::Unreadable)
        );
    }
}

#[test]
fn a_rotated_file_still_opens_older_values() {
    let old = SealedCipher::from_secret_file(&file(1, &[1])).unwrap();
    let id = Uuid::now_v7();
    let sealed = old.seal(PURPOSE, id, "owner", b"secret").unwrap();
    let rotated = SealedCipher::from_secret_file(&file(2, &[1, 2])).unwrap();
    let round_trip = Sealed::from_slice(&sealed.to_vec()).unwrap();
    assert_eq!(round_trip, sealed);
    assert_eq!(
        rotated
            .open(PURPOSE, id, "owner", &round_trip.bytes, round_trip.key_id)
            .unwrap()
            .as_slice(),
        b"secret"
    );
    assert_eq!(rotated.seal(PURPOSE, id, "owner", b"x").unwrap().key_id, 2);
    let retired = SealedCipher::from_secret_file(&file(2, &[2])).unwrap();
    assert_eq!(
        retired.open(PURPOSE, id, "owner", &sealed.bytes, sealed.key_id),
        Err(CipherError::UnknownKey)
    );
}

#[test]
fn a_key_file_must_name_its_current_key_and_hold_32_byte_keys() {
    assert!(SealedCipher::from_secret_file(&file(2, &[1])).is_err());
    assert!(SealedCipher::from_secret_file(r#"{"current":1,"keys":{"1":"c2hvcnQ="}}"#).is_err());
    assert!(SealedCipher::from_secret_file("not json").is_err());
}
