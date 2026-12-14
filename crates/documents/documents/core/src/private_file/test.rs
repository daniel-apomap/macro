use super::*;
use entity_access_core::{
    models::{AccessLevel, Entity, EntityPermission},
    ports::NoOpEntityAccessService,
};
use model_owner::Owner;
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};

const ID: Uuid = uuid::uuid!("019a055e-2ba3-7ff1-ab1f-93f8381798b2");

#[test]
fn matching_sha_is_required_and_does_not_make_non_pdf_bytes_a_pdf() {
    let bytes = b"%PDF-1.7\n%%EOF\n";
    let digest = Sha256::digest(bytes);
    let intent = UploadIntent {
        document_id: ID,
        version: 42,
        sha: format!("{digest:x}"),
        kind: PrivateFileType::Pdf,
    };
    assert!(verify_upload_bytes(&intent, digest.into(), bytes).is_ok());
    assert!(matches!(
        verify_upload_bytes(&intent, digest.into(), b"%PDF-1.7\nmodified\n%%EOF\n"),
        Err(PrivateUploadError::Invalid)
    ));
    assert!(matches!(
        verify_upload_bytes(&intent, [0; 32], bytes),
        Err(PrivateUploadError::Invalid)
    ));

    let bytes = b"this is not a document";
    let digest = Sha256::digest(bytes);
    let intent = UploadIntent {
        sha: format!("{digest:x}"),
        ..intent
    };
    assert!(matches!(
        verify_upload_bytes(&intent, digest.into(), bytes),
        Err(PrivateUploadError::Invalid)
    ));
}

#[test]
fn raster_upload_checks_the_header_as_well_as_the_digest() {
    use crate::raster_image::RasterImage;

    for (kind, bytes) in [
        (RasterImage::Png, b"\x89PNG\r\n\x1a\n".as_slice()),
        (RasterImage::Jpg, &[0xff, 0xd8, 0xff][..]),
        (RasterImage::Jpeg, &[0xff, 0xd8, 0xff][..]),
        (RasterImage::Gif, b"GIF89a".as_slice()),
        (RasterImage::Webp, b"RIFF\0\0\0\0WEBP".as_slice()),
    ] {
        for (body, accepted) in [(bytes, true), (b"<svg/>".as_slice(), false)] {
            let checksum = Sha256::digest(body);
            let ticket = UploadIntent {
                document_id: ID,
                version: 42,
                sha: format!("{checksum:x}"),
                kind: PrivateFileType::Image(kind),
            };
            assert_eq!(
                verify_upload_bytes(&ticket, checksum.into(), body).is_ok(),
                accepted
            );
        }
    }
    assert!(PrivateFileType::from_file_type(Some(FileType::Svg)).is_none());
}

#[test]
fn the_ticket_does_not_let_a_different_owner_write() {
    let owner = MacroUserIdStr::try_from_email("owner@example.test").unwrap();
    let peer = MacroUserIdStr::try_from_email("peer@example.test").unwrap();
    let mut document = DocumentBasic {
        document_id: ID.to_string(),
        document_name: "upload".into(),
        owner: Owner::User(owner.clone()),
        file_type: Some("pdf".into()),
        sub_type: None,
        branched_from_id: None,
        branched_from_version_id: None,
        document_family_id: None,
        project_id: None,
        deleted_at: None,
    };
    let intent = UploadIntent {
        document_id: ID,
        version: 42,
        sha: "0".repeat(64),
        kind: PrivateFileType::Pdf,
    };
    let receipt = |actor| {
        EntityAccessReceipt::try_new(
            EntityAccessAuth::Authenticated(actor),
            Entity {
                entity_id: ID.to_string(),
                entity_type: EntityType::Document,
            },
            EntityPermission::AccessLevel {
                access_level: AccessLevel::Owner,
            },
        )
        .unwrap()
    };
    assert!(matches!(
        check_intent(&receipt(peer), &document, &intent),
        Err(PrivateUploadError::Forbidden)
    ));
    let owned = receipt(owner);
    assert!(check_intent(&owned, &document, &intent).is_ok());
    document.deleted_at = Some(chrono::Utc::now());
    assert!(matches!(
        check_intent(&owned, &document, &intent),
        Err(PrivateUploadError::Stale)
    ));
}

struct Repo {
    ready: Arc<AtomicBool>,
    uncertain_commit: bool,
    location: DocumentContentLocation,
}

struct Publication {
    ready: Arc<AtomicBool>,
    uncertain_commit: bool,
    publish: bool,
}

impl PrivateUploadRepo for Repo {
    async fn content(&self, _: &str) -> anyhow::Result<Option<DocumentContent>> {
        Ok(Some(if self.ready.load(Ordering::SeqCst) {
            DocumentContent::ready(self.location)
        } else {
            DocumentContent::pending_at(self.location)
        }))
    }

    async fn lock_publication(
        &self,
        _: &DocumentBasic,
        _: &UploadIntent,
    ) -> anyhow::Result<Option<impl PrivateUploadPublication>> {
        Ok(Some(Publication {
            ready: self.ready.clone(),
            uncertain_commit: self.uncertain_commit,
            publish: false,
        }))
    }
}

impl PrivateUploadPublication for Publication {
    fn state(&self) -> DocumentContentState {
        if self.ready.load(Ordering::SeqCst) {
            DocumentContentState::Ready
        } else {
            DocumentContentState::Pending
        }
    }

    async fn mark_ready(
        &mut self,
        original: &WrittenVersion,
        preview: Option<&WrittenVersion>,
    ) -> anyhow::Result<()> {
        assert_eq!(original.version_id, "our-version");
        if let Some(preview) = preview {
            assert_ne!(original.key, preview.key);
            assert_eq!(preview.version_id, "our-version");
        }
        self.publish = true;
        Ok(())
    }

    async fn trash(&mut self) -> anyhow::Result<()> {
        panic!("must not trash a ready document")
    }

    async fn commit(self) -> anyhow::Result<()> {
        self.ready.store(self.publish, Ordering::SeqCst);
        anyhow::ensure!(!self.uncertain_commit, "lost COMMIT acknowledgement");
        Ok(())
    }
}

struct Objects {
    fail_preview: bool,
    writes: Mutex<Vec<String>>,
    deletes: Mutex<Vec<(String, String)>>,
}

impl PrivateUploadObjects for Objects {
    async fn write(
        &self,
        key: String,
        media_type: &'static str,
        _: Bytes,
    ) -> anyhow::Result<WrittenVersion> {
        self.writes.lock().unwrap().push(key.clone());
        anyhow::ensure!(
            !self.fail_preview || media_type != PDF_MEDIA_TYPE,
            "failed preview write"
        );
        Ok(WrittenVersion {
            key,
            version_id: "our-version".into(),
        })
    }
}

impl RemovePrivateObjectVersion for Objects {
    async fn remove_version(&self, version: &WrittenVersion) -> anyhow::Result<()> {
        self.deletes
            .lock()
            .unwrap()
            .push((version.key.clone(), version.version_id.clone()));
        Ok(())
    }
}

struct Office;

impl PrivateOfficeConverter for Office {
    async fn to_pdf(
        &self,
        kind: PrivateFileType,
        bytes: Bytes,
    ) -> Result<Bytes, PrivateUploadError> {
        assert!(kind.needs_preview());
        assert_eq!(bytes, b"PK\x03\x04fixture"[..]);
        Ok(Bytes::from_static(b"%PDF-1.4\n%%EOF\n"))
    }
}

#[tokio::test]
async fn no_converter_still_publishes_pdf_and_png_but_refuses_new_office_uploads() {
    use crate::{models::InitialLinkShare, raster_image::RasterImage};

    let owner = MacroUserIdStr::try_from_email("owner@example.test").unwrap();
    let receipt = EntityAccessReceipt::try_new(
        EntityAccessAuth::Authenticated(owner.clone()),
        Entity {
            entity_id: ID.to_string(),
            entity_type: EntityType::Document,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::Owner,
        },
    )
    .unwrap();

    for (kind, bytes) in [
        (PrivateFileType::Pdf, b"%PDF-1.7\n%%EOF\n".as_slice()),
        (
            PrivateFileType::Image(RasterImage::Png),
            b"\x89PNG\r\n\x1a\n".as_slice(),
        ),
        (PrivateFileType::Docx, b"PK\x03\x04fixture".as_slice()),
        (PrivateFileType::Pptx, b"PK\x03\x04fixture".as_slice()),
    ] {
        let sha = Sha256::digest(bytes);
        let intent = || UploadIntent {
            document_id: ID,
            version: 42,
            sha: format!("{sha:x}"),
            kind,
        };
        let reservation = NewDocument {
            id: None,
            sha: format!("{sha:x}"),
            document_name: "upload".into(),
            file_type: Some(kind.file_type()),
            project_id: None,
            team_id: None,
            share_with_team: false,
            created_at: None,
            updated_at: None,
            sub_type: None,
            skip_history: false,
            initial_link_share: InitialLinkShare::EntityDefault,
        };
        let document = DocumentBasic {
            document_id: ID.to_string(),
            document_name: "upload".into(),
            owner: Owner::User(owner.clone()),
            file_type: Some(kind.file_type().to_string()),
            sub_type: None,
            branched_from_id: None,
            branched_from_version_id: None,
            document_family_id: None,
            project_id: None,
            deleted_at: None,
        };
        let ready = Arc::new(AtomicBool::new(false));
        let service = PrivateFileUploadService::new(
            Repo {
                ready: ready.clone(),
                uncertain_commit: false,
                location: kind.location(),
            },
            Objects {
                fail_preview: false,
                writes: Mutex::new(Vec::new()),
                deletes: Mutex::new(Vec::new()),
            },
            None::<Office>,
            Arc::new(NoOpEntityAccessService),
        );
        let checked = service.prepare_reservation(reservation);
        let upload = service
            .upload(
                receipt.clone(),
                document.clone(),
                intent(),
                sha.into(),
                Bytes::from_static(bytes),
            )
            .await;

        if kind.needs_preview() {
            assert!(matches!(checked, Err(DocumentError::BadRequest(_))));
            assert!(matches!(
                upload,
                Err(PrivateUploadError::ConversionDisabled)
            ));
            assert!(!ready.load(Ordering::SeqCst));
            assert!(service.objects.writes.lock().unwrap().is_empty());

            // A PUT replay for an already committed upload is still idempotent.
            ready.store(true, Ordering::SeqCst);
            service
                .upload(
                    receipt.clone(),
                    document,
                    intent(),
                    sha.into(),
                    Bytes::from_static(bytes),
                )
                .await
                .unwrap();
            assert!(service.objects.writes.lock().unwrap().is_empty());
        } else {
            assert_eq!(checked.unwrap().kind(), kind);
            upload.unwrap();
            assert!(ready.load(Ordering::SeqCst));
            assert_eq!(
                *service.objects.writes.lock().unwrap(),
                [format!("macro|owner@example.test/{ID}/42")]
            );
        }
    }
}

#[tokio::test]
async fn failure_compensates_only_acknowledged_versions_and_retry_preserves_ready_bytes() {
    let owner = MacroUserIdStr::try_from_email("owner@example.test").unwrap();
    let document = DocumentBasic {
        document_id: ID.to_string(),
        document_name: "word".into(),
        owner: Owner::User(owner.clone()),
        file_type: Some("docx".into()),
        sub_type: None,
        branched_from_id: None,
        branched_from_version_id: None,
        document_family_id: None,
        project_id: None,
        deleted_at: None,
    };
    let receipt = EntityAccessReceipt::try_new(
        EntityAccessAuth::Authenticated(owner),
        Entity {
            entity_id: ID.to_string(),
            entity_type: EntityType::Document,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::Owner,
        },
    )
    .unwrap();
    let bytes = Bytes::from_static(b"PK\x03\x04fixture");
    let sha = Sha256::digest(&bytes);
    let intent = || UploadIntent {
        document_id: ID,
        version: 42,
        sha: format!("{sha:x}"),
        kind: PrivateFileType::Docx,
    };
    let source_key = format!("macro|owner@example.test/{ID}/42");
    let rendition_key = format!("macro|owner@example.test/{ID}/converted.pdf");
    // A definitive failure writing the rendition may remove only the original
    // version whose write was acknowledged. A lost COMMIT reply must remove none.
    for fail_preview in [true, false] {
        let ready = Arc::new(AtomicBool::new(false));
        let service = PrivateFileUploadService::new(
            Repo {
                ready: ready.clone(),
                uncertain_commit: !fail_preview,
                location: DocumentContentLocation::ConvertedPdf,
            },
            Objects {
                fail_preview,
                writes: Mutex::new(Vec::new()),
                deletes: Mutex::new(Vec::new()),
            },
            Some(Office),
            Arc::new(NoOpEntityAccessService),
        );
        assert!(matches!(
            service
                .upload(
                    receipt.clone(),
                    document.clone(),
                    intent(),
                    sha.into(),
                    bytes.clone()
                )
                .await,
            Err(PrivateUploadError::Unavailable)
        ));
        assert_eq!(ready.load(Ordering::SeqCst), !fail_preview);
        assert_eq!(
            *service.objects.writes.lock().unwrap(),
            [source_key.clone(), rendition_key.clone()]
        );
        let expected_deletes = if fail_preview {
            vec![(source_key.clone(), "our-version".into())]
        } else {
            vec![]
        };
        assert_eq!(*service.objects.deletes.lock().unwrap(), expected_deletes);
        if !fail_preview {
            service
                .cancel(receipt.clone(), document.clone(), intent())
                .await
                .unwrap();
            service
                .upload(
                    receipt.clone(),
                    document.clone(),
                    intent(),
                    sha.into(),
                    bytes.clone(),
                )
                .await
                .unwrap();
            assert_eq!(service.objects.writes.lock().unwrap().len(), 2);
            assert!(ready.load(Ordering::SeqCst));
        }
    }
}
