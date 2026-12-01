# Qualify the current Drive parser on UKS

This is a release gate, not permission to change the pilot. Use a disposable
namespace on a matching worker pool and Cilium configuration. Use fixture
packets and files only. Do not copy production Secrets, tokens, DNS rules,
bucket credentials or service accounts. Do not attach employee routes.

The current image is the `RuntimeDefault` supervisor with a second per-job
seccomp filter. It runs as UID/GID 10090, PID 1, with no capabilities,
privilege escalation, service token, or writable filesystem outside the
memory scratch volume. It does not need nested user namespaces, SSH access
or a custom seccomp file. Older Bubblewrap or gVisor results do not qualify
this image. If the installation requires a separate guest kernel, use the
approved, already installed RuntimeClass in **both** checks below. A
RuntimeClass manifest alone does not install a runtime.

## 1. Run the exact image on the target node

Choose the worker by its `kubernetes.io/hostname` label. Check capacity for
the release limits in `preview.yaml`. Do not add a worker group or reuse
the meeting relay just to get a passing result.

With explicit cluster authorization, from the pinned release source:

```sh
tests=infra/k8s/upcloud-workspace/pilot/tests
python3 "$tests/render_preview_probe.py" \
  "$NODE_HOSTNAME" "$IMAGE_BY_DIGEST" "$PULL_SECRET" --processing > "$PROBE_YAML"
kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" create -f "$PROBE_YAML"
kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" wait --for=condition=complete \
  job/workspace-drive-preview-probe --timeout=160s
kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" get pods \
  -l job-name=workspace-drive-preview-probe \
  -o 'custom-columns=NODE:.spec.nodeName,IMAGE:.status.containerStatuses[0].imageID'
kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" logs job/workspace-drive-preview-probe
```

`$PULL_SECRET` is a namespace-local pull-only registry Secret. Add
`--runtime-class "$PARSER_RUNTIME_CLASS"` to the render command when required.
Match the running image ID to the expected platform manifest if the release pin
is a multi-platform index. Require DOCX and PPTX preview text, ZIP and PDF text
checks, wrong-format and macro-enabled package rejection, scratch cleanup and
the jail's socket denial. A successful pull, Ready pod or `/health` is not
enough. The Job has no Service and does not qualify Cilium.

Delete the Job, immutable ConfigMap and deny policy created by this run
using `kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" delete -f "$PROBE_YAML"`.
The Job's TTL does not clean up the ConfigMap or policy.

## 2. Test the installed network boundary

Use the **serving Deployment**, not the isolated Job. Render the complete
release's policies for the disposable namespace. Verify the same digest,
pod security contexts, scratch mount and RuntimeClass as step 1. Pin the
qualification-only Deployment to the same hostname instead of changing the
live node's qualification label. Include the site's applicable namespace
and cluster policies. Allow no host networking, mounted credentials, or
privileged probe. Work through the full Drive and then full Drive plus
processing renders. Review `kubectl diff` for only the disposable resources.

Use temporary non-root client pods with RuntimeDefault, no service token,
all capabilities dropped and no privilege escalation. Use known endpoints
in the disposable namespace. Each client that tests ingress must itself
permit the connection attempt. Isolate other allowed traffic. Test TCP
8090 on **both** the Service IP and parser pod IP on every eligible node:

| Source | Full Drive only | With processing |
| --- | --- | --- |
| Same-namespace `app: workspace-storage` | `/health` returns 200 | `/health` returns 200 |
| Same-namespace `app: workspace-gateway` | No connection | `/health` returns 200 internally |
| Unrelated pod in the namespace | No connection | No connection |
| Same-label pod in another disposable namespace | No connection | No connection |

Use a bounded literal-IP request, e.g.
`curl --noproxy '*' --connect-timeout 2 --max-time 4 --fail "http://$IP:8090/health"`
from the client pod. Compare the allowed client on the same live target before
counting a denial. Confirm Cilium denied the traffic, not a bad address, empty
EndpointSlice or missing route. Do not use a port-forward for this matrix.

For egress, start a disposable TCP sink. Allow its ingress from the test
clients, including the parser, without allowing **parser egress**. Verify an
independently allowed client can reach the sink on its numeric Service and
pod IP. With no parser job in flight, run one connection from the serving
container **outside** `jail.py`, so a failure demonstrates the pod policy,
not the inner seccomp socket filter:

```sh
kubectl --context "$QUAL_CONTEXT" -n "$QUAL_NS" exec deploy/workspace-drive-preview -- \
  /usr/bin/python3 -I -c \
  'import socket, sys; socket.create_connection((sys.argv[1], int(sys.argv[2])), 2).close()' \
  "$SINK_IP" "$SINK_PORT"
```

Require no connection and a Cilium drop or policy-deny verdict for the
parser's Pod IP. Repeat with the pod IP of the sink and for each IP family
the pod can use. Also verify the parser cannot use the site's DNS resolver
while an allowed control can. Inspect all policies selecting the parser:
an additional allow can reopen egress even if the shipped policy says
`egress: []`. Do not send test traffic to real databases, storage, metadata
endpoints, or the internet. Repeat with the release's actual parser labels
and the approved RuntimeClass, if any.

Remove the disposable workloads, policies and any pull-only Secret created
for this test. Record node identity, kernel/runtime versions, Cilium
configuration, release image and test results. Only after both checks pass may
an authorized operator label the matching worker
`workspace-drive-preview-profile=seccomp-v1`. Remove the label or exclude the
node before changing the image, runtime, kernel or policy. Qualify replacement
nodes separately. If anything fails, leave the node unlabelled and retain the
PDF/raster-only profile. Do not change the process masks, seccomp profile, UID
or network boundaries to make the probe pass.

## 3. Check the application separately

Use the [Drive processing checks](../../../self-host/storage-api/drive-files/processing/README.md#disposable-checks)
with the paired DSS and web release, a disposable versioned store and two
fixture sessions. Keep converters, text reads, search indexing and lifecycle
admission off for employees until their respective gates pass. Neither
worker qualification nor a Kustomize render proves a signed-in workflow,
the target S3 permissions, or fresh grant checks.
