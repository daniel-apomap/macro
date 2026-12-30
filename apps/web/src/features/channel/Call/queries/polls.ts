import { SERVER_HOSTS } from '@core/constant/servers';
import { fetchWithToken } from '@core/util/fetchWithToken';
import { throwOnErr } from '@core/util/result';
import { safeFetch } from '@core/util/safeFetch';
import { Telemetry } from '@macro-inc/observability';
import { z } from 'zod';

const voter = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), userId: z.string() }),
  z.object({ kind: z.literal('guest'), name: z.string() }),
]);
const poll = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.string()),
  multipleChoice: z.boolean(),
  anonymous: z.boolean(),
  open: z.boolean(),
  createdAt: z.string(),
  closedAt: z.string().nullable(),
  myChoices: z.array(z.number()),
  // Only those who run the call's polls receive tallies.
  results: z
    .object({
      voterCount: z.number(),
      votes: z.array(z.number()),
      voters: z.array(z.object({ voter, choices: z.array(z.number()) })),
    })
    .nullable(),
});
const polls = z.object({ canManage: z.boolean(), polls: z.array(poll) });

export type CallPoll = z.infer<typeof poll>;
export type CallPolls = z.infer<typeof polls>;
export type CallPollVoter = z.infer<typeof voter>;
/** A guest reads and votes with the call credential they joined with. */
export type CallPollsAccess =
  | { kind: 'member' }
  | { kind: 'guest'; token: string };
export type NewCallPoll = {
  id: string;
  question: string;
  options: string[];
  multipleChoice: boolean;
  anonymous: boolean;
};

const host = SERVER_HOSTS['document-storage-service'];
const memberPolls = (callId: string) =>
  `${host}/call/record/${encodeURIComponent(callId)}/polls`;
const guestPolls = (callId: string) =>
  `${host}/call/guest/${encodeURIComponent(callId)}/polls`;

export const callPollsKey = (callId: string, access: CallPollsAccess['kind']) =>
  ['call-polls', callId, access] as const;
export const callPollResultsKey = (callId: string) =>
  ['call-poll-results', callId] as const;

export async function readCallPolls(
  callId: string,
  access: CallPollsAccess,
  signal: AbortSignal
) {
  if (access.kind === 'member') {
    return polls.parse(
      await throwOnErr(() => fetchWithToken(memberPolls(callId), { signal }))
    );
  }
  return polls.parse(
    await throwOnErr(() =>
      safeFetch(guestPolls(callId), {
        signal,
        credentials: 'omit',
        headers: { Authorization: `Bearer ${access.token}` },
      })
    )
  );
}

export function voteInCallPoll(
  callId: string,
  pollId: string,
  access: CallPollsAccess,
  choices: number[]
) {
  return Telemetry.span('call.poll.vote', async (span) => {
    span.setAttr('call.id', callId);
    const body = JSON.stringify({ choices });
    const path = `/${encodeURIComponent(pollId)}/vote`;
    if (access.kind === 'member') {
      return polls.parse(
        await throwOnErr(() =>
          fetchWithToken(memberPolls(callId) + path, { method: 'POST', body })
        )
      );
    }
    return polls.parse(
      await throwOnErr(() =>
        safeFetch(guestPolls(callId) + path, {
          method: 'POST',
          credentials: 'omit',
          headers: { Authorization: `Bearer ${access.token}` },
          body,
        })
      )
    );
  });
}

export function createCallPoll(callId: string, input: NewCallPoll) {
  return Telemetry.span('call.poll.create', async (span) => {
    span.setAttr('call.id', callId);
    return polls.parse(
      await throwOnErr(() =>
        fetchWithToken(memberPolls(callId), {
          method: 'POST',
          body: JSON.stringify(input),
        })
      )
    );
  });
}

export function closeCallPoll(callId: string, pollId: string) {
  return Telemetry.span('call.poll.close', async (span) => {
    span.setAttr('call.id', callId);
    return polls.parse(
      await throwOnErr(() =>
        fetchWithToken(
          `${memberPolls(callId)}/${encodeURIComponent(pollId)}/close`,
          { method: 'POST' }
        )
      )
    );
  });
}

/** A saved call's poll results; empty for anyone who does not run its polls. */
export async function readCallPollResults(callId: string, signal: AbortSignal) {
  return polls.parse(
    await throwOnErr(() =>
      fetchWithToken(`${memberPolls(callId)}/results`, { signal })
    )
  );
}

/** Data topic the server announces poll changes on. */
export const CALL_POLL_TOPIC = 'macro.call.poll.v1';

type CallPollChange = { change: 'polls' } | { change: 'votes'; pollId: string };

const change = z.discriminatedUnion('change', [
  z.object({ version: z.literal(1), change: z.literal('polls') }),
  z.object({
    version: z.literal(1),
    change: z.literal('votes'),
    pollId: z.string(),
  }),
]);

/** The server's change notice; it names a poll at most, never its content. */
export function decodeCallPollChange(
  payload: Uint8Array
): CallPollChange | undefined {
  if (payload.byteLength > 256) return undefined;
  try {
    const parsed = change.safeParse(
      JSON.parse(new TextDecoder().decode(payload))
    );
    if (!parsed.success) return undefined;
    return parsed.data.change === 'votes'
      ? { change: 'votes', pollId: parsed.data.pollId }
      : { change: 'polls' };
  } catch {
    return undefined;
  }
}
