use super::*;
use entity_access::domain::models::{AccessLevel, Entity, EntityPermission};

const FOLDER: &str = "11111111-1111-7111-8111-111111111111";
const FILE: Uuid = Uuid::from_u128(0x22222222_2222_7222_8222_222222222222);

#[test]
fn preserves_bounded_unicode_names_and_rejects_paths_and_controls() {
    assert!(validate_filename("café + % #.html").is_ok());
    assert!(validate_filename(&"é".repeat(120)).is_ok());
    for name in [
        "",
        ".",
        " .. ",
        "a/b",
        "a\\b",
        "a\r\nX-Header: injected",
        "report\u{202e}exe.pdf",
        &"é".repeat(121),
    ] {
        assert!(matches!(validate_filename(name), Err(FileError::Name)));
    }
}

struct PinnedFile;

impl FileRepository for PinnedFile {
    async fn list(&self, _: &str, _: Option<Uuid>, _: i64) -> Result<Vec<FileSummary>, FileError> {
        unreachable!("not a list test")
    }

    async fn reserve(&self, _: &Reservation<'_>) -> Result<Option<String>, FileError> {
        unreachable!("not an upload test")
    }

    async fn publish(&self, _: &Reservation<'_>, _: &str) -> Result<(), FileError> {
        unreachable!("not an upload test")
    }

    async fn get(&self, folder: &str, id: Uuid) -> Result<StoredFile, FileError> {
        assert_eq!(folder, FOLDER);
        assert_eq!(id, FILE);
        Ok(StoredFile {
            name: "index.html".into(),
            size: 5,
            sha256: Sha256::digest(b"first").to_vec(),
            version: "first-version".into(),
        })
    }
}

struct PinnedObject(&'static [u8]);

impl ObjectStore for PinnedObject {
    async fn put(&self, _: &str, _: &Reservation<'_>, _: Vec<u8>) -> Result<String, FileError> {
        unreachable!("not an upload test")
    }

    async fn get(&self, key: &str, version: &str, size: usize) -> Result<Vec<u8>, FileError> {
        assert_eq!(
            key,
            "private-files/11111111-1111-7111-8111-111111111111/22222222-2222-7222-8222-222222222222"
        );
        assert_eq!(version, "first-version");
        assert_eq!(size, 5);
        Ok(self.0.to_vec())
    }
}

#[tokio::test]
async fn returns_only_the_verified_version_under_a_human_folder_receipt() -> anyhow::Result<()> {
    let access = EntityAccessReceipt::try_new_authenticated_user(
        crate::service::User::try_from("macro|viewer@example.test".to_string())?,
        Entity {
            entity_id: FOLDER.into(),
            entity_type: EntityType::Project,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::View,
        },
    )?;
    let service = FileService::new(PinnedFile, PinnedObject(b"first"));
    assert_eq!(
        service.download(access.clone(), FILE).await?,
        ("index.html".into(), b"first".to_vec())
    );
    let corrupt = FileService::new(PinnedFile, PinnedObject(b"other"));
    assert!(matches!(
        corrupt.download(access, FILE).await,
        Err(FileError::InvalidObject)
    ));

    let wrong_kind = EntityAccessReceipt::try_new_authenticated_user(
        crate::service::User::try_from("macro|viewer@example.test".to_string())?,
        Entity {
            entity_id: FOLDER.into(),
            entity_type: EntityType::Document,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::Owner,
        },
    )?;
    assert!(matches!(
        service.download(wrong_kind, FILE).await,
        Err(FileError::Forbidden)
    ));
    let internal =
        EntityAccessReceipt::dangerously_assert_internal_user(FOLDER, EntityType::Project);
    assert!(matches!(
        service.download(internal, FILE).await,
        Err(FileError::Forbidden)
    ));
    Ok(())
}
