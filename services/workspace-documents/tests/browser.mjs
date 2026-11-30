// Run only against a disposable workspace. This creates a real private note
// and grants and revokes access. Mailpit is a qualification inbox, not an
// authentication bypass and not part of the application deployment.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

export function required(name) {
  const value = process.env[name];
  assert.ok(value, `Set ${name}`);
  return value;
}

async function latestMail(mailpit, email) {
  const url = new URL('/api/v1/search', mailpit);
  url.searchParams.set('query', `to:${email}`);
  url.searchParams.set('limit', '1');
  const list = await fetch(url);
  assert.ok(list.ok, 'Mailbox lookup failed');
  return (await list.json()).messages?.[0]?.ID;
}

export async function signIn(page, origin, mailpit, email) {
  await page.goto(`${origin}/app/login`, { waitUntil: 'domcontentloaded' });
  await enterEmailCode(page, origin, mailpit, email);
}

export async function enterEmailCode(page, origin, mailpit, email) {
  const previous = await latestMail(mailpit, email);
  await page
    .getByRole('button', { name: 'Continue with email', exact: true })
    .click();
  await page.locator('input[type=email]').fill(email);
  const sent = page.waitForResponse(
    (r) => r.url() === `${origin}/auth/login/passwordless`,
  );
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  assert.equal(
    (await sent).status(),
    200,
    'OTP request failed. If rate limited, wait for the relay login window before rerunning.',
  );
  const id = await latestMail(mailpit, email);
  assert.ok(id && id !== previous, 'New OTP mail was not delivered');
  const message = await fetch(new URL(`/api/v1/message/${id}`, mailpit));
  assert.ok(message.ok);
  const code = (await message.json()).Text.match(/code is (\d{6})/)?.[1];
  assert.ok(code, 'Expected an emailed sign-in code');
  const verified = page.waitForResponse(
    (r) => r.url() === `${origin}/auth/login/verify-code`,
  );
  await page.getByRole('textbox', { name: /code/i }).fill(code);
  assert.equal((await verified).status(), 200);
}

export function request(page, path, method = 'GET', body) {
  return page.evaluate(
    async ({ path, method, body }) => {
      const result = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
      return {
        status: result.status,
        data: await result.json().catch(() => null),
      };
    },
    { path, method, body },
  );
}

export function waitForEditorSocket(page, id) {
  return page.waitForEvent('websocket', {
    predicate: (socket) => {
      if (new URL(socket.url()).pathname !== `/sync/document/${id}/connect`) {
        return false;
      }
      // Opening the editor can discard a speculative connection before the
      // handshake finishes. Track the connection that received room state.
      return socket
        .waitForEvent('framereceived', {
          predicate: ({ payload }) => Buffer.isBuffer(payload),
        })
        .then(
          () => !socket.isClosed(),
          () => false,
        );
    },
  });
}

const editor = (page) =>
  page
    .locator('[contenteditable=true]')
    .filter({ hasText: 'Initial content' })
    .first();

async function edit(writer, observer, text) {
  await editor(writer).click();
  await writer.keyboard.press('End');
  await writer.keyboard.type(text);
  await observer.waitForFunction(
    (needle) =>
      [...document.querySelectorAll('[contenteditable=true]')].some((e) =>
        e.textContent.includes(needle),
      ),
    text.trim(),
  );
}

export async function qualify({ afterConvergence } = {}) {
  const origin = required('WORKSPACE_E2E_ORIGIN');
  const mailpit = required('WORKSPACE_E2E_MAILPIT');
  const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
  const recipient = required('WORKSPACE_E2E_EDITOR_EMAIL');
  assert.notEqual(owner, recipient);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const options = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const hosts = new Set();
  function checkRequests(page) {
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (/^https?:$/.test(url.protocol) && url.origin !== origin)
        hosts.add(url.origin);
    });
    page.on('websocket', (ws) => {
      if (new URL(ws.url()).host !== new URL(origin).host)
        hosts.add(new URL(ws.url()).host);
    });
  }
  try {
    const ownerBrowser = await browser.newContext(options);
    const a = await ownerBrowser.newPage();
    const b = await browser.newPage(options);
    checkRequests(a);
    checkRequests(b);
    await signIn(a, origin, mailpit, owner);
    await signIn(b, origin, mailpit, recipient);
    const title = `Private note ${crypto.randomUUID()}`;
    await a.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
    await a.getByRole('textbox', { name: 'New note title' }).fill(title);
    const creation = a.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url() === `${origin}/dss/documents/create_markdown`,
    );
    await a.getByRole('button', { name: 'New note', exact: true }).click();
    const created = await creation;
    assert.equal(created.status(), 200);
    const id = (await created.json()).documentId;
    const item = `/dss/documents/${id}`;
    assert.equal((await request(b, item)).status, 403);
    const url = `${origin}/app/md/${id}`;
    const ownerHome = await ownerBrowser.newPage();
    checkRequests(ownerHome);
    const manage = async (permission) => {
      await ownerHome.goto(`${origin}/app/home`, {
        waitUntil: 'domcontentloaded',
      });
      await ownerHome
        .getByRole('searchbox', { name: 'Search workspace documents' })
        .fill(title);
      await ownerHome
        .getByRole('searchbox', { name: 'Search workspace documents' })
        .press('Enter');
      const row = ownerHome.getByRole('listitem').filter({ hasText: title });
      await row.getByRole('button', { name: 'Manage access' }).click();
      await row.getByRole('textbox', { name: 'Member email' }).fill(recipient);
      await row
        .getByRole('combobox', { name: 'Document permission' })
        .selectOption(permission);
      await row.getByRole('button', { name: 'Apply', exact: true }).click();
      await row.getByText('Access updated.').waitFor();
    };
    await manage('edit');
    await a.goto(url, { waitUntil: 'domcontentloaded' });
    const blank = a.getByLabel('Document content', { exact: true });
    await blank.click();
    await a.keyboard.type('Initial content');
    await b.goto(url, { waitUntil: 'domcontentloaded' });
    await editor(a).waitFor();
    await editor(b).waitFor();
    await edit(a, b, ' by the owner');
    await edit(b, a, ' by the editor');
    const upload = a.waitForResponse(
      (r) =>
        r.request().method() === 'PUT' &&
        new URL(r.url()).pathname.startsWith(`${item}/media/`),
    );
    // Exercise the editor's real file-paste handler and blob upload, not a
    // pre-created object or a URL typed into the Markdown.
    await editor(a).evaluate((element) => {
      const image = document.createElement('canvas');
      image.width = 4;
      image.height = 4;
      return new Promise((resolve, reject) =>
        image.toBlob((blob) => {
          if (!blob) return reject(new Error('PNG fixture was not encoded'));
          const clipboardData = new DataTransfer();
          clipboardData.items.add(
            new File([blob], 'workspace-test.png', { type: 'image/png' }),
          );
          element.dispatchEvent(
            new ClipboardEvent('paste', {
              clipboardData,
              bubbles: true,
              cancelable: true,
            }),
          );
          resolve();
        }, 'image/png'),
      );
    });
    const accepted = await upload;
    assert.equal(accepted.status(), 200);
    const file = (await accepted.json()).id;
    await b.waitForFunction(
      (id) =>
        [...document.images].some(
          (image) =>
            image.currentSrc.includes(id) &&
            image.complete &&
            image.naturalWidth > 0,
        ),
      file,
    );
    if (afterConvergence) await afterConvergence();
    // Copy only the session cookies. No IndexedDB snapshot, offline grant,
    // or editor state from the existing browsers can satisfy this cold read.
    const fresh = await browser.newPage(options);
    checkRequests(fresh);
    await fresh.context().addCookies(await a.context().cookies());
    await fresh.goto(url, { waitUntil: 'domcontentloaded' });
    await editor(fresh).waitFor();
    const text = await editor(fresh).innerText();
    assert.match(text, /by the owner/);
    assert.match(text, /by the editor/);
    // A visible, current text projection must eventually be searchable.
    await b.waitForFunction(
      async (id) => {
        const response = await fetch('/dss/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: 'by the owner',
            search_on: 'content',
            match_type: 'partial',
          }),
        });
        return (
          response.ok &&
          (await response.json()).results.some((item) => item.id === id)
        );
      },
      id,
      { timeout: 30000 },
    );
    await manage('remove');
    assert.equal((await request(b, item)).status, 403);
    assert.equal(
      (await request(b, `/dss/documents/permissions_token/${id}`, 'POST'))
        .status,
      403,
    );
    assert.equal((await request(b, `/static-file/file/${file}`)).status, 403);
    const hits = await request(b, '/dss/search', 'POST', {
      query: 'by the owner',
      search_on: 'content',
      match_type: 'partial',
    });
    assert.equal(hits.status, 200);
    assert.ok(!hits.data.results.some((item) => item.id === id));
    assert.deepEqual([...hosts], [], 'Browser contacted a third party');
    console.log(
      'PASS: private Markdown creation, sharing, both editors, pasted media, cold recovery, search and revocation',
    );
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await qualify();
