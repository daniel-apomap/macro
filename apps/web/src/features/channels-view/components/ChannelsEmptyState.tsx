import { DOCS_BASE } from '@app/constants/docs-links';
import {
  runCreateAction,
  useCreatableEnabled,
} from '@app/features/command/Launcher';
import { t } from '@app/lib/i18n';
import { openNewChannelModal } from '@channel/CreateChannelModal';
import EmptyStateChannelsGraphic from '@design/empty-state-channels.svg';
import BookOpenIcon from '@icon/system/regular/book-open.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import { type EmptyStateAction, EmptyStatePanel } from '@ui';
import type { ChannelsQueryScope } from '../types';

type ChannelsEmptyStateContent = {
  title: string;
  description: string;
  action: EmptyStateAction;
};

function emptyStateContent(
  scope: ChannelsQueryScope
): ChannelsEmptyStateContent {
  if (scope === 'channels') {
    return {
      title: t('channelSections.noChannels'),
      description: t('channelSections.noChannelsDescription'),
      action: {
        label: t('channelSections.newChannel'),
        icon: PlusIcon,
        onClick: openNewChannelModal,
      },
    };
  }

  if (scope === 'direct_messages') {
    return {
      title: t('channelSections.noDirectMessages'),
      description: t('channelSections.noDirectMessagesDescription'),
      action: {
        label: t('channelSections.startDirectMessage'),
        icon: PlusIcon,
        onClick: () => runCreateAction('channel'),
      },
    };
  }

  return {
    title: t('channelSections.noRecents'),
    description: t('channelSections.noRecentsDescription'),
    action: {
      label: t('channelSections.startConversation'),
      icon: PlusIcon,
      onClick: () => runCreateAction('channel'),
    },
  };
}

export function ChannelsEmptyState(props: {
  scope: ChannelsQueryScope;
  topAligned?: boolean;
}) {
  const isCreatableEnabled = useCreatableEnabled();
  const content = () => emptyStateContent(props.scope);

  return (
    <EmptyStatePanel
      centered
      graphic={EmptyStateChannelsGraphic}
      graphicClass="aspect-square h-auto w-[clamp(12rem,70%,18rem)] self-center"
      title={content().title}
      description={content().description}
      descriptionClass="mt-1 text-balance"
      actionsClass="mt-5 flex-row @max-sm:flex-row"
      primaryAction={
        isCreatableEnabled('channel') ? content().action : undefined
      }
      documentationUrl={`${DOCS_BASE}/product/channels`}
      documentationIcon={BookOpenIcon}
      class={
        props.topAligned
          ? 'px-4 pt-4 @4xl:px-4 [&>div:first-child]:basis-0'
          : 'px-4 @4xl:px-4'
      }
    />
  );
}
