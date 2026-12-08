import {
  formatLocale,
  interfaceLanguage,
  type TranslationKey,
  t,
} from '@app/lib/i18n';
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
  setDefaultEffort,
  setDefaultModel,
  setModelAllowed,
  setRoutineEffort,
  UNSET_EFFORT,
} from './core/model-choice';
import {
  useSaveWorkspaceAiModelsMutation,
  useWorkspaceAiModelsQuery,
} from './queries/workspace-ai-models';

const modelDescriptions: Partial<Record<string, TranslationKey>> = {
  'mistral/mistral-large-4-0': 'workspaceAdmin.mistralLargeDescription',
  'mistral/deepseek-v4-1-flash-1017': 'workspaceAdmin.deepSeekFlashDescription',
  'mistral/zai-glm-5-3-flash': 'workspaceAdmin.glmFlashDescription',
};

function modelDescription(model: WorkspaceAiModel): string {
  const key = modelDescriptions[model.id];
  return key ? t(key) : model.description;
}

const effortNames: Partial<Record<string, TranslationKey>> = {
  none: 'workspaceAdmin.modelEffortNone',
  low: 'workspaceAdmin.modelEffortLow',
  medium: 'workspaceAdmin.modelEffortMedium',
  high: 'workspaceAdmin.modelEffortHigh',
  xhigh: 'workspaceAdmin.modelEffortXHigh',
  max: 'workspaceAdmin.modelEffortMax',
};

// What leaving the effort unset means (`unset`) first, then the efforts the
// model takes.
function effortOptions(model: WorkspaceAiModel, unset: string) {
  const efforts = model.efforts.map((effort) => {
    const key = effortNames[effort];
    return { id: effort, name: key ? t(key) : effort };
  });
  return [{ id: UNSET_EFFORT, name: unset }, ...efforts];
}

function modelFacts(model: WorkspaceAiModel): string {
  const size = new Intl.NumberFormat(formatLocale(), {
    notation: 'compact',
  }).format(model.contextWindow);
  return model.supportsImages
    ? t('workspaceAdmin.modelImageContext', { size })
    : t('workspaceAdmin.modelTokenContext', { size });
}

function saveErrorMessage(error: unknown): string {
  if (thrownResultErrorHasCode(error, 'FORBIDDEN'))
    return t('workspaceAdmin.modelsSaveForbidden');

  const reason =
    error instanceof ThrownResultError
      ? error.errors.find((failure) => failure.code === SERVER_MESSAGE)?.message
      : undefined;
  switch (reason) {
    case 'Expected at least one allowed model':
      return t('workspaceAdmin.modelsSaveMissingAllowed');
    case 'Unknown AI model':
      return t('workspaceAdmin.modelsSaveUnknownModel');
    case 'Duplicate AI model':
      return t('workspaceAdmin.modelsSaveDuplicateModel');
    case 'The default must be an allowed model':
      return t('workspaceAdmin.modelsSaveInvalidDefault');
    case 'A default effort must be for an allowed model':
      return t('workspaceAdmin.modelsSaveEffortModel');
    case 'Unsupported reasoning effort':
      return t('workspaceAdmin.modelsSaveInvalidEffort');
    case 'Workspace settings unavailable':
      return t('workspaceAdmin.modelsSaveSettingsUnavailable');
    case 'Session unavailable':
      return t('workspaceAdmin.modelsSaveSessionUnavailable');
    case 'No workspace session':
      return t('workspaceAdmin.modelsSaveNoSession');
    default:
      // Do not surface unknown English server messages on the German page.
      if (reason && interfaceLanguage() !== 'de') return reason;
      return t('workspaceAdmin.modelsSaveFailed');
  }
}

type SaveOutcome = { kind: 'saved' } | { kind: 'failed'; error: unknown };
type Feedback = { text: string; failed?: boolean };

/**
 * Settings → AI models in a self-hosted workspace: team owners and admins
 * choose which catalog models employees may use with the AI agent, which one
 * new chats start with, and the reasoning effort each model runs at, for the
 * Macro agent and chats and for routines, until someone picks one in the
 * chat. The agent service applies a saved change within a minute.
 */
export function WorkspaceAiModels() {
  const query = useWorkspaceAiModelsQuery();
  const save = useSaveWorkspaceAiModelsMutation();
  // Unsaved edits; without any the page shows what is stored.
  const [draft, setDraft] = createSignal<ModelChoice>();
  const [outcome, setOutcome] = createSignal<SaveOutcome>();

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

  // Allowed models that take a reasoning effort, in catalog order.
  const effortModels = () =>
    WORKSPACE_AI_MODELS.filter(
      (model) =>
        model.efforts.length > 0 && choice()?.allowed.includes(model.id)
    );

  const canSave = () => {
    const current = choice();
    const saved = stored();
    if (!current || !saved || save.isPending) return false;
    return (
      savableChoice(current) !== undefined && isChoiceChanged(current, saved)
    );
  };

  const feedback = (): Feedback | undefined => {
    if (save.isPending) return { text: t('workspaceAdmin.modelsSaving') };
    const result = outcome();
    if (result?.kind === 'failed') {
      return { text: saveErrorMessage(result.error), failed: true };
    }
    if (result?.kind === 'saved')
      return { text: t('workspaceAdmin.modelsSaved') };
    const current = choice();
    if (current && !savableChoice(current))
      return { text: t('workspaceAdmin.modelsSaveNeedsModel') };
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
        setOutcome({ kind: 'saved' });
      },
      onError: (error) => setOutcome({ kind: 'failed', error }),
    });
  };

  return (
    <SettingsPage
      title={t('settingsNav.tabAiModels')}
      description={t('workspaceAdmin.modelsDescription')}
    >
      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label={t('workspaceAdmin.modelsLoading')} muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !stored()}>
        <SettingsCard>
          <SettingsRow
            label={t('workspaceAdmin.modelsLoadFailed')}
            description={t('workspaceAdmin.modelsLoadFailedDescription')}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                fireAndForget(query.refetch(), 'workspace-ai-models')
              }
            >
              {t('common.retry')}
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
                  label={t('workspaceAdmin.modelsNoPolicy')}
                  description={t('workspaceAdmin.modelsNoPolicyDescription')}
                />
              </SettingsCard>
            </Show>

            <SettingsSection target="models" title={t('agentControls.models')}>
              <SettingsCard>
                <For each={WORKSPACE_AI_MODELS}>
                  {(model) => (
                    <SettingsRow
                      stackOnNarrow
                      label={model.label}
                      description={
                        <>
                          {modelDescription(model)}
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
                          <span aria-hidden="true">
                            {t('workspaceAdmin.modelAllowed')}
                          </span>
                          <span class="sr-only">
                            {t('workspaceAdmin.modelAllowedLabel', {
                              model: model.label,
                            })}
                          </span>
                        </Checkbox.Label>
                      </Checkbox>
                    </SettingsRow>
                  )}
                </For>
              </SettingsCard>
            </SettingsSection>

            <SettingsSection
              target="default-model"
              title={t('workspaceAdmin.modelDefault')}
            >
              <SettingsCard>
                <SettingsRow
                  stackOnNarrow
                  target="new-chats-start-on"
                  label={t('workspaceAdmin.modelDefaultLabel')}
                  description={t('workspaceAdmin.modelDefaultDescription')}
                >
                  <SettingsSelect
                    label={t('workspaceAdmin.modelDefault')}
                    class="w-full @[460px]:w-auto @[460px]:min-w-64 @[460px]:max-w-[22rem]"
                    options={WORKSPACE_AI_MODELS.filter((model) =>
                      current().allowed.includes(model.id)
                    ).map((model) => ({ id: model.id, name: model.label }))}
                    value={current().default}
                    placeholder={t('workspaceAdmin.modelDefaultPlaceholder')}
                    disabled={current().allowed.length === 0 || save.isPending}
                    onChange={(id) => edit(setDefaultModel(current(), id))}
                  />
                </SettingsRow>
              </SettingsCard>
            </SettingsSection>

            <Show when={effortModels().length > 0}>
              <SettingsSection
                target="default-effort"
                title={t('workspaceAdmin.modelEffortDefault')}
                description={t('workspaceAdmin.modelEffortDefaultDescription')}
              >
                <SettingsCard>
                  <For each={effortModels()}>
                    {(model) => (
                      <SettingsRow stackOnNarrow label={model.label}>
                        {/* Two columns side by side, stacked when narrow. */}
                        <div class="grid w-full grid-cols-1 gap-3 @[460px]:w-auto @[460px]:grid-cols-[repeat(2,minmax(0,12rem))]">
                          <div class="flex min-w-0 flex-col gap-1.5">
                            <span class="text-xs font-medium text-ink-muted">
                              {t('workspaceAdmin.modelEffortChatsColumn')}
                            </span>
                            <SettingsSelect
                              label={t(
                                'workspaceAdmin.modelEffortDefaultLabel',
                                { model: model.label }
                              )}
                              options={effortOptions(
                                model,
                                t('workspaceAdmin.modelEffortProvider')
                              )}
                              value={
                                current().defaultEfforts[model.id] ??
                                UNSET_EFFORT
                              }
                              disabled={save.isPending}
                              onChange={(effort) =>
                                edit(
                                  setDefaultEffort(current(), model.id, effort)
                                )
                              }
                            />
                          </div>
                          <div class="flex min-w-0 flex-col gap-1.5">
                            <span class="text-xs font-medium text-ink-muted">
                              {t('workspaceAdmin.modelEffortRoutinesColumn')}
                            </span>
                            <SettingsSelect
                              label={t(
                                'workspaceAdmin.modelEffortRoutineLabel',
                                { model: model.label }
                              )}
                              options={effortOptions(
                                model,
                                t('workspaceAdmin.modelEffortSameAsChats')
                              )}
                              value={
                                current().routineEfforts[model.id] ??
                                UNSET_EFFORT
                              }
                              disabled={save.isPending}
                              onChange={(effort) =>
                                edit(
                                  setRoutineEffort(current(), model.id, effort)
                                )
                              }
                            />
                          </div>
                        </div>
                      </SettingsRow>
                    )}
                  </For>
                </SettingsCard>
              </SettingsSection>
            </Show>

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
                {t('workspaceAdmin.modelsSave')}
              </Button>
            </div>
          </>
        )}
      </Show>
    </SettingsPage>
  );
}
