# Self-hosted web search through Mistral

Status: implemented behind `MISTRAL_WEB_SEARCH`; not yet verified against the
live API.

## Problem

Every agent host already offers `WebSearch` and `WebFetch`
([`crates/web_search`](../../crates/web_search/AGENTS.md)): direct tools for
chats, agent sessions and the channel bot, and `macro.web.search()` /
`macro.web.fetch()` for code mode, which self-hosted chats run in. Both go
through one `SearchProvider` port, whose only adapter is Tavily. A self-hosted
installation has no Tavily key and its egress reaches only the Mistral API, so
every search fails with `web_search_not_configured`.

## Mistral's search

Mistral searches the web only as a built-in tool (`web_search`, or
`web_search_premium`, which adds news agencies) of its Agents and
Conversations APIs; Chat Completions does not run it
([docs](https://docs.mistral.ai/studio/agents/agent-tools/websearch)). A
conversation can be started from a base model without creating an agent:

```json
POST /v1/conversations
{"model": "mistral-medium-latest", "inputs": "...", "instructions": "...",
 "tools": [{"type": "web_search"}], "store": false}
```

The answer is a `message.output` entry whose `content` interleaves `text`
chunks with `tool_reference` chunks (`title`, `url`, `description`,
`favicon`) citing the text before them. `usage.connectors` counts the
searches billed, e.g. `{"web_search": 1}`.

## Options

1. **Run whole turns on the Conversations API.** Mistral would search inside
   the model's own turn. This replaces the agent loop's Chat Completions
   transport (rig) for one provider, conflicts with Macro's own function tools
   and history replay, and only helps models the built-in tool supports.
2. **Back the existing tools with a Mistral search call (chosen).** A new
   `SearchProvider` adapter answers `WebSearch` by starting a stateless
   conversation with the built-in tool on one configured search model and
   returning the references it cites as results. Every allowed model, on every
   host and in code mode, gets search through the tool it already has; the
   chat UI already renders each result's title and URL.

## Design

- `crates/web_search/src/outbound/mistral.rs` implements `SearchProvider`:
  - `search` sends the query (plus the domain, date, topic and count hints,
    which the built-in tool has no parameters for) to `/conversations` with
    `store: false`. Each distinct cited URL becomes a result, in citation
    order; its snippet is the reference's `description`, else the answer text
    the reference cites. Domain filters are enforced again on the returned
    URLs. `includeContent` and publication dates are not available.
  - `fetch` is refused as `fetch_failed` with a reason telling the model to
    rely on search snippets: Mistral has no page-reading API.
  - Credits are `usage.connectors[<tool>]`, recorded under the pricing id
    `mistral_web_search` (or `mistral_web_search_premium`). No `ai_pricing` row
    is added, so the usage is recorded unpriced, like the self-hosted Mistral
    chat models. The search model's tokens are not metered.
- `ai_tools::build_web_search_provider_from_env` picks the adapter, so the
  harness's tools, its cognition `/web/search` route (code mode) and DSS's
  channel bot share it. It now returns a `Result`: a bad value fails startup.

## Configuration

| Variable | Values | Default |
| --- | --- | --- |
| `MISTRAL_WEB_SEARCH` | `enabled` (`web_search`), `premium` (`web_search_premium`), `disabled` | unset: Tavily, as upstream |
| `MISTRAL_WEB_SEARCH_MODEL` | Mistral model id, with or without `mistral/` | `mistral-medium-latest` |
| `MISTRAL_API_KEY` | required when enabled | |
| `MISTRAL_API_BASE_URL` | shared with model routing | `https://api.mistral.ai/v1` |

Hosted deployments never set `MISTRAL_WEB_SEARCH`, so they keep Tavily.
Egress is unchanged: Mistral runs the search, and the harness and DSS already
reach `api.mistral.ai`. An organization admin can restrict the domains Mistral
searches in its console (domain filtering).

## Open questions

- Cost: Mistral bills each built-in tool call on top of the search model's
  tokens; the documentation pages read for this design give no per-call price.
- Which models support the built-in tool is undocumented; the default search
  model is the one Mistral's own examples use.
