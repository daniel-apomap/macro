import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { workspaceTeam } from './provisioned-workspace.mjs';

const path = '/auth/workspace/ai-models';
const migrations = new URL(
  '../../../crates/macro_db/macro_db_client/migrations/',
  import.meta.url,
);
const large = 'mistral/mistral-large-4-0';
const deepseek = 'mistral/deepseek-v4-1-flash-1017';
const glm = 'mistral/zai-glm-5-3-flash';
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
  const set = await put(admin, [glm, large], glm);
  assert.equal(set.status, 200);
  assert.deepEqual(await set.json(), {
    allowed: [large, glm],
    default: glm,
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

  assert.equal((await put(member, [large], large)).status, 403);
  assert.equal((await put(outsider, [large], large)).status, 403);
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
    await put(admin, [large], large, { origin: 'https://other.example.test' }),
    await put(admin, [large], large, { origin: null }),
  ];
  assert.deepEqual(
    refused.map(({ status }) => status),
    [403, 403],
  );

  const invalid = [
    await put(admin, ['mistral/unknown-model'], 'mistral/unknown-model'),
    await put(admin, [large, glm, large], large),
    await put(admin, [], large),
    await put(admin, [large], glm),
    await put(admin, [large], null),
    await put(admin, large, large),
    await put(admin, [1], 1),
    await admin.request(path, 'PUT', { allowed: [large] }),
    await admin.request(path, 'PUT', { allowed: [large], default: large }),
    await admin.request(path, 'PUT', {
      allowed: [large],
      default: large,
      defaultEfforts: {},
    }),
    await admin.request(path, 'PUT', {
      allowed: [large],
      default: large,
      team_id: null,
    }),
    await admin.request(`${path}?default=${large}`, 'PUT', {
      allowed: [large],
      default: large,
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
    [[glm, retired, 'mistral/retired-model', large], owner.subject],
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [large, glm],
    default: null,
    defaultEfforts: {},
    routineEfforts: {},
  });

  await db.query(`UPDATE workspace_ai.model_policy SET default_model = $1`, [
    glm,
  ]);
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [large, glm],
    default: glm,
    defaultEfforts: {},
    routineEfforts: {},
  });
});

test('default efforts are kept per allowed model, for efforts the model takes', async (t) => {
  const { db, admin, member } = await workspaceTeam(t);
  const set = await put(admin, [large, deepseek, glm], large, undefined, {
    [glm]: 'max',
    [large]: 'low',
  });
  assert.equal(set.status, 200);
  // Unset models keep their provider's default; entries come in catalog order.
  const policy = {
    allowed: [large, deepseek, glm],
    default: large,
    defaultEfforts: { [large]: 'low', [glm]: 'max' },
    routineEfforts: {},
  };
  assert.deepEqual(await set.json(), policy);
  assert.deepEqual(await (await member.request(path)).json(), policy);
  assert.deepEqual(
    (await db.query('SELECT default_efforts FROM workspace_ai.model_policy'))
      .rows,
    [{ default_efforts: { [large]: 'low', [glm]: 'max' } }],
  );

  const invalid = [
    // Not allowed, not taken by the model, not an effort, not an object.
    await put(admin, [large], large, undefined, { [glm]: 'max' }),
    await put(admin, [large], large, undefined, { [large]: 'none' }),
    await put(admin, [glm], glm, undefined, { [glm]: 'medium' }),
    await put(admin, [large], large, undefined, { [large]: 'default' }),
    await put(admin, [large], large, undefined, { [large]: 3 }),
    await put(admin, [large], large, undefined, { [large]: null }),
    await put(admin, [large], large, undefined, [large]),
    await admin.request(path, 'PUT', {
      allowed: [large],
      default: large,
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
    [[deepseek, glm], glm],
  );
  assert.deepEqual(await (await member.request(path)).json(), {
    allowed: [deepseek, glm],
    default: glm,
    defaultEfforts: { [glm]: 'max' },
    routineEfforts: {},
  });
  await assert.rejects(
    db.query(
      `UPDATE workspace_ai.model_policy SET default_efforts = '{"mistral/zai-glm-5-3-flash": "turbo"}'`,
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
  // Large 4 routines run at medium; DeepSeek has no routine effort, so its
  // routines take its default effort, which the agent applies.
  const set = await put(
    admin,
    [large, deepseek],
    large,
    undefined,
    { [large]: 'low', [deepseek]: 'high' },
    { [large]: 'medium' },
  );
  assert.equal(set.status, 200);
  const policy = {
    allowed: [large, deepseek],
    default: large,
    defaultEfforts: { [large]: 'low', [deepseek]: 'high' },
    routineEfforts: { [large]: 'medium' },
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
        default_efforts: { [large]: 'low', [deepseek]: 'high' },
        routine_efforts: { [large]: 'medium' },
      },
    ],
  );

  const invalid = [
    // Not allowed, not taken by the model, not an object, missing.
    await put(admin, [large], large, undefined, {}, { [glm]: 'max' }),
    await put(admin, [large], large, undefined, {}, { [large]: 'none' }),
    await put(admin, [large], large, undefined, {}, { [large]: 'default' }),
    await put(admin, [large], large, undefined, {}, [large]),
    await admin.request(path, 'PUT', {
      allowed: [large],
      default: large,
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
    [large],
  ]);
  assert.deepEqual((await (await member.request(path)).json()).routineEfforts, {
    [large]: 'medium',
  });
  await assert.rejects(
    db.query(
      `UPDATE workspace_ai.model_policy SET routine_efforts = '{"mistral/mistral-large-4-0": 3}'`,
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
