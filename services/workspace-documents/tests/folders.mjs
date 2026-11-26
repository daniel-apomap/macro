// Requires two distinct enrolled members, a disposable workspace and its SMTP inbox.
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
const options = {
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};
try {
  const ownerSession = await browser.newContext(options);
  const peerSession = await browser.newContext(options);
  const a = await ownerSession.newPage();
  const b = await peerSession.newPage();
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);
  await Promise.all(
    [a, b].map((p) =>
      p.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' }),
    ),
  );
  const title = `Folder ${randomUUID()}`;
  await a.getByLabel('New folder name').fill(title);
  const created = a.waitForResponse(
    (r) =>
      r.url() === `${origin}/dss/projects` && r.request().method() === 'POST',
  );
  await a.getByRole('button', { name: 'New folder', exact: true }).click();
  const response = await created;
  assert.equal(response.status(), 200, 'Create private root folder');
  const id = (await response.json()).data.id;
  await a.getByLabel('Workspace folder').selectOption({ label: title });
  const path = `/dss/projects/${id}`;
  assert.ok(
    [403, 404].includes((await request(b, path)).status),
    'Not visible by guessed ID',
  );

  async function grant(level) {
    const panel = a.getByRole('region', { name: 'Folders' });
    if (!(await panel.getByLabel('Member email').isVisible()))
      await panel.getByRole('button', { name: 'Manage folder access' }).click();
    await panel.getByLabel('Member email').fill(peer);
    await panel
      .getByRole('combobox', { name: 'Folder permission' })
      .selectOption(level);
    const result = a.waitForResponse((r) =>
      r.url().includes(`/entities/project/${id}/direct-access/`),
    );
    await panel.getByRole('button', { name: 'Apply', exact: true }).click();
    assert.equal((await result).status(), 200, 'Update folder sharing');
  }
  const noteTitle = `Filed note ${randomUUID()}`;
  const createdNote = a.waitForResponse((r) =>
    r.url().endsWith('/documents/create_markdown'),
  );
  await a.getByLabel('Import Markdown').setInputFiles({
    name: `${noteTitle}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '# Imported heading\n\nOnly the folder members should see this.',
    ),
  });
  const note = await createdNote;
  assert.equal(note.status(), 200);
  const doc = (await note.json()).documentId;
  await a.getByRole('heading', { name: 'Imported heading' }).waitFor();
  assert.ok(
    [403, 404].includes((await request(b, `/dss/documents/${doc}`)).status),
  );
  await a.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  await a.getByLabel('Workspace folder').selectOption({ label: title });
  await grant('view');
  await b.reload({ waitUntil: 'domcontentloaded' });
  await b.getByLabel('Workspace folder').selectOption({ label: title });
  await b.getByRole('link', { name: new RegExp(noteTitle) }).waitFor();
  const opened = await peerSession.newPage();
  await opened.goto(`${origin}/app/md/${doc}`, {
    waitUntil: 'domcontentloaded',
  });
  await opened.getByRole('heading', { name: 'Imported heading' }).waitFor();
  await opened.close();
  assert.equal((await request(b, `/dss/documents/${doc}`)).status, 200);
  const child = { name: 'Nested', projectParentId: id };
  assert.equal(
    (await request(b, '/dss/projects', 'POST', child)).status,
    403,
    'Viewer cannot file',
  );
  await grant('edit');
  assert.equal((await request(b, '/dss/projects', 'POST', child)).status, 200);
  const ownNote = await request(b, '/dss/documents/create_markdown', 'POST', {
    documentName: 'Peer note',
    projectId: id,
    markdown: '',
  });
  assert.equal(ownNote.status, 200);
  assert.equal(
    (await request(a, `/dss/documents/${ownNote.data.documentId}`)).status,
    200,
    'New child inherits access',
  );
  const target = `/dss/entities/project/${id}/direct-access/${encodeURIComponent(`macro|${owner}`)}`;
  assert.ok(
    [401, 403].includes((await request(b, target, 'DELETE')).status),
    'Folder editor cannot change grants',
  );
  await grant('remove');
  assert.ok([403, 404].includes((await request(b, path)).status));
  assert.ok(
    [403, 404].includes((await request(b, `/dss/documents/${doc}`)).status),
    'Inherited grant revoked',
  );
  assert.equal(
    (await request(b, `/dss/documents/${ownNote.data.documentId}`)).status,
    200,
    'Independent ownership survives',
  );
  await b.reload({ waitUntil: 'domcontentloaded' });
  await b
    .getByRole('link', { name: /Peer note/ })
    .first()
    .waitFor();
  assert.equal(
    await b.getByRole('option', { name: title, exact: true }).count(),
    0,
    'Revoked folder absent',
  );
  console.log(
    'Two signed-in employees created and filed notes, shared a folder, and verified inheritance and revocation.',
  );
} finally {
  await browser.close();
}
