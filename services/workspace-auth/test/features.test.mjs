import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { workspaceTeam } from './provisioned-workspace.mjs';

const path = '/auth/workspace/features';
const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url,
);

async function put(client, flags, headers) {
  return client.request(path, 'PUT', { flags }, headers);
}

test('members read the workspace values that only a team owner or admin changes', async (t) => {
  const { db, enrollPerson, owner, admin, member } = await workspaceTeam(t);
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
  const { browser, db, admin } = await workspaceTeam(t);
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
    await put(admin, { 'enable-task-templates': true }),
    await put(admin, { 'enable-crm-merge': true }),
    await put(admin, { 'enable-gantt': 'true' }),
    await put(admin, {}),
    await admin.request(path, 'PUT', {
      flags: { 'enable-gantt': true },
      team_id: null,
    }),
  ];
  assert.deepEqual(
    invalid.map(({ status }) => status),
    [400, 400, 400, 400, 400, 400, 400],
  );
  assert.equal(
    (await db.query('SELECT 1 FROM workspace_auth.feature_flags')).rowCount,
    0,
  );

  assert.equal((await browser().request(path)).status, 401);
});

test('only installed profiles offer optional switches, and do not turn them on', async (t) => {
  const { db, owner, member } = await workspaceTeam(t, {
    featureProfiles: ['tasks'],
  });
  const available = [
    'enable-task-start-date',
    'enable-task-templates',
    'enable-entity-appearance',
    'enable-activity-feed',
    'enable-tag-team-sharing',
  ];
  await db.query(
    "INSERT INTO workspace_auth.feature_flags (key, enabled, updated_by) VALUES ('enable-crm-merge', true, $1)",
    [owner.subject]
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    flags: {},
    available,
  });
  assert.equal((await put(member, { 'enable-task-templates': true })).status, 403);
  assert.equal((await put(owner, { 'enable-crm-merge': true })).status, 400);
  assert.deepEqual(await (await put(owner, { 'enable-task-templates': true })).json(), {
    flags: { 'enable-task-templates': true },
    available,
  });
  assert.deepEqual(await (await put(owner, { 'enable-task-templates': null })).json(), {
    flags: {},
    available,
  });
});

test('only an admin or owner can change the installed CRM merge gate', async (t) => {
  const { db, reader, owner, admin, member } = await workspaceTeam(t, {
    featureProfiles: ['crm_merge'],
  });
  const migration = readdirSync(migrations).find((file) =>
    file.endsWith('_workspace_crm_merge_gate.sql'),
  );
  await db.query(readFileSync(new URL(migration, migrations), 'utf8'));
  const gate = 'SELECT enabled FROM workspace_crm.merge_gate';
  await assert.rejects(reader.query(gate), { code: '42501' });
  const available = ['enable-crm-merge'];
  assert.deepEqual(await (await member.request(path)).json(), {
    flags: {},
    available,
  });
  const enabled = { 'enable-crm-merge': true };
  assert.equal((await put(member, enabled)).status, 403);
  assert.deepEqual((await db.query(gate)).rows, []);
  assert.equal((await put(admin, enabled)).status, 200);
  assert.deepEqual((await db.query(gate)).rows, [{ enabled: true }]);
  assert.deepEqual(await (await member.request(path)).json(), {
    flags: enabled,
    available,
  });
  assert.equal((await put(owner, { 'enable-crm-merge': false })).status, 200);
  assert.deepEqual((await db.query(gate)).rows, [{ enabled: false }]);
  assert.equal((await put(owner, { 'enable-crm-merge': null })).status, 200);
  assert.deepEqual((await db.query(gate)).rows, []);
  assert.deepEqual(await (await member.request(path)).json(), {
    flags: {},
    available,
  });
});

test('only the settings writer can reach stored values, and the migration rejects other grants', async (t) => {
  const { db, reader, readerRole } = await workspaceTeam(t);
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
