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
        onError: () => toast.failure(`Couldn't change ${feature.label}`),
      }
    );
  };

  return (
    <SettingsPage
      title="Features"
      description="Turn optional features on or off for everyone in this workspace. A change applies when each person next loads or reloads the app."
    >
      <Show when={saved()}>
        <SettingsCard>
          <SettingsRow
            label="Reload to see your changes"
            description="This window, and everyone else's, keeps the features it loaded with until it reloads."
          />
        </SettingsCard>
      </Show>

      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label="Loading features…" muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !values()}>
        <SettingsCard>
          <SettingsRow
            label="Couldn't load the workspace's features"
            description="Everyone keeps this build's defaults until they load."
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                fireAndForget(query.refetch(), 'workspace-features')
              }
            >
              Retry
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
                return (
                  <SettingsRow
                    label={feature.label}
                    description={
                      <>
                        {feature.description}
                        <Show when={value() !== undefined}>
                          <span class="block">
                            Set for this workspace. The default is{' '}
                            {feature.buildDefault ? 'on' : 'off'}.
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
                        aria-label={`Reset ${feature.label} to the default`}
                        onClick={() => change(feature, null)}
                      >
                        Reset
                      </Button>
                    </Show>
                    <ToggleSwitch
                      size="md"
                      aria-label={feature.label}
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
