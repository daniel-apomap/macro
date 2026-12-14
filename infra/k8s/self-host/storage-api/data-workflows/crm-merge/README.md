# Private CRM company and contact merges

Apply `20261201142131_workspace_crm_merge_gate.sql` with the MacroDB
migrations, then [`gate-grants.sql`](gate-grants.sql) as the owner with
`-v storage_role=<DSS login>`. Add `data-workflows/crm-merge` after
`data-workflows`.

The gateway adds only exact `POST /dss/crm/merges/preview` and
`POST /dss/crm/merges` under the live session and exact Origin check.
Use `recordType: "contact"` for people and `"company"` for companies.
The web app previews over REST and commits through the existing GraphQL
`commitCrmMerge` mutation. Both transports use the same DSS service, which
requires current CRM access and a team admin or owner role.

The [route-all grants](../../route-all/README.md) already cover the merge
log, aliases, contact addresses, mailbox sources and sharing rules. Apply
`route-all/release-grants.sql` after migrations for `crm_contact_phones`.
Do not grant DSS direct access to `workspace_auth.feature_flags`.

The component sets `DSS_WORKSPACE_CRM_MERGE=true` and
`WORKSPACE_FEATURES_CRM_MERGE=true`, which shows the Settings switch (off by
default). **Settings → Team → Features → Merge CRM records** controls both
kinds. An existing enabled value also permits standalone contact merges
after upgrade. Turn it off before upgrading if you need to review that change.
DSS reads only `workspace_crm.merge_gate`; no row, `false` or a failed read
refuses merges. Reload the browser after changing the switch.

In **People**, select duplicates or use **Merge with…** on one person.
Review the addresses, references and sharing changes before confirming.
The kept contact retains its company and primary address. A work address
under a different company can block the merge. Old links open the kept
record. See the [CRM guide](../../../../../../docs/agent-guide/crm.md) for
company conflicts, review and retry behavior.

For rules naming a retired contact, **Keep** substitutes its existing
addresses, not a rule for the survivor. **Stop** removes that selector.
Rules already naming the survivor still follow its live addresses. A merge
does not enable a withdrawn grant. The email policy and worker components
remain separate opt-ins.

Turn the switch off before removing the component. Removal closes the REST
routes and hides the switch but retains its saved value. Disabling merge
does not undo a commit or remove aliases.
