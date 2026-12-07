import { t } from '@app/lib/i18n';
import { joinChannelCall } from '@channel/Call/join-channel-call';
import { NewMeetingButton } from '@channel/Call/NewMeetingButton';
import { RecipientSelector } from '@core/component/RecipientSelector';
import { toast } from '@core/component/Toast/Toast';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import type { WithCustomUserInput } from '@core/user';
import { getDestinationFromOptions } from '@core/util/destination';
import PhoneCallIcon from '@icon/system/regular/phone-call.svg';
import XIcon from '@icon/system/regular/x.svg';
import {
  useGetOrCreateDirectMessageMutation,
  useGetOrCreatePrivateChannelMutation,
} from '@queries/channel/get-or-create-dm';
import { useCombinedRecipientSource } from '@queries/contacts/recipient-source';
import { useWorkspaceEmployeeOptions } from '@queries/contacts/workspace-employees';
import { useNavigate } from '@solidjs/router';
import { Button, Dialog, Surface } from '@ui';
import { createSignal } from 'solid-js';

export function NewCallButton(props: { presentation?: 'sidebar' | 'toolbar' }) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = createSignal(false);
  const employeeOptions = useWorkspaceEmployeeOptions(isOpen);
  const [selectedOptions, setSelectedOptions] = createSignal<
    WithCustomUserInput<'user' | 'contact' | 'channel'>[]
  >([]);
  const [triedToSubmit, setTriedToSubmit] = createSignal(false);
  const [isSubmitting, setIsSubmitting] = createSignal(false);
  const getOrCreateDmMutation = useGetOrCreateDirectMessageMutation();
  const getOrCreatePrivateChannelMutation =
    useGetOrCreatePrivateChannelMutation();

  function reset() {
    setSelectedOptions([]);
    setTriedToSubmit(false);
    setIsSubmitting(false);
  }

  async function handleStartCall() {
    if (isSubmitting()) return;
    const options = selectedOptions();
    if (!options || options.length === 0) {
      setTriedToSubmit(true);
      return;
    }

    setIsSubmitting(true);

    try {
      const destination = getDestinationFromOptions(options);
      if (destination.type === 'users' && destination.users.length === 0) {
        setTriedToSubmit(true);
        return;
      }
      let channelId: string;

      if (destination.type === 'channel') {
        channelId = destination.id;
      } else {
        try {
          const result =
            destination.users.length === 1
              ? await getOrCreateDmMutation.mutateAsync({
                  recipient_id: destination.users[0],
                })
              : await getOrCreatePrivateChannelMutation.mutateAsync({
                  recipients: destination.users,
                });
          channelId = result.channel_id;
        } catch {
          toast.failure(t('calls.createCallChannelFailed'));
          return;
        }
      }

      await joinChannelCall(channelId, { kind: 'start' });
      setIsOpen(false);
      reset();
    } catch (err) {
      console.error('Failed to start call', err);
      toast.failure(t('calls.startCallFailed'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <NewMeetingButton
        presentation={
          isTouchDevice() ? undefined : (props.presentation ?? 'toolbar')
        }
        onChannelCall={() => setIsOpen(true)}
        onInstantCall={() => navigate('/meet/new')}
      />
      <Dialog
        open={isOpen()}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open) reset();
        }}
        class="w-lg"
      >
        <Surface depth={2} class="rounded-xl">
          <div class="*:max-h-[75vh]">
            <div class="flex flex-col text-ink">
              <div class="shrink-0 flex flex-row items-center px-2 gap-1 border-b border-b-edge-muted h-10">
                <Dialog.CloseButton as={Button} variant="ghost" size="icon-sm">
                  <XIcon class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
                </Dialog.CloseButton>
                <Dialog.Title as="span" class="text-sm font-medium p-0 m-0">
                  {t('calls.newCall')}
                </Dialog.Title>
              </div>
              <div class="flex flex-col p-4 gap-4">
                <RecipientSelector<'user' | 'contact' | 'channel'>
                  createSource={useCombinedRecipientSource}
                  options={employeeOptions}
                  selectedOptions={selectedOptions()}
                  setSelectedOptions={setSelectedOptions}
                  placeholder={t('calls.recipients')}
                  triedToSubmit={triedToSubmit}
                  focusOnMount
                  triggerMode="input"
                />
                <div class="flex justify-end">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isSubmitting()}
                    onClick={handleStartCall}
                  >
                    <PhoneCallIcon class="size-3.5" />
                    {isSubmitting()
                      ? t('calls.startingCall')
                      : t('channelComposer.startCall')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </Surface>
      </Dialog>
    </>
  );
}
