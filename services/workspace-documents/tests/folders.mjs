// Requires two distinct enrolled members, a disposable workspace and its SMTP inbox.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium } from 'playwright';
import { LoroDoc } from 'loro-crdt';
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
      p.goto(`${origin}/app/drive`, { waitUntil: 'domcontentloaded' }),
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
  await a.waitForURL(`**/drive/folder/${id}`);
  await a.reload({ waitUntil: 'domcontentloaded' });
  await a.getByRole('button', { name: 'Manage folder access' }).waitFor();
  assert.equal(await a.getByLabel('Workspace folder').inputValue(), id);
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
  await a.waitForURL('**/app/md/*');
  const doc = new URL(a.url()).pathname.split('/').at(-1);
  assert.ok(doc);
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
  for (const endpoint of ['snapshot', 'metadata']) {
    assert.ok(
      [403, 404].includes(
        (await request(b, `/sync/document/${doc}/${endpoint}`)).status,
      ),
    );
  }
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
  const renamed = `${title} renamed`;
  await a
    .getByRole('textbox', { name: 'Folder name', exact: true })
    .fill(renamed);
  await a.getByRole('button', { name: 'Rename folder', exact: true }).click();
  await a
    .getByRole('option', { name: renamed, exact: true })
    .waitFor({ state: 'attached' });
  await grant('edit');
  // An editor cannot trash a shared folder or move another member's note.
  assert.ok([401, 403].includes((await request(b, path, 'DELETE')).status));
  assert.equal(
    (await request(b, `/dss/documents/${doc}`, 'PATCH', { projectId: '' }))
      .status,
    403,
  );
  const row = a.getByRole('listitem').filter({ hasText: noteTitle });
  await row.getByRole('button', { name: 'Move note' }).click();
  await row.getByLabel('Destination folder').selectOption('');
  const moved = a.waitForResponse(
    (r) =>
      r.request().method() === 'PATCH' && r.url().endsWith(`/documents/${doc}`),
  );
  await row.getByRole('button', { name: 'Apply move' }).click();
  assert.equal((await moved).status(), 200);
  assert.ok(
    [403, 404].includes((await request(b, `/dss/documents/${doc}`)).status),
    'Old folder access removed',
  );
  assert.equal(
    (await request(a, `/dss/documents/${doc}`, 'PATCH', { projectId: id }))
      .status,
    200,
  );
  assert.equal(
    (await request(b, `/dss/documents/${doc}`)).status,
    200,
    'New folder access applied',
  );
  const otherTitle = `Batch ${randomUUID()}`;
  const other = await request(a, '/dss/documents/create_markdown', 'POST', {
    documentName: otherTitle,
    projectId: id,
  });
  assert.equal(other.status, 200);
  await a.reload({ waitUntil: 'domcontentloaded' });
  await a.getByLabel('Workspace folder').selectOption(id);
  await a.getByRole('button', { name: 'File multiple documents' }).click();
  await a.getByRole('checkbox', { name: noteTitle, exact: true }).check();
  await a.getByRole('checkbox', { name: otherTitle, exact: true }).check();
  const download = a.waitForEvent('download');
  await a.getByRole('button', { name: 'Export selected Markdown' }).click();
  const archive = unzipSync(await readFile(await (await download).path()));
  assert.equal(Object.keys(archive).length, 2);
  assert.match(
    strFromU8(archive[`${noteTitle}-${doc}.md`]),
    /# Imported heading/,
  );
  await a.getByRole('button', { name: 'Move selected documents' }).click();
  await a.getByText('Moved 2 of 2 documents.').waitFor();
  for (const movedId of [doc, other.data.documentId]) {
    assert.ok(
      [403, 404].includes(
        (await request(b, `/sync/document/${movedId}/raw`)).status,
      ),
    );
    assert.ok(
      [403, 404].includes(
        (await request(b, `/dss/documents/${movedId}`)).status,
      ),
    );
  }
  assert.equal(
    (await request(a, `/dss/documents/${doc}`, 'PATCH', { projectId: id }))
      .status,
    200,
  );
  await a.getByRole('button', { name: 'Trash folder', exact: true }).click();
  const trashed = a.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().endsWith(path),
  );
  await a.getByRole('button', { name: 'Move to Trash', exact: true }).click();
  assert.equal((await trashed).status(), 200);
  assert.equal((await request(b, `/dss/documents/${doc}`)).status, 404);
  assert.equal(
    (await request(b, `/dss/documents/${ownNote.data.documentId}`)).status,
    404,
  );
  assert.ok(
    [401, 403].includes(
      (await request(b, `${path}/revert_delete`, 'PUT')).status,
    ),
  );
  await a.getByRole('button', { name: 'Folder trash', exact: true }).click();
  const trash = a.getByRole('region', { name: 'Folder trash' });
  const restore = a.waitForResponse((r) =>
    r.url().endsWith(`${path}/revert_delete`),
  );
  await trash
    .getByText(renamed, { exact: true })
    .locator('..')
    .getByRole('button', { name: 'Restore folder' })
    .click();
  assert.equal((await restore).status(), 200);
  await b.reload({ waitUntil: 'domcontentloaded' });
  await b.getByLabel('Workspace folder').selectOption({ label: renamed });
  await b.getByRole('link', { name: new RegExp(noteTitle) }).click();
  await b.getByRole('heading', { name: 'Imported heading' }).waitFor();
  assert.equal(
    (await request(b, `/dss/documents/${ownNote.data.documentId}`)).status,
    200,
  );
  // Keep the pre-edit frontier so a later historical fork can be checked for
  // both missing text and accidental inclusion of later edits in its oplog.
  async function snapshot(page, id) {
    const bytes = await page.evaluate(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw Error(`Snapshot failed: ${res.status}`);
      return [...new Uint8Array(await res.arrayBuffer())];
    }, `/sync/document/${id}/snapshot`);
    const state = new LoroDoc();
    state.import(Uint8Array.from(bytes));
    return state;
  }
  const original = await snapshot(b, doc);
  const oldVersion = original.frontiers()[0];
  const observer = await ownerSession.newPage();
  await observer.goto(`${origin}/app/md/${doc}`, {
    waitUntil: 'domcontentloaded',
  });
  await observer.getByRole('heading', { name: 'Imported heading' }).waitFor();
  await b.getByLabel('Document content', { exact: true }).click();
  await b.keyboard.press('Control+End');
  await b.keyboard.type(' Later revision.');
  await observer
    .getByLabel('Document content', { exact: true })
    .getByText(/Later revision/)
    .first()
    .waitFor();
  await observer.close();
  await b
    .getByRole('button', { name: 'File actions', exact: true })
    .first()
    .click();
  await b.getByText('History', { exact: true }).last().click();
  const history = b.getByRole('region', { name: 'Document history' });
  await history.getByRole('heading', { name: 'Timeline' }).waitFor();
  assert.ok(
    (await request(b, `/sync/document/${doc}/metadata`)).data.peers.some(
      (p) => p.user_id === `macro|${peer}`,
    ),
  );
  const forked = await request(b, `/dss/documents/${doc}/copy`, 'POST', {
    documentName: 'Historical fork',
    versionId: oldVersion,
  });
  assert.equal(forked.status, 200);
  const copyId = forked.data.data.documentMetadata.documentId;
  const copy = await snapshot(b, copyId);
  assert.deepEqual(copy.toJSON(), original.toJSON());
  assert.ok(
    [403, 404].includes(
      (await request(a, `/sync/document/${copyId}/snapshot`)).status,
    ),
    'Fork has independent private access',
  );
  assert.equal(
    (
      await request(b, `/dss/documents/${doc}/copy`, 'POST', {
        documentName: 'Invalid fork',
        versionId: { peer: oldVersion.peer, counter: 2147483647 },
      })
    ).status,
    400,
  );
  console.log(
    'Two signed-in employees verified folder lifecycle, moves, history timeline, historical fork content and private access.',
  );
} finally {
  await browser.close();
}
