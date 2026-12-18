// Real MacroDB migrations and grants.sql, provisioned for two NOINHERIT
// runtime roles in a fresh database. Needs psql and a test admin that can
// create databases and login roles.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll } from '../profile.mjs';

export const origin = 'https://workspace.example.test';
const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url
);
const migrationFiles = readdirSync(migrations);
const bootstrapMigration = migrationFiles.find((file) =>
  file.endsWith('_add_workspace_team_bootstrap.sql')
);
const removalMigration = migrationFiles.find((file) =>
  file.endsWith('_remove_workspace_team_member.sql')
);
const featureMigration = migrationFiles.find((file) =>
  file.endsWith('_workspace_feature_flags.sql')
);
const aiModelMigration = migrationFiles.find((file) =>
  file.endsWith('_workspace_ai_model_policy.sql')
);

export async function addPrimary(db, email) {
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
  return { id, subject, email };
}

export async function workspace(t, {
  beforeMigration,
  featureProfiles,
  deliverInvite = async () => {
    throw new Error('Relay unavailable');
  },
  employees,
} = {}) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'set TEST_DATABASE_URL to disposable PostgreSQL');
  assert.ok(bootstrapMigration, 'expected the MacroDB bootstrap migration');
  assert.ok(removalMigration, 'expected the MacroDB team removal migration');
  assert.ok(featureMigration, 'expected the MacroDB feature flag migration');
  assert.ok(aiModelMigration, 'expected the MacroDB AI model policy migration');
  const testDatabase = `bootstrap_${randomBytes(6).toString('hex')}`;
  const readerRole = `${testDatabase}_reader`;
  const writerRole = `${testDatabase}_writer`;
  const offboardRole = `${testDatabase}_offboard`;
  const admin = new pg.Pool({ connectionString });
  const pools = [];
  let created = false;
  t.after(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    try {
      if (created) await admin.query(`DROP DATABASE ${testDatabase}`);
      await admin.query(`DROP ROLE IF EXISTS ${readerRole}, ${writerRole}, ${offboardRole}`);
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
  const pool = (options, roleUrl = url) => {
    const db = new pg.Pool({
      connectionString: roleUrl.href,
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
  const migrationSql = readFileSync(new URL(bootstrapMigration, migrations), 'utf8');
  const removalSql = readFileSync(new URL(removalMigration, migrations), 'utf8');
  async function loginRole(role) {
    const password = randomBytes(32).toString('hex');
    await db.query(
      `CREATE ROLE ${role} LOGIN NOINHERIT PASSWORD '${password}'`
    );
    const roleUrl = new URL(url);
    roleUrl.searchParams.delete('user');
    roleUrl.searchParams.delete('password');
    roleUrl.username = role;
    roleUrl.password = password;
    return pool('-c search_path=public', roleUrl);
  }
  const reader = await loginRole(readerRole);
  const writer = await loginRole(writerRole);
  for (const file of [
    '20261001131042_channel_agents.sql',
    '20261001135138_direct_agent_membership_invariant.sql',
    '20261201092945_create_static_file_metadata.sql',
    '20261201133846_bind_workspace_static_file_access.sql',
  ]) {
    await db.query(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await beforeMigration?.({ db, migrationSql, readerRole, writerRole });
  await db.query(migrationSql);
  await db.query(removalSql);
  await db.query(
    readFileSync(
      new URL(
        '20261130125856_restrict_direct_agent_participant_trigger.sql',
        migrations
      ),
      'utf8'
    )
  );
  await db.query(readFileSync(new URL(featureMigration, migrations), 'utf8'));
  await db.query(readFileSync(new URL(aiModelMigration, migrations), 'utf8'));
  await db.query(
    readFileSync(new URL('20261208140213_workspace_ai_default_efforts.sql', migrations), 'utf8')
  );
  await db.query(
    readFileSync(new URL('20261208155515_workspace_ai_routine_efforts.sql', migrations), 'utf8')
  );
  await db.query(
    readFileSync(new URL('20261205171801_workspace_invite_crm_access.sql', migrations), 'utf8')
  );

  await db.query(readFileSync(new URL('20261205182702_workspace_managed_employees.sql', migrations), 'utf8'));
  await db.query(readFileSync(new URL('20261208120000_rejoin_removed_employee.sql', migrations), 'utf8'));
  await db.query(readFileSync(new URL('20261214152702_workspace_employee_offboarding.sql', migrations), 'utf8'));
  await db.query(readFileSync(new URL('20261214152850_workspace_plus_address_guard.sql', migrations), 'utf8'));
  await db.query(readFileSync(new URL('20261218114509_workspace_admin_handoff.sql', migrations), 'utf8'));
  function provision(file = 'grants.sql') {
    const cliUrl = new URL(url);
    const password =
      cliUrl.searchParams.get('password') ??
      decodeURIComponent(cliUrl.password);
    cliUrl.password = '';
    cliUrl.searchParams.delete('password');
    const result = spawnSync(
      'psql',
      [
        '-X',
        '-w',
        '-d',
        cliUrl.href,
        '-v',
        `profile_role=${readerRole}`,
        '-v',
        `settings_role=${writerRole}`,
        '-v',
        `offboard_role=${offboardRole}`,
        '-f',
        fileURLToPath(new URL(`../${file}`, import.meta.url)),
      ],
      {
        env: { ...process.env, ...(password ? { PGPASSWORD: password } : {}) },
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
    if (result.error) throw result.error;
    return result;
  }
  const granted = provision();
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(
    (await reader.query('SELECT current_user')).rows[0].current_user,
    readerRole
  );
  assert.equal(
    (await writer.query('SELECT current_user')).rows[0].current_user,
    writerRole
  );

  const inbox = new Map();
  const config = {
    origin,
    authDb,
    macroDb: reader,
    settingsDb: writer,
    featureProfiles,
    tenant: 'workspace',
    audience: 'workspace-api',
    sessionSecret: randomBytes(32).toString('hex'),
    accessSecret: randomBytes(32).toString('hex'),
    deliver: async (email, code) => {
      inbox.set(email, code);
    },
    deliverInvite,
    // Employee connection services: verification, mail and calendar fakes.
    ...employees,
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
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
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
    const { id, subject } = await addPrimary(db, email);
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

  async function addTeam(owner, members = []) {
    const id = randomUUID();
    await db.query(
      "INSERT INTO team (id, owner_id, name, slug, seat_count) VALUES ($1, $2, 'Test team', 'TEST', $3)",
      [id, owner.id, members.length + 1]
    );
    await db.query(
      `INSERT INTO team_user (team_id, user_id, team_role)
       SELECT $1, unnest($2::text[]), unnest($3::team_role[])`,
      [
        id,
        [owner.id, ...members.map(([user]) => user.id)],
        ['owner', ...members.map(([, role]) => role)],
      ]
    );
    return id;
  }

  async function designate({ subject }) {
    const { rowCount } = await db.query(
      'UPDATE workspace_auth.team_bootstrap SET operator_subject = $1 WHERE singleton AND NOT closed',
      [subject]
    );
    return rowCount;
  }

  return {
    addTeam,
    async offboardWorker() {
      const worker = await loginRole(offboardRole);
      const result = provision('offboard-grants.sql');
      assert.equal(result.status, 0, result.stderr);
      return worker;
    },
    authDb,
    browser,
    config,
    db,
    designate,
    enrollPerson,
    handle,
    inbox,
    provision,
    reader,
    writer,
    readerRole,
    writerRole,
  };
}

// A provisioned workspace with one team whose signed-in owner, admin and
// member route tests act as.
export async function workspaceTeam(t, options) {
  const provisioned = await workspace(t, options);
  const { addTeam, enrollPerson } = provisioned;
  const owner = await enrollPerson('owner@example.test');
  const admin = await enrollPerson('admin@example.test');
  const member = await enrollPerson('member@example.test');
  await addTeam(owner, [
    [admin, 'admin'],
    [member, 'member'],
  ]);
  return { ...provisioned, owner, admin, member };
}
