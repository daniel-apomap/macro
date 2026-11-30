import { SERVER_HOSTS } from '@core/constant/servers';
import type { ObjectLike, ResultError } from '@core/util/result';
import {
  type BaseFetchErrorCode,
  type SafeFetchInit,
  safeFetch,
} from '@core/util/safeFetch';
import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';

// Served only by the self-hosted workspace-auth service
// (services/workspace-auth/features.mjs), which has no generated schema.
const workspaceFeaturesSchema = z.object({
  flags: z.record(z.string(), z.boolean()),
});

/** The values a workspace admin set, by feature flag key; unset keys are absent. */
export type WorkspaceFeatureValues = Record<string, boolean>;

/** `null` returns a key to the build's own value. */
export type WorkspaceFeatureChanges = Record<string, boolean | null>;

type WorkspaceFeaturesResult = Result<
  WorkspaceFeatureValues,
  ResultError<BaseFetchErrorCode>[]
>;

const url = `${SERVER_HOSTS['auth-service']}/workspace/features`;

async function request(init: SafeFetchInit): Promise<WorkspaceFeaturesResult> {
  const result = await safeFetch<ObjectLike>(url, {
    ...init,
    credentials: 'include',
  });
  return result.andThen((body) => {
    const parsed = workspaceFeaturesSchema.safeParse(body);
    if (parsed.success) return ok(parsed.data.flags);
    return err([
      {
        code: 'INVALID_JSON' as const,
        message: 'Unexpected workspace features response',
      },
    ]);
  });
}

/** Any signed-in workspace member can read the values. */
export function getWorkspaceFeatures(signal?: AbortSignal) {
  return request({ signal });
}

/** Owners and admins of the current team only; applies all or none. */
export function putWorkspaceFeatures(flags: WorkspaceFeatureChanges) {
  return request({ method: 'PUT', body: JSON.stringify({ flags }) });
}
