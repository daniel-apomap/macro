import { type TranslationKey, t } from '@app/lib/i18n';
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
  unavailable: 'workspaceComms.captureUnavailable',
  off: 'workspaceComms.captureOff',
  starting: 'workspaceComms.captureStarting',
  active: 'workspaceComms.captureActive',
  finished: 'workspaceComms.captureFinished',
  unknown: 'workspaceComms.captureUnknown',
} satisfies Record<CaptureState, TranslationKey>;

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
      return t('workspaceComms.startRecordingAndTranscription');
    return capture?.recording === 'off'
      ? t('workspaceComms.startRecording')
      : t('workspaceComms.startTranscription');
  };

  return (
    <aside class="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink">
      <div class="min-w-0">
        <div role="status" aria-live="polite">
          <Show
            when={displayed()}
            fallback={
              <span>{t('workspaceComms.captureStatusUnconfirmed')}</span>
            }
          >
            {(capture) => (
              <span>
                {t('workspaceComms.captureStatus', {
                  recording: t(statusLabel[capture().recording]),
                  transcription: t(statusLabel[capture().transcription]),
                })}
              </span>
            )}
          </Show>
          <Show when={status.isError && displayed()}>
            <span> {t('workspaceComms.captureStatusRefreshError')}</span>
          </Show>
        </div>
        <p id={detailsId} class="text-xs text-ink-muted">
          {t('workspaceComms.captureDisclosure')}
        </p>
        <Show when={start.isError && displayed()?.canStart}>
          <p role="alert" class="text-xs text-failure">
            {t('workspaceComms.captureStartUnconfirmed')}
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
          {start.isPending ? t('workspaceComms.requestingCapture') : label()}
        </Button>
      </Show>
    </aside>
  );
}
