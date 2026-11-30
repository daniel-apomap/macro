// Run only against a disposable upstream-browser release with storage-api/sync/browser.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn, waitForEditorSocket } from './browser.mjs';

const origin = new URL(required('WORKSPACE_E2E_ORIGIN')).origin;
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL').trim().toLowerCase();
const recipient = required('WORKSPACE_E2E_EDITOR_EMAIL').trim().toLowerCase();
assert.notEqual(owner, recipient);
const recipientId = encodeURIComponent(`macro|${recipient}`);
const options = {
  locale: 'en-US',
  viewport: { width: 1400, height: 900 },
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const external = new Set();

async function newPage(storageState) {
  const context = await browser.newContext({ ...options, storageState });
  const page = await context.newPage();
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin)
      external.add(url.origin);
  });
  page.on('websocket', (ws) => {
    const url = new URL(ws.url());
    if (url.host !== new URL(origin).host) external.add(url.host);
  });
  return page;
}

const item = (id) => `/dss/documents/${id}`;
const sync = (id) => `/sync/document/${id}`;
const grant = (id) => `/dss/entities/document/${id}/direct-access/${recipientId}`;
const permissionToken = (id) => `/dss/documents/permissions_token/${id}`;
const expectStatus = async (operation, expected, label) =>
  assert.equal((await operation).status, expected, label);

async function openEditor(page, path, id) {
  const [socket] = await Promise.all([
    waitForEditorSocket(page, id),
    page.goto(`${origin}/app/${path}`, { waitUntil: 'domcontentloaded' }),
  ]);
  return socket;
}

async function expectForbiddenRead(operation, label) {
  const { status } = await operation;
  assert.ok(status === 403 || status === 404, `${label} returned ${status}`);
}

async function verifyRevoked(ownerPage, readerPage, socket, id) {
  assert.equal(
    socket.isClosed(),
    false,
    'recipient socket was open before revoke',
  );
  await expectStatus(request(ownerPage, grant(id), 'DELETE'), 200, 'revoke');
  if (!socket.isClosed()) await socket.waitForEvent('close', { timeout: 20_000 });
  await expectForbiddenRead(request(readerPage, item(id)), 'revoked metadata');
  await expectStatus(
    request(readerPage, permissionToken(id), 'POST'),
    403,
    'revoked token',
  );
  await expectStatus(
    request(readerPage, `${sync(id)}/snapshot`),
    403,
    'revoked snapshot',
  );
}

async function assertNativeLocation(page, id) {
  const result = await request(
    page,
    `${item(id)}/location_v3?get_converted_docx_url=false`,
  );
  assert.equal(result.status, 200);
  assert.equal(result.data.type, 'syncServiceContent');
  assert.equal(result.data.content.state, 'ready');
}

function body(page) {
  return page.getByRole('textbox', { name: 'Document content', exact: true });
}

async function appendText(page, text) {
  const editor = body(page).and(page.locator('[contenteditable=true]'));
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(` ${text}`);
}

async function qualifyMarkdown(a, b, kind) {
  const name = `Sync qualification ${randomUUID()}`;
  const markdown = 'Initial seeded content';
  // Both paths send a nonempty body, which exercises the Lexical seed call.
  // The task path posts the actual upstream composer's default properties.
  let created;
  if (kind === 'task') {
    created = await createFromTasks(a, name, markdown);
    assert.ok(created.initialSnapshot, 'task seed');
  } else {
    const result = await request(a, '/dss/documents/create_markdown', 'POST', {
      documentName: name,
      markdown,
    });
    assert.equal(result.status, 200, 'create Markdown with body');
    created = result.data;
  }
  const id = created.documentId;
  assert.ok(id);
  const path = kind === 'task' ? `tasks/${id}` : `drive/md/${id}`;
  await assertNativeLocation(a, id);
  await expectForbiddenRead(request(b, item(id)), 'unshared metadata');
  await expectStatus(
    request(a, grant(id), 'PUT', { accessLevel: 'edit' }),
    200,
    'grant Edit',
  );
  await expectStatus(request(a, `${item(id)}/permissions`), 200, 'owner policy');
  await expectStatus(request(b, item(id)), 200, 'editor can read the document');
  await expectStatus(
    request(b, `${item(id)}/permissions`),
    401,
    'editor cannot read owner policy',
  );
  const [, socket] = await Promise.all([
    openEditor(a, path, id),
    openEditor(b, path, id),
  ]);
  await Promise.all(
    [a, b].map((page) => body(page).filter({ hasText: markdown }).waitFor()),
  );
  await appendText(a, 'Owner edit');
  await body(b).filter({ hasText: 'Owner edit' }).waitFor();
  await appendText(b, 'Recipient edit');
  await body(a).filter({ hasText: 'Recipient edit' }).waitFor();

  // Carry the login hint and cookies, but not the editor's IndexedDB or WAL.
  const cold = await newPage(await a.context().storageState());
  try {
    await openEditor(cold, path, id);
    await body(cold).filter({ hasText: /Owner edit.*Recipient edit/ }).waitFor();
  } finally {
    await cold.context().close();
  }
  await verifyRevoked(a, b, socket, id);
  console.log(`PASS: ${kind} seed, two-user edits, cold reopen and revocation`);
  if (kind === 'task') await qualifyTaskStatus(a, name);
}

async function createFromTasks(page, name, markdown) {
  await page.goto(`${origin}/app/component/tasks`, {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: /^New task, subtask/ }).first().click();
  await page.getByRole('menuitem', { name: /^Task\b/ }).click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(name);
  await page
    .locator('[contenteditable=true][aria-label="Add description..."]')
    .fill(markdown);
  // This fixture needs a document whose recipient has no other grant.
  const teamShare = page.getByRole('switch', { name: /^Share with / });
  if ((await teamShare.count()) && (await teamShare.isChecked())) {
    await teamShare.press('Space');
    assert.equal(await teamShare.isChecked(), false);
  }
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/dss/documents/create_task' &&
        response.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Create task', exact: true }).click(),
  ]);
  assert.equal(response.status(), 200, 'create from Tasks');
  return response.json();
}

async function qualifyTaskStatus(page, name) {
  const status = (list) =>
    list
      .getByRole('row')
      .filter({ has: list.getByText(name, { exact: true }) })
      .getByRole('button', { name: 'Change status', exact: true });
  await page
    .getByRole('button', { name: 'Created by me', exact: true })
    .first()
    .click();
  await status(page).click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/dss/items/soup/graphql' &&
        response.request().postData()?.includes('SetEntityProperty'),
    ),
    page
      .getByRole('menu')
      .getByText('In Progress', { exact: true })
      .click(),
  ]);
  assert.equal(response.status(), 200);
  assert.ok(
    (await response.json()).data?.setEntityProperty,
    'status was committed',
  );
  const cold = await newPage(await page.context().storageState());
  try {
    await cold.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await status(cold).locator('[aria-label="Task: In progress"]').waitFor();
  } finally {
    await cold.context().close();
  }
  console.log('PASS: Tasks composer and task status persisted across cold reopen');
}

async function createFromDrive(page, kind) {
  await page.goto(`${origin}/app/drive`, { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: /New file or folder in/i })
    .first()
    .click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/dss/documents/create_${kind}` &&
        response.request().method() === 'POST',
    ),
    page.getByRole('menuitem', {
      name: kind === 'markdown' ? /^Document\b/ : new RegExp(`^${kind}`, 'i'),
    }).click(),
  ]);
  assert.equal(response.status(), 200);
  return (await response.json()).documentId;
}

async function writeCell(page, address, value) {
  await page.locator(`[data-address="${address}"]`).dblclick();
  await page
    .getByRole('textbox', { name: `Edit ${address}`, exact: true })
    .fill(value);
  await page.keyboard.press('Enter');
}

async function qualifySpreadsheet(a, b) {
  const id = await createFromDrive(a, 'spreadsheet');
  await assertNativeLocation(a, id);
  await expectStatus(
    request(a, grant(id), 'PUT', { accessLevel: 'edit' }),
    200,
    'spreadsheet Edit',
  );
  const path = `drive/spreadsheet/${id}`;
  const [, socket] = await Promise.all([
    openEditor(a, path, id),
    openEditor(b, path, id),
  ]);
  await writeCell(a, 'A1', 'Owner cell');
  await b.locator('[data-address="A1"]').filter({ hasText: 'Owner cell' }).waitFor();
  await writeCell(b, 'B1', 'Recipient cell');
  await a.locator('[data-address="B1"]').filter({ hasText: 'Recipient cell' }).waitFor();
  await verifyRevoked(a, b, socket, id);
  console.log('PASS: native spreadsheet creation, two-user cell edits and revocation');
}

async function qualifyCanvas(a, b) {
  const id = await createFromDrive(a, 'canvas');
  await assertNativeLocation(a, id);
  // The existing document policy does not offer new direct Canvas Edit grants.
  await expectStatus(
    request(a, grant(id), 'PUT', { accessLevel: 'edit' }),
    400,
    'unsupported direct Canvas Edit',
  );
  await expectStatus(
    request(a, grant(id), 'PUT', { accessLevel: 'view' }),
    200,
    'canvas View',
  );
  const path = `drive/canvas/${id}`;
  const [, socket] = await Promise.all([
    openEditor(a, path, id),
    openEditor(b, path, id),
  ]);
  await a.getByRole('button', { name: 'Rectangle tool', exact: true }).click();
  const bounds = await a.locator('[data-canvas-next]').boundingBox();
  assert.ok(bounds, 'Canvas bounds');
  const x = bounds.x + bounds.width * 0.35;
  const y = bounds.y + bounds.height * 0.45;
  await a.mouse.move(x, y);
  await a.mouse.down();
  await a.mouse.move(x + 60, y + 40, { steps: 5 });
  await a.mouse.up();
  await b.locator('[data-graphics-item]').waitFor();
  await verifyRevoked(a, b, socket, id);
  console.log('PASS: native Canvas creation, live owner edit for a viewer and revocation');
}

try {
  const [a, b] = await Promise.all([newPage(), newPage()]);
  await signIn(a, origin, mailpit, owner);
  await signIn(b, origin, mailpit, recipient);
  await Promise.all(
    [a, b].map((page) =>
      page.waitForURL(
        (url) =>
          url.pathname.startsWith('/app/') &&
          !url.pathname.startsWith('/app/login'),
      ),
    ),
  );
  const note = await createFromDrive(a, 'markdown');
  await assertNativeLocation(a, note);
  await openEditor(a, `drive/md/${note}`, note);
  console.log('PASS: Drive New Document opened a native room');
  await qualifyMarkdown(a, b, 'markdown');
  await qualifyMarkdown(a, b, 'task');
  await qualifySpreadsheet(a, b);
  await qualifyCanvas(a, b);
  assert.deepEqual([...external], [], 'Browser contacted a third party');
} finally {
  await browser.close();
}
