# CRM email policy without mail workers

Add `data-workflows/crm-email-policy` with a DSS image that supports
`DSS_WORKSPACE_EMAIL_POLICY`. It sets that switch and admits:

- `GET /dss/crm/email-privacy/policy`, its paged `/history`, and
  `/revisions/{revision}` for the caller's own records.
- `PUT /dss/crm/email-privacy/policy` to withdraw an initialized grant with
  its observation token. Retrying a completed withdrawal is idempotent.

The profile cannot activate contribution, initialize legacy consent, start
count previews or write rules. Legacy `/crm/email-privacy`, validation,
previews, company email-sync writes and versioned aliases stay closed; do
not turn on the selective contribution flag. DSS reads mailbox identity and
grant metadata, not mail content. It can cancel pending work but cannot
create it.
