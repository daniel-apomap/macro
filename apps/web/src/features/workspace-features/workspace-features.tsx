import { type TranslationKey, t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import { queryReadyGate } from '@queries/gate';
import { Button, ToggleSwitch } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
} from '../settings/primitives';
import {
  WORKSPACE_FEATURES,
  type WorkspaceFeature,
  workspaceFeatureAvailable,
} from './catalog';
import {
  useSaveWorkspaceFeaturesMutation,
  useWorkspaceFeaturesQuery,
} from './queries/workspace-features';

const featureMessages: Partial<
  Record<string, { label: TranslationKey; description: TranslationKey }>
> = {
  'enable-gantt': {
    label: 'workspaceAdmin.ganttLabel',
    description: 'workspaceAdmin.ganttDescription',
  },
  'enable-recent-view': {
    label: 'workspaceAdmin.recentViewLabel',
    description: 'workspaceAdmin.recentViewDescription',
  },
  'enable-history-component': {
    label: 'workspaceAdmin.documentHistoryLabel',
    description: 'workspaceAdmin.documentHistoryDescription',
  },
  'enable-carousel-create-menu': {
    label: 'workspaceAdmin.carouselCreateLabel',
    description: 'workspaceAdmin.carouselCreateDescription',
  },
  'enable-chat-sidebar-sections': {
    label: 'workspaceAdmin.chatSectionsLabel',
    description: 'workspaceAdmin.chatSectionsDescription',
  },
  'enable-chat-sidebar-section-resize': {
    label: 'workspaceAdmin.chatSectionResizeLabel',
    description: 'workspaceAdmin.chatSectionResizeDescription',
  },
  'enable-channel-threads-preview': {
    label: 'workspaceAdmin.chatThreadsLabel',
    description: 'workspaceAdmin.chatThreadsDescription',
  },
  'enable-task-start-date': {
    label: 'workspaceAdmin.taskStartDateLabel',
    description: 'workspaceAdmin.taskStartDateDescription',
  },
  'enable-task-templates': {
    label: 'workspaceAdmin.taskTemplatesLabel',
    description: 'workspaceAdmin.taskTemplatesDescription',
  },
  'enable-entity-appearance': {
    label: 'workspaceAdmin.entityAppearanceLabel',
    description: 'workspaceAdmin.entityAppearanceDescription',
  },
  'enable-activity-feed': {
    label: 'workspaceAdmin.activityFeedLabel',
    description: 'workspaceAdmin.activityFeedDescription',
  },
  'enable-tag-team-sharing': {
    label: 'workspaceAdmin.tagTeamSharingLabel',
    description: 'workspaceAdmin.tagTeamSharingDescription',
  },
  'enable-crm-merge': {
    label: 'workspaceAdmin.crmMergeLabel',
    description: 'workspaceAdmin.crmMergeDescription',
  },
};

function featureLabel(feature: WorkspaceFeature): string {
  const messages = featureMessages[feature.key];
  return messages ? t(messages.label) : feature.label;
}

/**
 * Settings → Features in a self-hosted workspace: team owners and admins turn
 * catalog flags on or off for everyone. Values apply when the app next loads.
 */
export function WorkspaceFeatures() {
  const query = useWorkspaceFeaturesQuery();
  const save = useSaveWorkspaceFeaturesMutation();
  const [saved, setSaved] = createSignal(false);

  const values = () => (queryReadyGate(query) ? query.data : undefined);

  // Each answer holds every stored value, so one save at a time keeps a slow
  // earlier answer from replacing a later one on screen.

  const change = (feature: WorkspaceFeature, value: boolean | null) => {
    save.mutate(
      { [feature.key]: value },
      {
        onSuccess: () => setSaved(true),
        onError: () =>
          toast.failure(
            t('workspaceAdmin.featureChangeFailed', {
              feature: featureLabel(feature),
            })
          ),
      }
    );
  };

  return (
    <SettingsPage
      title={t('settingsNav.tabFeatures')}
      description={t('workspaceAdmin.featuresDescription')}
    >
      <Show when={saved()}>
        <SettingsCard>
          <SettingsRow
            label={t('workspaceAdmin.featuresReload')}
            description={t('workspaceAdmin.featuresReloadDescription')}
          />
        </SettingsCard>
      </Show>

      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label={t('workspaceAdmin.featuresLoading')} muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !values()}>
        <SettingsCard>
          <SettingsRow
            label={t('workspaceAdmin.featuresLoadFailed')}
            description={t('workspaceAdmin.featuresLoadFailedDescription')}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                fireAndForget(query.refetch(), 'workspace-features')
              }
            >
              {t('common.retry')}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Show>

      <Show when={values()}>
        {(stored) => (
          <SettingsCard>
            <For
              each={WORKSPACE_FEATURES.filter((feature) =>
                workspaceFeatureAvailable(feature, stored().available)
              )}
            >
              {(feature) => {
                const value = () => stored().flags[feature.key];
                const messages = featureMessages[feature.key];
                return (
                  <SettingsRow
                    target={feature.label}
                    label={featureLabel(feature)}
                    description={
                      <>
                        {messages
                          ? t(messages.description)
                          : feature.description}
                        <Show when={value() !== undefined}>
                          <span class="block">
                            {feature.buildDefault
                              ? t('workspaceAdmin.featureDefaultOn')
                              : t('workspaceAdmin.featureDefaultOff')}
                          </span>
                        </Show>
                      </>
                    }
                  >
                    <Show when={value() !== undefined}>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={save.isPending}
                        aria-label={t('workspaceAdmin.featureResetLabel', {
                          feature: featureLabel(feature),
                        })}
                        onClick={() => change(feature, null)}
                      >
                        {t('viewMenus.reset')}
                      </Button>
                    </Show>
                    <ToggleSwitch
                      size="md"
                      aria-label={featureLabel(feature)}
                      checked={value() ?? feature.buildDefault}
                      disabled={save.isPending}
                      onChange={(enabled) => change(feature, enabled)}
                    />
                  </SettingsRow>
                );
              }}
            </For>
          </SettingsCard>
        )}
      </Show>
    </SettingsPage>
  );
}
