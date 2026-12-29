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
import { selectionSchema } from './shared/catalog.ts';
import { catalogOn, priceSelection } from './shared/pricing.ts';
import { stockRoutes } from './stock/routes.ts';

const priceRequestSchema = z.strictObject({ selection: selectionSchema });

const baseRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/access',
    by: 'person or agent',
    run: async ({ member }) => ({ permissions: member.permissions }),
  },
  {
    method: 'GET',
    path: '/sales/people',
    by: 'person or agent',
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
    by: 'person or agent',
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
    by: 'person or agent',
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
    by: 'person or agent',
    run: async ({ app, member }) => {
      requirePermission(member, 'forecast');
      return readForecast(app, member.teamId);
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

const findRoute = createRouter([
  ...baseRoutes,
  ...settingsRoutes,
  ...quoteRoutes,
  ...stockRoutes,
  ...forecastRoutes,
]);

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
      if (route.by === 'person' && identity.via !== 'browser')
        throw new RequestError(
          403,
          'needs_person',
          'Only a person in the app can do this'
        );
      // The gateway checks this as well. Agents have no browser to misuse.
      const isChange = route.method !== 'GET';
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
