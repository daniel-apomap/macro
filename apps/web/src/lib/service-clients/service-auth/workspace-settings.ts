import { SERVER_HOSTS } from '@core/constant/servers';
import type { ObjectLike, ResultError } from '@core/util/result';
import {
  type BaseFetchErrorCode,
  type SafeFetchInit,
  safeFetch,
} from '@core/util/safeFetch';
import { err, ok, type Result } from 'neverthrow';
import type { z } from 'zod';

/**
 * Reads or writes a workspace setting the self-hosted workspace-auth service
 * stores under `/workspace/{path}`. It has no generated schema, so the reply
 * is checked against `schema`.
 */
export async function workspaceSettingRequest<
  T,
  CustomErrorCode extends string = never,
>(
  path: string,
  schema: z.ZodType<T>,
  init: SafeFetchInit,
  failure?: (
    response: Response
  ) => Promise<ResultError<BaseFetchErrorCode | CustomErrorCode>>
): Promise<Result<T, ResultError<BaseFetchErrorCode | CustomErrorCode>[]>> {
  const result = await safeFetch<ObjectLike, CustomErrorCode>(
    `${SERVER_HOSTS['auth-service']}/workspace/${path}`,
    { ...init, credentials: 'include' },
    failure
  );
  return result.andThen((body) => {
    const parsed = schema.safeParse(body);
    if (parsed.success) return ok(parsed.data);
    return err([
      {
        code: 'INVALID_JSON' as const,
        message: `Unexpected workspace ${path} response`,
      },
    ]);
  });
}
