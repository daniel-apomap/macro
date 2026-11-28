use super::*;
use crate::domain::ports::MockDocumentRepo;
use entity_access::domain::models::{AccessLevel, Entity, EntityPermission};
use futures::StreamExt;
use macro_user_id::user_id::MacroUserIdStr;
use model_owner::Owner;

const ID: &str = "019a055e-2ba3-7ff1-ab1f-93f8381798b2";
const OTHER_ID: &str = "019a055e-2ba3-7ff1-ab1f-93f8381798b3";
const KEY: &str = "macro|owner@example.test/019a055e-2ba3-7ff1-ab1f-93f8381798b2/42";
const STATIC_VERSION: i64 = 42;
const REVISION: i64 = 43;
const TAG: &str = "\"version-etag\"";

fn document() -> DocumentBasic {
    DocumentBasic {
        document_id: ID.to_string(),
        document_name: "example".to_string(),
        owner: Owner::User(MacroUserIdStr::try_from_email("owner@example.test").unwrap()),
        file_type: Some("pdf".to_string()),
        sub_type: None,
        branched_from_id: None,
        branched_from_version_id: None,
        document_family_id: None,
        project_id: None,
        deleted_at: None,
    }
}

fn view(auth: EntityAccessAuth, id: &str) -> EntityAccessReceipt<ViewAccessLevel> {
    EntityAccessReceipt::try_new(
        auth,
        Entity {
            entity_id: id.to_string(),
            entity_type: EntityType::Document,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::View,
        },
    )
    .unwrap()
}

fn viewer() -> EntityAccessAuth {
    EntityAccessAuth::Authenticated(MacroUserIdStr::try_from_email("viewer@example.test").unwrap())
}

struct PdfFixture {
    expected_range: Option<RangeInclusive<u64>>,
    forbid_read: bool,
}

impl PdfObjectStore for PdfFixture {
    async fn inspect_pdf(&self, key: &str) -> Result<PdfObject, PdfReadError> {
        assert!(!self.forbid_read, "storage must not be called");
        assert_eq!(key, KEY);
        Ok(PdfObject {
            length: 80,
            etag: TAG.to_string(),
        })
    }

    async fn stream_pdf(
        &self,
        key: &str,
        object: &PdfObject,
        range: Option<&RangeInclusive<u64>>,
    ) -> Result<PdfChunks, PdfReadError> {
        assert!(!self.forbid_read, "storage must not be called");
        assert_eq!(key, KEY);
        assert_eq!(object.etag, TAG);
        assert_eq!(range, self.expected_range.as_ref());
        Ok(futures::stream::iter([Ok(Bytes::from_static(b"test"))]).boxed())
    }
}

fn repo_with_pdf(content: DocumentContent) -> MockDocumentRepo {
    let ready = content == DocumentContent::ready(DocumentContentLocation::ObjectStorage);
    let mut repo = MockDocumentRepo::new();
    repo.expect_get_persisted_document_content()
        .withf(|id| id == ID)
        .returning(move |_| Box::pin(std::future::ready(Ok(Some(content.clone())))));
    if ready {
        repo.expect_get_latest_document_version_id()
            .withf(|id| id == ID)
            .returning(|_| Box::pin(std::future::ready(Ok((REVISION, true)))));
        repo.expect_get_document_version_id()
            .withf(|id| id == ID)
            .returning(|_| Box::pin(std::future::ready(Ok((STATIC_VERSION, true)))));
    }
    repo
}

#[tokio::test]
async fn new_metadata_revision_reads_the_original_static_pdf() {
    let service = PrivatePdfService::new(
        repo_with_pdf(DocumentContent::ready(
            DocumentContentLocation::ObjectStorage,
        )),
        PdfFixture {
            expected_range: Some(76..=79),
            forbid_read: false,
        },
    );
    let access = view(viewer(), ID);
    let document = document();

    // The fixture exposes only the original object at version 42.
    let location = service
        .locate(&access, &document, Some(REVISION))
        .await
        .unwrap();
    assert_eq!(location.document_id.to_string(), ID);
    assert_eq!(location.version, REVISION);
    let download = service
        .download(
            &access,
            &document,
            REVISION,
            Some(PdfRange::Suffix(4)),
            Some(TAG),
            false,
        )
        .await
        .unwrap();
    assert_eq!(download.range, Some(76..=79));
    assert_eq!(
        download.chunks.unwrap().next().await.unwrap().unwrap(),
        b"test"[..]
    );
}

#[tokio::test]
async fn never_probes_objects_for_public_receipts_other_docs_and_pending_versions() {
    let denied_store = PdfFixture {
        expected_range: None,
        forbid_read: true,
    };
    let mut document = document();
    let service = PrivatePdfService::new(MockDocumentRepo::new(), denied_store);
    for access in [
        view(EntityAccessAuth::Unauthenticated, ID),
        view(viewer(), OTHER_ID),
    ] {
        assert!(matches!(
            service
                .download(&access, &document, REVISION, None, None, false)
                .await,
            Err(PdfReadError::Unauthorized)
        ));
    }
    let access = view(viewer(), ID);
    document.file_type = Some("docx".to_string());
    assert!(matches!(
        service.locate(&access, &document, None).await,
        Err(PdfReadError::NotFound)
    ));
    document.file_type = Some("pdf".to_string());
    document.deleted_at = Some(chrono::Utc::now());
    assert!(matches!(
        service.locate(&access, &document, None).await,
        Err(PdfReadError::NotFound)
    ));
    document.deleted_at = None;

    for content in [
        DocumentContent::pending_at(DocumentContentLocation::ObjectStorage),
        DocumentContent::ready(DocumentContentLocation::ConvertedPdf),
        DocumentContent::ready(DocumentContentLocation::ObjectStorage),
    ] {
        let service = PrivatePdfService::new(
            repo_with_pdf(content),
            PdfFixture {
                expected_range: None,
                forbid_read: true,
            },
        );
        // The original object exists, but its revision is no longer current.
        assert!(matches!(
            service
                .download(&access, &document, STATIC_VERSION, None, None, false)
                .await,
            Err(PdfReadError::NotFound)
        ));
    }
}

#[tokio::test]
async fn head_does_not_open_bytes_and_if_range_mismatch_returns_full_pdf() {
    let service = PrivatePdfService::new(
        repo_with_pdf(DocumentContent::ready(
            DocumentContentLocation::ObjectStorage,
        )),
        PdfFixture {
            expected_range: None,
            forbid_read: false,
        },
    );
    let access = view(viewer(), ID);
    let document = document();
    let result = service
        .download(
            &access,
            &document,
            REVISION,
            Some(PdfRange::From(3, None)),
            None,
            true,
        )
        .await
        .unwrap();
    assert_eq!(result.object.length, 80);
    assert!(result.chunks.is_none());
    assert!(result.range.is_none());
    let result = service
        .download(
            &access,
            &document,
            REVISION,
            Some(PdfRange::From(3, None)),
            Some("\"different\""),
            false,
        )
        .await
        .unwrap();
    assert!(result.range.is_none());
    assert!(result.chunks.is_some());
    assert!(matches!(
        service
            .download(
                &access,
                &document,
                REVISION,
                Some(PdfRange::From(80, None)),
                None,
                false
            )
            .await,
        Err(PdfReadError::Unsatisfiable(80))
    ));
}
