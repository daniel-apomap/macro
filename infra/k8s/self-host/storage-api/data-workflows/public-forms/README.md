# Public forms for signed-out respondents

This opt-in lets someone without a workspace session open and answer a form
whose owner set **Who can respond** to anyone with the link (`audience =
public`). It uses upstream DSS's own anonymous form access, as the hosted app
does. Without it, every form route requires an employee session.

## What opens

Only two exact method/path pairs, and only for a request that carries no
`macro-access-token` session cookie:

| Request | DSS handler | Upstream rule |
| --- | --- | --- |
| `GET /dss/forms/{id}` | `crates/forms/src/inbound/axum_router/forms.rs` (`FormReceipt<View>`) | A signed-out caller reads a live public form's layout and questions, never its rows. |
| `POST /dss/forms/{id}/responses` | `crates/forms/src/inbound/axum_router/responses.rs` (`FormReceipt<View>`) | A signed-out caller answers a live, open public form. DSS writes the row as the form owner and records no respondent. |

DSS's `FormAccessLevelExtractor` gives a caller without credentials View
access only when the form is public and not trashed. A members-only form
answers 401 (`signInRequired`), and the respond page offers sign-in. A File
question is refused on public forms, so no upload route is needed.

The gateway sends these requests to DSS with no cookie, Origin, caller or
internal header, only `Content-Type` and `traceparent`. A request with a
session cookie keeps the normal checked path, so an expired or revoked
session gets 401, not anonymous access. Query strings, other spellings, the
`/dss/{version}/` alias and every other form route (`responses/mine`,
`tally`, `summary`, permissions, authoring) still need a session.

## Limits

Upstream DSS has no rate limit or captcha for anonymous answers and accepts
any number of them per form. The gateway allows each client address 30
requests a minute (burst 20) and the whole gateway 300 a minute (burst 100)
across both routes, answering 429 above that. The data-workflows location's
2 MiB body limit applies. The per-address limit uses the address Nginx sees;
if the load balancer does not preserve client addresses, only the gateway-wide
limit separates visitors. Responses are `private, no-store`.

Anonymous answers can be spam. An owner closes a form or sets it back to
members-only to stop them; neither the gateway nor DSS identifies who sent
them.

## Install

1. Add `self-host/storage-api/data-workflows/public-forms` after
   `self-host/storage-api/data-workflows`. It adds one pattern file to the
   `workspace-gateway-nginx` ConfigMap; no grants, migrations or images.
2. Render with `kubectl kustomize` and check that only the pattern file
   changed in the gateway ConfigMap.
3. Signed out, `GET /dss/forms/{id}` returns 200 for a public test form and 401
   for a members-only one; `POST .../responses` adds one row to the public
   form's table. Run [`check_public_forms.py`](../check_public_forms.py)
   using the [disposable stack arguments](../README.md#disposable-checks).
   It also checks that changing back to members-only denies both requests,
   that the stored answer has no respondent or participation receipt, and
   that none of the signed-out requests can list rows or answers.

The gateway tests are `PublicFormsProxyTest` in
[`../test_proxy.py`](../test_proxy.py).

## Rollback

Remove the component and apply the gateway. Signed-out form requests return
401 again. Rows already submitted stay in the form's table.
