use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};

use axum::body::Bytes;
use documents_hex::domain::private_file::RemovePrivateObjectVersion;
use entity_access::domain::models::{AccessLevel, Entity, EntityPermission};
use macro_event_broker::NoopMacroEventBroker;
use model_entity::EntityType;

use super::cleanup::{CopyCleanupQueue, StagedObject, run_one};
use super::*;

const FOLDER: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74def");
const FILE: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74dee");

#[derive(Clone, Default)]
struct Fixture {
    calls: Arc<Mutex<Vec<&'static str>>>,
    denied_on_check: Option<usize>,
    checks: Arc<AtomicUsize>,
    changes_at_publish: bool,
    lost_write_response: bool,
    cleanup_job: Arc<Mutex<Option<StagedObject>>>,
    finds_version: bool,
}

impl Fixture {
    fn record(&self, step: &'static str) {
        self.calls.lock().unwrap().push(step);
    }
}

impl PrivateFolderCopyRepo for Fixture {
    async fn snapshot(&self, _: Uuid, owner: &MacroUserIdStr<'_>) -> anyhow::Result<CopySnapshot> {
        Ok(CopySnapshot {
            notes: Vec::new(),
            folders: vec![FolderSnapshot {
                id: FOLDER.to_string(),
                parent_id: None,
                name: "Source".into(),
                owner: owner.as_ref().to_owned(),
                depth: 0,
                pending: false,
                has_documents: true,
                has_other_items: false,
            }],
            files: vec![Some(PrivateCopySource {
                id: FILE,
                project_id: FOLDER.to_string(),
                name: "Fixture PDF".into(),
                kind: PrivateFileType::Pdf,
                revision: 12,
                sha: "fixture".into(),
                original_version: "exact-version-9".into(),
                preview_version: None,
            })],
        })
    }

    async fn reserve_version(&self, _: PrivateFileType) -> anyhow::Result<i64> {
        Ok(13)
    }

    async fn record_intent(&self, _: Uuid, _: &str) -> anyhow::Result<()> {
        self.record("intent");
        Ok(())
    }

    async fn record_written(&self, _: Uuid, _: &WrittenVersion) -> anyhow::Result<()> {
        self.record("receipt");
        Ok(())
    }

    async fn publish(
        &self,
        _: &MacroUserIdStr<'static>,
        _: CopyPublication,
    ) -> anyhow::Result<Option<PublishedCopy>> {
        self.record("attempt atomic publication");
        assert!(self.changes_at_publish);
        Ok(None)
    }
}

impl PrivateCopyAccess for Fixture {
    async fn check(
        &self,
        _: &MacroUserIdStr<'static>,
        _: Uuid,
        files: &[&PrivateCopySource],
    ) -> Result<(), EntityMutationErrorCode> {
        assert_eq!(files[0].id, FILE);
        self.record("authorize");
        if self.denied_on_check == Some(self.checks.fetch_add(1, Ordering::SeqCst) + 1) {
            return Err(unsupported_tree());
        }
        Ok(())
    }
}

impl RemovePrivateObjectVersion for Fixture {
    async fn remove_version(&self, version: &WrittenVersion) -> anyhow::Result<()> {
        assert_eq!(version.version_id, "new-version-3");
        self.record("remove exact");
        Ok(())
    }
}

impl PrivateCopyObjects for Fixture {
    async fn read_for_copy(&self, source: CopyObjectSource<'_>) -> anyhow::Result<Bytes> {
        assert_eq!(source.object.version_id, "exact-version-9");
        self.record("read exact");
        Ok(Bytes::from_static(b"%PDF-fixture"))
    }

    async fn write_for_copy(
        &self,
        _: Uuid,
        key: String,
        _: &'static str,
        _: Bytes,
    ) -> anyhow::Result<WrittenVersion> {
        assert!(!key.contains(&FILE.to_string()));
        self.record("write");
        anyhow::ensure!(!self.lost_write_response, "fixture lost S3 response");
        Ok(WrittenVersion {
            key,
            version_id: "new-version-3".into(),
        })
    }

    async fn find_copy_version(
        &self,
        _: Uuid,
        key: &str,
    ) -> anyhow::Result<Option<WrittenVersion>> {
        self.record("recover by marker");
        Ok(self.finds_version.then(|| WrittenVersion {
            key: key.into(),
            version_id: "new-version-3".into(),
        }))
    }
}

impl CopyCleanupQueue for Fixture {
    async fn claim(&self) -> anyhow::Result<Option<StagedObject>> {
        Ok(self.cleanup_job.lock().unwrap().take())
    }

    async fn remember(&self, _: &StagedObject, _: &WrittenVersion) -> anyhow::Result<()> {
        self.record("persist recovered version");
        Ok(())
    }

    async fn acknowledge(&self, _: &StagedObject) -> anyhow::Result<()> {
        self.record("acknowledge");
        Ok(())
    }
}

fn owner_receipt() -> EntityAccessReceipt<OwnerAccessLevel> {
    EntityAccessReceipt::try_new_authenticated_user(
        MacroUserIdStr::try_from_email("owner@example.test").unwrap(),
        Entity {
            entity_id: FOLDER.to_string(),
            entity_type: EntityType::Project,
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::Owner,
        },
    )
    .unwrap()
}

#[tokio::test]
async fn denies_before_reads_and_rechecks_before_publication() {
    for denied_on_check in [1, 2] {
        let fixture = Fixture {
            denied_on_check: Some(denied_on_check),
            ..Fixture::default()
        };
        let service = BinaryFolderCopy::new(
            fixture.clone(),
            fixture.clone(),
            fixture.clone(),
            NoopMacroEventBroker,
        );
        assert!(matches!(
            service.copy(owner_receipt(), None).await,
            Err(EntityMutationErrorCode::UnsupportedOperation(_))
        ));
        let expected: &[_] = if denied_on_check == 1 {
            &["authorize"]
        } else {
            &[
                "authorize",
                "read exact",
                "intent",
                "write",
                "receipt",
                "authorize",
            ]
        };
        assert_eq!(&*fixture.calls.lock().unwrap(), expected);
    }
}

#[tokio::test]
async fn lost_write_response_never_publishes() {
    let fixture = Fixture {
        lost_write_response: true,
        ..Fixture::default()
    };
    let service = BinaryFolderCopy::new(
        fixture.clone(),
        fixture.clone(),
        fixture.clone(),
        NoopMacroEventBroker,
    );
    assert!(service.copy(owner_receipt(), None).await.is_err());
    assert_eq!(
        &*fixture.calls.lock().unwrap(),
        &["authorize", "read exact", "intent", "write"]
    );
}

#[tokio::test]
async fn changed_source_rejects_the_complete_plan() {
    let fixture = Fixture {
        changes_at_publish: true,
        ..Fixture::default()
    };
    let service = BinaryFolderCopy::new(
        fixture.clone(),
        fixture.clone(),
        fixture.clone(),
        NoopMacroEventBroker,
    );
    assert!(matches!(
        service.copy(owner_receipt(), None).await,
        Err(EntityMutationErrorCode::Conflict(_))
    ));
    assert_eq!(
        fixture.calls.lock().unwrap().last(),
        Some(&"attempt atomic publication")
    );
}

#[tokio::test]
async fn stale_intent_recovers_only_its_exact_version_after_a_lost_response() -> anyhow::Result<()>
{
    let fixture = Fixture {
        cleanup_job: Arc::new(Mutex::new(Some(StagedObject {
            copy_id: FOLDER,
            object_key: "fixture-key".into(),
            version_id: None,
            attempt: 1,
        }))),
        ..Fixture::default()
    };
    assert!(run_one(&fixture, &fixture).await?);
    assert_eq!(&*fixture.calls.lock().unwrap(), &["recover by marker"]);

    let fixture = Fixture {
        cleanup_job: Arc::new(Mutex::new(Some(StagedObject {
            copy_id: FOLDER,
            object_key: "fixture-key".into(),
            version_id: None,
            attempt: 2,
        }))),
        finds_version: true,
        ..Fixture::default()
    };
    assert!(run_one(&fixture, &fixture).await?);
    assert_eq!(
        &*fixture.calls.lock().unwrap(),
        &[
            "recover by marker",
            "persist recovered version",
            "remove exact",
            "acknowledge",
        ]
    );
    Ok(())
}
