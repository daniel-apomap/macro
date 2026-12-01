// Run only against a disposable self-host stack. Uses the real uploader,
// verifier, MacroDB, object store and converter when enabled. Never forwards to hosted APIs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
  request,
  required,
  signIn,
} from '../../../../../services/workspace-documents/tests/browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
const peer = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(owner, peer);
assert.ok(process.argv[2], 'Pass the make_fixtures.py output directory');
const requested = process.argv.slice(3);
const noConverter = requested.length === 1 && requested[0] === 'pdf-raster';
let checks = requested;
if (noConverter) {
  checks = ['pdf', 'png', 'batch'];
} else if (!requested.length) {
  checks = ['pdf', 'docx', 'pptx', 'png', 'batch'];
}
assert.ok(
  checks.every((check) => ['pdf', 'docx', 'pptx', 'png', 'batch'].includes(check)),
  'Choose pdf, docx, pptx, png, batch, or the separate pdf-raster profile',
);

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
});
const options = {
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};

async function context() {
  const context = await browser.newContext(options);
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  await context.routeWebSocket('**/*', (route) => {
    if (new URL(route.url()).host === new URL(origin).host) route.connectToServer();
    else route.close();
  });
  return context;
}

async function read(page, path, method = 'GET', range = undefined) {
  return page.evaluate(async ({ path, method, range }) => {
    // Do not fabricate Origin or Sec-Fetch headers. This is the same-origin
    // fetch path the production viewer uses.
    const result = await fetch(path, {
      method,
      headers: range ? { Range: range } : undefined,
      cache: 'no-store',
    });
    return {
      status: result.status,
      contentRange: result.headers.get('content-range'),
      cache: result.headers.get('cache-control'),
      bytes: [...new Uint8Array(await result.arrayBuffer())],
    };
  }, { path, method, range });
}

async function pickFiles(page, files) {
  await page.getByRole('button', { name: /new file or folder in/i }).last().click();
  const picker = page.waitForEvent('filechooser');
  await page.getByText('Upload files', { exact: true }).last().click();
  await (await picker).setFiles(files);
}

async function upload(page, name, kind, source) {
  const creation = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url() === `${origin}/dss/documents`,
  );
  const publication = page.waitForResponse(
    (r) => (r.request().method() === 'PUT' && new URL(r.url()).pathname.endsWith('/private-upload'))
      || (r.request().method() === 'POST' && r.url() === `${origin}/dss/documents` && !r.ok()),
  );
  await pickFiles(page, { name, mimeType: kind, buffer: source });
  const [created, put] = await Promise.all([creation, publication]);
  assert.equal(created.status(), 200, 'reserve file in the Drive picker');
  const { data } = await created.json();
  assert.equal(data.documentMetadata.content.state, 'pending');
  assert.equal(new URL(data.presignedUrl).origin, origin);
  assert.equal(put.status(), 204);
  return {
    id: data.documentMetadata.documentId,
    uploadUrl: data.presignedUrl,
    version: data.documentMetadata.documentVersionId,
  };
}

try {
  const a = await (await context()).newPage();
  const b = await (await context()).newPage();
  const anon = await (await context()).newPage();
  await signIn(a, origin, mailpit, owner);
  await signIn(b, origin, mailpit, peer);
  await anon.goto(`${origin}/app/login`, { waitUntil: 'domcontentloaded' });
  const folder = await request(a, '/dss/projects', 'POST', {
    name: `Drive preview fixture ${crypto.randomUUID()}`,
  });
  assert.equal(folder.status, 200);
  const projectId = folder.data.data.id;
  const folderPath = `/app/drive/folder/${projectId}`;
  const peerId = `macro|${peer}`;
  const recipient = encodeURIComponent(peerId);
  const grant = `/dss/entities/project/${projectId}/direct-access/${recipient}`;
  if (noConverter) {
    await a.goto(`${origin}${folderPath}`, { waitUntil: 'domcontentloaded' });
    const rejection = a.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === `${origin}/dss/documents`,
    );
    await pickFiles(a, {
      name: `unavailable-docx-${crypto.randomUUID()}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: await readFile(join(process.argv[2], 'sample.docx')),
    });
    const response = await rejection;
    assert.equal(response.status(), 400, 'reject new DOCX at reservation without a worker');
    const body = await response.json();
    assert.match(body.message, /Office uploads are disabled/);
    assert.equal(body.data, undefined, 'do not return a pending document or a PUT URL');
    console.log('New DOCX was refused before reservation in the PDF/raster profile.');
  }
  if (checks.includes('batch')) {
    const pdf = await readFile(join(process.argv[2], 'sample.pdf'));
    const offset = pdf.lastIndexOf('startxref');
    assert.ok(offset > 0);
    const data = Buffer.concat([pdf.subarray(0, offset), Buffer.from('%'), Buffer.alloc(5 * 1024 * 1024, 0x20), Buffer.from('\n'), pdf.subarray(offset)]);
    const names = Array.from({ length: 5 }, (_, i) => `Batch-${crypto.randomUUID()}-${i}`);
    await a.goto(`${origin}${folderPath}`, { waitUntil: 'domcontentloaded' });
    const responses = new Map();
    const uploaded = a.waitForResponse((response) => {
      const path = new URL(response.url()).pathname;
      if (response.request().method() !== 'PUT' || !path.endsWith('/private-upload')) return false;
      responses.set(path, response.status());
      return responses.size === names.length || response.status() !== 204;
    }, { timeout: 90000 });
    await pickFiles(a, names.map((name) => ({name: `${name}.pdf`, mimeType: 'application/pdf', buffer: data})));
    await uploaded;
    assert.deepEqual([...responses.values()], names.map(() => 204));
    await a.reload({ waitUntil: 'domcontentloaded' });
    for (const name of names) await a.getByText(name, {exact: true}).last().waitFor();
    console.log('Five 5 MiB PDFs from a single selection were saved and listed after reload.');
  }
  for (const extension of checks.filter((check) => check !== 'batch')) {
    await a.goto(`${origin}${folderPath}`, { waitUntil: 'domcontentloaded' });
    const mime = {
      pdf: 'application/pdf', png: 'image/png',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }[extension];
    const converted = extension === 'docx' || extension === 'pptx';
    const source = await readFile(join(process.argv[2], `sample.${extension}`));
    const name = `preview-${extension}-${crypto.randomUUID()}`;
    const uploadName = `${name}.${extension}`;
    const { id, version, uploadUrl } = await upload(a, uploadName, mime, source);
    const metadataPath = `/dss/documents/${id}`;
    const meta = await request(a, metadataPath);
    assert.equal(meta.status, 200);
    const metadata = meta.data.data.documentMetadata;
    assert.equal(metadata.projectId, projectId);
    assert.equal(metadata.content.state, 'ready');
    const locationPath = `${metadataPath}/location_v3?get_converted_docx_url=true&document_version_id=${version}`;
    const location = await request(a, locationPath);
    assert.equal(location.status, 200);
    assert.equal(location.data.type, 'presignedUrl');
    assert.equal(location.data.content.location, converted ? 'converted_pdf' : 'object_storage');
    const path = `${metadataPath}/${extension === 'png' ? 'private-source' : 'private-pdf'}/${version}`;
    assert.equal(location.data.presignedUrl, path);

    const bytes = await read(a, path);
    assert.equal(bytes.status, 200);
    assert.match(bytes.cache, /no-store/);
    if (extension !== 'png') assert.equal(Buffer.from(bytes.bytes).subarray(0, 5).toString(), '%PDF-');
    if (!converted) {
      assert.deepEqual(Buffer.from(bytes.bytes), source, 'original file remains unchanged');
    }
    const exported = await request(a, `${metadataPath}/export`);
    assert.equal(exported.status, 200);
    assert.equal(exported.data.presigned_url, converted ? `${metadataPath}/private-source/${version}` : path);
    const original = await read(a, exported.data.presigned_url);
    assert.equal(original.status, 200);
    assert.deepEqual(Buffer.from(original.bytes), source, 'export returns the original bytes');
    assert.equal((await read(a, path, 'HEAD')).status, 200);
    if (extension !== 'png') {
      const range = await read(a, path, 'GET', 'bytes=0-4');
      assert.equal(range.status, 206);
      assert.match(range.contentRange, /^bytes 0-4\/\d+$/);
      assert.equal(Buffer.from(range.bytes).toString(), '%PDF-');
    }
    assert.equal((await read(anon, path)).status, 401);
    assert.ok([401, 403, 404].includes((await read(b, path)).status));
    const lateCancel = await a.evaluate(async (url) => (await fetch(url, { method: 'DELETE' })).status, uploadUrl);
    assert.equal(lateCancel, 204);
    assert.equal((await read(a, path)).status, 200, 'late cancellation must preserve a ready file');

    await a.goto(`${origin}${folderPath}`, { waitUntil: 'domcontentloaded' });
    const rowTitle = a.getByRole('row').getByText(
      new RegExp(`^${name}(\\.${extension})?$`)
    );
    await rowTitle.waitFor();
    const [preview] = await Promise.all([
      a.waitForResponse(
        (r) => r.request().method() === 'GET' && r.url() === `${origin}${path}`,
      ),
      rowTitle.click(),
    ]);
    assert.equal(preview.status(), 200);
    if (extension === 'png') {
      await a.waitForFunction(
        (name) => [...document.images].some(
          (image) => image.alt === name && image.src.startsWith('blob:') &&
            image.complete && image.naturalWidth === 1 && image.naturalHeight === 1,
        ),
        metadata.documentName,
      );
    } else {
      const text = {
        pdf: 'Private Drive PDF fixture',
        docx: 'Private Drive preview fixture',
        pptx: 'Private Drive presentation fixture',
      }[extension];
      await a.locator('.pdfViewer .page .textLayer').filter({ hasText: text }).first().waitFor();
    }

    const sharing = `/dss/entities/document/${id}`;
    const direct = `${sharing}/direct-access`;
    const directGrant = `${direct}/${recipient}`;
    const state = await request(a, `${sharing}/access-requests?offset=0`);
    assert.equal(state.status, 200);
    assert.equal(state.data.canReview, true);
    assert.equal((await request(a, directGrant, 'PUT', { accessLevel: 'view' })).status, 200);
    const grants = await request(a, direct);
    assert.equal(grants.status, 200);
    assert.deepEqual(grants.data, [{ userId: peerId, accessLevel: 'view' }]);
    assert.equal((await read(b, path)).status, 200);
    assert.equal((await request(b, directGrant, 'DELETE')).status, 403);
    assert.equal((await request(a, directGrant, 'DELETE')).status, 200);
    assert.ok([401, 403, 404].includes((await read(b, path)).status));

    assert.equal((await request(a, grant, 'PUT', { accessLevel: 'view' })).status, 200);
    assert.equal((await read(b, path)).status, 200);
    assert.equal((await request(a, grant, 'DELETE')).status, 200);
    assert.ok([401, 403, 404].includes((await read(b, path, 'GET', 'bytes=0-4')).status));
    console.log(`${extension.toUpperCase()}: Drive picker, viewer, original bytes and access checks passed`);
  }
} finally {
  await browser.close();
}
