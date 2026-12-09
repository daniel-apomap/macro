import { createMistral } from '@ai-sdk/mistral';
import { type LanguageModelMiddleware, wrapLanguageModel } from 'ai';
import type { Env } from './env';
import {
  type ProviderModel,
  reportingAccountFailures,
} from './provider-account';
import type { Model } from './run-edit';

type MistralTier = 'smart' | 'fast';

/**
 * Self-host serves every model a caller names from Mistral, at one of two
 * tiers, whatever provider the request names. The first matching row wins, so
 * small-model markers come first: `gpt-5.5-mini` and `glm-4.7-flash` also name
 * a large family. A model id no row matches runs on the fast tier.
 */
const MISTRAL_TIERS: { pattern: RegExp; tier: MistralTier }[] = [
  {
    pattern: /\b(haiku|mini|nano|flash|lite|hydrogen|gpt-oss)\b/i,
    tier: 'fast',
  },
  { pattern: /\b(opus|sonnet|gpt-5|gemini-[\w.-]*pro|glm)\b/i, tier: 'smart' },
];

const untieredModels = new Set<string>();

export function mistralTier(model: string): MistralTier {
  const row = MISTRAL_TIERS.find(({ pattern }) => pattern.test(model));
  if (row) return row.tier;

  if (!untieredModels.has(model)) {
    untieredModels.add(model);
    console.warn(`no Mistral tier for model "${model}"; using the fast tier`);
  }
  return 'fast';
}

/**
 * `@ai-sdk/mistral` sends a tool result's content as JSON text, which would put
 * a canvas render's base64 PNG into the prompt as text. Each image or file in a
 * tool result becomes a short note instead. The canvas agent counts only images
 * a model received natively, so it still runs its review pass, whose render
 * goes in a user message that Mistral takes as an image.
 */
const toolResultFilesAsNotes: LanguageModelMiddleware = {
  specificationVersion: 'v3',
  transformParams: async ({ params }) => ({
    ...params,
    prompt: params.prompt.map((message) => {
      if (message.role !== 'tool') return message;

      return {
        ...message,
        content: message.content.map((part) => {
          if (part.type !== 'tool-result' || part.output.type !== 'content')
            return part;

          const value = part.output.value.map((item) => {
            if (item.type !== 'image-data' && item.type !== 'file-data')
              return item;

            return {
              type: 'text' as const,
              text: `[${item.mediaType} omitted: this model receives files only in user messages]`,
            };
          });
          return { ...part, output: { type: 'content' as const, value } };
        }),
      };
    }),
  }),
};

/**
 * The Mistral models serving a requested fallback chain: each entry maps to its
 * tier's model, and repeats collapse, so `[opus, sonnet, gpt-5.5]` is one
 * model rather than three tries of the same one.
 */
export function mistralChain(
  env: Pick<
    Env,
    | 'MISTRAL_API_KEY'
    | 'MISTRAL_API_BASE_URL'
    | 'MISTRAL_MODEL_SMART'
    | 'MISTRAL_MODEL_FAST'
  >,
  specs: Model[]
): ProviderModel[] {
  const mistral = createMistral({
    apiKey: env.MISTRAL_API_KEY,
    baseURL: env.MISTRAL_API_BASE_URL || undefined,
  });

  const modelIds = new Set(
    specs.map(({ model }) =>
      mistralTier(model) === 'smart'
        ? env.MISTRAL_MODEL_SMART
        : env.MISTRAL_MODEL_FAST
    )
  );

  return [...modelIds].map((modelId) =>
    reportingAccountFailures(
      'mistral',
      wrapLanguageModel({
        model: mistral(modelId),
        middleware: toolResultFilesAsNotes,
      })
    )
  );
}
