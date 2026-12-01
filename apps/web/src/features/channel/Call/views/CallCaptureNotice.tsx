import { useQueryAccount } from '@queries/auth/use-query-account';
import { queryClient } from '@queries/client';
import { useMutation, useQuery } from '@tanstack/solid-query';
import { Button } from '@ui';
import { createUniqueId, Show } from 'solid-js';
import {
  type CaptureState,
  type CaptureTarget,
  captureQueryOptions,
  startCallCapture,
} from '../queries/capture';

const statusLabel = {
  unavailable: 'Unavailable',
  off: 'Off',
  starting: 'Starting',
  active: 'Active',
  finished: 'Finished',
  unknown: 'Not confirmed; may be active',
} satisfies Record<CaptureState, string>;

/** Separate disclosure before joining and throughout a self-hosted call. */
export function CallCaptureNotice(props: {
  callId?: string | null;
  invitation?: { shareToken: string; member: boolean };
  startControls?: boolean;
}) {
  const account = useQueryAccount();
  const detailsId = createUniqueId();
  const key = () => [
    'private-call-capture',
    props.callId,
    props.invitation?.shareToken,
    props.invitation?.member,
    account()?.userId,
    account()?.session,
  ];
  const target = (): CaptureTarget | undefined => {
    const invitation = props.invitation;
    if (invitation)
      return !invitation.member || account() ? invitation : undefined;
    return props.callId && account() ? { callId: props.callId } : undefined;
  };
  const status = useQuery(() => captureQueryOptions(key(), target()));
  const displayed = () =>
    props.callId && status.data?.callId !== props.callId
      ? undefined
      : status.data;

  const start = useMutation(() => ({
    mutationFn: (command: {
      callId: string;
      key: ReturnType<typeof key>;
      recording: boolean;
      transcription: boolean;
    }) =>
      startCallCapture(command.callId, {
        recording: command.recording,
        transcription: command.transcription,
      }),
    retry: false,
    gcTime: 0,
    onSuccess: (result, command) => {
      queryClient.setQueryData(command.key, result);
    },
    onSettled: (_, __, command) =>
      queryClient.invalidateQueries({ queryKey: command.key }),
  }));
  const label = () => {
    const capture = displayed();
    if (capture?.recording === 'off' && capture.transcription === 'off')
      return 'Start recording and transcription';
    return capture?.recording === 'off'
      ? 'Start recording'
      : 'Start transcription';
  };

  return (
    <aside class="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink">
      <div class="min-w-0">
        <div role="status" aria-live="polite">
          <Show
            when={displayed()}
            fallback={<span>Capture status is not confirmed.</span>}
          >
            {(capture) => (
              <span>
                Recording: {statusLabel[capture().recording]}. Transcription:{' '}
                {statusLabel[capture().transcription]}.
              </span>
            )}
          </Show>
          <Show when={status.isError && displayed()}>
            <span> Could not refresh capture status.</span>
          </Show>
        </div>
        <p id={detailsId} class="text-xs text-ink-muted">
          The call initiator or a participating workspace owner or admin can
          start capture. Recording saves call media. Transcription sends audio
          to Mistral. Authorized members can access the results for 30 days.
        </p>
        <Show when={start.isError && displayed()?.canStart}>
          <p role="alert" class="text-xs text-failure">
            Capture did not return a confirmation. Check the status before
            trying again. The call can continue.
          </p>
        </Show>
      </div>
      <Show
        when={props.startControls && displayed()?.canStart && !status.isError}
      >
        <Button
          type="button"
          variant="ghost"
          class="min-h-11 shrink-0"
          aria-describedby={detailsId}
          disabled={start.isPending}
          onClick={() => {
            const callId = props.callId;
            const capture = displayed();
            if (!callId || !capture?.canStart || start.isPending) return;
            start.mutate({
              callId,
              key: key(),
              recording: capture.recording === 'off',
              transcription: capture.transcription === 'off',
            });
          }}
        >
          {start.isPending ? 'Requesting capture…' : label()}
        </Button>
      </Show>
    </aside>
  );
}
