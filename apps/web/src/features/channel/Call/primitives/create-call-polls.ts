import { fireAndForget } from '@core/util/fireAndForget';
import { queryClient } from '@queries/client';
import { useQuery } from '@tanstack/solid-query';
import type { RemoteParticipant, Room } from 'livekit-client';
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from 'solid-js';
import { LK_ROOM_EVENT } from '../livekit-loader';
import {
  CALL_POLL_TOPIC,
  type CallPolls,
  type CallPollsAccess,
  callPollsKey,
  closeCallPoll,
  createCallPoll,
  decodeCallPollChange,
  type NewCallPoll,
  readCallPolls,
  voteInCallPoll,
} from '../queries/polls';

/** Each ballot announces itself; results refresh at most this often. */
const RESULTS_REFRESH_MS = 750;
/** Catches up after a missed announcement, such as during a reconnect. */
const CATCH_UP_MS = 30_000;

type PollTarget = { callId: string; access: CallPollsAccess };

const sameTarget = (a: PollTarget | undefined, b: PollTarget | undefined) =>
  a?.callId === b?.callId &&
  a?.access.kind === b?.access.kind &&
  (a?.access.kind !== 'guest' ||
    b?.access.kind !== 'guest' ||
    a.access.token === b.access.token);

/**
 * The connected call's polls. The server announces each change to the room
 * as a bare notice; this reads the polls again through the viewer's own
 * access, right away for a new or closed poll, and in batches for ballots,
 * which only those who see results need.
 */
export function createCallPolls(options: {
  callId: Accessor<string | null | undefined>;
  room: Accessor<Room | null | undefined>;
  /** Unset until a guest's call credential is ready. */
  access: Accessor<CallPollsAccess | undefined>;
  /** A poll the viewer has not answered is open. */
  onUnansweredPoll: () => void;
}) {
  const target = createMemo<PollTarget | undefined>(
    () => {
      const callId = options.callId();
      const access = options.access();
      if (!callId || !access || !options.room()) return undefined;
      return { callId, access };
    },
    undefined,
    { equals: sameTarget }
  );

  const query = useQuery(() => {
    const current = target();
    return {
      queryKey: current
        ? callPollsKey(current.callId, current.access.kind)
        : (['call-polls', 'none'] as const),
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!current) throw new Error('No call selected');
        return readCallPolls(current.callId, current.access, signal);
      },
      enabled: !!current,
      refetchInterval: CATCH_UP_MS,
      retry: false,
      gcTime: 0,
    };
  });

  const refresh = () => {
    const current = target();
    if (!current) return;
    // Keep a read already under way; repeated notices join it.
    fireAndForget(
      queryClient.invalidateQueries(
        { queryKey: callPollsKey(current.callId, current.access.kind) },
        { cancelRefetch: false }
      ),
      'call-polls'
    );
  };

  createEffect(
    on(options.room, (room) => {
      if (!room) return;
      let resultsTimer: ReturnType<typeof setTimeout> | undefined;
      const receive = (
        payload: Uint8Array,
        participant?: RemoteParticipant,
        _kind?: unknown,
        topic?: string
      ) => {
        // Only the server announces poll changes; a participant's copy of
        // the topic is ignored.
        if (topic !== CALL_POLL_TOPIC || participant) return;
        if (options.room() !== room) return;
        const notice = decodeCallPollChange(payload);
        if (!notice) return;
        if (notice.change === 'polls') {
          refresh();
          return;
        }
        if (!query.data?.canManage || resultsTimer) return;
        resultsTimer = setTimeout(() => {
          resultsTimer = undefined;
          refresh();
        }, RESULTS_REFRESH_MS);
      };
      room.on(LK_ROOM_EVENT.DataReceived, receive);
      onCleanup(() => {
        room.off(LK_ROOM_EVENT.DataReceived, receive);
        clearTimeout(resultsTimer);
      });
    })
  );

  // Ask for attention once per poll: when it opens, or when the viewer
  // joins while it is open and they have not answered. Those who run the
  // polls asked them.
  const announced = new Set<string>();
  createEffect(
    on(
      () => target()?.callId,
      () => announced.clear()
    )
  );
  createEffect(
    on(
      () => query.data,
      (data) => {
        if (!data || data.canManage) return;
        let unanswered = false;
        for (const poll of data.polls) {
          if (announced.has(poll.id)) continue;
          announced.add(poll.id);
          if (poll.open && poll.myChoices.length === 0) unanswered = true;
        }
        if (unanswered) options.onUnansweredPoll();
      }
    )
  );

  const [pending, setPending] = createSignal<ReadonlySet<string>>(new Set());
  const run = async (
    id: string,
    work: (current: PollTarget) => Promise<CallPolls>
  ) => {
    const current = target();
    if (!current || pending().has(id)) return false;
    setPending((ids) => new Set(ids).add(id));
    try {
      const polls = await work(current);
      // A reply for a call the viewer has since left must not replace the
      // next call's polls.
      if (sameTarget(target(), current)) {
        queryClient.setQueryData(
          callPollsKey(current.callId, current.access.kind),
          polls
        );
      }
      return true;
    } catch {
      // A refused ballot usually means the poll closed meanwhile.
      refresh();
      return false;
    } finally {
      setPending((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      });
    }
  };

  return {
    available: () => !!target(),
    polls: () => query.data?.polls ?? [],
    canManage: () => query.data?.canManage ?? false,
    loading: () => !!target() && query.isPending,
    failed: () => query.isError,
    /** Open polls the viewer has not answered; none for those who run them. */
    unanswered: () => {
      const data = query.data;
      if (!data || data.canManage) return 0;
      return data.polls.filter((poll) => poll.open && !poll.myChoices.length)
        .length;
    },
    pending,
    vote: (pollId: string, choices: number[]) =>
      run(pollId, (current) =>
        voteInCallPoll(current.callId, pollId, current.access, choices)
      ),
    close: (pollId: string) =>
      run(pollId, (current) => closeCallPoll(current.callId, pollId)),
    create: (poll: NewCallPoll) =>
      run(poll.id, (current) => createCallPoll(current.callId, poll)),
  };
}
