# workerd config for the self-hosted ai-editing worker. The worker's modules
# come from modules.capnp, which bundle-modules.ts writes from the wrangler
# bundle at image build time; see worker.Dockerfile.
@0xae3b3c3e38282e6e;

using Workerd = import "/workerd/workerd.capnp";
using Bundle = import "modules.capnp";

const config :Workerd.Config = (
  services = [
    (name = "main", worker = .worker),
    # The worker reaches cluster services (sync, the gateway, the render
    # browser on 127.0.0.1) as well as the Mistral API, so global fetch may
    # connect to private addresses too. NetworkPolicy limits where it goes.
    # trustBrowserCas verifies HTTPS against the image's system CA store.
    (name = "network", network = (
      allow = ["public", "private"],
      tlsOptions = (trustBrowserCas = true),
    )),
  ],
  sockets = [
    (name = "http", address = "*:8080", http = (), service = "main"),
  ],
);

const worker :Workerd.Worker = (
  modules = Bundle.modules,
  # The text bindings and flags mirror [env.selfhost] in
  # services/ai_editing_service/wrangler.toml; keep them in step.
  compatibilityDate = "2025-07-22",
  compatibilityFlags = ["nodejs_compat", "enable_request_signal"],
  globalOutbound = "network",
  # Without a TRACES_DB binding the trace endpoints always answer 503, so
  # TRACE_ADMIN_KEY and INTERNAL_API_KEY (which only gate them) are not bound.
  # Unbound MISTRAL_MODEL_SMART, MISTRAL_MODEL_FAST and MISTRAL_API_BASE_URL
  # take their defaults in src/env.ts; add text bindings here to override.
  bindings = [
    (name = "ENVIRONMENT", text = "selfhost"),
    (name = "OTEL_EXPORTER_OTLP_ENDPOINT", text = ""),
    (name = "SYNC_WS_BASE", text = "ws://workspace-sync:8081"),
    (name = "CANVAS_RENDER_URL", text = "http://workspace-gateway:8080/app/canvas-render.html"),
    (name = "CANVAS_BROWSER_URL", text = "http://127.0.0.1:9222"),
    # The pod must set it: unset, workerd binds null, which getEnv rejects.
    (name = "MISTRAL_API_KEY", fromEnvironment = "MISTRAL_API_KEY"),
  ],
);
