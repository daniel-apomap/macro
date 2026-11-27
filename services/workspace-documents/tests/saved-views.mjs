// Run against a disposable self-host workspace with two enrolled employees.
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
const path = '/dss/saved_views/definitions';

try {
  const a = await browser.newPage(options);
  const b = await browser.newPage(options);
  a.setDefaultTimeout(10_000);
  b.setDefaultTimeout(10_000);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);
  await Promise.all(
    [a, b].map((page) =>
      page.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' }),
    ),
  );

  const marker = randomUUID();
  const collection = `Folder ${marker}`;
  const name = `Filter ${marker}`;
  const match = `Matching ${marker}`;
  const outside = `Outside ${marker}`;
  const folder = await request(a, '/dss/projects', 'POST', {
    name: collection,
  });
  assert.equal(folder.status, 200);
  const folderId = folder.data.data.id;
  for (const [documentName, projectId] of [
    [match, folderId],
    [outside, undefined],
    ['Different title', folderId],
  ]) {
    const note = await request(a, '/dss/documents/create_markdown', 'POST', {
      documentName,
      markdown: '',
      projectId,
    });
    assert.equal(note.status, 200);
  }
  await a.reload({ waitUntil: 'domcontentloaded' });
  const picker = a.getByLabel('Workspace folder');
  const search = a.getByLabel('Search workspace documents');
  const panel = a.getByRole('region', { name: 'Saved views' });
  const savedRow = (label) =>
    panel.getByRole('button', { name: label, exact: true });
  const document = (title) => a.getByRole('link', { name: new RegExp(title) });

  await picker.selectOption(folderId);
  await search.fill(marker);
  await a.getByRole('button', { name: 'Search', exact: true }).click();
  await document(match).waitFor();
  await panel.getByRole('button', { name: 'Save filters' }).click();
  await a.getByLabel('Name', { exact: true }).fill(name);
  const created = a.waitForResponse(
    (response) =>
      response.url() === `${origin}${path}` &&
      response.request().method() === 'POST',
  );
  await a.getByRole('button', { name: 'Save view', exact: true }).click();
  const creation = await created;
  assert.equal(creation.status(), 201);
  const view = await creation.json();
  assert.equal(view.sharedTeamId, null);
  assert.deepEqual(view.config, {
    kind: 'workspace-home',
    version: 1,
    filters: { folderId, text: marker },
  });

  const detailPath = `${path}/${view.id}`;
  const peerPage = await request(b, path);
  assert.equal(peerPage.status, 200);
  assert.ok(!peerPage.data.views.some((definition) => definition.id === view.id));
  assert.equal((await request(b, detailPath)).status, 404);
  assert.equal(
    (
      await request(b, detailPath, 'PATCH', {
        name: 'Not mine',
        expectedRevision: view.revision,
      })
    ).status,
    404,
  );
  const stale = `${detailPath}?expectedRevision=${view.revision}`;
  assert.equal((await request(b, stale, 'DELETE')).status, 404);
  const share = await request(a, path, 'POST', {
    name,
    config: view.config,
    sharedTeamId: randomUUID(),
  });
  assert.equal(share.status, 403);

  await a.reload({ waitUntil: 'domcontentloaded' });
  await savedRow(name).click();
  assert.equal(await picker.inputValue(), folderId);
  assert.equal(await search.inputValue(), marker);
  await document(match).waitFor();
  await document(outside).waitFor({ state: 'hidden' });
  await document('Different title').waitFor({ state: 'hidden' });

  const renamed = `Renamed ${marker}`;
  await panel
    .getByRole('button', { name: `Rename ${name}`, exact: true })
    .click();
  await a.getByLabel('Name', { exact: true }).fill(renamed);
  await a.getByRole('button', { name: 'Rename', exact: true }).click();
  await savedRow(renamed).waitFor();
  const current = await request(a, detailPath);
  assert.equal(current.status, 200);
  assert.deepEqual(current.data.config, view.config);
  assert.equal((await request(a, stale, 'DELETE')).status, 409);

  await panel
    .getByRole('button', { name: `Delete ${renamed}`, exact: true })
    .click();
  await a.getByRole('button', { name: 'Delete view', exact: true }).click();
  await savedRow(renamed).waitFor({ state: 'detached' });
  assert.equal((await request(a, detailPath)).status, 404);
  await document(match).waitFor();
  const retry = await request(a, path, 'POST', {
    id: view.id,
    name,
    config: view.config,
  });
  assert.equal(retry.status, 404, 'A replay cannot resurrect a removed view');
  console.log('Private Home saved views passed the lifecycle and isolation checks.');
} finally {
  await browser.close();
}
