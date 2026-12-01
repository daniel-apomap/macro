# CRM email policy without mail workers

Install after `data-workflows` with the `crm-archive` ACLs. Apply
[`grants.sql`](grants.sql) as the MacroDB owner with
`-v storage_role=<DSS login>`. Add `data-workflows/crm-email-policy` only
with a DSS image that supports `DSS_WORKSPACE_EMAIL_POLICY`. The component
selects the private own-policy profile and admits:

- `GET /dss/crm/email-privacy/policy`, its paged `/history`, and
  `/revisions/{revision}` for the caller's own records.
- `PUT /dss/crm/email-privacy/policy` to withdraw an initialized grant using
  its observation token. Retrying a completed withdrawal is idempotent.

The profile cannot activate contribution, initialize legacy consent, start
count previews or write a new rule definition. The existing authoring API
activates contribution and schedules history; there is no draft-only write
to expose with mail ingestion off. Do not turn on the selective contribution
flag. Legacy `/crm/email-privacy`, validation, previews, company email-sync
writes and versioned aliases remain closed. The self-hosted policy page
does not offer Connect email or legacy policy commands.

DSS reads mailbox identity and grant metadata, not mail content. It can
cancel pending work but cannot create or advance it. On a disposable
combined stack run [`check_crm_email_policy.py`](../check_crm_email_policy.py)
with the [data-workflow fixture arguments](../README.md#disposable-checks).
It uses a synthetic initialized grant with no mail provider and tests
withdrawal, replay, owner-only history and absence of scheduled work.
Do not add real mailboxes for this check.
