import { envsafe, str } from 'envsafe';
import type { CanvasBrowserConfig } from './canvas/render';
import type { D1Database } from './traces-db';

export type Bindings = CanvasBrowserConfig & {
  /** Tags exported spans with deployment.environment (matches DD_ENV). */
  ENVIRONMENT: string | undefined;
  /** OTLP/HTTP traces endpoint; unset disables trace export. */
  OTEL_EXPORTER_OTLP_ENDPOINT: string | undefined;
  /** Datadog API key attached to trace exports when the endpoint is a
   * Datadog intake; secret, set via `wrangler secret put DD_API_KEY`. */
  DD_API_KEY: string | undefined;
  ANTHROPIC_API_KEY: string | undefined;
  CEREBRAS_API_KEY: string | undefined;
  OPENAI_API_KEY: string | undefined;
  /** Optional: only needed when a request names the `google` provider. */
  GOOGLE_GENERATIVE_AI_API_KEY: string | undefined;
  /** Self-host: set, every requested model runs on Mistral (`src/mistral.ts`)
   * and the Anthropic, Cerebras and OpenAI keys are optional. */
  MISTRAL_API_KEY: string | undefined;
  /** Mistral API base URL including `/v1`; unset uses Mistral's API. */
  MISTRAL_API_BASE_URL: string | undefined;
  /** Mistral model for requests naming a large model (default `mistral-large-4-0`). */
  MISTRAL_MODEL_SMART: string | undefined;
  /** Mistral model for requests naming a small model (default `deepseek-v4-1-flash-1017`). */
  MISTRAL_MODEL_FAST: string | undefined;
  SYNC_WS_BASE: string;
  /** D1 database storing edit-session traces. Absent in envs without the binding. */
  TRACES_DB: D1Database | undefined;
  /** Shared admin key gating the trace-read endpoint; validated via getEnv. */
  TRACE_ADMIN_KEY: string | undefined;
  /** Org internal service-to-service key; accepted on the trace endpoints via
   * the `x-internal-auth-key` header (used by the delete-document worker). */
  INTERNAL_API_KEY: string | undefined;
};

export type Env = ReturnType<typeof validateEnv>;

function validateEnv(rawEnv: Bindings) {
  const {
    ANTHROPIC_API_KEY,
    CEREBRAS_API_KEY,
    OPENAI_API_KEY,
    GOOGLE_GENERATIVE_AI_API_KEY,
    MISTRAL_API_KEY,
    MISTRAL_API_BASE_URL,
    MISTRAL_MODEL_SMART,
    MISTRAL_MODEL_FAST,
    SYNC_WS_BASE,
    TRACE_ADMIN_KEY,
    INTERNAL_API_KEY,
  } = rawEnv;

  // With MISTRAL_API_KEY every model runs on Mistral, so the upstream
  // providers' keys are never read and default to empty.
  const upstreamProviderKey = () =>
    MISTRAL_API_KEY
      ? str({ default: '', allowEmpty: true })
      : str({ allowEmpty: false });

  return envsafe(
    {
      ANTHROPIC_API_KEY: upstreamProviderKey(),
      CEREBRAS_API_KEY: upstreamProviderKey(),
      OPENAI_API_KEY: upstreamProviderKey(),
      // Empty when unset; resolving a `google` model then fails loudly at
      // request time instead of blocking every other request at boot.
      GOOGLE_GENERATIVE_AI_API_KEY: str({ default: '', allowEmpty: true }),
      MISTRAL_API_KEY: str({ default: '', allowEmpty: true }),
      MISTRAL_API_BASE_URL: str({ default: '', allowEmpty: true }),
      MISTRAL_MODEL_SMART: str({ default: 'mistral-large-4-0' }),
      MISTRAL_MODEL_FAST: str({ default: 'deepseek-v4-1-flash-1017' }),
      SYNC_WS_BASE: str({ allowEmpty: false }),
      // Empty when unset; the trace-read endpoint stays closed until it's set.
      TRACE_ADMIN_KEY: str({ default: '', allowEmpty: true }),
      // Empty when unset; internal-key trace access stays closed until it's set.
      INTERNAL_API_KEY: str({ default: '', allowEmpty: true }),
    },
    {
      env: {
        ANTHROPIC_API_KEY,
        CEREBRAS_API_KEY,
        OPENAI_API_KEY,
        GOOGLE_GENERATIVE_AI_API_KEY,
        MISTRAL_API_KEY,
        MISTRAL_API_BASE_URL,
        MISTRAL_MODEL_SMART,
        MISTRAL_MODEL_FAST,
        SYNC_WS_BASE,
        TRACE_ADMIN_KEY,
        INTERNAL_API_KEY,
      },
    }
  );
}

let cachedEnv: Env | undefined;
export function getEnv(rawEnv: Bindings): Env {
  if (cachedEnv === undefined) {
    cachedEnv = validateEnv(rawEnv);
  }

  return cachedEnv;
}
