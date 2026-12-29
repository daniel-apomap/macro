// Runs the handler against PostgreSQL with the real migration and grants.sql,
// through a login that has only those grants. Set TEST_DATABASE_URL to a
// disposable server whose user may create databases and roles; needs psql.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SignJWT } from 'jose';
import pg from 'pg';
import { grantAdmins } from '../access.ts';
import { createIdentityReader } from '../identity.ts';
import { createHandler } from '../routes.ts';
import { emptyCatalog } from '../shared/catalog.ts';

const origin = 'https://workspace.example.test';
const audience = 'workspace';
const sessionSecret = randomBytes(32).toString('hex');
const tokenIssuer = 'https://tokens.example.test';
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url
);
const migration = readdirSync(migrations).find((file) =>
  file.endsWith('_workspace_sales.sql')
);
const accountTables = new URL(
  '../../workspace-auth/test/fixtures.sql',
  import.meta.url
);

type Person = { id: string; subject: string };

async function workspace(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(
    connectionString,
    'set TEST_DATABASE_URL to a disposable PostgreSQL'
  );
  assert.ok(migration, 'expected the workspace_sales migration');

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
  await owner.query(readFileSync(new URL(migration, migrations), 'utf8'));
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

  const handle = createHandler({
    pool,
    origin,
    today: () => '2027-01-15',
    readIdentity: createIdentityReader({
      origin,
      audience,
      sessionSecret,
      tokenIssuer,
      tokenPublicKey: publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString(),
    }),
  });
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
    return { status: response.status, body: await response.json() };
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
    body?: unknown
  ) =>
    send(
      method,
      path,
      { authorization: `Bearer ${await apiToken(person)}` },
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

  return { owner, pool, join, send, browser, agent, setPermission, teamId };
}

const claims = (person: Person) => ({
  macro_user_id: person.id,
  fusion_user_id: person.subject,
});
const sessionToken = (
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
const apiToken = (person: Person, issuer = tokenIssuer) =>
  new SignJWT(claims(person))
    .setProtectedHeader({ alg: 'RS256', kid: 'macro' })
    .setIssuer(issuer)
    .setExpirationTime('5m')
    .sign(privateKey);

const none = {
  quotes: false,
  stock: false,
  forecast: false,
  discounts: false,
  manage: false,
};
const all = {
  quotes: true,
  stock: true,
  forecast: true,
  discounts: true,
  manage: true,
};
const selection = {
  planId: 'basic',
  billing: 'year',
  sites: 1,
  usage: 0,
  items: [],
  groupId: null,
  promotionIds: [],
  useBundles: true,
  recurringDiscount: null,
  onceDiscount: null,
};
const catalog = {
  ...emptyCatalog,
  plans: [
    {
      id: 'basic',
      name: 'Basic',
      active: true,
      description: '',
      monthlyPrice: 6000,
      yearlyPrice: 5000,
      perSite: false,
      includedItemIds: [],
      usage: null,
    },
  ],
};

test('admins have nothing until the operator grants the first permissions', async (t) => {
  const { pool, join, browser } = await workspace(t);
  const owner = await join('owner', 'owner');
  const admin = await join('admin', 'admin');
  const member = await join('member', 'member');

  assert.deepEqual((await browser(owner, 'GET', '/sales/access')).body, {
    permissions: none,
  });
  assert.equal((await browser(owner, 'GET', '/sales/people')).status, 403);
  assert.equal((await browser(owner, 'GET', '/sales/catalog')).status, 403);

  assert.equal(await grantAdmins(pool), 2);
  assert.deepEqual((await browser(admin, 'GET', '/sales/access')).body, {
    permissions: all,
  });
  assert.deepEqual((await browser(member, 'GET', '/sales/access')).body, {
    permissions: none,
  });
  await assert.rejects(grantAdmins(pool), /already manages/);

  const later = await join('later', 'admin');
  assert.deepEqual((await browser(later, 'GET', '/sales/access')).body, {
    permissions: none,
  });
});

test('only a manager changes permissions, and every change is recorded once', async (t) => {
  const { pool, join, browser, setPermission } = await workspace(t);
  const owner = await join('owner', 'owner');
  await grantAdmins(pool);
  const admin = await join('admin', 'admin');
  const warehouse = await join('warehouse', 'member', false);

  assert.equal(
    (await setPermission(admin, admin, 'manage', true)).body.code,
    'no_permission'
  );
  assert.equal(
    (await setPermission(owner, warehouse, 'quotes', true)).body.code,
    'needs_crm'
  );
  assert.equal(
    (
      await setPermission(
        owner,
        { id: 'macro|gone@example.test', subject: '' },
        'stock',
        true
      )
    ).status,
    404
  );

  await setPermission(owner, warehouse, 'stock', true);
  const repeated = await setPermission(owner, warehouse, 'stock', true);
  const changes = repeated.body.changes.filter(
    (change: { userId: string }) => change.userId === warehouse.id
  );
  assert.equal(changes.length, 1);
  assert.deepEqual(
    { ...changes[0], changedAt: '' },
    {
      userId: warehouse.id,
      permission: 'stock',
      granted: true,
      changedBy: owner.id,
      changedAt: '',
    }
  );
  assert.deepEqual((await browser(warehouse, 'GET', '/sales/access')).body, {
    permissions: { ...none, stock: true },
  });
});

test('someone always keeps the right to manage, even when two managers act at once', async (t) => {
  const { pool, join, setPermission, owner: db } = await workspace(t);
  const first = await join('first', 'owner');
  const second = await join('second', 'admin');
  await grantAdmins(pool);

  const answers = await Promise.all([
    setPermission(first, second, 'manage', false),
    setPermission(second, first, 'manage', false),
  ]);
  // Whoever comes second has just lost the permission to do it.
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 403]);
  const { rows } = await db.query(
    'SELECT user_id FROM workspace_sales.access WHERE manage'
  );
  assert.equal(rows.length, 1);

  const last = rows[0].user_id === first.id ? first : second;
  assert.equal(
    (await setPermission(last, last, 'manage', false)).body.code,
    'last_manager'
  );
});

test('access ends with the membership, a block or the loss of CRM access', async (t) => {
  const { pool, join, browser, setPermission, owner: db } = await workspace(t);
  const owner = await join('owner', 'owner');
  await grantAdmins(pool);
  const seller = await join('seller', 'member');
  await setPermission(owner, seller, 'quotes', true);
  await setPermission(owner, seller, 'discounts', true);
  const permissions = async () =>
    (await browser(seller, 'GET', '/sales/access')).body.permissions;
  assert.deepEqual(await permissions(), {
    ...none,
    quotes: true,
    discounts: true,
  });

  await db.query('UPDATE team_user SET crm_access = false WHERE user_id = $1', [
    seller.id,
  ]);
  assert.deepEqual(await permissions(), none);
  await db.query('UPDATE team_user SET crm_access = true WHERE user_id = $1', [
    seller.id,
  ]);

  await db.query('INSERT INTO "BlockedEmail" VALUES (\'seller@example.test\')');
  assert.equal((await browser(seller, 'GET', '/sales/access')).status, 403);
  await db.query('DELETE FROM "BlockedEmail"');

  const { rows } = await db.query(
    'DELETE FROM team_user WHERE user_id = $1 RETURNING team_id',
    [seller.id]
  );
  assert.equal((await browser(seller, 'GET', '/sales/access')).status, 403);
  await db.query(
    "INSERT INTO team_user (user_id, team_id, team_role) VALUES ($1, $2, 'member')",
    [seller.id, rows[0].team_id]
  );
  assert.deepEqual(await permissions(), none);
});

test('a catalogue save needs the current revision and never replaces an old one', async (t) => {
  const { pool, join, browser, teamId } = await workspace(t);
  const owner = await join('owner', 'owner');
  await grantAdmins(pool);
  const save = (baseRevision: number, shippingPrice: number) =>
    browser(owner, 'PUT', '/sales/catalog', {
      baseRevision,
      catalog: { ...catalog, shippingPrice },
    });

  assert.equal(
    (await browser(owner, 'GET', '/sales/catalog')).body.revision,
    0
  );
  const [one, two] = await Promise.all([save(0, 100), save(0, 200)]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  assert.equal((await save(0, 300)).body.code, 'catalog_changed');
  assert.equal((await save(7, 300)).body.code, 'catalog_changed');
  assert.equal((await save(1, 300)).body.revision, 2);

  const broken = {
    ...catalog,
    bundles: [
      { id: 'b', name: 'B', active: true, itemIds: ['x', 'y'], price: 1 },
    ],
  };
  const refused = await browser(owner, 'PUT', '/sales/catalog', {
    baseRevision: 2,
    catalog: broken,
  });
  assert.equal(refused.body.code, 'invalid_request');

  for (const change of [
    'UPDATE workspace_sales.catalog_revisions SET revision = 9',
    'DELETE FROM workspace_sales.catalog_revisions',
    'DELETE FROM workspace_sales.access_changes',
  ])
    await assert.rejects(pool.query(change), /permission denied/);
  const { rows } = await pool.query(
    'SELECT revision FROM workspace_sales.catalog_revisions WHERE team_id = $1 ORDER BY revision',
    [teamId]
  );
  assert.deepEqual(
    rows.map((row) => row.revision),
    [1, 2]
  );
});

test('an agent reads and prices with its person’s permissions but changes nothing', async (t) => {
  const { pool, join, browser, agent, setPermission } = await workspace(t);
  const owner = await join('owner', 'owner');
  await grantAdmins(pool);
  const seller = await join('seller', 'member');
  await browser(owner, 'PUT', '/sales/catalog', { baseRevision: 0, catalog });

  assert.equal(
    (await agent(seller, 'POST', '/sales/price', { selection })).status,
    403
  );
  await setPermission(owner, seller, 'quotes', true);
  const priced = await agent(seller, 'POST', '/sales/price', { selection });
  assert.equal(priced.body.price.total.firstYear, 60000);
  assert.deepEqual([priced.body.revision, priced.body.date], [1, '2027-01-15']);

  const discounted = {
    selection: { ...selection, onceDiscount: { kind: 'percent', percent: 5 } },
  };
  assert.equal(
    (await agent(seller, 'POST', '/sales/price', discounted)).status,
    403
  );
  assert.equal(
    (await agent(owner, 'POST', '/sales/price', discounted)).status,
    200
  );

  assert.equal(
    (await agent(owner, 'PUT', '/sales/catalog', { baseRevision: 1, catalog }))
      .body.code,
    'needs_person'
  );
  const grant = { userId: seller.id, permission: 'manage', granted: true };
  assert.equal(
    (await agent(owner, 'PUT', '/sales/people', grant)).body.code,
    'needs_person'
  );
});

test('refuses credentials it cannot trust', async (t) => {
  const { join, send } = await workspace(t);
  const owner = await join('owner', 'owner');
  const status = async (
    headers: Record<string, string>,
    method = 'GET',
    body?: unknown
  ) => (await send(method, '/sales/access', headers, body)).status;
  const cookie = async (...token: Parameters<typeof sessionToken>) => ({
    cookie: `macro-access-token=${await sessionToken(...token)}`,
  });

  assert.equal(await status(await cookie(owner)), 200);
  assert.equal(await status({}), 401);
  assert.equal(
    await status(await cookie(owner, 'another-secret-of-at-least-32-bytes')),
    401
  );
  assert.equal(await status(await cookie(owner, sessionSecret, 'other')), 401);
  assert.equal(
    await status({
      authorization: `Bearer ${await apiToken(owner, 'https://else.example.test')}`,
    }),
    401
  );
  assert.equal(
    await status({
      ...(await cookie(owner)),
      authorization: `Bearer ${await apiToken(owner)}`,
    }),
    401
  );
  // The right person's address with another account behind it.
  assert.equal(
    await status(await cookie({ ...owner, subject: randomUUID() })),
    403
  );

  const change = { userId: owner.id, permission: 'stock', granted: true };
  const crossOrigin = {
    ...(await cookie(owner)),
    origin: 'https://evil.example.test',
  };
  assert.equal(
    (await send('PUT', '/sales/people', crossOrigin, change)).body.code,
    'wrong_origin'
  );
});
