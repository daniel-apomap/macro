import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll } from '../profile.mjs';

const origin = 'https://workspace.example.test';
const path = '/auth/team';
const migrations = new URL(
  '../../../crates/macro_db_client/migrations/',
  import.meta.url
);
const migration = readdirSync(migrations).find((file) =>
  file.endsWith('_add_workspace_team_bootstrap.sql')
);

async function workspace(t) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'set TEST_DATABASE_URL to disposable PostgreSQL');
  assert.ok(migration, 'expected the MacroDB bootstrap migration');
  const testDatabase = `bootstrap_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString });
  const pools = [];
  let created = false;
  t.after(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    try {
      if (created) await admin.query(`DROP DATABASE ${testDatabase}`);
    } finally {
      await admin.end();
    }
  });
  // The production function qualifies its schemas. Use a fresh database
  // rather than changing the schema of the database the test was pointed at.
  await admin.query(`CREATE DATABASE ${testDatabase} TEMPLATE template0`);
  created = true;
  const url = new URL(connectionString);
  url.pathname = `/${testDatabase}`;
  const pool = (options) => {
    const db = new pg.Pool({
      connectionString: url.href,
      options,
      statement_timeout: 5000,
    });
    pools.push(db);
    return db;
  };
  const db = pool('-c search_path=public');
  const authDb = pool('-c search_path=otp');
  await db.query('CREATE SCHEMA otp');
  await db.query(
    readFileSync(new URL('./fixtures.sql', import.meta.url), 'utf8')
  );
  await db.query(readFileSync(new URL(migration, migrations), 'utf8'));

  const inbox = new Map();
  const config = {
    origin,
    authDb,
    macroDb: db,
    settingsDb: db,
    tenant: 'workspace',
    audience: 'workspace-api',
    sessionSecret: randomBytes(32).toString('hex'),
    accessSecret: randomBytes(32).toString('hex'),
    deliver: async (email, code) => {
      inbox.set(email, code);
    },
    deliverInvite: async () => {
      throw new Error('Relay unavailable');
    },
  };
  await (await getMigrations(authOptions(config))).runMigrations();
  const handle = workspaceAuth(config);
  let browserNumber = 0;
  function browser() {
    const peer = `127.0.0.${++browserNumber}`;
    const cookies = new Map();
    async function request(route, method = 'GET', body, extraHeaders) {
      const headers = new Headers({
        origin,
        cookie: [...cookies]
          .map(([key, value]) => `${key}=${value}`)
          .join('; '),
        'content-type': 'application/json',
      });
      for (const [key, value] of Object.entries(extraHeaders ?? {})) {
        if (value == null) headers.delete(key);
        else headers.set(key, value);
      }
      const response = await handle(
        new Request(origin + route, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        peer
      );
      for (const cookie of response.headers.getSetCookie()) {
        const item = cookie.split(';')[0];
        const eq = item.indexOf('=');
        cookies.set(item.slice(0, eq), item.slice(eq + 1));
      }
      return response;
    }
    return { request, cookies };
  }

  async function enrollPerson(email) {
    const subject = randomUUID();
    const id = `macro|${email}`;
    await db.query('INSERT INTO macro_user (id, email) VALUES ($1, $2)', [
      subject,
      email,
    ]);
    await db.query(
      'INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)',
      [id, email, subject]
    );
    await db.query(
      'INSERT INTO macro_user_email_verification VALUES ($1, $2, true)',
      [subject, email]
    );
    await enroll(authDb, db, subject, email);
    const client = browser();
    assert.equal(
      (await client.request('/auth/login/passwordless', 'POST', { email }))
        .status,
      200
    );
    const code = inbox.get(email);
    assert.ok(code);
    assert.equal(
      (await client.request('/auth/login/verify-code', 'POST', { email, code }))
        .status,
      200
    );
    return { ...client, id, subject, email };
  }

  async function designate({ subject }) {
    await db.query(
      'INSERT INTO workspace_auth.team_bootstrap (operator_subject) VALUES ($1)',
      [subject]
    );
  }

  return { authDb, browser, db, designate, enrollPerson };
}

test('team creation requires an operator-designated verified session and exact origin', async (t) => {
  const { authDb, browser, db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  const visitor = await enrollPerson('visitor@example.test');
  const body = { name: 'Private Team' };
  assert.equal((await operator.request(path, 'POST', body)).status, 403);
  await designate(operator);
  assert.equal((await visitor.request(path, 'POST', body)).status, 403);
  assert.equal(
    (await operator.request(path, 'POST', body, { origin: null })).status,
    403
  );
  assert.equal(
    (
      await operator.request(path, 'POST', body, {
        origin: 'https://other.example.test',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await operator.request(path, 'POST', body, {
        authorization: 'Bearer unused',
      })
    ).status,
    403
  );
  const accessCookie = operator.cookies.get('macro-access-token');
  assert.ok(accessCookie);
  assert.equal(
    (
      await browser().request(path, 'POST', body, {
        cookie: `macro-access-token=${accessCookie}`,
      })
    ).status,
    401
  );
  assert.equal(
    (await operator.request(path, 'POST', { ...body, owner_id: visitor.id }))
      .status,
    400
  );
  assert.equal(
    (
      await operator.request(path, 'POST', {
        ...body,
        allow_domain_join: 'true',
      })
    ).status,
    400
  );
  await authDb.query('DELETE FROM session WHERE "userId" = $1', [
    operator.subject,
  ]);
  assert.equal((await operator.request(path, 'POST', body)).status, 401);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
});

test('concurrent creation and replay keep one unbilled owner and the first team name', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  await designate(operator);
  const body = { name: '  Private - Team  ', allow_domain_join: true };
  const responses = await Promise.all([
    operator.request(path, 'POST', body),
    operator.request(path, 'POST', body),
  ]);
  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200]
  );
  const [created, replay] = await Promise.all(
    responses.map((res) => res.json())
  );
  assert.match(created.id, /^[a-f0-9-]{14}7/);
  assert.deepEqual(created, {
    id: created.id,
    name: 'Private - Team',
    slug: 'PRIVATE_TEAM',
    owner_id: operator.id,
    crm_enabled: true,
    auto_join_domain: null,
    enterprise: false,
    allow_non_admin_invites: false,
    default_link_share: 'TEAM',
    language: null,
  });
  assert.deepEqual(replay, created);
  const roster = await (await operator.request(path)).json();
  assert.deepEqual(roster.team, created);
  assert.deepEqual(
    roster.members.map(({ user_id, role }) => [user_id, role]),
    [[operator.id, 'owner']]
  );
  assert.deepEqual(
    (
      await db.query(
        'SELECT paying, subscription_id, seat_count, auto_join_domain, allow_non_admin_invites FROM team'
      )
    ).rows,
    [
      {
        paying: false,
        subscription_id: null,
        seat_count: 1,
        auto_join_domain: null,
        allow_non_admin_invites: false,
      },
    ]
  );
  assert.equal((await db.query('SELECT 1 FROM "RolesOnUsers"')).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM comms_channels')).rowCount, 0);
  assert.equal(
    (await operator.request(path, 'POST', { name: 'Another name' })).status,
    409
  );

  assert.equal(
    (
      await operator.request(`${path}/invite`, 'POST', {
        invites: [{ email: 'invitee@example.test' }],
      })
    ).status,
    502
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team')).rows[0].seat_count,
    1
  );
  assert.equal((await db.query('SELECT 1 FROM team_user')).rowCount, 1);
  assert.equal((await db.query('SELECT 1 FROM team_invite')).rowCount, 1);

  assert.equal(
    (await operator.request(path, 'PATCH', { name: 'Renamed team' })).status,
    204
  );
  const retried = await (await operator.request(path, 'POST', body)).json();
  assert.equal(retried.id, created.id);
  assert.equal(retried.name, 'Renamed team');
  await db.query(
    'UPDATE workspace_auth.team_bootstrap SET operator_subject = NULL'
  );
  assert.equal((await operator.request(path, 'POST', body)).status, 403);
});

test('existing teams and a retired bootstrap do not permit a new team', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  const incumbent = await enrollPerson('incumbent@example.test');
  await designate(operator);
  const original = randomUUID();
  await db.query(
    "INSERT INTO team (id, name, slug, owner_id, seat_count) VALUES ($1, 'Existing', 'EXISTING', $2, 2)",
    [original, incumbent.id]
  );
  await db.query(
    "INSERT INTO team_user (user_id, team_id, team_role) VALUES ($1, $3, 'owner'), ($2, $3, 'member')",
    [incumbent.id, operator.id, original]
  );
  const body = { name: 'New team' };
  assert.equal((await operator.request(path, 'POST', body)).status, 409);
  assert.deepEqual(
    (
      await db.query(
        'SELECT team_id, team_role FROM team_user WHERE user_id = $1',
        [operator.id]
      )
    ).rows,
    [{ team_id: original, team_role: 'member' }]
  );

  await db.query('DELETE FROM team_user; DELETE FROM team');
  await db.query(
    "ALTER TABLE team_user ADD CONSTRAINT deny_owner CHECK (team_role <> 'owner')"
  );
  assert.equal((await operator.request(path, 'POST', body)).status, 503);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
  assert.equal(
    (await db.query('SELECT team_id FROM workspace_auth.team_bootstrap'))
      .rows[0].team_id,
    null
  );
  await db.query('ALTER TABLE team_user DROP CONSTRAINT deny_owner');

  const created = await operator.request(path, 'POST', body);
  assert.equal(created.status, 200);
  await db.query('DELETE FROM team_user; DELETE FROM team');
  assert.equal((await operator.request(path, 'POST', body)).status, 409);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
});
