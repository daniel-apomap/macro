// Run only on a disposable workspace with its own mail sink.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn } from './browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const mail = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
const peer = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(owner, peer);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const opts = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const a = await browser.newPage(opts),
    b = await browser.newPage(opts);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);
  const note = await request(a, '/dss/documents/create_markdown', 'POST', {
    documentName: `Discussion ${randomUUID()}`,
    markdown: 'Initial content',
  });
  assert.equal(note.status, 200);
  const id = note.data.documentId,
    base = `/dss/messages/document/${id}`;
  const grant = `/dss/entities/document/${id}/direct-access/${encodeURIComponent(`macro|${peer}`)}`;
  assert.equal((await request(b, base)).status, 403);
  assert.equal(
    (await request(a, grant, 'PUT', { accessLevel: 'view' })).status,
    200,
  );
  assert.equal(
    (await request(b, base, 'POST', { content: 'Viewer write' })).status,
    403,
  );
  assert.equal(
    (await request(a, grant, 'PUT', { accessLevel: 'edit' })).status,
    200,
  );
  await Promise.all(
    [a, b].map(async (p) => {
      const timeline = p.waitForResponse(
        (r) => new URL(r.url()).pathname === `${base}/timeline` && r.ok(),
      );
      await p.goto(`${origin}/app/md/${id}`, { waitUntil: 'domcontentloaded' });
      await timeline;
      await p
        .getByLabel('Document content', { exact: true })
        .getByText('Initial content', { exact: true })
        .waitFor();
    }),
  );
  const discussion = (p) => p.locator('[data-entity-conversation]').first();
  const text = `Review ${randomUUID()}`;
  const editor = discussion(a).locator('[contenteditable=true]').first();
  await editor.fill(text);
  await editor.getByText(text, { exact: true }).first().waitFor();
  const posted = a.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url() === origin + base,
  );
  await editor.press('Enter');
  const root = await posted;
  assert.equal(root.status(), 200);
  const message = (await root.json()).id;
  await discussion(b).getByText(text, { exact: true }).first().waitFor();
  const reply = await request(b, base, 'POST', {
    thread_id: message,
    content: 'Reviewed',
  });
  assert.equal(reply.status, 200);
  assert.equal(
    (
      await request(b, `${base}/items/${message}`, 'PATCH', {
        content: 'Taking over',
      })
    ).status,
    403,
  );
  const read = await request(a, `${base}/threads/${message}`);
  assert.equal(read.status, 200);
  assert.equal(read.data.replies[0].content, 'Reviewed');
  const edited = `Amended ${randomUUID()}`;
  assert.equal(
    (await request(a, `${base}/items/${message}`, 'PATCH', { content: edited }))
      .status,
    200,
  );
  await discussion(b).getByText(edited, { exact: true }).first().waitFor();
  assert.equal(
    (
      await request(a, `${base}/threads/${message}`, 'PATCH', {
        resolved: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await request(b, `${base}/threads/${message}`)).data.state.resolved,
    true,
  );
  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  assert.equal((await request(b, `${base}/threads/${message}`)).status, 403);
  assert.equal(
    (await request(b, base, 'POST', { content: 'Revoked' })).status,
    403,
  );
  assert.ok(
    [403, 404].includes(
      (await request(a, base.replace('/document/', '/channel/'))).status,
    ),
  );
  console.log(
    'PASS: the second browser received a new discussion without reloading; replies, resolution, ownership and revocation persisted.',
  );
} finally {
  await browser.close();
}
