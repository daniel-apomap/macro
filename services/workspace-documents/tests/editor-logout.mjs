// Run only against a disposable combined workspace with the native editor.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn, waitForEditorSocket } from './browser.mjs';

const origin = new URL(required('WORKSPACE_E2E_ORIGIN')).origin;
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const email = required('WORKSPACE_E2E_OWNER_EMAIL').trim().toLowerCase();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const options = {
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};

async function accessCookie(context) {
  const cookie = (await context.cookies(origin)).find(
    ({ name }) => name === 'macro-access-token',
  );
  assert.ok(cookie, 'expected a workspace access cookie');
  const claims = JSON.parse(Buffer.from(cookie.value.split('.')[1], 'base64url'));
  assert.ok(claims.sid, 'expected a session-bound cookie');
  return { cookie, claims };
}

async function watchSocket(page, id, token) {
  // The probe has no logout hook. The room server must close it, even if
  // nothing on the page refreshes, navigates or sends an edit after logout.
  await page.evaluate(({ id, token }) => {
    const url = new URL(`/sync/document/${id}/connect`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', token);
    const socket = new WebSocket(url);
    window.editorLogoutClose = new Promise((resolve) => {
      socket.addEventListener('close', ({ code }) => resolve(code), { once: true });
    });
    return new Promise((resolve, reject) => {
      socket.addEventListener('message', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('Room did not open')), { once: true });
      socket.addEventListener('close', () => reject(new Error('Room closed before its initial frame')), {
        once: true,
      });
    });
  }, { id, token });
}

const content = (page) => page.locator('[contenteditable=true][aria-label="Document content"]');

try {
  const a = await browser.newContext(options);
  const b = await browser.newContext(options);
  const retired = await a.newPage();
  const live = await b.newPage();
  await signIn(retired, origin, mailpit, email);
  await signIn(live, origin, mailpit, email);
  const first = await accessCookie(a);
  const second = await accessCookie(b);
  assert.notEqual(first.claims.sid, second.claims.sid);
  assert.equal(first.claims.sub, second.claims.sub);

  const created = await request(retired, '/dss/documents/create_markdown', 'POST', {
    documentName: `Logout fixture ${randomUUID()}`,
    markdown: 'Initial logout fixture',
  });
  assert.equal(created.status, 200);
  const id = created.data.documentId;
  const tokenPath = `/dss/documents/permissions_token/${id}`;
  const issued = await request(retired, tokenPath, 'POST');
  assert.equal(issued.status, 200);
  await watchSocket(retired, id, issued.data.token);

  const route = `${origin}/app/drive/md/${id}`;
  const [survivor] = await Promise.all([
    waitForEditorSocket(live, id),
    live.goto(route, { waitUntil: 'domcontentloaded' }),
  ]);
  await content(live).filter({ hasText: 'Initial logout fixture' }).waitFor();

  assert.equal((await request(retired, '/auth/logout', 'POST')).status, 200);
  const staleResponse = await a.request.post(`${origin}${tokenPath}`, {
    headers: { Cookie: `${first.cookie.name}=${first.cookie.value}`, Origin: origin },
  });
  assert.equal(staleResponse.status(), 401);
  const code = await retired.evaluate(() => Promise.race([
    window.editorLogoutClose,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Room did not revoke its session')), 15_000)),
  ]));
  assert.equal(code, 4403);
  assert.ok(first.claims.exp > Date.now() / 1_000, 'logout must take effect before JWT expiry');
  assert.equal(survivor.isClosed(), false, 'the other login lost its socket');
  assert.equal((await request(live, tokenPath, 'POST')).status, 200);

  const marker = ` Edit after logout ${randomUUID()}`;
  await live.bringToFront();
  await content(live).click();
  await live.keyboard.press('End');
  await live.keyboard.insertText(marker);
  await content(live).filter({ hasText: marker.trim() }).waitFor();
  // A fresh context has the second login but none of its local edit storage.
  const cold = await browser.newContext({ ...options, storageState: await b.storageState() });
  const observer = await cold.newPage();
  await Promise.all([
    waitForEditorSocket(observer, id),
    observer.goto(route, { waitUntil: 'domcontentloaded' }),
  ]);
  await content(observer).filter({ hasText: marker.trim() }).waitFor();
  assert.equal(survivor.isClosed(), false);
  console.log('Logout closed only its original room socket. The other session saved an edit.');
} finally {
  await browser.close();
}
