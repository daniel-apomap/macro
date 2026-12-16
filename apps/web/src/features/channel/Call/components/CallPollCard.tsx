import { PollBars } from '@app/features/block-form/components/poll/poll-bars';
import type { PollBar } from '@app/features/block-form/core/tally';
import { t } from '@app/lib/i18n';
import { getDisplayName, tryMacroId } from '@core/user';
import { Badge, Button } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import type { CallPoll, CallPollVoter } from '../queries/polls';

/**
 * One call poll: its answers as vote buttons and, for those who run the
 * call's polls, the tallies and who chose what unless it is anonymous.
 * Without `onVote` it shows results only, as on the saved call.
 */
export function CallPollCard(props: {
  poll: CallPoll;
  onVote?: (choices: number[]) => void;
  /** Ends voting; offered to those who run the call's polls. */
  onEnd?: () => void;
  pending?: boolean;
}) {
  const [showVoters, setShowVoters] = createSignal(false);
  const results = () => props.poll.results;

  const bars = (): PollBar[] =>
    props.poll.options.map((label, index) => {
      const count = results()?.votes[index] ?? 0;
      const voters = results()?.voterCount ?? 0;
      return {
        optionId: String(index),
        label,
        count,
        percent: voters > 0 ? Math.round((count / voters) * 100) : 0,
        mine: props.poll.myChoices.includes(index),
      };
    });

  // One answer: choosing another replaces it. Several: each press adds or
  // removes that answer, but a ballot keeps at least one.
  const vote = (optionId: string) => {
    const choice = Number(optionId);
    const mine = props.poll.myChoices;
    if (!props.poll.multipleChoice) {
      if (!mine.includes(choice)) props.onVote?.([choice]);
      return;
    }
    const next = mine.includes(choice)
      ? mine.filter((item) => item !== choice)
      : [...mine, choice].sort((a, b) => a - b);
    if (next.length > 0) props.onVote?.(next);
  };

  const summary = () => {
    const voted = t('workspaceComms.pollVoted', {
      count: results()?.voterCount ?? 0,
    });
    return props.poll.anonymous
      ? `${voted} · ${t('workspaceComms.pollAnonymous')}`
      : voted;
  };
  const hiddenNote = () => {
    if (!props.poll.open) return t('workspaceComms.pollClosedNote');
    return props.poll.anonymous
      ? t('workspaceComms.pollAnonymousNote')
      : t('workspaceComms.pollNamedNote');
  };
  const votersDoor = () => {
    const current = results();
    if (!current || props.poll.anonymous || current.voterCount === 0)
      return undefined;
    return {
      label: showVoters()
        ? t('workspaceComms.pollHideVoters')
        : t('workspaceComms.pollShowVoters'),
      expanded: showVoters(),
      onOpen: () => setShowVoters((shown) => !shown),
    };
  };

  return (
    <article
      class="flex flex-col gap-3 rounded-xl border border-edge-muted bg-page p-3"
      aria-label={props.poll.question}
    >
      <header class="flex items-start gap-2">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <p class="text-sm font-medium text-ink wrap-anywhere">
            {props.poll.question}
          </p>
          <p class="text-xs text-ink-muted">
            {props.poll.multipleChoice
              ? t('workspaceComms.pollMultipleAnswers')
              : t('workspaceComms.pollOneAnswer')}
          </p>
        </div>
        <Badge variant={props.poll.open ? 'success' : 'secondary'} size="xs">
          {props.poll.open
            ? t('workspaceComms.pollOpen')
            : t('workspaceComms.pollEnded')}
        </Badge>
      </header>
      <PollBars
        question={props.poll.question}
        showQuestion={false}
        bars={bars()}
        showResults={!!results()}
        multi={props.poll.multipleChoice}
        disabled={!props.poll.open || !props.onVote}
        pending={props.pending}
        summary={summary()}
        hiddenNote={hiddenNote()}
        onVote={vote}
        results={votersDoor()}
      />
      <Show when={showVoters() && results()}>
        {(current) => (
          <section
            aria-label={t('workspaceComms.pollVoters')}
            class="flex flex-col gap-3 rounded-lg border border-edge-muted bg-panel px-3 py-2.5"
          >
            <For each={props.poll.options}>
              {(label, index) => {
                const names = () =>
                  current()
                    .voters.filter((ballot) => ballot.choices.includes(index()))
                    .map((ballot) => voterName(ballot.voter));
                return (
                  <div class="flex flex-col gap-1.5">
                    <div class="flex items-baseline justify-between gap-2 text-xs">
                      <span class="min-w-0 font-medium text-ink wrap-anywhere">
                        {label}
                      </span>
                      <span class="shrink-0 text-ink-muted tabular-nums">
                        {current().votes[index()] ?? 0}
                      </span>
                    </div>
                    <Show
                      when={names().length > 0}
                      fallback={
                        <p class="text-xs text-ink-muted">
                          {t('workspaceComms.pollNoVotes')}
                        </p>
                      }
                    >
                      <ul class="flex flex-col gap-1 text-xs text-ink">
                        <For each={names()}>
                          {(name) => <li class="truncate">{name}</li>}
                        </For>
                      </ul>
                    </Show>
                  </div>
                );
              }}
            </For>
          </section>
        )}
      </Show>
      <Show when={props.poll.open && props.onEnd}>
        {(end) => (
          <Button
            variant="secondary"
            size="sm"
            class="self-end"
            disabled={props.pending}
            onClick={() => end()()}
          >
            {t('workspaceComms.endPoll')}
          </Button>
        )}
      </Show>
    </article>
  );
}

function voterName(voter: CallPollVoter) {
  if (voter.kind === 'guest')
    return t('workspaceComms.pollGuestVoter', { name: voter.name });
  const id = tryMacroId(voter.userId);
  return id ? getDisplayName(id) : voter.userId;
}
