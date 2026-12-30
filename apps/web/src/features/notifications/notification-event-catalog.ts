import { type TranslationKey, t } from '@app/lib/i18n';

/**
 * Event types the notification service lets a user disable.
 * Keep this list aligned with `BLOCKABLE_NOTIFICATIONS` in
 * `services/notification_service/src/api/user_notification.rs`.
 * `email-digest-notification` and `whatsapp-mobile-notification` are
 * delivery controls, not inbox events.
 */

export const EMAIL_DIGEST_NOTIFICATION_TYPE =
  'email-digest-notification' as const;

/**
 * Turned off, WhatsApp messages stop pushing to the Macro mobile app. Desktop
 * notifications and the Inbox are unchanged. Matches the backend's
 * `MobilePushPreference::WhatsappMobileNotification`.
 */
export const WHATSAPP_MOBILE_NOTIFICATION_TYPE =
  'whatsapp-mobile-notification' as const;

export type NotificationEventGroupId =
  | 'channels'
  | 'projects'
  | 'documents'
  | 'sharing'
  | 'team'
  | 'crm'
  | 'tasks'
  | 'calendar'
  | 'passwords'
  | 'email'
  | 'ai'
  | 'github';

export type NotificationEventDefinition = {
  type: string;
  label: string;
  description: string;
  /** Shown only with `enable-macro-computers` on. */
  macroComputers?: true;
};

export type NotificationEventGroup = {
  id: NotificationEventGroupId;
  label: string;
  events: readonly NotificationEventDefinition[];
};

/**
 * Agent pings: notifications written with `macro.notifications.send`.
 * `account_manager_notice` is left out of these groups on purpose: telling a
 * person an agent got access to their account is a security notice, which
 * can't be turned off.
 */
export const AGENT_PINGS_EVENT_TYPE = 'ping';

type EventText<Key = TranslationKey> =
  Key extends `settingsNotifications.${infer Name}Label` ? Name : never;

function event(
  type: string,
  text: EventText,
  macroComputers?: true
): NotificationEventDefinition {
  return {
    type,
    get label() {
      return t(`settingsNotifications.${text}Label`);
    },
    get description() {
      return t(`settingsNotifications.${text}Description`);
    },
    ...(macroComputers ? { macroComputers } : {}),
  };
}

export const NOTIFICATION_EVENT_GROUPS: readonly NotificationEventGroup[] = [
  {
    id: 'sharing',
    get label() {
      return t('settingsNotifications.sharingGroup');
    },
    events: [
      event('entity_access_requested', 'accessRequested'),
      event('entity_access_granted', 'accessGranted'),
    ],
  },
  {
    id: 'team',
    label: 'Team',
    events: [
      {
        type: 'team_member_joined',
        label: 'Member joins',
        description: 'When a new member joins a team you own or administer',
      },
    ],
  },
  {
    id: 'channels',
    get label() {
      return t('settingsNotifications.channelsGroup');
    },
    events: [
      event('channel_message_send', 'channelMessage'),
      event('channel_mention', 'channelMention'),
      event('channel_message_reply', 'channelReply'),
      event('channel_message_reaction', 'channelReaction'),
      event('channel_access_requested', 'channelJoin'),
    ],
  },
  {
    id: 'documents',
    get label() {
      return t('settingsNotifications.documentsGroup');
    },
    events: [
      event('document_mention', 'documentMention'),
      event('mentioned_in_document_comment', 'commentMention'),
      event('replied_to_document_comment_thread', 'commentReply'),
      event('commented_on_document', 'newComment'),
    ],
  },
  {
    id: 'projects',
    get label() {
      return t('settingsNotifications.projectsGroup');
    },
    events: [event('initiative_discussion', 'projectDiscussion')],
  },
  {
    id: 'crm',
    get label() {
      return t('settingsNotifications.crmGroup');
    },
    events: [event('crm_discussion', 'crmDiscussion')],
  },
  {
    id: 'tasks',
    get label() {
      return t('settingsNotifications.tasksGroup');
    },
    events: [event('task_assigned', 'taskAssigned')],
  },
  {
    id: 'calendar',
    get label() {
      return t('settingsNotifications.calendarGroup');
    },
    events: [
      event('calendar_event_reminder', 'calendarReminder'),
      event('calendar_event_join_request', 'calendarJoin'),
    ],
  },
  {
    id: 'passwords',
    get label() {
      return t('settingsNotifications.passwordsGroup');
    },
    events: [event('password_access_requested', 'passwordRequested')],
  },
  {
    id: 'email',
    get label() {
      return t('settingsNotifications.emailGroup');
    },
    events: [event('new_email', 'newEmail')],
  },
  {
    id: 'ai',
    get label() {
      return t('settingsNotifications.aiGroup');
    },
    events: [
      event('ai_response', 'aiReply'),
      event('agent_session_settled', 'agentFinished'),
      event('agent_session_waiting_for_input', 'agentQuestion'),
      event('agent_session_mentioned', 'agentMention'),
      event('routine_run_finished', 'routineRun'),
      event('agent_sign_in_expiry', 'agentSignIn', true),
      event('computer_setup', 'computerSetup', true),
      event(AGENT_PINGS_EVENT_TYPE, 'agentPing'),
    ],
  },
  {
    id: 'github',
    label: 'GitHub',
    events: [
      event('github_pr_status_changed', 'prStatus'),
      event('github_review_requested', 'prReviewRequested'),
      event('github_pr_comment', 'prComment'),
      event('github_pr_mention', 'prMention'),
      event('github_pr_review', 'prReview'),
    ],
  },
];

/**
 * The events of `group` a person can set. Agent pings are left out while
 * `enable-agent-notifications` is off for them, and Macro computer events
 * while `enable-macro-computers` is.
 */
export function listedNotificationEvents(
  group: NotificationEventGroup,
  options: { agentNotifications: boolean; macroComputers: boolean }
): readonly NotificationEventDefinition[] {
  return group.events.filter(
    (event) =>
      (options.agentNotifications || event.type !== AGENT_PINGS_EVENT_TYPE) &&
      (options.macroComputers || !event.macroComputers)
  );
}

export const BLOCKABLE_NOTIFICATION_EVENT_TYPES: readonly string[] =
  NOTIFICATION_EVENT_GROUPS.flatMap((group) =>
    group.events.map((event) => event.type)
  );

export const MUTED_ENTITY_TYPE_LABELS: Record<string, string> = {
  get calendar_event() {
    return t('settingsNotifications.calendarEventEntity');
  },
  get call() {
    return t('settingsNotifications.callEntity');
  },
  get channel() {
    return t('settingsNotifications.channelEntity');
  },
  get channel_message() {
    return t('settingsNotifications.threadEntity');
  },
  chat: 'Chat',
  get document() {
    return t('settingsNotifications.documentEntity');
  },
  get email() {
    return t('settingsNotifications.emailGroup');
  },
  get email_thread() {
    return t('settingsNotifications.emailGroup');
  },
  foreign: 'GitHub',
  foreign_entity: 'GitHub',
  get project() {
    return t('settingsNotifications.folderEntity');
  },
  get initiative() {
    return t('settingsNotifications.projectEntity');
  },
  get crm_company() {
    return t('settingsNotifications.companyEntity');
  },
  get crm_contact() {
    return t('settingsNotifications.contactEntity');
  },
  get reminder() {
    return t('settingsNotifications.reminderEntity');
  },
  team: 'Team',
};

export function mutedEntityTypeLabel(itemType: string): string {
  return MUTED_ENTITY_TYPE_LABELS[itemType] ?? itemType.replace(/_/g, ' ');
}
