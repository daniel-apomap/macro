// Qualification only: creates a private task and grants another test employee access.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn } from './browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN'),
  mail = required('WORKSPACE_E2E_MAILPIT'),
  owner = required('WORKSPACE_E2E_OWNER_EMAIL'),
  peer = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(owner, peer);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const options = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const a = await browser.newPage(options),
    b = await browser.newPage(options);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);
  await a.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  const name = `Task ${randomUUID()}`;
  await a.getByRole('textbox', { name: 'New note title' }).fill(name);
  const creation = a.waitForResponse(
    (r) =>
      r.url().endsWith('/documents/create_task') &&
      r.request().method() === 'POST',
  );
  await a.getByRole('button', { name: 'New task', exact: true }).click();
  const created = await creation;
  assert.equal(created.status(), 200);
  const task = await created.json();
  assert.ok(task.initialSnapshot);
  await a.waitForURL(`**/md/${task.documentId}`);
  const props = `/dss/properties/entities/DOCUMENT/${task.documentId}`;
  assert.equal((await request(b, props)).status, 403);
  await a.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  const row = a.getByRole('listitem').filter({ hasText: name });
  await row.getByRole('button', { name: 'Task status', exact: true }).click();
  const select = row.getByRole('combobox', { name: 'Task workflow status' });
  await select
    .locator('option:checked', { hasText: 'Not Started' })
    .waitFor({ state: 'attached' });
  const change = a.waitForResponse(
    (r) => r.url().includes(props + '/') && r.request().method() === 'PUT',
  );
  await select.selectOption({ label: 'Completed' });
  const changed = await change;
  assert.equal(changed.status(), 204);
  const grant = `/dss/entities/document/${task.documentId}/direct-access/${encodeURIComponent('macro|' + peer)}`;
  assert.equal(
    (await request(a, grant, 'PUT', { accessLevel: 'view' })).status,
    200,
  );
  const saved = await request(b, props);
  assert.equal(saved.status, 200);
  const propertyId = new URL(changed.url()).pathname.split('/').at(-1);
  const status = saved.data.properties.find(
    (p) => p.definition.id === propertyId,
  );
  assert.ok(
    status,
    'The property updated by the owner is readable by the viewer',
  );
  assert.deepEqual(status.value.value, [await select.inputValue()]);
  assert.equal(
    (await request(b, new URL(changed.url()).pathname, 'PUT', { value: null }))
      .status,
    403,
  );
  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  assert.equal((await request(b, props)).status, 403);
  await row.getByLabel('Task assignees').fill(peer);
  const assigned = a.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes(props),
  );
  await row.getByRole('button', { name: 'Save assignees' }).click();
  const assignment = await assigned;
  assert.equal(assignment.status(), 204);
  const after = await request(b, props);
  assert.equal(after.status, 200);
  assert.ok(
    after.data.properties.some(
      (p) =>
        p.value?.type === 'EntityReference' &&
        p.value.value.some((ref) => ref.entity_id === `macro|${peer}`),
    ),
  );
  assert.equal(
    (
      await request(b, new URL(assignment.url()).pathname, 'PUT', {
        value: null,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(a, '/dss/documents/create_task', 'POST', {
        taskName: 'Wrong team',
        teamId: randomUUID(),
        shareWithTeam: true,
      })
    ).status,
    403,
  );
  // With both fixture users on the same team, test the real managed grant.
  if (process.env.WORKSPACE_E2E_SHARED_TEAM === 'true') {
    const teamTask = await request(a, '/dss/documents/create_task', 'POST', {
      taskName: 'Shared team task',
      shareWithTeam: true,
    });
    assert.equal(teamTask.status, 200);
    assert.ok(teamTask.data.teamTaskId > 0 && teamTask.data.teamId);
    assert.equal(
      (await request(b, `/dss/documents/${teamTask.data.documentId}`)).status,
      200,
    );
  }
  await b.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  await b.getByLabel('Search workspace documents').fill(name);
  await b.getByLabel('Search workspace documents').press('Enter');
  await b.getByRole('button', { name: 'Task board', exact: true }).click();
  await b
    .getByRole('region', { name: 'Completed', exact: true })
    .getByRole('link', { name, exact: true })
    .waitFor();
  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  const revoked = await request(b, '/dss/search', 'POST', {
    query: name,
    match_type: 'partial',
    search_on: 'name',
    filters: { document_filters: { sub_types: ['task'] } },
  });
  assert.equal(revoked.status, 200);
  assert.ok(
    !revoked.data.results.some((result) => result.id === task.documentId),
  );
  console.log(
    'PASS: team task checks, owner-only assignments, board status and revoked task exclusion.',
  );
} finally {
  await browser.close();
}
