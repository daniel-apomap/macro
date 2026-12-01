import type { RemoteFlag } from '@core/constant/featureFlags';
import * as featureFlags from '@core/constant/featureFlags';
// workspace-auth accepts exactly these keys, so the page and the server share
// one list. Each key names a remote flag in featureFlags.ts.
import catalog from '../../../../../services/workspace-auth/feature-flags.json';

export type WorkspaceFeature = {
  key: string;
  label: string;
  description: string;
  profile?: string;
  flag: RemoteFlag;
  /** The value this build gives the flag when the workspace sets none. */
  buildDefault: boolean;
};

function isRemoteFlag(value: unknown): value is RemoteFlag {
  return (
    typeof value === 'object' &&
    value !== null &&
    'key' in value &&
    'override' in value
  );
}

const remoteFlags = new Map<string, RemoteFlag>();
for (const value of Object.values(featureFlags)) {
  if (isRemoteFlag(value)) remoteFlags.set(value.key, value);
}

/**
 * The flags a self-hosted workspace admin can switch at runtime. A key an
 * upstream merge retired is skipped here; catalog.test.ts reports it.
 *
 * `buildDefault` is read when this module is evaluated, before start-up
 * applies the workspace's values to `override`. A self-hosted build never
 * asks PostHog, so a flag without a build value is off.
 */
export const WORKSPACE_FEATURES: WorkspaceFeature[] = catalog.flatMap(
  (entry) => {
    const flag = remoteFlags.get(entry.key);
    if (!flag) return [];
    return [{ ...entry, flag, buildDefault: flag.override ?? false }];
  }
);

export function workspaceFeatureAvailable(
  feature: WorkspaceFeature,
  available: readonly string[] | undefined
): boolean {
  return (
    feature.profile === undefined || available?.includes(feature.key) === true
  );
}
