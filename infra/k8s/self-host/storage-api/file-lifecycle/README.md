# Private Drive lifecycle

Not installed. Default-off DSS backends for the browser's permanent delete
and duplicate GraphQL mutations; no gateway routes or manifests. Apply the
MacroDB migrations, then these files as the owner, before setting the DSS
switch:

| Feature | DSS setting | SQL |
| --- | --- | --- |
| Permanent file deletion | `DSS_PRIVATE_FILE_CLEANUP=drain`, then `postgres` | [`file-deletion-grants.sql`](file-deletion-grants.sql) enables the reference guards. |
| Folder-only copy | `DSS_PRIVATE_FOLDER_DUPLICATION=folders_only` | [`folder-copy-grants.sql`](folder-copy-grants.sql) |
| Copy with binaries | `DSS_PRIVATE_FOLDER_DUPLICATION=binary` (`binary_drain` to stop) | None beyond route-all's grants. |
| Copy one Markdown note | `binary_and_markdown`, plus `WORKSPACE_NATIVE_FOLDER_COPY_ENABLED=true` on the room service | [`native-copy-grants.sql`](native-copy-grants.sql) |

To roll back, switch to the drain mode and keep the workers running until
`private_drive_file_versions.available_at`, `private_drive_copy_objects` and
`workspace_sync.folder_copy_tickets` have no pending rows.
