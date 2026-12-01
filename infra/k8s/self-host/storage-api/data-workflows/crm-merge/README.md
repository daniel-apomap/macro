# Private CRM company merge

Apply `20261201142131_workspace_crm_merge_gate.sql` with the MacroDB
migrations. Apply [`gate-grants.sql`](gate-grants.sql), then
[`grants.sql`](grants.sql) as the MacroDB owner with
`-v storage_role=<DSS login>`. The latter assumes the base runtime,
database storage, `crm-records`, `crm-archive` and `tasks-projects` grants.
Use both DSS pools with the restricted role. Do not apply route-all's
broad table grants for qualification.

After the base `data-workflows` component, add `data-workflows/crm-merge`.
It admits only exact `POST /dss/crm/merges/preview` and
`POST /dss/crm/merges`, under the live session and exact Origin check. DSS
requires current CRM access and admin or owner authority, and refuses
contact merges in this profile. The web settings only offer company merge.
The commit moves company references and contact ownership, records old
values and aliases, and can rewrite existing sharing selectors without
enabling consent or starting mail ingestion.

The component selects `DSS_WORKSPACE_CRM_MERGE=true` and advertises the
Settings switch with `WORKSPACE_FEATURES_CRM_MERGE=true`. The switch is
initially off. DSS reads one boolean via `workspace_crm.merge_gate`;
no row, `false`, or a failed read refuses merges. DSS does not get
`USAGE` on `workspace_auth` or direct access to the settings table.

On disposable data, reapply `services/workspace-auth/grants.sql` to rerun its
bootstrap assertion. Run [`check-gate.sql`](check-gate.sql) as the actual
DSS login with `-v expected=true` or `-v expected=false`. Start with the flag
reset and run
[`check_crm_merge.py`](../check_crm_merge.py) with the
[data-workflow fixture arguments](../README.md#disposable-checks). It includes
a company pipeline reference. Also qualify an ordinary database reference, a CRM saved list,
discussion messages and a retained sharing rule. The gate check and SQL
privilege tests do not qualify the combined image or those side effects.

Removing this component closes the routes, including aliases, and hides
the switch. Existing merged records and their aliases remain. Retire the
additional grants separately.
