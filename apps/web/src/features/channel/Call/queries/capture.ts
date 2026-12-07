import { SERVER_HOSTS } from '@core/constant/servers';
import { fetchWithToken } from '@core/util/fetchWithToken';
import { throwOnErr } from '@core/util/result';
import { safeFetch } from '@core/util/safeFetch';
import { Telemetry } from '@macro-inc/observability';
import { type QueryKey, queryOptions } from '@tanstack/solid-query';
import { z } from 'zod';

const state = z.enum([
  'unavailable',
  'off',
  'starting',
  'active',
  'finished',
  'unknown',
]);
const status = z.object({
  callId: z.string().nullable(),
  recording: state,
  transcription: state,
  canStart: z.boolean(),
  // Older servers had no stop; they never report one.
  canStop: z.boolean().default(false),
});

export type CaptureState = z.infer<typeof state>;
export type CaptureStatus = z.infer<typeof status>;
export type CaptureTarget =
  | { callId: string }
  | { shareToken: string; member: boolean };

const host = SERVER_HOSTS['document-storage-service'];

export async function readCaptureStatus(
  target: CaptureTarget,
  signal: AbortSignal
) {
  if ('callId' in target) {
    const url = `${host}/call/record/${encodeURIComponent(target.callId)}/capture`;
    return status.parse(
      await throwOnErr(() => fetchWithToken(url, { signal }))
    );
  }
  const token = encodeURIComponent(target.shareToken);
  if (target.member) {
    return status.parse(
      await throwOnErr(() =>
        fetchWithToken(`${host}/call/meetings/join/${token}/capture`, {
          signal,
        })
      )
    );
  }
  return status.parse(
    await throwOnErr(() =>
      safeFetch(`${host}/call/join/${token}/capture`, {
        signal,
        credentials: 'omit',
      })
    )
  );
}

export function captureQueryOptions(
  queryKey: QueryKey,
  target: CaptureTarget | undefined
) {
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => {
      if (!target) throw new Error('No call selected');
      return readCaptureStatus(target, signal);
    },
    enabled: Boolean(target),
    refetchInterval: 3_000,
    refetchIntervalInBackground: true,
    gcTime: 0,
    retry: false,
  });
}

export function startCallCapture(
  callId: string,
  selection: { recording: boolean; transcription: boolean }
) {
  return Telemetry.span('call.capture.start', async (span) => {
    span.setAttr('call.id', callId);
    return status.parse(
      await throwOnErr(() =>
        fetchWithToken(
          `${host}/call/record/${encodeURIComponent(callId)}/capture`,
          { method: 'POST', body: JSON.stringify(selection) }
        )
      )
    );
  });
}

export function stopCallCapture(callId: string) {
  return Telemetry.span('call.capture.stop', async (span) => {
    span.setAttr('call.id', callId);
    return status.parse(
      await throwOnErr(() =>
        fetchWithToken(
          `${host}/call/record/${encodeURIComponent(callId)}/capture/stop`,
          { method: 'POST' }
        )
      )
    );
  });
}
