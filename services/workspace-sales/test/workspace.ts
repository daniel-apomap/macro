// A disposable workspace for the tests: PostgreSQL with the real migrations
// and grants.sql, reached through a login that has only those grants. Set
// TEST_DATABASE_URL to a server whose user may create databases and roles;
// needs psql.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SignJWT } from 'jose';
import pg from 'pg';
import { findKeyOwner } from '../access.ts';
import type { App } from '../app.ts';
import { createIdentityReader } from '../identity.ts';
import { createMacroClient } from '../macro.ts';
import { handleOffer } from '../offer/routes.ts';
import { createHandler } from '../routes.ts';
import { createSecrets } from '../secrets.ts';
import { createDhlClient } from '../shipping/dhl.ts';

export const origin = 'https://workspace.example.test';
const audience = 'workspace';
export const sessionSecret = randomBytes(32).toString('hex');
const tokenIssuer = 'https://tokens.example.test';
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url
);
const migrationFiles = readdirSync(migrations)
  .filter((file) => /_workspace_sales(_\w+)?\.sql$/.test(file))
  .sort();
const accountTables = new URL(
  '../../workspace-auth/test/fixtures.sql',
  import.meta.url
);

export type Person = { id: string; subject: string };

export type Workspace = Awaited<ReturnType<typeof workspace>>;

export async function workspace(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(
    connectionString,
    'set TEST_DATABASE_URL to a disposable PostgreSQL'
  );
  assert.ok(
    migrationFiles.length > 0,
    'expected the workspace_sales migrations'
  );

  const name = `sales_${randomBytes(6).toString('hex')}`;
  const password = randomBytes(24).toString('hex');
  const server = new pg.Pool({ connectionString });
  await server.query(`CREATE DATABASE ${name} TEMPLATE template0`);
  await server.query(
    `CREATE ROLE ${name} LOGIN NOINHERIT PASSWORD '${password}'`
  );

  const ownerUrl = new URL(connectionString);
  ownerUrl.pathname = `/${name}`;
  const loginUrl = new URL(ownerUrl);
  loginUrl.username = name;
  loginUrl.password = password;
  const owner = new pg.Pool({ connectionString: ownerUrl.href });
  const pool = new pg.Pool({ connectionString: loginUrl.href });
  t.after(async () => {
    await Promise.all([owner.end(), pool.end()]);
    await server.query(`DROP DATABASE ${name}`);
    await server.query(`DROP ROLE ${name}`);
    await server.end();
  });

  await owner.query(readFileSync(accountTables, 'utf8'));
  await owner.query('ALTER TABLE "UserApiKey" ADD COLUMN hash bytea UNIQUE');
  // As sqlx does it: one transaction a file.
  for (const file of migrationFiles)
    await owner.query(
      `BEGIN;\n${readFileSync(new URL(file, migrations), 'utf8')}\nCOMMIT;`
    );
  const granted = spawnSync(
    'psql',
    [
      '-Xq',
      ownerUrl.href,
      '-v',
      `sales_role=${name}`,
      '-f',
      fileURLToPath(new URL('../grants.sql', import.meta.url)),
    ],
    { encoding: 'utf8' }
  );
  assert.equal(granted.status, 0, granted.stderr);

  const teamId = randomUUID();
  async function join(
    local: string,
    role: 'owner' | 'admin' | 'member',
    crm = true
  ): Promise<Person> {
    const email = `${local}@example.test`;
    const person = { id: `macro|${email}`, subject: randomUUID() };
    await owner.query('INSERT INTO macro_user (id, email) VALUES ($1, $2)', [
      person.subject,
      email,
    ]);
    await owner.query(
      'INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)',
      [person.id, email, person.subject]
    );
    if (role === 'owner')
      await owner.query(
        "INSERT INTO team (id, owner_id, name, slug) VALUES ($1, $2, 'Team', 'TEAM')",
        [teamId, person.id]
      );
    await owner.query(
      'INSERT INTO team_user (user_id, team_id, team_role, crm_access) VALUES ($1, $2, $3, $4)',
      [person.id, teamId, role, crm]
    );
    return person;
  }

  const clock = { today: '2027-01-15' };
  const macro = standIn();
  const dhl = dhlStandIn();
  const billing = {
    answer: async (_url: URL, _init?: RequestInit): Promise<Response> =>
      new Response(null, { status: 500 }),
  };
  const app: App = {
    pool,
    origin,
    today: () => clock.today,
    secrets: createSecrets(randomBytes(32)),
    macro: createMacroClient({
      storageUrl: 'http://storage.test/dss',
      emailUrl: 'http://email.test',
      internalKey: 'internal',
      fetch: macro.fetch,
    }),
    dhl: createDhlClient(dhl.fetch),
    fetch: ((input: string | URL | Request, init?: RequestInit) =>
      billing.answer(new URL(String(input)), init)) as typeof fetch,
  };
  const handle = createHandler(
    app,
    createIdentityReader({
      origin,
      audience,
      sessionSecret,
      tokenIssuer,
      tokenPublicKey: publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString(),
      findKeyOwner: (hash) => findKeyOwner(pool, hash),
    })
  );
  const send = async (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown
  ) => {
    const response = await handle(
      new Request(origin + path, {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? null : JSON.stringify(body),
      })
    );
    const isJson = response.headers
      .get('content-type')
      ?.startsWith('application/json');
    return {
      status: response.status,
      body: isJson ? await response.json() : await response.arrayBuffer(),
    };
  };
  /** A customer: no session, only the link. */
  const visit = async (url: string, body?: unknown) => {
    const response = await handleOffer(
      app,
      new Request(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers:
          body === undefined
            ? {}
            : { origin, 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
      })
    );
    return {
      status: response.status,
      headers: response.headers,
      text: await response.text(),
    };
  };
  const browser = async (
    person: Person,
    method: string,
    path: string,
    body?: unknown
  ) =>
    send(
      method,
      path,
      { origin, cookie: `macro-access-token=${await sessionToken(person)}` },
      body
    );
  const agent = async (
    person: Person,
    method: string,
    path: string,
    body?: unknown,
    limits?: Parameters<typeof apiToken>[2]
  ) =>
    send(
      method,
      path,
      {
        authorization: `Bearer ${await apiToken(person, undefined, limits)}`,
      },
      body
    );

  const setPermission = (
    actor: Person,
    target: Person,
    permission: string,
    granted: boolean
  ) =>
    browser(actor, 'PUT', '/sales/people', {
      userId: target.id,
      permission,
      granted,
    });

  return {
    app,
    owner,
    pool,
    clock,
    macro,
    dhl,
    billing,
    join,
    send,
    visit,
    browser,
    agent,
    setPermission,
    teamId,
  };
}

type MacroRequest = {
  method: string;
  path: string;
  inbox?: string;
  /** Whom the service acted for; null for the channel's own bot. */
  as: string | null;
  body: unknown;
};

/** Records what the service asks of Macro and answers like its services. */
function standIn() {
  const requests: MacroRequest[] = [];
  const state = {
    requests,
    links: [
      {
        id: '00000000-0000-4000-8000-000000000033',
        email_address: 'sales@example.test',
        is_sync_active: true,
        sync_status: 'UP_TO_DATE',
        needs_reauth: false,
        removing: false,
      },
    ],
    delivery: null as string | null,
    submissions: 0,
    /** Answers every request with this status while set. */
    failWith: undefined as number | undefined,
    /** Deals the company already has, as `record-entries` returns them. */
    deals: [] as unknown[],
    dealId: randomUUID(),
    pipelines: [] as unknown[],
    personalChannelId: randomUUID(),
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      requests.push({
        method: init?.method ?? 'GET',
        path: url.pathname,
        ...(headers.has('x-email-link-id')
          ? { inbox: headers.get('x-email-link-id') ?? '' }
          : {}),
        as: headers.get('x-internal-macro-user-id'),
        body: JSON.parse(String(init?.body ?? 'null')),
      });
      if (state.failWith)
        return new Response('refused', { status: state.failWith });
      if (url.pathname === '/email/links')
        return Response.json({ links: state.links });
      if (url.pathname.endsWith('/items/soup/graphql')) {
        const { query } = JSON.parse(String(init?.body));
        if (query.startsWith('query'))
          return Response.json({
            data: {
              user: {
                emailSendAttempt: state.delivery
                  ? { status: state.delivery }
                  : null,
              },
            },
          });
        state.submissions++;
        state.delivery = 'ACCEPTED';
        return Response.json({
          data: { sendEmailAttempt: { attempt: { status: state.delivery } } },
        });
      }
      if (url.pathname.endsWith('/record-entries'))
        return Response.json(state.deals);
      if (url.pathname.endsWith('/pipelines/details'))
        return Response.json(state.pipelines);
      if (/\/pipelines\/[^/]+\/rows$/.test(url.pathname)) {
        const { rowIds } = JSON.parse(String(init?.body));
        return Response.json({
          rows: rowIds.includes(state.dealId) ? [{ rowId: state.dealId }] : [],
        });
      }
      if (url.pathname.endsWith('/channels'))
        return Response.json({ id: state.personalChannelId });
      if (url.pathname.endsWith('/entries') && init?.method === 'POST')
        return Response.json({
          added: [{ entryId: state.dealId, fields: {} }],
        });
      if (url.pathname.endsWith('/bots/scoped'))
        return Response.json({ bot_token: 'bot-token' });
      return Response.json({});
    }) as typeof fetch,
  };
  return state;
}

const claims = (person: Person) => ({
  macro_user_id: person.id,
  fusion_user_id: person.subject,
});
export const sessionToken = (
  person: Person,
  secret = sessionSecret,
  kid = 'workspace-session'
) =>
  new SignJWT(claims(person))
    .setProtectedHeader({ alg: 'HS256', kid })
    .setIssuer(origin)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(secret));
export const apiToken = (
  person: Person,
  issuer = tokenIssuer,
  /** What the harness adds for a run that may do less than the person. */
  limits: { agent_scope?: string; artifact_id?: string } = {}
) =>
  new SignJWT({ ...claims(person), ...limits })
    .setProtectedHeader({ alg: 'RS256', kid: 'macro' })
    .setIssuer(issuer)
    .setExpirationTime('5m')
    .sign(privateKey);

/** DHL's sign-in and shipping API, as far as the service uses them. */
function dhlStandIn() {
  const state = {
    requests: [] as { method: string; url: URL; body: unknown }[],
    /** Refuses the next labels with these words. */
    refuseWith: undefined as string | undefined,
    /** Runs after a label was made and before the service hears of it. */
    onLabel: async () => {},
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const isSignIn = url.pathname.endsWith('/token');
      const body = String(init?.body ?? 'null');
      state.requests.push({
        method: init?.method ?? 'GET',
        url,
        body: isSignIn
          ? Object.fromEntries(new URLSearchParams(body))
          : JSON.parse(body),
      });
      if (isSignIn) return Response.json({ access_token: 'token' });
      if (init?.method === 'DELETE') return Response.json({});
      if (state.refuseWith)
        return Response.json(
          {
            status: { title: 'Bad Request', status: 400 },
            items: [
              {
                sstatus: { title: 'Bad Request', status: 400 },
                validationMessages: [
                  {
                    validationMessage: state.refuseWith,
                    validationState: 'Error',
                  },
                ],
              },
            ],
          },
          { status: 400 }
        );
      await state.onLabel();
      return Response.json({
        status: { title: 'OK', status: 200 },
        items: [
          {
            shipmentNo: '00340434161094000001',
            sstatus: { title: 'OK', status: 200 },
            label: { b64: Buffer.from('%PDF-label').toString('base64') },
          },
        ],
      });
    }) as typeof fetch,
  };
  return state;
}
