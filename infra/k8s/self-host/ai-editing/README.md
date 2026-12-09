# AI editing worker

Runs upstream's Cloudflare Worker `services/ai_editing_service` (AI document,
canvas and spreadsheet edits, markdown bodies) on
[workerd](https://github.com/cloudflare/workerd), Cloudflare's open-source
Workers runtime, with no Cloudflare services.

## Component

Add `self-host/ai-editing` after `storage-api/sync`, `web` and `agents`. It
runs the worker with chrome-headless-shell (`chromedp/headless-shell`) as a
sidecar listening on the pod's loopback, points DSS and the agent harness at
`http://workspace-ai-editing:8080`, routes browsers' `POST /ai-editing/edit`
through the gateway's storage session check, and allows egress to the sync
service, the gateway (the render page) and `api.mistral.ai` only. Pin both
images (`registry.invalid/workspace-ai-editing`,
`registry.invalid/chrome-headless-shell`) by digest in the installation
overlay. It needs the sync service's token-authorized `exists`, `state` and
`update` routes (`services/workspace-documents`).

## Image

`worker.Dockerfile` bundles the worker's `[env.selfhost]` with
`wrangler deploy --dry-run`, lists the bundle's modules for workerd
(`bundle-modules.ts` writes `modules.capnp`), and runs
`workerd serve /worker/config.capnp` as UID 1000 on port 8080. workerd is the
release wrangler bundles for, from the lockfile. Build from the repository
root as the Dockerfile header shows.

`config.capnp` differs from Cloudflare's deployment in three ways:

- Global `fetch()` may reach private addresses (`allow = ["public",
  "private"]`) because the worker calls the sync service, the gateway and the
  render browser on `127.0.0.1`; workerd's default reaches only public ones.
  Restrict egress with NetworkPolicy.
- No D1 binding: edit traces are not stored and `/traces` answers 503.
- No Browser binding: canvas renders use the CDP browser at
  `CANVAS_BROWSER_URL`, which must run beside the worker (a sidecar).

## Settings

| Binding | Source | Value |
| --- | --- | --- |
| `MISTRAL_API_KEY` | pod environment, required | Turns on Mistral mode. |
| `SYNC_WS_BASE` | `config.capnp` | `ws://workspace-sync:8081` |
| `CANVAS_RENDER_URL` | `config.capnp` | `http://workspace-gateway:8080/app/canvas-render.html` |
| `CANVAS_BROWSER_URL` | `config.capnp` | `http://127.0.0.1:9222` |
| `MISTRAL_MODEL_SMART`, `MISTRAL_MODEL_FAST`, `MISTRAL_API_BASE_URL` | unbound (defaults) | `mistral-large-4-0`, `deepseek-v4-1-flash-1017`, Mistral's API |

Change a value by editing `config.capnp` (and `[env.selfhost]` in
`wrangler.toml`, which the bundle step reads) and rebuilding.

## Mistral mode

With `MISTRAL_API_KEY` set, `src/mistral.ts` serves every model a caller names
from Mistral, so DSS, the web app and the canvas and spreadsheet routes keep
sending upstream's Anthropic, OpenAI, Cerebras and Google chains, and the
Anthropic, Cerebras and OpenAI keys are optional. Large models (Opus, Sonnet,
GPT-5.x, Gemini Pro, GLM) map to the smart model; small ones (Haiku, `-mini`,
`-nano`, Flash, Lite, `gpt-oss`) and unknown ids to the fast model. A chain
whose entries map to the same model collapses to one. Images and files in tool
results become short notes, because `@ai-sdk/mistral` would send them as
base64 text.
