//! Outbound adapters for the documents domain.

#[cfg(feature = "service")]
pub mod document_sync;

#[cfg(feature = "document_create_adapters")]
pub mod document_bytes_upload;
#[cfg(feature = "outbound")]
pub mod editing_activity;
#[cfg(feature = "ai_tools")]
pub mod editing_worker_client;
#[cfg(feature = "ai_tools")]
pub mod lexical_comment_marks;
#[cfg(feature = "markdown_init")]
pub mod markdown_init;
#[cfg(feature = "document_create_adapters")]
pub mod mention_tracker;
#[cfg(feature = "outbound")]
pub mod pg_document_repo;
/// PostgreSQL outbox for private Drive file deletion.
#[cfg(all(feature = "purge", feature = "document_create"))]
pub mod pg_private_file_deletion;
/// PostgreSQL queue for private Drive search text.
#[cfg(all(feature = "outbound", feature = "document_create"))]
pub mod pg_private_search_text;
#[cfg(feature = "outbound")]
pub mod pg_released_attachments;
/// Private Drive file and conversion adapters.
#[cfg(all(feature = "outbound", feature = "document_create_adapters"))]
pub mod private_file;
/// Private Drive PDF text processor adapter.
#[cfg(all(feature = "outbound", feature = "document_create_adapters"))]
pub mod private_text;
#[cfg(feature = "ai_tools")]
pub mod s3_document_files;
#[cfg(feature = "outbound")]
pub mod s3_markdown_source;
#[cfg(feature = "outbound")]
pub mod s3_upload_url;
#[cfg(feature = "outbound")]
pub mod s3_utf8_object_reader;
#[cfg(feature = "outbound")]
pub mod scan_state_file;
#[cfg(feature = "outbound")]
pub mod sync_service_probe;

#[cfg(feature = "purge")]
pub mod document_purge;

#[cfg(feature = "axum")]
pub mod markdown_text;
