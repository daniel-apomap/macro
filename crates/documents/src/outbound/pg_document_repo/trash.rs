use sqlx::{Postgres, Transaction};

use super::registry_protocol_error;

// Keep the same writes for ordinary trash and pending-upload cancellation.
pub(super) async fn trash_document(
    transaction: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
            DELETE FROM "Pin" WHERE "pinnedItemId" = $1 AND "pinnedItemType" = $2
            "#,
        document_id,
        "document",
    )
    .execute(transaction.as_mut())
    .await?;

    sqlx::query!(
        r#"
            DELETE FROM "UserHistory" WHERE "itemId" = $1 AND "itemType" = $2
            "#,
        document_id,
        "document",
    )
    .execute(transaction.as_mut())
    .await?;

    sqlx::query!(
        r#"
            UPDATE "Document"
            SET "deletedAt" = NOW()
            WHERE id = $1
            "#,
        document_id,
    )
    .execute(transaction.as_mut())
    .await?;

    if let Ok(id) = macro_uuid::string_to_uuid(document_id) {
        entity_registry_db_utils::mark_deleted(transaction, id, chrono::Utc::now())
            .await
            .map_err(registry_protocol_error)?;
    }
    Ok(())
}
