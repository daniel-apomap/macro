import { t } from '@app/lib/i18n';
import { CallPollCard } from '@channel/Call/components/CallPollCard';
import ChartBar from '@phosphor/chart-bar-horizontal.svg';
import { Key } from '@solid-primitives/keyed';
import { Show } from 'solid-js';
import { useCallPollResults } from '../../queries/call-poll-results';

/** The call's polls and their results, for those who ran them. */
export function CallRecordingPolls(props: { callId: string; live: boolean }) {
  const results = useCallPollResults(
    () => props.callId,
    () => props.live
  );
  const polls = () => results.data?.polls ?? [];
  return (
    <Show when={polls().length > 0}>
      <section
        class="flex flex-col gap-3"
        aria-label={t('workspaceComms.polls')}
      >
        <h3 class="flex min-h-7 items-center gap-2 text-base font-semibold text-ink">
          <ChartBar class="size-4 shrink-0" />
          {t('workspaceComms.polls')}
          <span class="font-normal text-ink-muted">{polls().length}</span>
        </h3>
        <Key each={polls()} by="id">
          {(poll) => <CallPollCard poll={poll()} />}
        </Key>
      </section>
    </Show>
  );
}
