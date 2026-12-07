import { useAgentDmRecipients } from '@app/features/agent-dms/agent-dm-recipients';
import { t } from '@app/lib/i18n';
import { channelListName } from '@channel/group-chat-name';
import { buildPostMessageRequest, type InputSnapshot } from '@channel/Input';
import { DraftComposer } from '@channel/Input/DraftComposer';
import {
  createMessageRecipients,
  postToExistingChannel,
} from '@channel/message-recipients';
import { SplitHeaderLeft } from '@components/app/split-layout/components/SplitHeader';
import {
  SplitHeaderBadge,
  StaticSplitLabel,
} from '@components/app/split-layout/components/SplitLabel';
import { SplitToolbarLeft } from '@components/app/split-layout/components/SplitToolbar';
import { RecipientSelector } from '@core/component/RecipientSelector';
import { ENABLE_AGENT_DMS } from '@core/constant/featureFlags';
import { getDisplayName, tryMacroId } from '@core/user';
import { useSendMessageToPeople } from '@core/util/channels';
import { getDestinationFromOptions } from '@core/util/destination';
import { fireAndForget } from '@core/util/fireAndForget';
import InfoIcon from '@icon/system/regular/info.svg';
import { useCreateChannelMutation } from '@queries/channel/channels';
import { useGetOrCreateDirectMessageMutation } from '@queries/channel/get-or-create-dm';
import { useWorkspaceEmployeeOptions } from '@queries/contacts/workspace-employees';
import { createEffect, createMemo, createSignal, on } from 'solid-js';

export function ChannelCompose() {
  const [channelName, setChannelName] = createSignal<string>('');

  const agentOptions = ENABLE_AGENT_DMS ? useAgentDmRecipients() : () => [];
  const employeeOptions = useWorkspaceEmployeeOptions();
  const messageRecipients = createMessageRecipients();
  const selectedRecipients = messageRecipients.selected;
  const selectedChannel = messageRecipients.selectedChannel;

  const selectedRecipientCount = createMemo(() => selectedRecipients().length);

  createEffect(
    on(selectedRecipientCount, (current, prev) => {
      if (prev === 1 && current === 2) {
        setChannelName('');
      } else if (prev === 1 && current === 0) {
        setChannelName('');
      }
    })
  );

  const dmUserId = createMemo(() => {
    if (selectedRecipients().length === 1) {
      return selectedRecipients()[0].data.id;
    }
    return undefined;
  });

  const dmUserName = createMemo(() => {
    const recipient = selectedRecipients()[0];
    if (recipient?.kind === 'agent') return recipient.data.name;
    const id = dmUserId();
    return id ? getDisplayName(tryMacroId(id)) : undefined;
  });

  const [triedToSubmit, _setTriedToSubmit] = createSignal(false);

  const previewName = createMemo(() => {
    const recipients = selectedRecipients();
    const channel = selectedChannel();
    if (channel) {
      return channelListName({
        name: channel.data.name ?? '',
        channelType: channel.data.channel_type,
      });
    }
    if (recipients.length === 0) {
      return t('channelComposer.draftTitle');
    } else if (recipients.length === 1) {
      const dmName = dmUserName();
      return dmName
        ? t('channelComposer.directMessageWith', { name: dmName })
        : t('channelComposer.draftTitle');
    } else {
      const [first, second] = recipients.slice(0, 2).map((r) => {
        const label =
          r.kind === 'agent' || r.kind === 'channel'
            ? r.data.name
            : r.kind === 'user'
              ? getDisplayName(tryMacroId(r.data.id))
              : r.data.email;
        return label || t('channelComposer.unknownRecipient');
      });
      return t(
        recipients.length > 2
          ? 'channelComposer.groupWithOthers'
          : 'channelComposer.groupWithTwo',
        { first, second }
      );
    }
  });

  const { sendToUsers, sendToChannel } = useSendMessageToPeople();
  const createChannelMutation = useCreateChannelMutation();
  const createDm = useGetOrCreateDirectMessageMutation();

  async function handleSend(snapshot: InputSnapshot) {
    const recipients = selectedRecipients();

    if (recipients.length === 0) {
      throw new Error(t('channelComposer.selectRecipient'));
    }

    const destination = getDestinationFromOptions(recipients);
    const { content, mentions, attachments } = buildPostMessageRequest({
      snapshot,
    });

    if (destination.type === 'channel') {
      const sent = await postToExistingChannel(sendToChannel, {
        span: 'channels.compose_send_to_channel',
        referredFrom: 'launcher',
        channelId: destination.id,
        content,
        mentions,
        attachments,
      });
      // The message is in: a failed navigation must not keep the draft, or
      // sending it again would post it twice.
      fireAndForget(sent.navigateToChannel(), 'channel-compose');
      return;
    }

    const persona = recipients.find((recipient) => recipient.kind === 'agent');
    if (persona) {
      const dm = await createDm.mutateAsync({
        recipient_id: `bot|${persona.data.id}`,
      });
      const sent = await sendToChannel({
        channelId: dm.channel_id,
        content,
        mentions,
        attachments,
        navigate: {
          navigate: true,
          mergeHistory: true,
          referredFrom: 'launcher',
        },
      });
      if (!sent) throw new Error(t('channelComposer.sendFailed'));
      return;
    }
    if (
      destination.type === 'users' &&
      channelName() &&
      destination.users.length > 1
    ) {
      const { id } = await createChannelMutation.mutateAsync({
        channel_type: 'private',
        name: channelName() ?? null,
        participants: destination.users,
      });
      await sendToChannel({
        channelId: id,
        content,
        mentions,
        attachments,
        navigate: {
          navigate: true,
          mergeHistory: true,
          referredFrom: 'launcher',
        },
      });
    } else {
      await sendToUsers({
        users: destination.users,
        content,
        mentions,
        attachments,
        navigate: {
          navigate: true,
          mergeHistory: true,
          referredFrom: 'launcher',
        },
      });
    }
  }

  const placeholder = createMemo(() => {
    const name = channelName() || (selectedChannel() && previewName());
    return name
      ? t('channelComposer.sendMessageTo', { name })
      : t('channelComposer.sendMessage');
  });

  return (
    <>
      <SplitHeaderLeft>
        <StaticSplitLabel
          class="ph-no-capture"
          label={channelName() || previewName()}
          iconType="channel"
          badges={[
            <SplitHeaderBadge
              text={t('channelComposer.draftBadge')}
              tooltip={t('channelComposer.draftTitle')}
            />,
          ]}
        />
      </SplitHeaderLeft>
      <SplitToolbarLeft>
        <div class="h-full items-center flex" p-1></div>
      </SplitToolbarLeft>
      <div class="relative flex flex-col size-full panel">
        <div class="pt-2 touch:pt-[calc(var(--mobile-content-inset-top)+.5rem)] size-full grow overflow-y-auto @min-[40rem]:px-4">
          <div class="macro-message-width macro-message-padding mx-auto pb-1 h-full">
            <input
              type="text"
              value={channelName()}
              disabled={selectedRecipients().length < 2}
              placeholder={previewName()}
              class="text-xl font-medium mb-6 mt-12 touch:mt-0 bg-transparent border-none outline-none w-full resize-none appearance-none focus:ring-0"
              style="box-shadow: none;"
              onInput={(e) => {
                if (selectedRecipients().length >= 2) {
                  setChannelName(e.currentTarget.value);
                }
              }}
            />
            <RecipientSelector<'user' | 'contact' | 'agent' | 'channel'>
              options={() => [...employeeOptions(), ...agentOptions()]}
              createSource={messageRecipients.createSource}
              selectedOptions={selectedRecipients()}
              setSelectedOptions={messageRecipients.select}
              full={messageRecipients.isFull()}
              placeholder={
                ENABLE_AGENT_DMS
                  ? t('channelComposer.recipientsWithAgents')
                  : t('channelComposer.recipients')
              }
              triedToSubmit={triedToSubmit}
              focusOnMount
              hideMenuOnEscape
            />
            <div class="mt-6 p-3 flex flex-row items-center border border-edge-muted text-ink-placeholder rounded-md">
              <InfoIcon class="shrink-0 size-8 mr-4 fill-edge" />
              <p class="text-xs">{t('channelComposer.draftHint')}</p>
            </div>
          </div>
        </div>
        <DraftComposer placeholder={placeholder()} onSend={handleSend} />
      </div>
    </>
  );
}
