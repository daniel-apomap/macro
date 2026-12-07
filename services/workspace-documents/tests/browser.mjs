// Shared helpers for qualification against a disposable workspace. Mailpit is
// a qualification inbox, not an authentication bypass.
import assert from 'node:assert/strict';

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
