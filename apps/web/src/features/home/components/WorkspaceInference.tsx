import { thrownResultErrorHasCode } from '@core/util/result';
import type { QueryAccount } from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { Button, TextField } from '@ui';
import { createSignal, createUniqueId, Show } from 'solid-js';
import {
  useWorkspaceInference,
  type WorkspaceInferenceDestination,
} from '../queries/workspace-inference';

type WorkspaceInferenceProps = {
  local: boolean;
  externalHost?: string | null;
};

export function WorkspaceInference(props: WorkspaceInferenceProps) {
  const account = useQueryAccount();
  return (
    <Show when={account()} keyed>
      {(scope) => <InferenceForm {...props} account={scope} />}
    </Show>
  );
}

function InferenceForm(
  props: WorkspaceInferenceProps & { account: QueryAccount }
) {
  const [prompt, setPrompt] = createSignal('');
  const ask = useWorkspaceInference(props.account);
  const disclosureId = createUniqueId();
  const canSubmit = () => !ask.isPending && Boolean(prompt().trim());
  const recipient = () => {
    const destination = ask.variables?.destination;
    return destination?.kind === 'external'
      ? destination.host
      : 'the local model';
  };

  function submit(destination: WorkspaceInferenceDestination) {
    if (!canSubmit()) return;
    ask.mutate({ prompt: prompt(), destination });
  }

  return (
    <details>
      <summary>Ask a model</summary>
      <form
        class="mt-2 flex flex-col items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (props.local) submit({ kind: 'local' });
        }}
      >
        <TextField
          value={prompt()}
          onChange={setPrompt}
          disabled={ask.isPending}
          required
        >
          <TextField.Label>Question</TextField.Label>
          <TextField.TextArea maxLength={8192} />
        </TextField>
        <Show when={props.local}>
          <Button type="submit" size="sm" disabled={!canSubmit()}>
            Ask the local model
          </Button>
        </Show>
        <Show when={props.externalHost} keyed>
          {(host) => (
            <>
              <p id={disclosureId} class="text-sm text-ink-muted">
                Sending externally shares only this question with{' '}
                <strong class="break-all">{host}</strong> outside your
                workspace. The provider may retain it and charge your
                organization. Leave out sensitive information.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!canSubmit()}
                aria-describedby={disclosureId}
                onClick={() => submit({ kind: 'external', host })}
              >
                Send externally
              </Button>
            </>
          )}
        </Show>
      </form>
      <Show when={ask.isPending}>
        <p class="break-words" role="status">
          Waiting for {recipient()}…
        </p>
      </Show>
      <Show when={ask.isError}>
        <p class="break-words" role="alert">
          <Show
            when={thrownResultErrorHasCode(ask.error, 'CONFLICT')}
            fallback={
              <>No answer from {recipient()}. No other model was tried.</>
            }
          >
            The external destination changed. Your question was not sent. Reload
            Home to see the current destination.
          </Show>
        </p>
      </Show>
      <Show when={ask.isSuccess}>
        <p class="break-words text-sm text-ink-muted">
          Answer from {recipient()}
        </p>
        <p class="whitespace-pre-wrap break-words">{ask.data}</p>
      </Show>
    </details>
  );
}
