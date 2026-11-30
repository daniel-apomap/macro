// Run only against a disposable upstream-browser release with form-layout and
// form-sharing. The two accounts must be members of an owner-controlled channel.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect as playwrightExpect } from '@playwright/test';
import { chromium } from 'playwright';
import {
  request,
  required,
  signIn,
} from '../../../../../../services/workspace-documents/tests/browser.mjs';

const { origin, host } = new URL(required('WORKSPACE_E2E_ORIGIN'));
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const ownerEmail = required('WORKSPACE_E2E_OWNER_EMAIL').trim().toLowerCase();
const editorEmail = required('WORKSPACE_E2E_EDITOR_EMAIL').trim().toLowerCase();
const channelId = required('WORKSPACE_E2E_FORM_CHANNEL_ID');
assert.notEqual(ownerEmail, editorEmail);

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const expect = playwrightExpect.configure({ timeout: 15_000 });
const external = new Set();

async function newPage(storageState) {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1400, height: 900 },
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
    storageState,
  });
  context.setDefaultTimeout(20_000);
  context.on('request', (req) => {
    const url = new URL(req.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin)
      external.add(url.origin);
  });
  const page = await context.newPage();
  page.on('websocket', (socket) => {
    const url = new URL(socket.url());
    if (url.host !== host) external.add(url.host);
  });
  return page;
}

async function expectStatus(operation, expected, label) {
  const { status, data } = await operation;
  assert.equal(status, expected, label);
  return data;
}

const title = (page) =>
  page.getByRole('textbox', { name: 'Section title', exact: true });
const description = (page) =>
  page.getByRole('textbox', { name: 'Section description', exact: true });

async function openBuilder(page, id) {
  const [socket] = await Promise.all([
    page.waitForEvent('websocket', {
      predicate: (ws) =>
        new URL(ws.url()).pathname === `/sync/document/${id}/connect`,
    }),
    page.goto(`${origin}/app/form/${id}`, { waitUntil: 'domcontentloaded' }),
  ]);
  await expect(title(page)).toBeVisible();
  return socket;
}

try {
  const [owner, editor] = await Promise.all([newPage(), newPage()]);
  await signIn(owner, origin, mailpit, ownerEmail);
  await signIn(editor, origin, mailpit, editorEmail);
  await Promise.all(
    [owner, editor].map((page) =>
      page.waitForURL(
        (url) =>
          url.pathname.startsWith('/app/') &&
          !url.pathname.startsWith('/app/login'),
      ),
    ),
  );

  // Use the upstream API to attach a form to a table with an initial section.
  const suffix = randomUUID();
  const database = await expectStatus(
    request(owner, '/dss/databases', 'POST', {
      name: `Layout fixture ${suffix}`,
      firstTable: 'Requests',
    }),
    201,
    'create fixture database',
  );
  const detail = await expectStatus(
    request(owner, `/dss/databases/${database.id}`),
    200,
    'read fixture table',
  );
  const created = await expectStatus(
    request(owner, '/dss/forms', 'POST', {
      name: `Collaborative form ${suffix}`,
      source: {
        kind: 'table',
        databaseId: database.id,
        tableId: detail.tables[0].table.id,
      },
    }),
    201,
    'create fixture form',
  );
  const id = created.form.id;
  const form = `/dss/forms/${id}`;
  const token = `/dss/collab_surfaces/${id}/token`;
  const share = (operation, accessLevel) =>
    expectStatus(
      request(owner, `${form}/permissions`, 'PATCH', {
        channelSharePermissions: [{ operation, channelId, accessLevel }],
      }),
      200,
      'change fixture channel grant',
    );

  await expectStatus(
    request(owner, form, 'PATCH', { status: 'open' }),
    200,
    'open the form to respondents',
  );
  await share('add', 'edit');
  const [ownerSocket, editorSocket] = await Promise.all([
    openBuilder(owner, id),
    openBuilder(editor, id),
  ]);

  const editedTitle = `Edited section ${suffix}`;
  const editedDescription = 'Description written by the channel editor';
  await Promise.all([
    title(owner).fill(editedTitle),
    description(editor).fill(editedDescription),
  ]);
  await Promise.all([
    expect(title(editor)).toHaveValue(editedTitle),
    expect(description(owner)).toHaveValue(editedDescription),
  ]);

  // Reuse the login, not the editor's IndexedDB or outgoing updates.
  const cold = await newPage(await owner.context().storageState());
  await openBuilder(cold, id);
  await expect(title(cold)).toHaveValue(editedTitle);
  await expect(description(cold)).toHaveValue(editedDescription);
  await cold.context().close();

  assert.equal(
    editorSocket.isClosed(),
    false,
    'editor connected before downgrade',
  );
  // Match the Share dialog: keep respondent access throughout the downgrade.
  await share('replace', 'view');
  if (!editorSocket.isClosed())
    await editorSocket.waitForEvent('close', { timeout: 20_000 });
  assert.equal(ownerSocket.isClosed(), false, 'owner stayed connected');
  await expectStatus(request(editor, token, 'POST'), 403, 'View token denied');
  await expectStatus(
    request(editor, `${form}/collaboration`, 'POST'),
    403,
    'View collaboration denied',
  );

  const published = await expectStatus(
    request(editor, form),
    200,
    'View can read the publication',
  );
  assert.equal(published.access, 'view');
  assert.equal(published.sections[0].title, editedTitle);
  assert.equal(published.sections[0].description, editedDescription);
  await editor.goto(`${origin}/app/form/${id}`, { waitUntil: 'domcontentloaded' });
  await expect(
    editor.getByRole('heading', { name: editedTitle, exact: true }),
  ).toBeVisible();
  await expect(editor.getByText(editedDescription, { exact: true })).toBeVisible();
  await expect(title(editor)).toHaveCount(0);

  assert.deepEqual(
    [...external],
    [],
    'Browser traffic left the workspace origin',
  );
  console.log(
    'Forms: two live editors, cold reopen, Edit revocation and respondent publication passed',
  );
} finally {
  await browser.close();
}
