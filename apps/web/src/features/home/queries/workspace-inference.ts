import { throwOnErr } from '@core/util/result';
import { Telemetry } from '@macro-inc/observability';
import {
  assertQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { dssFetch } from '@service-storage/client';
import { useMutation } from '@tanstack/solid-query';
import { onCleanup } from 'solid-js';

export type WorkspaceInferenceDestination =
  | { kind: 'local' }
  | { kind: 'external'; host: string };

type WorkspaceInferenceQuestion = {
  prompt: string;
  destination: WorkspaceInferenceDestination;
};

export function useWorkspaceInference(account: QueryAccount) {
  const controller = new AbortController();
  onCleanup(() => controller.abort());

  return useMutation(() => ({
    gcTime: 0,
    retry: false,
    // Fail rather than queue a question to send later on reconnect.
    networkMode: 'always',
    mutationFn: ({ prompt, destination }: WorkspaceInferenceQuestion) =>
      Telemetry.span('workspace.inference.submit', async (span) => {
        assertQueryAccount(account);
        span.setAttr('inference.route', destination.kind);
        const answer = await throwOnErr(() =>
          dssFetch<{ content: string }>('/workspace/inference', {
            method: 'POST',
            redirect: 'error',
            signal: controller.signal,
            trace: { parentSpan: span },
            // Omission is local even on an older workspace API.
            body: JSON.stringify(
              destination.kind === 'external'
                ? { prompt, destination }
                : { prompt }
            ),
          })
        );
        assertQueryAccount(account);
        return answer.content;
      }),
  }));
}
