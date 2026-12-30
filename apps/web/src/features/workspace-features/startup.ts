import type { FlagKey } from '@app/lib/feature-flags/declared';
import { setSelfhostWorkspaceValues } from '@app/lib/feature-flags/selfhost-source';
import { getWorkspaceFeatures } from '@service-auth/workspace-features';
import { WORKSPACE_FEATURES, workspaceFeatureAvailable } from './catalog';

/** The longest the first screen waits for the workspace's values. */
const STARTUP_TIMEOUT_MS = 2000;
let generation = 0;

/**
 * Applies the values a workspace admin set in Settings → Features before the
 * app renders, so every flag read during the session sees them. Signed out,
 * offline, slow or refused, base flags keep the build's values and optional
 * profiles stay off. Never rejects: the app renders after this settles.
 */
export async function applyWorkspaceFeatures(): Promise<void> {
  const current = ++generation;
  const applied = new Map<FlagKey, boolean>();
  for (const feature of WORKSPACE_FEATURES) {
    applied.set(feature.key, feature.profile ? false : feature.buildDefault);
  }
  setSelfhostWorkspaceValues(new Map(applied));
  try {
    const values = await getWorkspaceFeatures(
      AbortSignal.timeout(STARTUP_TIMEOUT_MS)
    );
    if (current !== generation || values.isErr()) return;

    for (const feature of WORKSPACE_FEATURES) {
      if (!workspaceFeatureAvailable(feature, values.value.available)) continue;
      const value = values.value.flags[feature.key];
      applied.set(feature.key, value ?? feature.buildDefault);
    }
    setSelfhostWorkspaceValues(applied);
  } catch {
    // Keep the build's values; start-up must not fail on optional settings.
  }
}
