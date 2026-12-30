import { z } from 'zod';
import type { Member } from './access.ts';
import type { App } from './app.ts';
import { RequestError } from './errors.ts';
import type { Identity } from './identity.ts';

export type Call = {
  app: App;
  identity: Identity;
  member: Member;
  /** The `:id` of the path. */
  id: string;
  body: unknown;
};

export type Route = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** One segment may be `:id`, a UUID. */
  path: string;
  /**
   * Who may call it. Agents read, calculate and draft. Scripts with a
   * person's API key do that and keep the stock. What customers notice or
   * what cannot be undone needs a person in the browser.
   */
  by: 'person' | 'person or script' | 'person, script or agent';
  /** Changes nothing although it is not a GET. */
  isRead?: boolean;
  /** A plain value is sent as JSON. */
  run(call: Call): Promise<unknown>;
};

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Finds the route for a request, and the id in its path. */
export function createRouter(routes: Route[]) {
  const compiled = routes.map((route) => ({
    route,
    pattern: new RegExp(`^${route.path.replace(':id', `(?<id>${uuid})`)}$`),
  }));
  return (method: string, path: string) => {
    for (const { route, pattern } of compiled) {
      if (route.method !== method) continue;
      const match = pattern.exec(path);
      if (match) return { route, id: match.groups?.id ?? '' };
    }
    return undefined;
  };
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new RequestError(
    400,
    'invalid_request',
    z.prettifyError(parsed.error).slice(0, 1000)
  );
}

export const pdfResponse = (name: string, pdf: Buffer) =>
  new Response(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${name}"`,
      'cache-control': 'no-store',
    },
  });
