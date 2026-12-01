# Media session check

A shared gateway piece for [static files](../static-files/README.md) and
[link previews](../link-previews/README.md). Both include it; including it
twice merges the same two files.

`<img>`, `<video>` and `<audio>` requests cannot carry the Fetch Metadata the
read verifier accepts (`Sec-Fetch-Dest: empty`), and they send no `Origin`.
[`media-session-http.conf`](media-session-http.conf) classifies a request as
the workspace's own media request only when the browser says it is
same-origin (an element or a fetch), or a URL the user opened themselves
(`none`, a top-level navigation). Cross-site and same-site requests, and
requests without Fetch Metadata, are refused with 403 before any check.

For those requests `/_workspace/authorize-media` asks `workspace-auth`'s read
verifier with normalized same-origin metadata, so the exact live Better Auth
session is checked, including sign-out. Use it only behind
`$workspace_media_request`. It requires `storage-api/browser-graphql` for
`$workspace_session_token`.

The static file component applies the media check before routing a download
to either private document media or static files. The file ID selects the
store, and an error never switches stores. Both file and preview responses are
non-cacheable.

[`test_proxy.py`](test_proxy.py) loads the base gateway, the session layer,
this piece and both components into a real Nginx with recording mocks.

## Rollback

Remove both components that include it; nothing else uses these files.
