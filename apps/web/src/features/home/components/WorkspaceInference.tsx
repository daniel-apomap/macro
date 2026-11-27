import { throwOnErr } from '@core/util/result';
import {
  assertQueryAccount,
  mutationQueryAccount,
} from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { dssFetch } from '@service-storage/client';
import { useMutation } from '@tanstack/solid-query';
import { createSignal, Show } from 'solid-js';

export function WorkspaceInference() {
  const account = useQueryAccount();
  const [prompt, setPrompt] = createSignal('');
  const ask = useMutation(() => ({
    meta: { queryAccount: account() },
    gcTime: 0,
    mutationFn: async (input: string, ctx) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const answer = await throwOnErr(() =>
        dssFetch<{ content: string }>('/workspace/inference', {
          method: 'POST',
          body: JSON.stringify({ prompt: input }),
        })
      );
      assertQueryAccount(scope);
      return answer.content;
    },
  }));
  return (
    <details>
      <summary>Ask the local model</summary>
      <form
        class="flex flex-col items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask.mutate(prompt());
        }}
      >
        <label>
          Question
          <textarea
            class="block rounded border border-edge bg-panel p-2"
            required
            maxLength={8192}
            value={prompt()}
            onInput={(e) => setPrompt(e.currentTarget.value)}
          />
        </label>
        <button type="submit" disabled={ask.isPending || !prompt().trim()}>
          Ask
        </button>
      </form>
      <Show when={ask.isPending}>
        <p role="status">Waiting for the local model…</p>
      </Show>
      <Show when={ask.isError}>
        <p role="alert">
          No answer. The model may be busy or the question too long.
        </p>
      </Show>
      <Show when={ask.data}>
        <p class="whitespace-pre-wrap">{ask.data}</p>
      </Show>
    </details>
  );
}
