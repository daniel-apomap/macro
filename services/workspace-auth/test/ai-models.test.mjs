import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { workspaceTeam } from './provisioned-workspace.mjs';

const path = '/auth/workspace/ai-models';
const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url,
);
const flash = 'mistral/mistral-5-flash';
const deepseek = 'mistral/deepseek-v4-1-flash-1017';
const nano = 'mistral/mistral-5-nano';
const retired = 'openrouter/muse-ember-1.1-free';

async function put(
  client,
  allowed,
  defaultModel,
  headers,
  defaultEfforts,
  routineEfforts,
) {
  return client.request(
    path,
    'PUT',
    {
      allowed,
      default: defaultModel,
      defaultEfforts: defaultEfforts ?? {},
      routineEfforts: routineEfforts ?? {},
    },
    headers,
  );
}

test('members read the model policy that only a team owner or admin sets', async (t) => {
  const { db, enrollPerson, owner, admin, member } = await workspaceTeam(t);
  const outsider = await enrollPerson('outsider@example.test');
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [],
    default: null,
    defaultEfforts: {},
    routineEfforts: {},
  });

  // Responses list the allowed models in catalog order.
  const set = await put(admin, [nano, flash], nano);
  assert.equal(set.status, 200);
  assert.deepEqual(await set.json(), {
    allowed: [flash, nano],
    default: nano,
    defaultEfforts: {},
    routineEfforts: {},
  });

  const replaced = await put(owner, [deepseek], deepseek);
  assert.equal(replaced.status, 200);
  assert.deepEqual(await replaced.json(), {
    allowed: [deepseek],
    default: deepseek,
    defaultEfforts: {},
    routineEfforts: {},
  });

  assert.equal((await put(member, [flash], flash)).status, 403);
  assert.equal((await put(outsider, [flash], flash)).status, 403);
  assert.deepEqual(await (await outsider.request(path)).json(), {
    allowed: [deepseek],
    default: deepseek,
    defaultEfforts: {},
    routineEfforts: {},
  });
  assert.deepEqual(
    (
      await db.query(
        'SELECT allowed_models, default_model, updated_by FROM workspace_ai.model_policy',
      )
    ).rows,
    [
      {
        allowed_models: [deepseek],
        default_model: deepseek,
        updated_by: owner.subject,
      },
    ],
  );
});

test('model writes need the exact origin, catalog ids and an allowed default', async (t) => {
  const { browser, db, admin } = await workspaceTeam(t);
  const refused = [
    await put(admin, [flash], flash, { origin: 'https://other.example.test' }),
    await put(admin, [flash], flash, { origin: null }),
  ];
  assert.deepEqual(
    refused.map(({ status }) => status),
    [403, 403],
  );

  const invalid = [
    await put(admin, ['mistral/unknown-model'], 'mistral/unknown-model'),
    await put(admin, [flash, nano, flash], flash),
    await put(admin, [], flash),
    await put(admin, [flash], nano),
    await put(admin, [flash], null),
    await put(admin, flash, flash),
    await put(admin, [1], 1),
    await admin.request(path, 'PUT', { allowed: [flash] }),
    await admin.request(path, 'PUT', { allowed: [flash], default: flash }),
    await admin.request(path, 'PUT', {
      allowed: [flash],
      default: flash,
      defaultEfforts: {},
    }),
    await admin.request(path, 'PUT', {
      allowed: [flash],
      default: flash,
      team_id: null,
    }),
    await admin.request(`${path}?default=${flash}`, 'PUT', {
      allowed: [flash],
      default: flash,
    }),
  ];
  assert.deepEqual(
    invalid.map(({ status }) => status),
    [400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400],
  );
  assert.equal(
    (await db.query('SELECT 1 FROM workspace_ai.model_policy')).rowCount,
    0,
  );

  assert.equal((await admin.request(`${path}?team_id=x`)).status, 400);
  assert.equal((await browser().request(path)).status, 401);
});

test('stored models the catalog no longer lists are not reported', async (t) => {
  const { db, owner, member } = await workspaceTeam(t);
  assert.equal((await put(owner, [retired], retired)).status, 400);
  await db.query(
    `INSERT INTO workspace_ai.model_policy (allowed_models, default_model, updated_by)
     VALUES ($1, 'mistral/retired-model', $2)`,
    [[nano, retired, 'mistral/retired-model', flash], owner.subject],
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [flash, nano],
    default: null,
    defaultEfforts: {},
    routineEfforts: {},
  });

  await db.query(`UPDATE workspace_ai.model_policy SET default_model = $1`, [
    nano,
  ]);
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [flash, nano],
    default: nano,
    defaultEfforts: {},
    routineEfforts: {},
  });
});

test('default efforts are kept per allowed model, for efforts the model takes', async (t) => {
  const { db, admin, member } = await workspaceTeam(t);
  const set = await put(admin, [flash, deepseek, nano], flash, undefined, {
    [nano]: 'max',
    [flash]: 'low',
  });
  assert.equal(set.status, 200);
  // Unset models keep their provider's default; entries come in catalog order.
  const policy = {
    allowed: [flash, deepseek, nano],
    default: flash,
    defaultEfforts: { [flash]: 'low', [nano]: 'max' },
    routineEfforts: {},
  };
  assert.deepEqual(await set.json(), policy);
  assert.deepEqual(await (await member.request(path)).json(), policy);
  assert.deepEqual(
    (await db.query('SELECT default_efforts FROM workspace_ai.model_policy'))
      .rows,
    [{ default_efforts: { [flash]: 'low', [nano]: 'max' } }],
  );

  const invalid = [
    // Not allowed, not taken by the model, not an effort, not an object.
    await put(admin, [flash], flash, undefined, { [nano]: 'max' }),
    await put(admin, [flash], flash, undefined, { [flash]: 'none' }),
    await put(admin, [nano], nano, undefined, { [nano]: 'medium' }),
    await put(admin, [flash], flash, undefined, { [flash]: 'default' }),
    await put(admin, [flash], flash, undefined, { [flash]: 3 }),
    await put(admin, [flash], flash, undefined, { [flash]: null }),
    await put(admin, [flash], flash, undefined, [flash]),
    await admin.request(path, 'PUT', {
      allowed: [flash],
      default: flash,
      defaultEfforts: null,
      routineEfforts: {},
    }),
  ];
  assert.deepEqual(
    invalid.map(({ status }) => status),
    [400, 400, 400, 400, 400, 400, 400, 400],
  );
  assert.deepEqual(await (await member.request(path)).json(), policy);

  // Disallowing a model drops its stored effort from what members read; the
  // database refuses a value that is not an effort at all.
  await db.query(
    `UPDATE workspace_ai.model_policy SET allowed_models = $1, default_model = $2`,
    [[deepseek, nano], nano],
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [deepseek, nano],
    default: nano,
    defaultEfforts: { [nano]: 'max' },
    routineEfforts: {},
  });
  await assert.rejects(
    db.query(
      `UPDATE workspace_ai.model_policy SET default_efforts = '{"mistral/mistral-5-nano": "turbo"}'`,
    ),
    { code: '23514' },
  );
  await assert.rejects(
    db.query(`UPDATE workspace_ai.model_policy SET default_efforts = '[]'`),
    { code: '23514' },
  );
});

test('routine efforts are kept like default efforts and stored apart', async (t) => {
  const { db, admin, member } = await workspaceTeam(t);
  // Flash routines run at max; DeepSeek has no routine effort, so its
  // routines take its default effort, which the agent applies.
  const set = await put(
    admin,
    [flash, deepseek],
    flash,
    undefined,
    { [flash]: 'low', [deepseek]: 'high' },
    { [flash]: 'max' },
  );
  assert.equal(set.status, 200);
  const policy = {
    allowed: [flash, deepseek],
    default: flash,
    defaultEfforts: { [flash]: 'low', [deepseek]: 'high' },
    routineEfforts: { [flash]: 'max' },
  };
  assert.deepEqual(await set.json(), policy);
  assert.deepEqual(await (await member.request(path)).json(), policy);
  assert.deepEqual(
    (
      await db.query(
        'SELECT default_efforts, routine_efforts FROM workspace_ai.model_policy',
      )
    ).rows,
    [
      {
        default_efforts: { [flash]: 'low', [deepseek]: 'high' },
        routine_efforts: { [flash]: 'max' },
      },
    ],
  );

  const invalid = [
    // Not allowed, not taken by the model, not an object, missing.
    await put(admin, [flash], flash, undefined, {}, { [nano]: 'max' }),
    await put(admin, [flash], flash, undefined, {}, { [flash]: 'none' }),
    await put(admin, [flash], flash, undefined, {}, { [flash]: 'default' }),
    await put(admin, [flash], flash, undefined, {}, [flash]),
    await admin.request(path, 'PUT', {
      allowed: [flash],
      default: flash,
      defaultEfforts: {},
      routineEfforts: null,
    }),
  ];
  assert.deepEqual(
    invalid.map(({ status }) => status),
    [400, 400, 400, 400, 400],
  );
  assert.deepEqual(await (await member.request(path)).json(), policy);

  await db.query(`UPDATE workspace_ai.model_policy SET allowed_models = $1`, [
    [flash],
  ]);
  assert.deepEqual((await (await member.request(path)).json()).routineEfforts, {
    [flash]: 'max',
  });
  await assert.rejects(
    db.query(
      `UPDATE workspace_ai.model_policy SET routine_efforts = '{"mistral/mistral-5-flash": 3}'`,
    ),
    { code: '23514' },
  );
});

test('only the settings writer can reach the policy, and grants.sql allows the agent reader', async (t) => {
  const { db, reader, writer, readerRole, provision } = await workspaceTeam(t);
  await assert.rejects(
    reader.query('SELECT default_model FROM workspace_ai.model_policy'),
    { code: '42501' },
  );
  await assert.rejects(
    reader.query('SELECT default_efforts FROM workspace_ai.model_policy'),
    { code: '42501' },
  );
  await assert.rejects(
    reader.query('SELECT routine_efforts FROM workspace_ai.model_policy'),
    { code: '42501' },
  );
  await assert.rejects(writer.query('DELETE FROM workspace_ai.model_policy'), {
    code: '42501',
  });

  // The chat agent's own login reads the policy under its component's grants.
  // Rerunning grants.sql, including the bootstrap grant check, still passes.
  const agentRole = `${readerRole}_agent`;
  await db.query(`CREATE ROLE ${agentRole} LOGIN`);
  try {
    await db.query(`GRANT USAGE ON SCHEMA workspace_ai TO ${agentRole}`);
    await db.query(
      `GRANT SELECT ON workspace_ai.model_policy TO ${agentRole}`,
    );
    const granted = provision();
    assert.equal(granted.status, 0, granted.stderr);
  } finally {
    await db.query(`REVOKE ALL ON workspace_ai.model_policy FROM ${agentRole}`);
    await db.query(`REVOKE ALL ON SCHEMA workspace_ai FROM ${agentRole}`);
    await db.query(`DROP ROLE ${agentRole}`);
  }

  const migration = readdirSync(migrations).find((file) =>
    file.endsWith('_workspace_ai_model_policy.sql'),
  );
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('DROP SCHEMA workspace_ai CASCADE');
    await client.query(
      `ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO ${readerRole}`,
    );
    await assert.rejects(
      client.query(readFileSync(new URL(migration, migrations), 'utf8')),
      /Unexpected workspace AI model policy ACL/,
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
