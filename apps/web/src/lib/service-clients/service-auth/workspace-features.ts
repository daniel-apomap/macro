import { z } from 'zod';
import { workspaceSettingRequest } from './workspace-settings';

// Served by services/workspace-auth/features.mjs.
const workspaceFeaturesSchema = z.object({
  flags: z.record(z.string(), z.boolean()),
  available: z.array(z.string()).optional(),
});

/** Saved values and the optional switches the installation supports. */
export type WorkspaceFeaturesState = z.infer<typeof workspaceFeaturesSchema>;

/** `null` returns a key to the build's own value. */
export type WorkspaceFeatureChanges = Record<string, boolean | null>;

/** Any signed-in workspace member can read the values. */
export function getWorkspaceFeatures(signal?: AbortSignal) {
  return workspaceSettingRequest('features', workspaceFeaturesSchema, {
    signal,
  });
}

/** Owners and admins of the current team only; applies all or none. */
export function putWorkspaceFeatures(flags: WorkspaceFeatureChanges) {
  return workspaceSettingRequest('features', workspaceFeaturesSchema, {
    method: 'PUT',
    body: JSON.stringify({ flags }),
  });
}
