import type { ResultError } from '@core/util/result';
import { type BaseFetchErrorCode, statusError } from '@core/util/safeFetch';
import { z } from 'zod';
import { workspaceSettingRequest } from './workspace-settings';

// Served by services/workspace-auth/ai-models.mjs.
const workspaceAiModelsSchema = z.object({
  allowed: z.array(z.string()),
  default: z.string().nullable(),
  defaultEfforts: z.record(z.string(), z.string()),
  routineEfforts: z.record(z.string(), z.string()),
});

const errorBodySchema = z.object({ message: z.string().min(1) });

/**
 * The models workspace members may use, the one new chats start with, and
 * the reasoning effort turns on a model run at until their chat chooses one
 * (model id to effort): `defaultEfforts` for the Macro agent, chats and own
 * agents (a model left out runs at its provider's default), `routineEfforts`
 * for routines (a model left out takes its default effort). The default is
 * null until an admin chooses one, or if the catalog drops it.
 */
export type WorkspaceAiModels = z.infer<typeof workspaceAiModelsSchema>;

/** A complete policy to store; the server refuses an empty list. */
export type WorkspaceAiModelsChange = {
  allowed: string[];
  default: string;
  defaultEfforts: Record<string, string>;
  routineEfforts: Record<string, string>;
};

/** The server refused the request and said why, in `message`. */
export const SERVER_MESSAGE = 'SERVER_MESSAGE';

// workspace-auth explains a refused choice ("Unknown AI model") or a missing
// configuration in `{ message }`. A 403 keeps its code so the page can say
// who may change the policy.
async function failure(
  response: Response
): Promise<ResultError<BaseFetchErrorCode | typeof SERVER_MESSAGE>> {
  const status = statusError(response.status);
  if (status.code === 'FORBIDDEN') return status;

  const body: unknown = await response.json().catch(() => undefined);
  const parsed = errorBodySchema.safeParse(body);
  if (!parsed.success) return status;
  return { code: SERVER_MESSAGE, message: parsed.data.message };
}

/** Any signed-in workspace member can read the policy. */
export function getWorkspaceAiModels(signal?: AbortSignal) {
  return workspaceSettingRequest(
    'ai-models',
    workspaceAiModelsSchema,
    { signal },
    failure
  );
}

/** Owners and admins of the current team only; replaces the whole policy. */
export function putWorkspaceAiModels(change: WorkspaceAiModelsChange) {
  return workspaceSettingRequest(
    'ai-models',
    workspaceAiModelsSchema,
    { method: 'PUT', body: JSON.stringify(change) },
    failure
  );
}
