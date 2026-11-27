// Run only against a disposable workspace with two enrolled members, SMTP
// and a private versioned WORKSPACE_FILES_BUCKET. Uses the real browser UI.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { v7 as uuidv7 } from 'uuid';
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
  locale: 'en-US',
};
const name = 'café + %.html';
const payload = '<!doctype html><title>Download-only bytes</title><p>Untrusted HTML</p>';

function put(page, path, fileName, content, size = 0) {
  return page.evaluate(
    async ({ path, encodedName, content, size }) => {
      const response = await fetch(path, {
        method: 'PUT',
        headers: {
          'Content-Type': 'text/html',
          'X-Workspace-Filename': encodedName,
        },
        body: size ? new Uint8Array(size) : content,
      });
      return response.status;
    },
    {
      path,
      encodedName: Buffer.from(fileName).toString('base64url'),
      content,
      size,
    },
  );
}

try {
  const a = await browser.newPage(options);
  const b = await browser.newPage({
    ...options,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const anon = await browser.newContext(options);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);
  await Promise.all(
    [a, b].map((page) =>
      page.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' }),
    ),
  );
  const folderName = `General files ${uuidv7()}`;
  const folder = await request(a, '/dss/projects', 'POST', { name: folderName });
  assert.equal(folder.status, 200);
  const id = folder.data.data.id;
  const files = `/dss/workspace/folders/${id}/files`;
  await a.reload({ waitUntil: 'domcontentloaded' });
  await a.getByLabel('Workspace folder').selectOption({ label: folderName });
  const area = a.getByRole('region', { name: 'Folder files' });
  await area.getByLabel('Choose a file').setInputFiles({
    name,
    mimeType: 'text/html',
    buffer: Buffer.from(payload),
  });
  const accepted = a.waitForResponse(
    (response) =>
      response.url().startsWith(`${origin}${files}/`) &&
      response.request().method() === 'PUT',
  );
  await area.getByRole('button', { name: 'Upload file', exact: true }).click();
  const uploaded = await accepted;
  assert.equal(uploaded.status(), 204);
  const path = new URL(uploaded.url()).pathname;
  const fileId = path.split('/').at(-1);
  await area.getByRole('link', { name: `Download ${name}` }).waitFor();
  assert.equal((await anon.request.get(`${origin}${path}`)).status(), 401);
  assert.equal((await request(b, path)).status, 403);
  assert.equal((await request(b, files)).status, 403);
  assert.ok([404, 503].includes((await request(a, `/static-file/file/${fileId}`)).status));
  assert.equal(await put(a, path, name, payload), 204, 'Retry is idempotent');
  assert.equal(await put(a, path, name, 'different'), 409, 'Cannot change the upload');
  const fresh = `${files}/${uuidv7()}`;
  assert.equal(await put(a, fresh, '../malicious.html', payload), 400);
  assert.equal(await put(a, fresh, name, '', 25 * 1024 * 1024 + 1), 413);
  const page = await request(a, files);
  assert.equal(page.data.files.length, 1, 'Rejected uploads did not publish metadata');

  const grant = `/dss/entities/project/${id}/direct-access/${encodeURIComponent(`macro|${peer}`)}`;
  assert.equal((await request(a, grant, 'PUT', { access_level: 'view' })).status, 200);
  assert.equal(await put(b, fresh, name, payload), 403, 'View does not allow an upload');
  await b.reload({ waitUntil: 'domcontentloaded' });
  await b.getByLabel('Workspace folder').selectOption({ label: folderName });
  const download = b.waitForEvent('download');
  await b.getByRole('link', { name: `Download ${name}` }).click();
  const saved = await download;
  assert.equal(saved.suggestedFilename(), name);
  assert.deepEqual(await readFile(await saved.path()), Buffer.from(payload));
  const served = await b.request.get(`${origin}${path}`);
  assert.equal(served.status(), 200);
  const headers = served.headers();
  assert.equal(headers['content-type'], 'application/octet-stream');
  assert.match(headers['content-disposition'], /^attachment;/);
  assert.match(headers['cache-control'], /private, no-store/);
  assert.equal(headers['x-content-type-options'], 'nosniff');

  assert.equal((await request(a, grant, 'PUT', { access_level: 'edit' })).status, 200);
  assert.equal(await put(b, fresh, 'empty.txt', ''), 204, 'Edit can add a file to the folder');
  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  assert.equal((await request(b, path)).status, 403);
  assert.equal((await request(b, fresh)).status, 403, 'Uploader keeps no private bypass');
  assert.equal((await request(b, files)).status, 403);
  assert.equal((await request(a, `/dss/projects/${id}`, 'DELETE')).status, 200);
  assert.equal((await request(a, path)).status, 404, 'Trash hides folder files');
  assert.equal((await request(a, `/dss/projects/${id}/revert_delete`, 'PUT')).status, 200);
  assert.equal((await a.request.get(`${origin}${path}`)).status(), 200);
  console.log('Folder files: browser upload and download, bounded checks, ACL and trash/restore passed.');
} finally {
  await browser.close();
}
