use super::*;

#[test]
fn copy_permits_require_their_own_purpose_and_deadline() -> Result<(), Box<dyn std::error::Error>> {
    let key = "loopback-fixture-signing-key";
    let now = now().ok_or("missing test clock")?;
    for (issuer, exp, expected) in [
        (ISSUER, now + TTL_SECONDS, true),
        (ISSUER, now, false),
        (ISSUER, now + 120, false),
        (crate::ISSUER, now + TTL_SECONDS, false),
    ] {
        let permit = crate::encode(
            &Claims {
                iss: issuer.to_owned(),
                exp,
                binding: CopyBinding {
                    caller: "macro|owner@example.test".into(),
                    root: "source folder".into(),
                    source: "source note".into(),
                    source_folder: "filed folder".into(),
                    destination: "new note".into(),
                    copy: "copy".into(),
                },
            },
            key,
        )?;
        assert_eq!(verify(permit.as_str(), key).is_some(), expected);
        assert!(verify(permit.as_str(), "other-fixture-key").is_none());
    }
    Ok(())
}
