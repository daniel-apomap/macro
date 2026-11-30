import { getWorkspaceFeatures } from '@service-auth/workspace-features';
import { WORKSPACE_FEATURES } from './catalog';

/** The longest the first screen waits for the workspace's values. */
const STARTUP_TIMEOUT_MS = 2000;

/**
 * Applies the values a workspace admin set in Settings → Features before the
 * app renders, so every flag read during the session sees them. Signed out,
 * offline, slow or refused, the build's own values stay. Never rejects: the
 * app renders after this settles.
 */
export async function applyWorkspaceFeatures(): Promise<void> {
  try {
    const values = await getWorkspaceFeatures(
      AbortSignal.timeout(STARTUP_TIMEOUT_MS)
    );
    if (values.isErr()) return;

    for (const feature of WORKSPACE_FEATURES) {
      const value = values.value[feature.key];
      if (value !== undefined) feature.flag.override = value;
    }
  } catch {
    // Keep the build's values; start-up must not fail on optional settings.
  }
}
