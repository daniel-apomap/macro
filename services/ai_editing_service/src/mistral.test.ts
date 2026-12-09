import { generateText, type LanguageModel, tool } from 'ai';
import { FallbackModel } from 'ai-fallback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import {
  cachedPrompt,
  EDIT_PROVIDER_OPTIONS,
} from './ai-editing/agents/model-options';
import { buildModels } from './endpoints/edit';
import type { Bindings, Env } from './env';
import { mistralChain, mistralTier } from './mistral';

// The QuickJS sandbox's wasm does not load under Node; buildModels never runs it.
vi.mock('./sandbox', () => ({ runInSandbox: vi.fn() }));

const MISTRAL_ENV = {
  MISTRAL_API_KEY: 'mistral-key',
  MISTRAL_API_BASE_URL: '',
  MISTRAL_MODEL_SMART: 'mistral-large-4-0',
  MISTRAL_MODEL_FAST: 'deepseek-v4-1-flash-1017',
};

const UPSTREAM_ENV: Env = {
  ANTHROPIC_API_KEY: 'anthropic-key',
  CEREBRAS_API_KEY: 'cerebras-key',
  OPENAI_API_KEY: 'openai-key',
  GOOGLE_GENERATIVE_AI_API_KEY: '',
  MISTRAL_API_KEY: '',
  MISTRAL_API_BASE_URL: '',
  MISTRAL_MODEL_SMART: 'mistral-large-4-0',
  MISTRAL_MODEL_FAST: 'deepseek-v4-1-flash-1017',
  SYNC_WS_BASE: 'wss://sync.test',
  TRACE_ADMIN_KEY: '',
  INTERNAL_API_KEY: '',
};

const RAW_ENV: Bindings = {
  CANVAS_RENDER_URL: undefined,
  CANVAS_BROWSER_URL: undefined,
  BROWSER: undefined,
  ENVIRONMENT: undefined,
  OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
  DD_API_KEY: undefined,
  ANTHROPIC_API_KEY: undefined,
  CEREBRAS_API_KEY: undefined,
  OPENAI_API_KEY: undefined,
  GOOGLE_GENERATIVE_AI_API_KEY: undefined,
  MISTRAL_API_KEY: undefined,
  MISTRAL_API_BASE_URL: undefined,
  MISTRAL_MODEL_SMART: undefined,
  MISTRAL_MODEL_FAST: undefined,
  SYNC_WS_BASE: 'wss://sync.test',
  TRACES_DB: undefined,
  TRACE_ADMIN_KEY: undefined,
  INTERNAL_API_KEY: undefined,
};

/** The provider and model ids of a resolved model or fallback chain. */
function modelIds(model: LanguageModel | undefined): string[] {
  if (model instanceof FallbackModel)
    return model.settings.models.map(
      (inner) => `${inner.provider}:${inner.modelId}`
    );
  if (typeof model !== 'object') throw new Error('expected a model object');
  return [`${model.provider}:${model.modelId}`];
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('mistralTier', () => {
  it('serves large models from the smart tier', () => {
    expect(mistralTier('claude-opus-4-8')).toBe('smart');
    expect(mistralTier('claude-sonnet-5-5')).toBe('smart');
    expect(mistralTier('gpt-5.5')).toBe('smart');
    expect(mistralTier('gemini-3-pro-preview')).toBe('smart');
    expect(mistralTier('zai-glm-4.7')).toBe('smart');
  });

  it('serves small models from the fast tier', () => {
    expect(mistralTier('claude-haiku-4-5')).toBe('fast');
    expect(mistralTier('gpt-5.5-mini')).toBe('fast');
    expect(mistralTier('gemini-3.8-flash')).toBe('fast');
    expect(mistralTier('gemini-4-hydrogen')).toBe('fast');
    expect(mistralTier('glm-4.7-flash')).toBe('fast');
    expect(mistralTier('gpt-oss-120b')).toBe('fast');
  });

  it('serves an unknown model from the fast tier, warning once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(mistralTier('llama-9-giant')).toBe('fast');
    expect(mistralTier('llama-9-giant')).toBe('fast');

    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('mistralChain', () => {
  it('collapses a chain whose models share a tier', () => {
    const chain = mistralChain(MISTRAL_ENV, [
      { provider: 'anthropic', model: 'claude-opus-4-8' },
      { provider: 'anthropic', model: 'claude-sonnet-4-6' },
      { provider: 'openai', model: 'gpt-5.5' },
    ]);

    expect(chain.map((model) => `${model.provider}:${model.modelId}`)).toEqual([
      'mistral.chat:mistral-large-4-0',
    ]);
  });

  it('keeps the chain order across tiers and uses the configured models', () => {
    const chain = mistralChain(
      {
        ...MISTRAL_ENV,
        MISTRAL_MODEL_SMART: 'mistral-medium-latest',
        MISTRAL_MODEL_FAST: 'mistral-small-latest',
      },
      [
        { provider: 'openai', model: 'gpt-5.5' },
        { provider: 'anthropic', model: 'claude-haiku-4-5' },
        { provider: 'cerebras', model: 'zai-glm-4.7' },
      ]
    );

    expect(chain.map((model) => model.modelId)).toEqual([
      'mistral-medium-latest',
      'mistral-small-latest',
    ]);
  });

  it('sends the agents’ requests in a shape Mistral accepts', async () => {
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(
        JSON.stringify({
          id: 'cmpl-1',
          object: 'chat.completion',
          created: 1,
          model: 'mistral-large-4-0',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: [
                  {
                    type: 'thinking',
                    thinking: [{ type: 'text', text: 'Hm.' }],
                  },
                  { type: 'text', text: 'Done.' },
                ],
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        }),
        { headers: { 'content-type': 'application/json' } }
      );
    });
    const [model] = mistralChain(
      { ...MISTRAL_ENV, MISTRAL_API_BASE_URL: 'https://mistral.test/v1' },
      [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }]
    );

    const result = await generateText({
      model: model!,
      messages: [
        ...cachedPrompt('Edit the canvas.'),
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'call1',
              toolName: 'render',
              input: {},
            },
          ],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'call1',
              toolName: 'render',
              output: {
                type: 'content',
                value: [
                  { type: 'text', text: '{"width":10}' },
                  {
                    type: 'image-data',
                    data: 'iVBORw0KGgo=',
                    mediaType: 'image/png',
                  },
                ],
              },
            },
          ],
        },
      ],
      tools: {
        render: tool({ inputSchema: z.object({}), execute: async () => '' }),
      },
      toolChoice: 'required',
      providerOptions: EDIT_PROVIDER_OPTIONS,
    });

    expect(result.text).toBe('Done.');
    expect(result.reasoningText).toBe('Hm.');
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('https://mistral.test/v1/chat/completions');
    const body = requests[0]!.body;
    expect(Object.keys(body).sort()).toEqual([
      'messages',
      'model',
      'tool_choice',
      'tools',
    ]);
    expect(body.model).toBe('mistral-large-4-0');
    expect(body.tool_choice).toBe('any');
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Edit the canvas.' }] },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call1',
            type: 'function',
            function: { name: 'render', arguments: '{}' },
          },
        ],
      },
      {
        role: 'tool',
        name: 'render',
        tool_call_id: 'call1',
        content: JSON.stringify([
          { type: 'text', text: '{"width":10}' },
          {
            type: 'text',
            text: '[image/png omitted: this model receives files only in user messages]',
          },
        ]),
      },
    ]);
  });
});

describe('buildModels', () => {
  it('resolves the named providers without MISTRAL_API_KEY', () => {
    const models = buildModels(
      UPSTREAM_ENV,
      {
        fast: [
          { provider: 'anthropic', model: 'claude-sonnet-5-5' },
          { provider: 'openai', model: 'gpt-5.5' },
        ],
      },
      'fast'
    );

    expect(modelIds(models.fast)).toEqual([
      'anthropic.messages:claude-sonnet-5-5',
      'openai.chat:gpt-5.5',
    ]);
  });

  it('resolves every role on Mistral with MISTRAL_API_KEY', () => {
    const models = buildModels(
      {
        ...UPSTREAM_ENV,
        ...MISTRAL_ENV,
        ANTHROPIC_API_KEY: '',
        CEREBRAS_API_KEY: '',
        OPENAI_API_KEY: '',
      },
      {
        supervisor: [
          { provider: 'anthropic', model: 'claude-opus-4-8' },
          { provider: 'openai', model: 'gpt-5.5' },
        ],
        interpret: [{ provider: 'cerebras', model: 'zai-glm-4.7' }],
        coding: [
          { provider: 'openai', model: 'gpt-5.5' },
          { provider: 'anthropic', model: 'claude-haiku-4-5' },
        ],
      },
      'supervised'
    );

    expect(modelIds(models.supervised?.supervisor)).toEqual([
      'mistral.chat:mistral-large-4-0',
    ]);
    expect(modelIds(models.supervised?.interpret)).toEqual([
      'mistral.chat:mistral-large-4-0',
    ]);
    expect(modelIds(models.supervised?.coding())).toEqual([
      'mistral.chat:mistral-large-4-0',
      'mistral.chat:deepseek-v4-1-flash-1017',
    ]);
  });
});

describe('getEnv', () => {
  it('requires the upstream provider keys without MISTRAL_API_KEY', async () => {
    const { getEnv } = await import('./env');

    expect(() => getEnv(RAW_ENV)).toThrow();
  });

  it('defaults the upstream provider keys and Mistral models with MISTRAL_API_KEY', async () => {
    const { getEnv } = await import('./env');

    const env = getEnv({ ...RAW_ENV, MISTRAL_API_KEY: 'mistral-key' });

    expect(env.ANTHROPIC_API_KEY).toBe('');
    expect(env.CEREBRAS_API_KEY).toBe('');
    expect(env.OPENAI_API_KEY).toBe('');
    expect(env.MISTRAL_MODEL_SMART).toBe('mistral-large-4-0');
    expect(env.MISTRAL_MODEL_FAST).toBe('deepseek-v4-1-flash-1017');
  });
});
