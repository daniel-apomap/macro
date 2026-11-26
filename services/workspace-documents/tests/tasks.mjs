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
  console.log(
    'PASS: private task creation, canonical properties, completion, read-only sharing and revocation.',
  );
} finally {
  await browser.close();
}
