import { SERVER_HOSTS } from '@core/constant/servers';
import type { ObjectLike, ResultError } from '@core/util/result';
import {
  type BaseFetchErrorCode,
  type SafeFetchInit,
  safeFetch,
  statusError,
} from '@core/util/safeFetch';
import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';

// Served only by the self-hosted workspace-auth service
// (services/workspace-auth/ai-models.mjs), which has no generated schema.
const workspaceAiModelsSchema = z.object({
  allowed: z.array(z.string()),
  default: z.string().nullable(),
});

const errorBodySchema = z.object({ message: z.string().min(1) });

/**
 * The models workspace members may use and the one new chats start with.
 * Nothing allowed and no default means no admin has chosen yet.
 */
export type WorkspaceAiModels = z.infer<typeof workspaceAiModelsSchema>;

/** A complete policy to store; the server refuses an empty list. */
export type WorkspaceAiModelsChange = { allowed: string[]; default: string };

/** The server refused the request and said why, in `message`. */
export const SERVER_MESSAGE = 'SERVER_MESSAGE';

type WorkspaceAiModelsResult = Result<
  WorkspaceAiModels,
  ResultError<BaseFetchErrorCode | typeof SERVER_MESSAGE>[]
>;

const url = `${SERVER_HOSTS['auth-service']}/workspace/ai-models`;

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

async function request(init: SafeFetchInit): Promise<WorkspaceAiModelsResult> {
  const result = await safeFetch<ObjectLike, typeof SERVER_MESSAGE>(
    url,
    { ...init, credentials: 'include' },
    failure
  );
  return result.andThen((body) => {
    const parsed = workspaceAiModelsSchema.safeParse(body);
    if (parsed.success) return ok(parsed.data);
    return err([
      {
        code: 'INVALID_JSON' as const,
        message: 'Unexpected workspace AI models response',
      },
    ]);
  });
}

/** Any signed-in workspace member can read the policy. */
export function getWorkspaceAiModels(signal?: AbortSignal) {
  return request({ signal });
}

/** Owners and admins of the current team only; replaces the whole policy. */
export function putWorkspaceAiModels(change: WorkspaceAiModelsChange) {
  return request({ method: 'PUT', body: JSON.stringify(change) });
}
