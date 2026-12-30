import type { FlagKey } from '@app/lib/feature-flags/declared';
import { selfhostBuildValue } from '@app/lib/feature-flags/selfhost-source';
import { listFlags } from '@core/constant/featureFlags';
// workspace-auth accepts exactly these keys, so the page and the server share
// one list. Each key names a remote flag in featureFlags.ts.
import catalog from '../../../../../services/workspace-auth/feature-flags.json';

export type WorkspaceFeature = {
  key: FlagKey;
  label: string;
  description: string;
  profile?: string;
  /** The value this build gives the flag when the workspace sets none. */
  buildDefault: boolean;
};

const definedKeys = new Map(
  listFlags().flatMap(({ key }) => (key ? [[key as string, key]] : []))
);

/**
 * The flags a self-hosted workspace admin can switch at runtime. A key an
 * upstream merge retired is skipped here; catalog.test.ts reports it.
 */
export const WORKSPACE_FEATURES: WorkspaceFeature[] = catalog.flatMap(
  (entry) => {
    const key = definedKeys.get(entry.key);
    if (!key) return [];
    return [{ ...entry, key, buildDefault: selfhostBuildValue(key) }];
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
