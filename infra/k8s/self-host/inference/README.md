# Workspace text inference

`workspace-documents` exposes an optional text inference API for signed-in
employees. The upstream Home and Agents screens do not use it. Both inference
routes are off in the base installation. Add
`../inference` for an in-cluster model and, separately, `../inference/external`
for an operator-chosen external API. Both components can be used together.

Each question stands alone. The API does not include files, prior answers,
workspace credentials, or tools. **Ask the local model** stays inside the
workspace. **Send externally** discloses the recipient hostname and sends only
that question outside the workspace. A local request never switches to the
external API. A failed external request never switches to the local model or
retries on its own. An external-only installation has no default send action.

## Local model

Add `components: [../inference]` to a sibling Kustomization that includes
`../web` or `../meetings`. Before installing:

1. Mirror a `llama-server` image into the company registry. Set its entrypoint
   to `llama-server`. Replace `workspace-llama-server:local` with its digest
   using the installing overlay's `images`. Use a server built for the target
   CPU or GPU, and turn off prompt logging in the selected server build.
2. Choose a licensed instruction model with a chat template. Place the GGUF
   at `workspace.gguf` on a read-only mount of the `workspace-models` PVC.
   Verify the artifact checksum before mounting it. Nothing downloads a
   model at startup. Adjust CPU, RAM, context size and concurrency for the
   selected model; the example limits are not a sizing recommendation.
3. Use a CNI that enforces NetworkPolicy. Keep the inference Service internal.
   Only the document API can reach it. The model pod needs no egress or
   Kubernetes service-account token. Restrict who can create matching pods.
4. Sign in, ask one short question and confirm an answer appears within the
   API's 45-second limit. Check that a signed-out request cannot submit a
   prompt. Use company hardware to measure capacity before enabling it for
   employees. A passing HTTP contract does not measure model quality.

## External API

Use an HTTPS API that accepts OpenAI-compatible Chat Completions with Bearer
authentication, non-streaming text responses and `max_tokens`. No vendor is
selected by default. Choose one endpoint path and model, and obtain one stable
public IPv4 address where the endpoint accepts TLS for its DNS hostname on
port 443. If a vendor cannot supply a usable fixed address, leave this off or
use an operator-controlled HTTPS relay with its own vendor egress restrictions.
Do not widen the NetworkPolicy for a changing address pool.

Check the provider's data retention, processing location, and billing terms
before enabling the route for employees. Use a scoped key and enforce spending
and rate limits where you obtain the key. The document service bounds
concurrency to two in-flight questions per route per API replica, time to 45
seconds, the question to 8 KiB, and the response to 64 KiB and 512 requested
output tokens. These are not a spending quota. A provider can bill a request
even if the workspace does not receive an answer.

1. Create a Secret named `workspace-external-inference` in the workspace
   namespace with the provider token in the `api-key` field. Use the
   installation's secret manager. Do not commit, print, or add the key to the
   browser configuration, a ConfigMap, or the shared document API Secret.
   Only the `api` container receives this variable.
2. In a sibling installation overlay, create `provider.env` with these public
   settings. Replace all the examples before enabling the route.

   ```dotenv
   WORKSPACE_EXTERNAL_INFERENCE_URL=https://api.example.com/v1/chat/completions
   WORKSPACE_EXTERNAL_INFERENCE_CIDR=192.0.2.1/32
   WORKSPACE_EXTERNAL_INFERENCE_MODEL=replace-with-operator-selected-model
   ```

   The URL needs a DNS hostname and path, with no credentials, query, or
   fragment. The address must be one public IPv4 `/32`; the example address is
   rejected by the API. Put the selected public CA roots in `provider-ca.crt`
   as PEM certificates, with no keys. The external client uses only these
   roots and verifies the configured hostname at the pinned address. It does
   not use the cluster CA, DNS for the external host, redirects, or proxies.
3. Add the external component and generate both ConfigMaps. Use the replacement
   below so the client and egress policy share the same address. Leave out
   `../inference` if you do not run a local model.

   ```yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources: [../web]
   components: [../inference/external]
   configMapGenerator:
     - name: workspace-external-inference
       envs: [provider.env]
     - name: workspace-external-inference-ca
       files: [ca.crt=provider-ca.crt]
   replacements:
     - source:
         kind: ConfigMap
         name: workspace-external-inference
         fieldPath: data.WORKSPACE_EXTERNAL_INFERENCE_CIDR
       targets:
         - select: {kind: NetworkPolicy, name: workspace-documents-external-inference-egress}
           fieldPaths: [spec.egress.0.to.0.ipBlock.cidr]
   ```

4. Render with `kubectl kustomize` before applying. Check that the extra egress
   rule has exactly the configured `/32` on TCP 443 and selects only
   `workspace-documents` pods with the opt-in label. Use a CNI that enforces
   IPBlock egress for off-cluster traffic and check routing and NAT at the
   actual enforcement point. Make sure the address is not routed to an
   internal service in your network. NetworkPolicies are additive. Do not
   install another policy that grants broad internet access to these pods.
   Verify the same restrictions at the cloud firewall or egress gateway if
   the CNI cannot enforce them.
5. Check the route with a non-billing compatible HTTPS test endpoint, synthetic
   text and a disposable key. Verify that the local action never leaves the
   workspace, the external action names the intended host, signed-out requests
   are rejected, and a failed external call does not go to the local model.
   Confirm that another public IP and other ports are denied by the network.
   Do not use a production provider key to check this integration.

Restart the document API pods when rotating the provider Secret or changing its
settings. When changing the recipient or its address, stop the external route
first, then replace the endpoint, address and matching egress rule. Remove the
external component, its policy and ConfigMaps and revoke its key to disable
it; leave the local component installed if needed.

## Private API contract

Authenticated `GET /dss/workspace/capabilities` reports `inference` for local
availability and `externalInferenceHost` as the external DNS hostname or `null`.
It does not expose the endpoint path, pinned address, model, trust settings or
key. `POST /dss/workspace/inference` with `{ "prompt": "…" }` always targets
local inference. An external request includes
`"destination": { "kind": "external", "host": "api.example.com" }`.
The submitted hostname confirms the disclosure the caller saw; it does not
set the destination. The API rejects a stale hostname without dispatching.
Both routes return only answer text on success and discard upstream error
details. The UI displays text without running it as markup.
