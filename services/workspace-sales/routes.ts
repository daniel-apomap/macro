import { z } from 'zod';
import {
  changePermission,
  listAccess,
  permissionChangeSchema,
  readMember,
  requirePermission,
} from './access.ts';
import type { App } from './app.ts';
import { readForecast, refreshBilling } from './billing/forecast.ts';
import {
  catalogChangeSchema,
  readCatalog,
  saveCatalog,
} from './catalog-store.ts';
import { RequestError } from './errors.ts';
import type { Identity } from './identity.ts';
import { quoteRoutes } from './quotes/routes.ts';
import { createRouter, parseBody, type Route } from './router.ts';
import { settingsRoutes } from './settings-routes.ts';
import {
  type Access,
  type ForecastMonths,
  priceRequestSchema,
} from './shared/api.ts';
import { forecast } from './shared/forecast.ts';
import { catalogOn, priceSelection } from './shared/pricing.ts';
import { stockRoutes } from './stock/routes.ts';

const baseRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/access',
    by: 'person, script or agent',
    run: async ({ member }): Promise<Access> => ({
      permissions: member.permissions,
    }),
  },
  {
    method: 'GET',
    path: '/sales/people',
    by: 'person',
    run: async ({ app, member }) => {
      requirePermission(member, 'manage');
      return listAccess(app.pool, member.teamId);
    },
  },
  {
    method: 'PUT',
    path: '/sales/people',
    by: 'person',
    run: async ({ app, identity, body }) =>
      changePermission(
        app.pool,
        identity,
        parseBody(permissionChangeSchema, body)
      ),
  },
  {
    method: 'GET',
    path: '/sales/catalog',
    by: 'person, script or agent',
    run: async ({ app, member }) => {
      requirePermission(member, 'quotes', 'manage');
      return readCatalog(app.pool, member.teamId);
    },
  },
  {
    method: 'PUT',
    path: '/sales/catalog',
    by: 'person',
    run: async ({ app, member, body }) => {
      requirePermission(member, 'manage');
      return saveCatalog(
        app.pool,
        member.teamId,
        member.userId,
        parseBody(catalogChangeSchema, body)
      );
    },
  },
  {
    method: 'POST',
    path: '/sales/price',
    by: 'person, script or agent',
    isRead: true,
    run: async ({ app, member, body }) => {
      requirePermission(member, 'quotes');
      const { selection } = parseBody(priceRequestSchema, body);
      if (selection.recurringDiscount || selection.onceDiscount)
        requirePermission(member, 'discounts');
      const date = app.today();
      const { revision, catalog } = await readCatalog(app.pool, member.teamId);
      return {
        revision,
        date,
        price: priceSelection(selection, catalogOn(catalog, date)),
      };
    },
  },
];

const forecastRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/forecast',
    by: 'person',
    run: async ({ app, member }) => {
      requirePermission(member, 'forecast');
      return readForecast(app, member.teamId);
    },
  },
  {
    // The result alone: agents need no customer's address or contract.
    method: 'GET',
    path: '/sales/forecast/months',
    by: 'person, script or agent',
    run: async ({ app, member }): Promise<ForecastMonths> => {
      requirePermission(member, 'forecast');
      const input = await readForecast(app, member.teamId);
      const { provider, fetchedAt } = input;
      return { ...forecast(input, {}), provider, fetchedAt };
    },
  },
  {
    method: 'POST',
    path: '/sales/forecast/refresh',
    by: 'person',
    run: async ({ app, member, body }) => {
      requirePermission(member, 'forecast', 'manage');
      parseBody(z.strictObject({}), body);
      await refreshBilling(app, member.teamId);
      return {};
    },
  },
];

export const routes: Route[] = [
  ...baseRoutes,
  ...settingsRoutes,
  ...quoteRoutes,
  ...stockRoutes,
  ...forecastRoutes,
];
const findRoute = createRouter(routes);

const callers: Record<Route['by'], Identity['via'][]> = {
  person: ['browser'],
  'person or script': ['browser', 'key'],
  'person, script or agent': ['browser', 'key', 'agent'],
};

function reply(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

export function createHandler(
  app: App,
  readIdentity: (request: Request) => Promise<Identity>
) {
  return async function handle(request: Request): Promise<Response> {
    const found = findRoute(request.method, new URL(request.url).pathname);
    try {
      if (!found) throw new RequestError(404, 'not_found', 'No such route');
      const { route, id } = found;
      const identity = await readIdentity(request);
      if (!callers[route.by].includes(identity.via))
        throw new RequestError(
          403,
          'needs_person',
          'Only a person in the app can do this'
        );
      const isChange = route.method !== 'GET';
      if (isChange && !route.isRead && identity.isReadOnly)
        throw new RequestError(403, 'read_only', 'This run may only read');
      // The gateway checks this as well. Agents have no browser to misuse.
      if (
        isChange &&
        identity.via === 'browser' &&
        request.headers.get('origin') !== app.origin
      )
        throw new RequestError(403, 'wrong_origin', 'Cross-origin change');

      const member = await readMember(app.pool, identity);
      const hasBody = route.method === 'POST' || route.method === 'PUT';
      const body = hasBody ? await readJson(request) : undefined;
      const result = await route.run({ app, identity, member, id, body });
      return result instanceof Response ? result : reply(200, result);
    } catch (error) {
      if (error instanceof RequestError)
        return reply(error.status, {
          code: error.code,
          message: error.message,
        });
      // Never log a request, credential or connection string.
      console.error(
        'Sales request failed:',
        error instanceof Error ? error.name : 'unknown'
      );
      return reply(503, { code: 'unavailable', message: 'Try again' });
    }
  };
}

async function readJson(request: Request): Promise<unknown> {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim() !==
    'application/json'
  )
    throw new RequestError(415, 'invalid_request', 'Expected JSON');
  try {
    return await request.json();
  } catch {
    throw new RequestError(400, 'invalid_request', 'Invalid JSON');
  }
}
