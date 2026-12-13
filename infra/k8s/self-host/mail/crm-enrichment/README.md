# Company homepage enrichment

Install `mail/crm-enrichment` after `mail` and `link-previews` only if
public website lookups for company domains are acceptable. A lookup reveals
the requested domain to DNS and the site's operator. The mail worker sends
`https://{domain}` to `workspace-unfurl` on TCP 8080. It sends no mailbox
address, cookie, message or credential. Only the preview service visits the
site. Keep its [network exclusions](../../link-previews/README.md) current.

Deploy the updated unfurl image first. Its single-page fetch path no longer
logs requested URLs or redirect targets. Check any service mesh or proxy
access logs separately. Then deploy the new mail worker image and component.
There are no new grants, queues or migrations.

Check `upgrade/check_network.py --render <render.yaml> --enrichment`.
Create a test company with a public homepage and verify the metadata appears.
Redirects from the internal service, invalid domains, timeouts and responses
over 64 KiB fail the lookup. The existing CRM resolver handles retries.

To disable lookups remove this component, including the worker's
`OVERRIDE_UNFURL_SERVICE_URL`, and roll the worker. Without the override
the PostgreSQL queue profile never selects a hosted endpoint or the direct
fetcher. Existing directory records remain.
