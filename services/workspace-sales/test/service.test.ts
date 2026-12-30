// Access and catalogue against PostgreSQL. See workspace.ts for what it needs.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { grantAdmins } from '../access.ts';
import { emptyCatalog } from '../shared/catalog.ts';
import {
  apiToken,
  sessionSecret,
  sessionToken,
  workspace,
} from './workspace.ts';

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

test('an API key drafts like an agent of its owner until it is deleted', async (t) => {
  const { pool, owner: db, join, browser, agent, send } = await workspace(t);
  const owner = await join('owner', 'owner');
  await grantAdmins(pool);
  await browser(owner, 'PUT', '/sales/catalog', { baseRevision: 0, catalog });
  const key = `mak_${randomBytes(32).toString('hex')}`;
  const headers = { 'x-macro-user-api-key': key };
  const status = async (sent: Record<string, string>) =>
    (await send('GET', '/sales/access', sent)).status;

  assert.equal(await status(headers), 401);
  await db.query('INSERT INTO "UserApiKey" (user_id, hash) VALUES ($1, $2)', [
    owner.id,
    createHash('sha256').update(key).digest(),
  ]);
  assert.deepEqual((await send('GET', '/sales/access', headers)).body, {
    permissions: all,
  });
  assert.equal(
    (await send('POST', '/sales/price', headers, { selection })).body.price
      .total.firstYear,
    60000
  );
  const change = { userId: owner.id, permission: 'stock', granted: false };
  assert.equal(
    (await send('PUT', '/sales/people', headers, change)).body.code,
    'needs_person'
  );
  // Scripts keep the stock; agents only read it.
  const product = {
    name: 'Reader',
    supplier: '',
    purchasePrice: 0,
    minimum: 0,
    hasSerials: false,
    isActive: true,
    items: [],
  };
  const stock = await send('POST', '/sales/products', headers, product);
  const count = `/sales/products/${stock.body.products[0].id}/count`;
  const counted = { counted: 7, note: 'Script' };
  assert.equal(
    (await send('POST', count, headers, counted)).body.products[0].onHand,
    7
  );
  assert.equal(
    (await agent(owner, 'POST', count, counted)).body.code,
    'needs_person'
  );
  assert.equal(await status({ 'x-macro-user-api-key': key.slice(0, -1) }), 401);
  assert.equal(
    await status({
      ...headers,
      cookie: `macro-access-token=${await sessionToken(owner)}`,
    }),
    401
  );

  await db.query('DELETE FROM "UserApiKey"');
  assert.equal(await status(headers), 401);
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
