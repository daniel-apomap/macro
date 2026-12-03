# Public forms for signed-out respondents

Lets someone without a workspace session open and answer a form whose owner
set **Who can respond** to anyone with the link (`audience = public`), using
upstream DSS's anonymous form access. Without it every form route needs a
session.

Only `GET /dss/forms/{id}` and `POST /dss/forms/{id}/responses`, and only for
a request without a `macro-access-token` cookie, go to DSS with no cookie,
`Origin`, caller or internal header (just `Content-Type` and `traceparent`).
DSS gives such a caller View access only to a live public form; a
members-only form answers 401. A request with a session cookie keeps the
checked path. Query strings, the `/dss/{version}/` alias and every other
form route still need a session.

Upstream has no captcha. The gateway allows each client address 30 requests
a minute (burst 20) and the gateway 300 a minute (burst 100), then answers
429; behind a load balancer that hides client addresses only the global
limit applies. Owners stop spam by closing the form or making it
members-only.

Add `data-workflows/public-forms` after `data-workflows`; it adds one
pattern file to `workspace-gateway-nginx`. The gateway tests are
`PublicFormsProxyTest` in [`../test_proxy.py`](../test_proxy.py). Remove the
component to roll back; submitted rows stay.
