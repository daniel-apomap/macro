# Private text inference

Add `components: [../inference]` to a sibling Kustomization that includes
`../web` or `../meetings`. Leave the component out to keep inference disabled.
This component adds an employee-only **Ask the local model** form to private
Home. It does not enable the upstream Agents screen, read workspace items, or
run tools. The API sends only the text submitted with the current question.

Before installing:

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
