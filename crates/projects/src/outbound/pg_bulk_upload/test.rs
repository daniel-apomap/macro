use macro_db_migrator::MACRO_DB_MIGRATIONS;
use models_bulk_upload::{UploadDocumentStatus, UploadFolderStatus};
use uuid::uuid;

use super::*;

const REQUEST: Uuid = uuid!("019b0000-0000-7000-8000-abcdef000003");
const OTHER_REQUEST: Uuid = uuid!("019b0000-0000-7000-8000-abcdef000004");
const OWNER: &str = "macro|uploader@example.com";
const OTHER_OWNER: &str = "macro|viewer@example.com";

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../fixtures", scripts("bulk_upload_users"))
)]
async fn creates_pending_requests_and_preserves_extractor_state_on_retry(pool: PgPool) {
    let adapter = PgBulkUploadAdapter::new(pool.clone());
    let request_id = REQUEST.to_string();
    assert!(
        adapter
            .find_bulk_upload_request(&request_id)
            .await
            .unwrap()
            .is_none()
    );

    let created = adapter
        .create_bulk_upload_request(REQUEST, OWNER, Some("Archive"), Some("parent"))
        .await
        .unwrap();
    assert_eq!(created.request_id, request_id);
    assert_eq!(created.key, format!("extract/{request_id}"));
    assert_eq!(created.user_id, OWNER);
    assert_eq!(created.name.as_deref(), Some("Archive"));
    assert_eq!(created.parent_id.as_deref(), Some("parent"));
    assert_eq!(created.status, UploadFolderStatus::Pending);
    assert_eq!(created.updated_at, created.created_at);
    assert!(created.completed_at.is_none());
    assert!(created.error_message.is_none());
    assert!(created.root_project_id.is_none());
    assert!(created.progress.is_none());

    sqlx::query!(
        r#"
        UPDATE bulk_upload_requests
        SET status = 'partially_completed', root_project_id = 'root',
            progress = '{"filesTotal":3,"filesStored":2,"filesFailed":1}',
            updated_at = '2026-11-27 10:00:00+00', completed_at = '2026-11-27 10:00:00+00',
            error_message = 'one file failed'
        WHERE request_id = $1
        "#,
        REQUEST,
    )
    .execute(&pool)
    .await
    .unwrap();

    let reader = PgBulkUploadAdapter::new(pool);
    let found = reader
        .find_bulk_upload_request(&request_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.status, UploadFolderStatus::PartiallyCompleted);
    assert_eq!(found.root_project_id.as_deref(), Some("root"));
    assert_eq!(found.error_message.as_deref(), Some("one file failed"));
    assert_eq!(found.updated_at, "2026-11-27T10:00:00+00:00");
    assert_eq!(
        found.completed_at.as_deref(),
        Some(found.updated_at.as_str())
    );
    assert_eq!(
        found.progress,
        Some(UploadFolderProgress {
            files_total: 3,
            files_stored: 2,
            files_failed: 1
        })
    );

    let retried = reader
        .create_bulk_upload_request(REQUEST, OWNER, Some("Archive"), Some("parent"))
        .await
        .unwrap();
    assert_eq!(retried.status, found.status);
    assert_eq!(retried.progress, found.progress);
    assert_eq!(retried.created_at, created.created_at);
    assert_eq!(retried.updated_at, found.updated_at);
    assert!(
        reader
            .create_bulk_upload_request(REQUEST, OTHER_OWNER, Some("Archive"), Some("parent"))
            .await
            .is_err()
    );
    assert!(
        reader
            .create_bulk_upload_request(REQUEST, OWNER, None, Some("parent"))
            .await
            .is_err()
    );
    assert!(
        reader
            .find_bulk_upload_request(&request_id.to_uppercase())
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        reader
            .find_bulk_upload_request("invalid")
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../fixtures", scripts("bulk_upload_users"))
)]
async fn reads_only_the_requested_documents_and_cascades_on_account_deletion(pool: PgPool) {
    let adapter = PgBulkUploadAdapter::new(pool.clone());
    let request_id = REQUEST.to_string();
    let missing = OTHER_REQUEST.to_string();
    assert!(
        adapter
            .get_bulk_upload_document_statuses(&missing)
            .await
            .is_err()
    );

    let created = adapter
        .create_bulk_upload_request(REQUEST, OWNER, None, None)
        .await
        .unwrap();
    assert!(created.name.is_none());
    assert!(created.parent_id.is_none());
    assert!(
        adapter
            .get_bulk_upload_document_statuses(&request_id)
            .await
            .is_err()
    );

    sqlx::query!(
        "UPDATE bulk_upload_requests SET root_project_id = 'root' WHERE request_id = $1",
        REQUEST,
    )
    .execute(&pool)
    .await
    .unwrap();

    let empty = adapter
        .get_bulk_upload_document_statuses(&request_id)
        .await
        .unwrap();
    assert_eq!(empty.root_project_id, "root");
    assert!(empty.documents.is_empty());

    adapter
        .create_bulk_upload_request(OTHER_REQUEST, OTHER_OWNER, None, None)
        .await
        .unwrap();
    sqlx::query!(
        r#"
        INSERT INTO bulk_upload_request_documents (request_id, document_id, status)
        VALUES ($1, 'doc-b', 'failed'), ($1, 'doc-a', 'completed'),
               ($1, 'doc-c', 'unknown'), ($1, 'doc-d', 'pending'), ($2, 'other-doc', 'completed')
        "#,
        REQUEST,
        OTHER_REQUEST,
    )
    .execute(&pool)
    .await
    .unwrap();

    let statuses = adapter
        .get_bulk_upload_document_statuses(&request_id)
        .await
        .unwrap();
    assert_eq!(statuses.root_project_id, "root");
    let [a, b, c, d] = statuses.documents.as_slice() else {
        panic!("expected four document statuses");
    };
    assert_eq!(a.document_id, "doc-a");
    assert!(matches!(a.status, UploadDocumentStatus::Completed));
    assert_eq!(b.document_id, "doc-b");
    assert!(matches!(b.status, UploadDocumentStatus::Failed));
    assert_eq!(c.document_id, "doc-c");
    assert!(matches!(c.status, UploadDocumentStatus::Unknown));
    assert_eq!(d.document_id, "doc-d");
    assert!(matches!(d.status, UploadDocumentStatus::Pending));

    sqlx::query!(r#"DELETE FROM "User" WHERE id = $1"#, OWNER)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        adapter
            .find_bulk_upload_request(&request_id)
            .await
            .unwrap()
            .is_none()
    );
    let count = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM bulk_upload_request_documents WHERE request_id = $1"#,
        REQUEST,
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 0);
    assert!(
        adapter
            .find_bulk_upload_request(&missing)
            .await
            .unwrap()
            .is_some()
    );
}
