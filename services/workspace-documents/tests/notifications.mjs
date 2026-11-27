// Run only on a disposable workspace with two enrolled fixture users and Mailpit.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn } from './browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const mail = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
const recipient = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(owner, recipient);

const inbox = '/dss/workspace/notifications';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  timeout: 8_000,
});
try {
  const opts = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const a = await browser.newPage(opts);
  const b = await browser.newPage(opts);
  const anonymous = await browser.newPage(opts);
  for (const page of [a, b, anonymous]) page.setDefaultTimeout(8_000);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, recipient);
  await anonymous.goto(`${origin}/app/login`, {
    waitUntil: 'domcontentloaded',
  });
  assert.equal((await request(anonymous, inbox)).status, 401);

  const title = `Shared note ${randomUUID()}`;
  const created = await request(a, '/dss/documents/create_markdown', 'POST', {
    documentName: title,
    markdown: 'Private fixture',
  });
  assert.equal(created.status, 200);
  const id = created.data.documentId;
  const grant = `/dss/entities/document/${id}/direct-access/${encodeURIComponent(`macro|${recipient}`)}`;
  const share = () => request(a, grant, 'PUT', { accessLevel: 'view' });
  async function notices(page) {
    const response = await request(page, inbox);
    assert.equal(response.status, 200);
    return response.data.items.filter((row) => row.documentId === id);
  }

  assert.deepEqual(await notices(b), []);
  assert.equal((await share()).status, 200);
  const [first] = await notices(b);
  assert.ok(first?.eventId);
  assert.equal(first.documentName, title);
  assert.deepEqual(await notices(a), []);
  assert.equal(
    (await request(a, `${inbox}/${first.eventId}`, 'DELETE')).status,
    204,
  );
  assert.equal((await share()).status, 200);
  assert.deepEqual(await notices(b), [first]);

  // The real Home reads a previously stored notice and dismisses it.
  await b.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  await b.getByRole('button', { name: 'Notifications', exact: true }).click();
  const link = b.getByRole('link', {
    name: `Shared with you: ${title}`,
    exact: true,
  });
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), `/app/md/${id}`);
  await b
    .getByRole('listitem')
    .filter({ has: link })
    .getByRole('button', { name: 'Dismiss' })
    .click();
  await link.waitFor({ state: 'detached' });
  await b.reload({ waitUntil: 'domcontentloaded' });
  assert.deepEqual(await notices(b), []);
  assert.equal((await share()).status, 200);
  assert.deepEqual(await notices(b), []);

  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  assert.equal((await share()).status, 200);
  const [second] = await notices(b);
  assert.ok(second?.eventId);
  assert.notEqual(second.eventId, first.eventId);
  assert.equal(
    (await request(b, `${inbox}/${first.eventId}`, 'DELETE')).status,
    204,
  );
  assert.deepEqual(await notices(b), [second]);

  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  assert.deepEqual(await notices(b), []);
  assert.equal((await request(b, `/dss/documents/${id}`)).status, 403);
  console.log('PASS: private share notice, replay, dismissal and revocation.');
} finally {
  await browser.close();
}
