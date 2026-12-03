import { fireAndForget } from '@core/util/fireAndForget';
import { ThrownResultError, thrownResultErrorHasCode } from '@core/util/result';
import { queryReadyGate } from '@queries/gate';
import { SERVER_MESSAGE } from '@service-auth/workspace-ai-models';
import { Button, Checkbox, cn } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { SettingsSelect } from '../settings/components/settings-select';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '../settings/primitives';
import {
  WORKSPACE_AI_MODEL_IDS,
  WORKSPACE_AI_MODELS,
  type WorkspaceAiModel,
} from './catalog';
import {
  editableChoice,
  isChoiceChanged,
  type ModelChoice,
  savableChoice,
  setDefaultModel,
  setModelAllowed,
} from './core/model-choice';
import {
  useSaveWorkspaceAiModelsMutation,
  useWorkspaceAiModelsQuery,
} from './queries/workspace-ai-models';

const contextSize = new Intl.NumberFormat('en', { notation: 'compact' });

function modelFacts(model: WorkspaceAiModel): string {
  return [
    model.supportsImages ? 'Reads images' : undefined,
    `${contextSize.format(model.contextWindow)}-token context`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function saveErrorMessage(error: unknown): string {
  if (thrownResultErrorHasCode(error, 'FORBIDDEN'))
    return 'Only team owners and admins can change this.';

  const reason =
    error instanceof ThrownResultError
      ? error.errors.find((failure) => failure.code === SERVER_MESSAGE)?.message
      : undefined;
  return reason ?? "Couldn't save the AI models. Try again.";
}

type Feedback = { text: string; failed?: boolean };

/**
 * Settings → AI models in a self-hosted workspace: team owners and admins
 * choose which catalog models employees may use with the AI agent and which
 * one new chats start with. The agent service applies a saved change within
 * a minute.
 */
export function WorkspaceAiModels() {
  const query = useWorkspaceAiModelsQuery();
  const save = useSaveWorkspaceAiModelsMutation();
  // Unsaved edits; without any the page shows what is stored.
  const [draft, setDraft] = createSignal<ModelChoice>();
  const [outcome, setOutcome] = createSignal<Feedback>();

  const stored = () => (queryReadyGate(query) ? query.data : undefined);
  const choice = () => {
    const current = stored();
    if (!current) return undefined;
    return draft() ?? editableChoice(current, WORKSPACE_AI_MODEL_IDS);
  };

  // The default model menu reports its value again whenever its options are
  // rebuilt, which every edit does. Storing that unchanged choice would
  // rebuild them once more, so each edit looped until the page gave up.
  const edit = (next: ModelChoice) => {
    const current = choice();
    if (current && !isChoiceChanged(next, current)) return;

    setDraft(next);
    setOutcome(undefined);
  };

  const canSave = () => {
    const current = choice();
    const saved = stored();
    if (!current || !saved || save.isPending) return false;
    return (
      savableChoice(current) !== undefined && isChoiceChanged(current, saved)
    );
  };

  const feedback = (): Feedback | undefined => {
    if (save.isPending) return { text: 'Saving…' };
    const result = outcome();
    if (result) return result;
    const current = choice();
    if (current && !savableChoice(current))
      return { text: 'Enable at least one model to save.' };
  };

  // Controls stay disabled while a save is in flight, so its answer always
  // belongs to the choice on screen.
  const submit = () => {
    const current = choice();
    const change = current && savableChoice(current);
    if (!change) return;
    save.mutate(change, {
      onSuccess: () => {
        setDraft(undefined);
        setOutcome({
          text: 'Saved. Employees see the change within a minute.',
        });
      },
      onError: (error) =>
        setOutcome({ text: saveErrorMessage(error), failed: true }),
    });
  };

  return (
    <SettingsPage
      title="AI models"
      description="Choose which models employees can use with the AI agent, and which one new chats start with."
    >
      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label="Loading AI models…" muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !stored()}>
        <SettingsCard>
          <SettingsRow
            label="Couldn't load the workspace's AI models"
            description="The current choice stays in effect."
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                fireAndForget(query.refetch(), 'workspace-ai-models')
              }
            >
              Retry
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Show>

      <Show when={choice()}>
        {(current) => (
          <>
            <Show when={stored()?.allowed.length === 0}>
              <SettingsCard>
                <SettingsRow
                  label="Employees can't use the AI agent yet"
                  description="Enable at least one model below and save to turn it on."
                />
              </SettingsCard>
            </Show>

            <SettingsSection title="Models">
              <SettingsCard>
                <For each={WORKSPACE_AI_MODELS}>
                  {(model) => (
                    <SettingsRow
                      stackOnNarrow
                      label={model.label}
                      description={
                        <>
                          {model.description}
                          <span class="block">{modelFacts(model)}</span>
                        </>
                      }
                    >
                      <Checkbox
                        checked={current().allowed.includes(model.id)}
                        disabled={save.isPending}
                        onChange={(allowed) =>
                          edit(
                            setModelAllowed(
                              current(),
                              WORKSPACE_AI_MODEL_IDS,
                              model.id,
                              allowed
                            )
                          )
                        }
                      >
                        <Checkbox.Control />
                        <Checkbox.Label class="text-sm text-ink">
                          Employees can use
                          <span class="sr-only"> {model.label}</span>
                        </Checkbox.Label>
                      </Checkbox>
                    </SettingsRow>
                  )}
                </For>
              </SettingsCard>
            </SettingsSection>

            <SettingsSection title="Default model">
              <SettingsCard>
                <SettingsRow
                  stackOnNarrow
                  label="New chats start on"
                  description="Employees can switch to any other model they can use."
                >
                  <SettingsSelect
                    label="Default model"
                    class="w-full @[460px]:w-auto @[460px]:min-w-64 @[460px]:max-w-[22rem]"
                    options={WORKSPACE_AI_MODELS.filter((model) =>
                      current().allowed.includes(model.id)
                    ).map((model) => ({ id: model.id, name: model.label }))}
                    value={current().default}
                    placeholder="Enable a model first"
                    disabled={current().allowed.length === 0 || save.isPending}
                    onChange={(id) => edit(setDefaultModel(current(), id))}
                  />
                </SettingsRow>
              </SettingsCard>
            </SettingsSection>

            <div class="flex flex-wrap items-center justify-end gap-3">
              <p
                role="status"
                class={cn(
                  'min-w-0 text-sm',
                  feedback()?.failed ? 'text-failure-ink' : 'text-ink-muted'
                )}
              >
                {feedback()?.text}
              </p>
              <Button
                variant="primary"
                loading={save.isPending}
                disabled={!canSave()}
                onClick={submit}
              >
                Save
              </Button>
            </div>
          </>
        )}
      </Show>
    </SettingsPage>
  );
}
