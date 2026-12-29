import type { Pool } from 'pg';
import { z } from 'zod';
import {
  changePermission,
  listAccess,
  type Member,
  permissionChangeSchema,
  readMember,
  requirePermission,
} from './access.ts';
import {
  catalogChangeSchema,
  readCatalog,
  saveCatalog,
} from './catalog-store.ts';
import { RequestError } from './errors.ts';
import type { Identity } from './identity.ts';
import { selectionSchema } from './shared/catalog.ts';
import { catalogOn, priceSelection } from './shared/pricing.ts';

type Call = {
  pool: Pool;
  identity: Identity;
  member: Member;
  body: unknown;
  today: string;
};
type Route = {
  /** Changes what others see, so only a person in the browser may do it. */
  changes: boolean;
  run(call: Call): Promise<unknown>;
};

const priceRequestSchema = z.strictObject({ selection: selectionSchema });

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new RequestError(
    400,
    'invalid_request',
    z.prettifyError(parsed.error).slice(0, 1000)
  );
}

const routes = new Map<string, Route>([
  [
    'GET /sales/access',
    {
      changes: false,
      run: async ({ member }) => ({ permissions: member.permissions }),
    },
  ],
  [
    'GET /sales/people',
    {
      changes: false,
      run: async ({ pool, member }) => {
        requirePermission(member, 'manage');
        return listAccess(pool, member.teamId);
      },
    },
  ],
  [
    'PUT /sales/people',
    {
      changes: true,
      run: async ({ pool, identity, body }) =>
        changePermission(
          pool,
          identity,
          parseBody(permissionChangeSchema, body)
        ),
    },
  ],
  [
    'GET /sales/catalog',
    {
      changes: false,
      run: async ({ pool, member }) => {
        requirePermission(member, 'quotes', 'manage');
        return readCatalog(pool, member.teamId);
      },
    },
  ],
  [
    'PUT /sales/catalog',
    {
      changes: true,
      run: async ({ pool, member, body }) => {
        requirePermission(member, 'manage');
        return saveCatalog(
          pool,
          member.teamId,
          member.userId,
          parseBody(catalogChangeSchema, body)
        );
      },
    },
  ],
  [
    'POST /sales/price',
    {
      changes: false,
      run: async ({ pool, member, body, today }) => {
        requirePermission(member, 'quotes');
        const { selection } = parseBody(priceRequestSchema, body);
        if (selection.recurringDiscount || selection.onceDiscount)
          requirePermission(member, 'discounts');
        const { revision, catalog } = await readCatalog(pool, member.teamId);
        return {
          revision,
          date: today,
          price: priceSelection(selection, catalogOn(catalog, today)),
        };
      },
    },
  ],
]);

function reply(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

export function createHandler(options: {
  pool: Pool;
  origin: string;
  readIdentity: (request: Request) => Promise<Identity>;
  /** The workspace's calendar date, YYYY-MM-DD. */
  today: () => string;
}) {
  const { pool, origin, readIdentity, today } = options;

  return async function handle(request: Request): Promise<Response> {
    const route = routes.get(
      `${request.method} ${new URL(request.url).pathname}`
    );
    try {
      if (!route) throw new RequestError(404, 'not_found', 'No such route');
      const identity = await readIdentity(request);
      if (route.changes) {
        if (identity.via !== 'browser')
          throw new RequestError(
            403,
            'needs_person',
            'Only a person in the app can change this'
          );
        if (request.headers.get('origin') !== origin)
          throw new RequestError(403, 'wrong_origin', 'Cross-origin change');
      }

      const member = await readMember(pool, identity);
      const body =
        request.method === 'GET' ? undefined : await readJson(request);
      return reply(
        200,
        await route.run({ pool, identity, member, body, today: today() })
      );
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
