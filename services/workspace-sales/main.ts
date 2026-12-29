// The Kubernetes entrypoint (`serve`) and the operator's commands:
//   node main.ts grant-admins               first permissions of an installation
//   node main.ts import-catalog < file.json a new catalogue revision
import http from 'node:http';
import { text } from 'node:stream/consumers';
import pg from 'pg';
import { grantAdmins, soleTeam } from './access.ts';
import { readCatalog, saveCatalog } from './catalog-store.ts';
import { createIdentityReader } from './identity.ts';
import { createHandler } from './routes.ts';
import { catalogSchema } from './shared/catalog.ts';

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
  const handle = createHandler({
    pool,
    origin,
    today: () => calendar.format(new Date()),
    readIdentity: createIdentityReader({
      origin,
      audience: required('WORKSPACE_JWT_AUDIENCE'),
      sessionSecret: required('WORKSPACE_JWT_SECRET'),
      tokenIssuer: required('MACRO_API_TOKEN_ISSUER'),
      tokenPublicKey: required('MACRO_API_TOKEN_PUBLIC_KEY'),
    }),
  });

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
        ]) {
          const value = incoming.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        const response = await handle(
          new Request(origin + incoming.url, {
            method: incoming.method ?? 'GET',
            headers,
            body: length ? Buffer.concat(chunks) : null,
          })
        );
        outgoing.writeHead(
          response.status,
          Object.fromEntries(response.headers)
        );
        outgoing.end(await response.text());
      } catch {
        console.error('Sales connection failed');
        if (!outgoing.headersSent) outgoing.writeHead(400);
        outgoing.end();
      }
    }
  );

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(8080, '0.0.0.0');
    process.once('SIGTERM', resolve);
    process.once('SIGINT', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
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
