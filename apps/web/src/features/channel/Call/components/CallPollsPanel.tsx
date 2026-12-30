import { duplicatePollOptions } from '@app/features/block-form/core/poll-options';
import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import Plus from '@icon/system/regular/plus.svg';
import X from '@icon/system/regular/x.svg';
import { Key } from '@solid-primitives/keyed';
import { Button, Input, TextField, ToggleSwitch } from '@ui';
import { createSignal, createUniqueId, Index, Show } from 'solid-js';
import type { CallPoll, NewCallPoll } from '../queries/polls';
import { CallPollCard } from './CallPollCard';

const MAX_OPTIONS = 10;

/**
 * The call panel's Polls tab: open polls first, newest first within each
 * group. Those who run the call's polls also ask and end them here.
 */
export function CallPollsPanel(props: {
  polls: readonly CallPoll[];
  canManage: boolean;
  loading: boolean;
  failed: boolean;
  pending: ReadonlySet<string>;
  onVote: (pollId: string, choices: number[]) => void;
  onEnd: (pollId: string) => void;
  /** Resolves true once the poll is open. */
  onCreate: (poll: NewCallPoll) => Promise<boolean>;
}) {
  const [composing, setComposing] = createSignal(false);
  const ordered = () =>
    [...props.polls].sort((a, b) => Number(b.open) - Number(a.open));
  const empty = () =>
    !props.loading && !props.failed && props.polls.length === 0;

  return (
    <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pb-3">
      <Show when={props.canManage}>
        <Show
          when={composing()}
          fallback={
            <Button
              variant="secondary"
              size="sm"
              class="self-start"
              onClick={() => setComposing(true)}
            >
              <Plus class="size-3.5" />
              {t('workspaceComms.newPoll')}
            </Button>
          }
        >
          <CallPollComposer
            onCancel={() => setComposing(false)}
            onCreate={async (poll) => {
              const created = await props.onCreate(poll);
              if (created) setComposing(false);
              return created;
            }}
          />
        </Show>
      </Show>
      <Show when={props.loading}>
        <p class="px-1 text-sm text-ink-muted">
          {t('workspaceComms.pollsLoading')}
        </p>
      </Show>
      <Show when={props.failed && props.polls.length === 0}>
        <p role="alert" class="px-1 text-sm text-ink-muted">
          {t('workspaceComms.pollsUnavailable')}
        </p>
      </Show>
      <Show when={empty() && !composing()}>
        <p class="px-1 text-sm text-ink-muted">
          {props.canManage
            ? t('workspaceComms.pollsEmptyManager')
            : t('workspaceComms.pollsEmpty')}
        </p>
      </Show>
      <Key each={ordered()} by="id">
        {(poll) => (
          <CallPollCard
            poll={poll()}
            pending={props.pending.has(poll().id)}
            onVote={(choices) => props.onVote(poll().id, choices)}
            onEnd={props.canManage ? () => props.onEnd(poll().id) : undefined}
          />
        )}
      </Key>
    </div>
  );
}

/**
 * A new poll: a question, two answers to start with and Add answer, and
 * whether voters may pick several answers or vote anonymously. The draft
 * keeps one id, so a retried start cannot open the poll twice.
 */
function CallPollComposer(props: {
  onCreate: (poll: NewCallPoll) => Promise<boolean>;
  onCancel: () => void;
}) {
  const id = crypto.randomUUID();
  const [question, setQuestion] = createSignal('');
  const [options, setOptions] = createSignal(['', '']);
  const [multipleChoice, setMultipleChoice] = createSignal(false);
  const [anonymous, setAnonymous] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const optionInputs: HTMLInputElement[] = [];
  const focusOption = (index: number) =>
    queueMicrotask(() => optionInputs[index]?.focus());
  const duplicateErrorId = createUniqueId();
  const duplicates = () => duplicatePollOptions(options());
  const filled = () => options().filter((option) => option.trim());
  const ready = () =>
    question().trim().length > 0 &&
    filled().length >= 2 &&
    duplicates().size === 0;

  const submit = async () => {
    if (!ready() || saving()) return;
    setSaving(true);
    try {
      await props.onCreate({
        id,
        question: question().trim(),
        options: filled().map((option) => option.trim()),
        multipleChoice: multipleChoice(),
        anonymous: anonymous(),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      class="flex flex-col gap-4 rounded-xl border border-edge-muted bg-page p-3"
      aria-label={t('workspaceComms.newPoll')}
      onSubmit={(event) => {
        event.preventDefault();
        fireAndForget(submit(), 'call-poll-create');
      }}
    >
      <fieldset disabled={saving()} class="flex flex-col gap-4">
        <TextField value={question()} onChange={setQuestion}>
          <TextField.Label>{t('workspaceComms.pollQuestion')}</TextField.Label>
          <TextField.TextArea
            autoResize
            rows={1}
            maxlength={300}
            placeholder={t('workspaceComms.pollQuestionPlaceholder')}
            class="bg-surface-2 text-sm"
          />
        </TextField>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-sm font-medium text-ink">
            {t('workspaceComms.pollAnswers')}
          </legend>
          <ul class="flex flex-col gap-2">
            <Index each={options()}>
              {(option, index) => (
                <li class="flex items-center gap-2">
                  <Input
                    ref={(element) => {
                      optionInputs[index] = element;
                    }}
                    aria-label={t('workspaceComms.pollAnswer', {
                      number: index + 1,
                    })}
                    placeholder={t('workspaceComms.pollAnswer', {
                      number: index + 1,
                    })}
                    value={option()}
                    aria-invalid={duplicates().has(index)}
                    aria-describedby={
                      duplicates().has(index) ? duplicateErrorId : undefined
                    }
                    maxlength={150}
                    class="flex-1 bg-surface-2 text-sm"
                    onInput={(event) => {
                      const value = event.currentTarget.value;
                      setOptions((current) =>
                        current.map((item, at) => (at === index ? value : item))
                      );
                    }}
                  />
                  <Show when={options().length > 2}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('workspaceComms.removePollAnswer', {
                        number: index + 1,
                      })}
                      tooltip={t('workspaceComms.removePollAnswer', {
                        number: index + 1,
                      })}
                      onClick={() => {
                        setOptions((current) =>
                          current.filter((_, at) => at !== index)
                        );
                        focusOption(Math.min(index, options().length - 1));
                      }}
                    >
                      <X class="size-3.5 shrink-0" />
                    </Button>
                  </Show>
                </li>
              )}
            </Index>
          </ul>
          <Show when={duplicates().size > 0}>
            <p
              id={duplicateErrorId}
              role="alert"
              class="text-xs text-failure-ink"
            >
              {t('workspaceComms.pollDuplicateAnswers')}
            </p>
          </Show>
          <Show when={options().length < MAX_OPTIONS}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="self-start"
              onClick={() => {
                setOptions((current) => [...current, '']);
                focusOption(options().length - 1);
              }}
            >
              <Plus class="size-3.5" />
              {t('workspaceComms.addPollAnswer')}
            </Button>
          </Show>
        </fieldset>
        <div class="flex flex-col gap-3">
          <ToggleSwitch
            checked={multipleChoice()}
            onChange={setMultipleChoice}
            label={t('workspaceComms.pollMultipleAnswers')}
            labelClass="text-sm text-ink"
          />
          <div class="flex flex-col gap-1">
            <ToggleSwitch
              checked={anonymous()}
              onChange={setAnonymous}
              label={t('workspaceComms.pollAnonymous')}
              labelClass="text-sm text-ink"
            />
            <p class="text-xs text-ink-muted">
              {t('workspaceComms.pollAnonymousHint')}
            </p>
          </div>
        </div>
      </fieldset>
      <div class="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving()}
          onClick={() => props.onCancel()}
        >
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!ready() || saving()}
        >
          {t('workspaceComms.startPoll')}
        </Button>
      </div>
    </form>
  );
}
