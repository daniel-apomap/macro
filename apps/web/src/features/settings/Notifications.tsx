import { NotificationSoundSettingsView } from '@app/features/notification-sounds/views/NotificationSoundSettingsView';
import { useAnalytics } from '@app/lib/analytics/analytics-context';
import { useFeatureFlag } from '@app/lib/analytics/posthog';
import { inEnglish, t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import {
  enableAgentNotifications,
  enableWhatsappLinked,
} from '@core/constant/featureFlags';
import { isNativeMobilePlatform } from '@core/mobile/isNativeMobilePlatform';
import { fireAndForget } from '@core/util/fireAndForget';
import {
  EMAIL_DIGEST_NOTIFICATION_TYPE,
  listedNotificationEvents,
  NOTIFICATION_EVENT_GROUPS,
  WHATSAPP_MOBILE_NOTIFICATION_TYPE,
} from '@notifications/notification-event-catalog';
import { useNotificationSettings } from '@notifications/notification-settings';
import { notificationsBlockedMessage } from '@notifications/notifications-blocked-message';
import { openSnoozeNotifications } from '@notifications/SnoozeNotificationsDialog';
import { useMacroComputersRollout } from '@queries/computers/computers';
import { queryReadyGate } from '@queries/gate';
import {
  useNotificationTypePreferencesQuery,
  useSetNotificationTypeEnabledMutation,
} from '@queries/notification/type-preferences';
import {
  useMutedEntitiesQuery,
  useUnmuteItemMutation,
} from '@queries/notification/unsubscribes';
import { ToggleSwitch } from '@ui';
import { Skeleton } from '@ui/components/Skeleton';
import { createSignal, For, getOwner, Show } from 'solid-js';
import { SettingsRowsSkeleton } from './components/settings-skeletons';
import { ExternalNotificationSettings } from './ExternalNotificationSettings';
import { MutedItemRow } from './MutedItemRow';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from './primitives';

export function Notifications() {
  const dialogOwner = getOwner();
  const analytics = useAnalytics();
  const macroComputers = useMacroComputersRollout();
  const platformSettings = useNotificationSettings();
  const [pushPending, setPushPending] = createSignal(false);
  const preferencesQuery = useNotificationTypePreferencesQuery();
  const agentNotifications = useFeatureFlag(enableAgentNotifications);
  const whatsappLinked = useFeatureFlag(enableWhatsappLinked);
  const setTypeEnabled = useSetNotificationTypeEnabledMutation();
  const mutedEntitiesQuery = useMutedEntitiesQuery({ limit: 100 });
  const unmuteItem = useUnmuteItemMutation();
  const prefsReady = () =>
    !preferencesQuery.isError && queryReadyGate(preferencesQuery);
  const mutedEntities = () =>
    !mutedEntitiesQuery.isError && queryReadyGate(mutedEntitiesQuery)
      ? mutedEntitiesQuery.data
      : [];

  const disabledTypes = () =>
    new Set(
      !preferencesQuery.isError && queryReadyGate(preferencesQuery)
        ? preferencesQuery.data.disabled_types
        : []
    );
  const snoozedEntities = () =>
    mutedEntities().filter((item) => item.snoozed_until);
  const permanentlyMutedEntities = () =>
    mutedEntities().filter(
      (item) => !item.snoozed_until && !item.mentions_only
    );
  const mentionsOnlyEntities = () =>
    mutedEntities().filter((item) => item.mentions_only);

  const isTypeEnabled = (type: string) => !disabledTypes().has(type);

  const togglePush = async (enabled: boolean) => {
    if (!platformSettings.isSupported || pushPending()) return;
    setPushPending(true);
    try {
      analytics.track('notifications_toggled');
      await platformSettings.toggle(enabled);
      if (enabled && !platformSettings.isEnabled()) {
        toast.failure(inEnglish(notificationsBlockedMessage));
      }
    } catch (error) {
      console.error('Could not update notification permission', error);
      toast.failure(t('settingsNotifications.preferencesFailed'));
    } finally {
      setPushPending(false);
    }
  };

  const toggleType = async (type: string, enabled: boolean) => {
    try {
      await setTypeEnabled.mutateAsync({ type, enabled });
    } catch {
      toast.failure(t('settingsNotifications.preferenceFailed'));
    }
  };

  const unmuteEntity = async (item: { item_id: string; item_type: string }) => {
    try {
      await unmuteItem.mutateAsync(item);
    } catch {
      toast.failure(t('settingsNotifications.unmuteFailed'));
    }
  };

  const pushLabel = () =>
    isNativeMobilePlatform()
      ? t('settingsNotifications.mobile')
      : t('settingsNotifications.desktop');
  const pushDescription = () =>
    isNativeMobilePlatform()
      ? t('settingsNotifications.mobileDescription')
      : t('settingsNotifications.desktopDescription');

  return (
    <SettingsPage
      title={t('settingsNav.tabNotifications')}
      description={t('settingsNotifications.pageDescription')}
    >
      <SettingsSection
        title={t('settingsNotifications.delivery')}
        target="Delivery"
      >
        <SettingsCard>
          <SettingsRow
            label={t('settingsNotifications.inbox')}
            description={t('settingsNotifications.inboxDescription')}
          >
            <span class="text-sm text-ink-muted">
              {t('settingsNotifications.alwaysOn')}
            </span>
          </SettingsRow>
          <Show
            when={platformSettings.isSupported && platformSettings}
            fallback={
              <SettingsRow label={pushLabel()} description={pushDescription()}>
                <span class="text-sm text-ink-muted">
                  {t('settingsNotifications.unsupported')}
                </span>
              </SettingsRow>
            }
          >
            {(settings) => (
              <SettingsRow label={pushLabel()} description={pushDescription()}>
                <ToggleSwitch
                  size="md"
                  label={pushLabel()}
                  labelClass="sr-only"
                  checked={settings().isEnabled()}
                  disabled={pushPending()}
                  onChange={(enabled) =>
                    fireAndForget(togglePush(enabled), 'notification-settings')
                  }
                />
              </SettingsRow>
            )}
          </Show>
          <SettingsRow
            label={t('settingsNotifications.digest')}
            target="Email digest"
            description={t('settingsNotifications.digestDescription')}
          >
            <Show when={prefsReady()} fallback={<ToggleSkeleton />}>
              <ToggleSwitch
                size="md"
                checked={isTypeEnabled(EMAIL_DIGEST_NOTIFICATION_TYPE)}
                onChange={(enabled) =>
                  toggleType(EMAIL_DIGEST_NOTIFICATION_TYPE, enabled)
                }
              />
            </Show>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <NotificationSoundSettingsView />

      <For each={NOTIFICATION_EVENT_GROUPS}>
        {(group) => (
          <SettingsSection
            title={group.label}
            target={inEnglish(() => group.label)}
          >
            <SettingsCard>
              <For
                each={listedNotificationEvents(group, {
                  agentNotifications: agentNotifications().enabled,
                  macroComputers: macroComputers().enabled,
                })}
              >
                {(event) => (
                  <SettingsRow
                    label={event.label}
                    description={event.description}
                  >
                    <Show when={prefsReady()} fallback={<ToggleSkeleton />}>
                      <ToggleSwitch
                        size="md"
                        label={event.label}
                        labelClass="sr-only"
                        checked={isTypeEnabled(event.type)}
                        onChange={(enabled) => toggleType(event.type, enabled)}
                      />
                    </Show>
                  </SettingsRow>
                )}
              </For>
            </SettingsCard>
          </SettingsSection>
        )}
      </For>

      <Show when={whatsappLinked().enabled}>
        <ExternalNotificationSettings
          whatsappOnMobile={isTypeEnabled(WHATSAPP_MOBILE_NOTIFICATION_TYPE)}
          disabled={!prefsReady()}
          onWhatsappOnMobileChange={(enabled) =>
            toggleType(WHATSAPP_MOBILE_NOTIFICATION_TYPE, enabled)
          }
        />
      </Show>

      <SettingsSection
        title={t('settingsNotifications.snoozedItems')}
        target="Snoozed items"
        description={t('settingsNotifications.snoozedItemsDescription')}
      >
        <SettingsCard>
          <Show when={mutedEntitiesQuery.isError}>
            <SettingsRow label={t('settingsNotifications.snoozedUnavailable')}>
              <button
                type="button"
                onClick={() =>
                  fireAndForget(
                    mutedEntitiesQuery.refetch(),
                    'notification-settings'
                  )
                }
              >
                {t('common.retry')}
              </button>
            </SettingsRow>
          </Show>
          <Show
            when={
              !mutedEntitiesQuery.isError && queryReadyGate(mutedEntitiesQuery)
            }
            fallback={
              !mutedEntitiesQuery.isError && (
                <SettingsRowsSkeleton
                  label={t('settingsNotifications.loadingSnoozed')}
                  count={2}
                  leading="icon"
                />
              )
            }
          >
            <Show
              when={snoozedEntities().length > 0}
              fallback={
                <SettingsRow
                  label={t('settingsNotifications.emptySnoozed')}
                  description={t(
                    'settingsNotifications.emptySnoozedDescription'
                  )}
                />
              }
            >
              <For each={snoozedEntities()}>
                {(item) => (
                  <MutedItemRow
                    item={item}
                    onUnmute={() =>
                      fireAndForget(unmuteEntity(item), 'notification-settings')
                    }
                    onSnooze={() =>
                      openSnoozeNotifications([item], { owner: dialogOwner })
                    }
                    pending={unmuteItem.isPending}
                  />
                )}
              </For>
            </Show>
          </Show>
        </SettingsCard>
      </SettingsSection>

      <Show when={mentionsOnlyEntities().length > 0}>
        <SettingsSection
          title={t('settingsNotifications.mentionsOnly')}
          description={t('settingsNotifications.mentionsOnlyDescription')}
        >
          <SettingsCard>
            <For each={mentionsOnlyEntities()}>
              {(item) => (
                <MutedItemRow
                  item={item}
                  onUnmute={() =>
                    fireAndForget(unmuteEntity(item), 'notification-settings')
                  }
                  pending={unmuteItem.isPending}
                />
              )}
            </For>
          </SettingsCard>
        </SettingsSection>
      </Show>

      <SettingsSection
        title={t('settingsNotifications.mutedItems')}
        target="Muted items"
        description={t('settingsNotifications.mutedItemsDescription')}
      >
        <SettingsCard>
          <Show
            when={permanentlyMutedEntities().length > 0}
            fallback={
              <Show
                when={
                  mutedEntitiesQuery.isError ||
                  queryReadyGate(mutedEntitiesQuery)
                }
                fallback={
                  <SettingsRowsSkeleton
                    label="Loading muted items"
                    count={2}
                    leading="icon"
                  />
                }
              >
                <SettingsRow
                  label={t('settingsNotifications.emptyMuted')}
                  description={t('settingsNotifications.emptyMutedDescription')}
                />
              </Show>
            }
          >
            <For each={permanentlyMutedEntities()}>
              {(item) => (
                <MutedItemRow
                  item={item}
                  onUnmute={() =>
                    fireAndForget(unmuteEntity(item), 'notification-settings')
                  }
                  onSnooze={() =>
                    openSnoozeNotifications([item], { owner: dialogOwner })
                  }
                  pending={unmuteItem.isPending}
                />
              )}
            </For>
          </Show>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}

/** A switch's place while its saved value loads, so it never shows a wrong state. */
function ToggleSkeleton() {
  return (
    <Skeleton.Root label="Loading setting">
      <Skeleton.Box radius="full" class="h-5 w-9" />
    </Skeleton.Root>
  );
}
