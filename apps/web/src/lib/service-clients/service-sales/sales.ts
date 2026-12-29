import { SERVER_HOSTS } from '@core/constant/servers';
import { platformFetch } from '@core/util/platformFetch';
import type { ObjectLike, ResultError } from '@core/util/result';
import {
  type BaseFetchErrorCode,
  type SafeFetchInit,
  safeFetch,
  statusError,
} from '@core/util/safeFetch';
import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';

/** Refusals of services/workspace-sales, which a page words for people. */
const refusalSchema = z.object({
  code: z.string().regex(/^[a-z_]{1,40}$/),
  message: z.string().optional(),
});
export type SalesErrorCode = BaseFetchErrorCode | (string & {});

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
  const { code, message } = refusal.data;
  return { code, message: message ?? code };
}

/** `path` is below `/sales/`. */
export const salesUrl = (path: string): string =>
  new URL(`/sales/${path}`, SERVER_HOSTS['auth-service']).href;

/**
 * Calls the self-hosted sales service, which the gateway serves beside the
 * sign-in service. It has no generated schema, so `schema` checks the reply.
 */
export async function salesRequest<T>(
  /** Below `/sales/`. */
  path: string,
  schema: z.ZodType<T>,
  init: SafeFetchInit
): Promise<Result<T, ResultError<SalesErrorCode>[]>> {
  const result = await safeFetch<ObjectLike, string & {}>(
    salesUrl(path),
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

/** A file of the service, such as a quote's PDF. */
export async function salesFile(path: string): Promise<Blob> {
  const response = await platformFetch(salesUrl(path), {
    credentials: 'include',
  });
  if (!response.ok) throw new Error(`Sales file: ${response.status}`);
  return response.blob();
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
