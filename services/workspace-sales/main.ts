// The Kubernetes entrypoint (`serve`) and the operator's commands:
//   node main.ts grant-admins               first permissions of an installation
//   node main.ts import-catalog < file.json a new catalogue revision
import http from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { findKeyOwner, grantAdmins, soleTeam } from './access.ts';
import type { App } from './app.ts';
import { readCatalog, saveCatalog } from './catalog-store.ts';
import { apiKeyHeader, createIdentityReader } from './identity.ts';
import { createMacroClient } from './macro.ts';
import { handleOffer } from './offer/routes.ts';
import { quoteTasks } from './quotes/handover.ts';
import { createHandler } from './routes.ts';
import { createSecrets } from './secrets.ts';
import { catalogSchema } from './shared/catalog.ts';
import { createDhlClient } from './shipping/dhl.ts';
import { orderTasks } from './stock/handover.ts';
import { runDueTasks } from './tasks.ts';

const bodyLimit = 2 * 1024 * 1024;

function required(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Missing ${name}`);
  return value;
}

function httpsOrigin(name: string): string {
  const origin = required(name);
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw new Error(`${name} must be the canonical HTTPS origin`);
  return origin;
}

async function serve(pool: pg.Pool): Promise<void> {
  const origin = httpsOrigin('WORKSPACE_ORIGIN');
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.WORKSPACE_TIME_ZONE ?? 'Europe/Berlin',
  });
  const app: App = {
    pool,
    origin,
    today: () => calendar.format(new Date()),
    secrets: createSecrets(Buffer.from(required('SALES_SECRET_KEY'), 'base64')),
    macro: createMacroClient({
      storageUrl: required('WORKSPACE_STORAGE_URL'),
      emailUrl: process.env.WORKSPACE_EMAIL_URL || null,
      internalKey: required('INTERNAL_API_KEY'),
    }),
    dhl: createDhlClient(),
    fetch,
  };
  const handle = createHandler(
    app,
    createIdentityReader({
      origin,
      audience: required('WORKSPACE_JWT_AUDIENCE'),
      sessionSecret: required('WORKSPACE_JWT_SECRET'),
      tokenIssuer: required('MACRO_API_TOKEN_ISSUER'),
      tokenPublicKey: required('MACRO_API_TOKEN_PUBLIC_KEY'),
      findKeyOwner: (hash) => findKeyOwner(pool, hash),
    })
  );

  const server = http.createServer(
    { requestTimeout: 10_000, maxHeaderSize: 16_384 },
    async (incoming, outgoing) => {
      try {
        if (incoming.url === '/health') {
          outgoing.writeHead(200).end();
          return;
        }

        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of incoming) {
          length += chunk.length;
          if (length > bodyLimit) {
            outgoing.writeHead(413).end();
            return;
          }
          chunks.push(chunk);
        }

        const headers = new Headers();
        for (const name of [
          'authorization',
          'content-type',
          'cookie',
          'origin',
          apiKeyHeader,
        ]) {
          const value = incoming.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        const request = new Request(origin + incoming.url, {
          method: incoming.method ?? 'GET',
          headers,
          body: length ? Buffer.concat(chunks) : null,
        });
        const response = incoming.url?.startsWith('/offer/')
          ? await handleOffer(app, request)
          : await handle(request);
        outgoing.writeHead(
          response.status,
          Object.fromEntries(response.headers)
        );
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        console.error('Sales connection failed');
        if (!outgoing.headersSent) outgoing.writeHead(400);
        outgoing.end();
      }
    }
  );

  const stopTasks = startTasks(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(8080, '0.0.0.0');
    process.once('SIGTERM', resolve);
    process.once('SIGINT', resolve);
  });
  await stopTasks();
  await new Promise((resolve) => server.close(resolve));
}

const taskPause = 5000;

/** Works through due tasks until the returned function has stopped it. */
function startTasks(app: App): () => Promise<void> {
  const stop = new AbortController();
  const handlers = { ...quoteTasks(app), ...orderTasks(app) };
  const run = async () => {
    while (!stop.signal.aborted) {
      await runDueTasks(app.pool, handlers).catch(() =>
        console.error('Sales tasks failed')
      );
      await setTimeout(taskPause, undefined, { signal: stop.signal }).catch(
        () => undefined
      );
    }
  };
  const running = run();
  return async () => {
    stop.abort();
    await running;
  };
}

async function importCatalog(pool: pg.Pool): Promise<void> {
  const catalog = catalogSchema.parse(JSON.parse(await text(process.stdin)));
  const teamId = await soleTeam(pool);
  const { revision: baseRevision } = await readCatalog(pool, teamId);
  const saved = await saveCatalog(pool, teamId, 'operator', {
    baseRevision,
    catalog,
  });
  console.log(`Saved catalogue revision ${saved.revision}`);
}

const command = process.argv[2];
const pool = new pg.Pool({
  connectionString: required('DATABASE_URL'),
  max: 8,
  connectionTimeoutMillis: 5000,
  statement_timeout: 5000,
  idle_in_transaction_session_timeout: 10_000,
});
// An idle connection can fail outside a request; the next one reconnects.
pool.on('error', () => console.error('Sales database connection lost'));

try {
  switch (command) {
    case 'serve':
      await serve(pool);
      break;
    case 'grant-admins':
      console.log(
        `Granted all permissions to ${await grantAdmins(pool)} admins`
      );
      break;
    case 'import-catalog':
      await importCatalog(pool);
      break;
    default:
      throw new Error('Expected serve, grant-admins or import-catalog');
  }
} finally {
  await pool.end();
}
