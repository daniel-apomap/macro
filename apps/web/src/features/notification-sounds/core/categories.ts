import { t } from '@app/lib/i18n';
import type { NotifEvent } from '@service-notification/generated/schemas';
import type { NotificationSoundId } from './sounds';

export type NotificationSoundCategoryId =
  | 'messages'
  | 'mentions'
  | 'replies'
  | 'email'
  | 'meetings'
  | 'tasks'
  | 'agents'
  | 'other';

export type NotificationSoundCategory = {
  id: NotificationSoundCategoryId;
  label: string;
  description: string;
  defaultEnabled: boolean;
  defaultSound: NotificationSoundId;
};

/** Settings rows, in display order. */
export const NOTIFICATION_SOUND_CATEGORIES: readonly NotificationSoundCategory[] =
  [
    {
      id: 'messages',
      get label() {
        return t('settingsNotifications.soundMessages');
      },
      get description() {
        return t('settingsNotifications.soundMessagesDescription');
      },
      defaultEnabled: true,
      defaultSound: 'knock',
    },
    {
      id: 'mentions',
      get label() {
        return t('settingsNotifications.channelMentionLabel');
      },
      get description() {
        return t('settingsNotifications.soundMentionsDescription');
      },
      defaultEnabled: true,
      defaultSound: 'ding',
    },
    {
      id: 'replies',
      get label() {
        return t('settingsNotifications.channelReplyLabel');
      },
      get description() {
        return t('settingsNotifications.soundRepliesDescription');
      },
      defaultEnabled: true,
      defaultSound: 'pop',
    },
    {
      id: 'email',
      get label() {
        return t('settingsNotifications.emailGroup');
      },
      get description() {
        return t('settingsNotifications.newEmailDescription');
      },
      defaultEnabled: false,
      defaultSound: 'pluck',
    },
    {
      id: 'meetings',
      get label() {
        return t('settingsNotifications.soundMeetings');
      },
      get description() {
        return t('settingsNotifications.soundMeetingsDescription');
      },
      defaultEnabled: true,
      defaultSound: 'chime',
    },
    {
      id: 'tasks',
      get label() {
        return t('settingsNotifications.tasksGroup');
      },
      get description() {
        return t('settingsNotifications.taskAssignedDescription');
      },
      defaultEnabled: true,
      defaultSound: 'bloom',
    },
    {
      id: 'agents',
      get label() {
        return t('settingsNotifications.soundAgents');
      },
      get description() {
        return t('settingsNotifications.soundAgentsDescription');
      },
      defaultEnabled: false,
      defaultSound: 'ping',
    },
    {
      id: 'other',
      get label() {
        return t('settingsNotifications.soundOther');
      },
      get description() {
        return t('settingsNotifications.soundOtherDescription');
      },
      defaultEnabled: false,
      defaultSound: 'pop',
    },
  ];

/**
 * The sound category for each notification event. `null` events never make a
 * sound: incoming calls ring on their own, and document mentions are not
 * delivered as alerts.
 */
const CATEGORY_BY_EVENT: Record<
  NotifEvent['tag'],
  NotificationSoundCategoryId | null
> = {
  channel_message_send: 'messages',
  external_chat_message: 'messages',
  channel_mention: 'mentions',
  mentioned_in_document_comment: 'mentions',
  agent_session_mentioned: 'mentions',
  github_pr_mention: 'mentions',
  channel_message_reply: 'replies',
  replied_to_document_comment_thread: 'replies',
  new_email: 'email',
  calendar_event_reminder: 'meetings',
  calendar_event_join_request: 'meetings',
  password_access_requested: 'other',
  reminder: 'meetings',
  task_assigned: 'tasks',
  ai_response: 'agents',
  agent_session_settled: 'agents',
  agent_session_waiting_for_input: 'agents',
  routine_run_finished: null,
  ping: 'agents',
  commented_on_document: 'other',
  channel_message_reaction: 'other',
  channel_invite: 'other',
  channel_access_requested: 'other',
  initiative_discussion: 'other',
  crm_discussion: 'other',
  entity_access_requested: 'other',
  entity_access_granted: 'other',
  runtime_access_removed: 'other',
  invite_to_team: 'other',
  team_member_joined: 'other',
  inbox_reauth_required: 'other',
  crm_email_sharing_changed: 'other',
  agent_sign_in_expiry: 'other',
  account_manager_notice: 'other',
  computer_setup: 'other',
  github_pr_status_changed: 'other',
  github_pr_check_run: 'other',
  github_review_requested: 'other',
  github_pr_comment: 'other',
  github_pr_review: 'other',
  call_started: null,
  document_mention: null,
};

function isMappedEvent(tag: string): tag is NotifEvent['tag'] {
  return Object.hasOwn(CATEGORY_BY_EVENT, tag);
}

/** Events a newer backend adds have no category until mapped here. */
export function soundCategoryForEvent(
  tag: string
): NotificationSoundCategoryId | null {
  return isMappedEvent(tag) ? CATEGORY_BY_EVENT[tag] : null;
}

export function notificationSoundCategory(
  id: NotificationSoundCategoryId
): NotificationSoundCategory {
  const category = NOTIFICATION_SOUND_CATEGORIES.find(
    (candidate) => candidate.id === id
  );
  if (!category) throw new Error(`Unknown notification sound category: ${id}`);
  return category;
}
