import {
  callPollResultsKey,
  readCallPollResults,
} from '@channel/Call/queries/polls';
import { useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';

/** Refreshes results while the call still runs and people still vote. */
const LIVE_RESULTS_REFRESH_MS = 10_000;

/** A saved call's poll results; empty for anyone who does not run its polls. */
export function useCallPollResults(
  callId: Accessor<string>,
  live: Accessor<boolean>
) {
  return useQuery(() => ({
    queryKey: callPollResultsKey(callId()),
    queryFn: ({ signal }) => readCallPollResults(callId(), signal),
    refetchInterval: live() ? LIVE_RESULTS_REFRESH_MS : false,
    retry: false,
  }));
}
