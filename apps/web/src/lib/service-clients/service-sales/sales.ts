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

/** Refusals of services/workspace-sales that a page words for people. */
const refusalSchema = z.object({
  code: z.enum([
    'catalog_changed',
    'last_manager',
    'needs_crm',
    'no_permission',
    'unknown_person',
  ]),
});
export type SalesRefusal = z.infer<typeof refusalSchema>['code'];
export type SalesErrorCode = BaseFetchErrorCode | SalesRefusal;

const permissionsSchema = z.object({
  quotes: z.boolean(),
  stock: z.boolean(),
  forecast: z.boolean(),
  discounts: z.boolean(),
  manage: z.boolean(),
});
export type SalesPermissions = z.infer<typeof permissionsSchema>;
export type SalesPermission = keyof SalesPermissions;

const accessSchema = z.object({ permissions: permissionsSchema });

const peopleSchema = z.object({
  people: z.array(
    z.object({
      userId: z.string(),
      hasCrmAccess: z.boolean(),
      permissions: permissionsSchema,
    })
  ),
  /** The latest changes, newest first. */
  changes: z.array(
    z.object({
      userId: z.string(),
      permission: permissionsSchema.keyof(),
      granted: z.boolean(),
      changedBy: z.string(),
      changedAt: z.string(),
    })
  ),
});
export type SalesPeople = z.infer<typeof peopleSchema>;
export type SalesPerson = SalesPeople['people'][number];
export type SalesAccessChange = SalesPeople['changes'][number];

export type SalesPermissionChange = {
  userId: string;
  permission: SalesPermission;
  granted: boolean;
};

async function failure(
  response: Response
): Promise<ResultError<SalesErrorCode>> {
  const body: unknown = await response.json().catch(() => undefined);
  const refusal = refusalSchema.safeParse(body);
  if (!refusal.success) return statusError(response.status);
  return { code: refusal.data.code, message: refusal.data.code };
}

/**
 * Calls the self-hosted sales service, which the gateway serves beside the
 * sign-in service. It has no generated schema, so `schema` checks the reply.
 */
export async function salesRequest<T>(
  path: 'access' | 'people' | 'catalog',
  schema: z.ZodType<T>,
  init: SafeFetchInit
): Promise<Result<T, ResultError<SalesErrorCode>[]>> {
  const result = await safeFetch<ObjectLike, SalesRefusal>(
    new URL(`/sales/${path}`, SERVER_HOSTS['auth-service']).href,
    { ...init, credentials: 'include' },
    failure
  );
  return result.andThen((body) => {
    const parsed = schema.safeParse(body);
    if (parsed.success) return ok(parsed.data);
    return err([
      { code: 'INVALID_JSON' as const, message: `Unexpected ${path} response` },
    ]);
  });
}

/** What the signed-in person may use. */
export function getSalesAccess(signal?: AbortSignal) {
  return salesRequest('access', accessSchema, { signal });
}

export function getSalesPeople(signal?: AbortSignal) {
  return salesRequest('people', peopleSchema, { signal });
}

/** Turns one permission on or off and answers with everyone's. */
export function putSalesPermission(change: SalesPermissionChange) {
  return salesRequest('people', peopleSchema, {
    method: 'PUT',
    body: JSON.stringify(change),
  });
}
