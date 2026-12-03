# Private CRM company merge

Apply `20261201142131_workspace_crm_merge_gate.sql` with the MacroDB
migrations, then [`gate-grants.sql`](gate-grants.sql) as the owner with
`-v storage_role=<DSS login>`. Add `data-workflows/crm-merge` after
`data-workflows`.

It admits only exact `POST /dss/crm/merges/preview` and `POST /dss/crm/merges`
under the live session and exact Origin check. DSS requires current CRM
access and admin or owner authority, and refuses contact merges. The commit
moves company references and contact ownership and records aliases, without
enabling consent or mail ingestion.

The component sets `DSS_WORKSPACE_CRM_MERGE=true` and
`WORKSPACE_FEATURES_CRM_MERGE=true`, which shows the Settings switch (off by
default). DSS reads only `workspace_crm.merge_gate`; no row, `false` or a
failed read refuses merges.

Removing the component closes the routes and hides the switch. Merged
records and aliases remain.
