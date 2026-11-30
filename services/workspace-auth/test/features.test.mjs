import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { workspace } from './provisioned-workspace.mjs';

const path = '/auth/workspace/features';
const migrations = new URL(
  '../../../crates/macro_db_client/migrations/',
  import.meta.url,
);

async function team(t) {
  const { db, enrollPerson, ...rest } = await workspace(t);
  const owner = await enrollPerson('owner@example.test');
  const admin = await enrollPerson('admin@example.test');
  const member = await enrollPerson('member@example.test');
  const teamId = randomUUID();
  await db.query(
    "INSERT INTO team (id, name, slug, owner_id, seat_count) VALUES ($1, 'Team', 'TEAM', $2, 3)",
    [teamId, owner.id],
  );
  await db.query(
    `INSERT INTO team_user (user_id, team_id, team_role)
     VALUES ($1, $4, 'owner'), ($2, $4, 'admin'), ($3, $4, 'member')`,
    [owner.id, admin.id, member.id, teamId],
  );
  return { ...rest, db, enrollPerson, owner, admin, member };
}

async function put(client, flags, headers) {
  return client.request(path, 'PUT', { flags }, headers);
}

test('members read the workspace values that only a team owner or admin changes', async (t) => {
  const { db, enrollPerson, owner, admin, member } = await team(t);
  const outsider = await enrollPerson('outsider@example.test');
  assert.deepEqual(await (await member.request(path)).json(), { flags: {} });

  const set = await put(admin, {
    'enable-gantt': false,
    'enable-recent-view': true,
  });
  assert.equal(set.status, 200);
  assert.deepEqual(await set.json(), {
    flags: { 'enable-gantt': false, 'enable-recent-view': true },
  });

  const reset = await put(owner, { 'enable-recent-view': null });
  assert.equal(reset.status, 200);
  assert.deepEqual(await reset.json(), { flags: { 'enable-gantt': false } });

  assert.equal((await put(member, { 'enable-gantt': true })).status, 403);
  assert.equal((await put(outsider, { 'enable-gantt': true })).status, 403);
  assert.deepEqual(await (await outsider.request(path)).json(), {
    flags: { 'enable-gantt': false },
  });
  assert.deepEqual(
    (
      await db.query(
        'SELECT key, enabled, updated_by FROM workspace_auth.feature_flags',
      )
    ).rows,
    [{ key: 'enable-gantt', enabled: false, updated_by: admin.subject }],
  );

  // A key a later catalog dropped stays stored but is no longer reported.
  await db.query(
    "INSERT INTO workspace_auth.feature_flags (key, enabled, updated_by) VALUES ('enable-retired-feature', true, $1)",
    [owner.subject],
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    flags: { 'enable-gantt': false },
  });
});

test('feature writes need the exact origin, catalog keys and true, false or null', async (t) => {
  const { browser, db, admin } = await team(t);
  const refused = [
    await put(
      admin,
      { 'enable-gantt': true },
      { origin: 'https://other.example.test' },
    ),
    await put(admin, { 'enable-gantt': true }, { origin: null }),
  ];
  assert.deepEqual(
    refused.map(({ status }) => status),
    [403, 403],
  );

  const invalid = [
    await put(admin, { 'enable-email-focus': true }),
    await put(admin, { 'enable-gantt': true, 'enable-email-focus': true }),
    await put(admin, { 'enable-gantt': 'true' }),
    await put(admin, {}),
    await admin.request(path, 'PUT', {
      flags: { 'enable-gantt': true },
      team_id: null,
    }),
  ];
  assert.deepEqual(
    invalid.map(({ status }) => status),
    [400, 400, 400, 400, 400],
  );
  assert.equal(
    (await db.query('SELECT 1 FROM workspace_auth.feature_flags')).rowCount,
    0,
  );

  assert.equal((await browser().request(path)).status, 401);
});

test('only the settings writer can reach stored values, and the migration rejects other grants', async (t) => {
  const { db, reader, readerRole } = await team(t);
  await assert.rejects(
    reader.query('SELECT key FROM workspace_auth.feature_flags'),
    { code: '42501' },
  );

  const migration = readdirSync(migrations).find((file) =>
    file.endsWith('_workspace_feature_flags.sql'),
  );
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('DROP TABLE workspace_auth.feature_flags');
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA workspace_auth GRANT SELECT ON TABLES TO ${readerRole}`,
    );
    await assert.rejects(
      client.query(readFileSync(new URL(migration, migrations), 'utf8')),
      /Unexpected workspace feature flag ACL/,
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
