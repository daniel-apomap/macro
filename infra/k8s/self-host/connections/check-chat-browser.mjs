// Run on a disposable HTTPS workspace with the upstream bundle and a test inbox.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import {
  request,
  required,
  signIn,
} from '../../../../services/workspace-documents/tests/browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const inbox = required('WORKSPACE_E2E_MAILPIT');
const ownerEmail = required('WORKSPACE_E2E_OWNER_EMAIL');
const memberEmail = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(ownerEmail.toLowerCase(), memberEmail.toLowerCase());
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const options = { ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true' };

// Keep the original socket, without the app's reconnect or logout listeners.
async function bindSocket(context) {
  const probe = await context.newPage();
  await probe.goto(`${origin}/app/bundle-manifest.json`);
  await probe.evaluate(() => {
    const ws = new WebSocket(`wss://${location.host}/connection-gateway`);
    window.chatProbe = ws;
    window.chatPongs = 0;
    ws.onopen = () => ws.send('ping');
    ws.onmessage = (event) => { if (event.data === 'pong') window.chatPongs++; };
  });
  await probe.waitForFunction(() => window.chatPongs === 1, null, { timeout: 10_000 });
  return probe;
}

try {
  const owner = await (
    await browser.newContext({ ...options, permissions: ['clipboard-read', 'clipboard-write'] })
  ).newPage();
  const member = await (await browser.newContext(options)).newPage();
  await signIn(owner, origin, inbox, ownerEmail);
  await signIn(member, origin, inbox, memberEmail);
  const created = await request(owner, '/dss/channels', 'POST', {
    name: `Private chat fixture ${randomUUID()}`,
    channel_type: 'private',
    participants: [],
  });
  assert.equal(created.status, 200);
  const channel = created.data.id;
  const channelUrl = `${origin}/app/channels/${channel}`;
  const linkPath = `/dss/channels/${channel}/join-link`;
  const composer = (page) => page.locator('[data-input-id] [contenteditable=true]:visible').last();

  await owner.goto(channelUrl, { waitUntil: 'domcontentloaded' });
  await owner.getByText('Participants', { exact: true }).click();
  const [generated] = await Promise.all([
    owner.waitForResponse((r) => r.url() === `${origin}${linkPath}`),
    owner.getByRole('button', { name: 'Copy invite link', exact: true }).click(),
  ]);
  assert.equal(generated.request().method(), 'GET');
  assert.equal(await generated.request().headerValue('sec-fetch-site'), 'same-origin');
  assert.equal(generated.status(), 200);
  await owner.getByRole('button', { name: 'Copied', exact: true }).waitFor();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  const { join_code: code } = await generated.json();
  assert.ok(code);
  assert.equal(link, `${origin}/app/channel-invite?code=${code}`);
  assert.deepEqual(await request(owner, linkPath, 'GET'), {
    status: 200,
    data: { join_code: code },
  });

  await member.goto(link, { waitUntil: 'domcontentloaded' });
  const [joined] = await Promise.all([
    member.waitForResponse((r) => r.url() === `${origin}/dss/channels/join/${code}`),
    member.getByRole('button', { name: 'Join Channel', exact: true }).click(),
  ]);
  assert.equal(joined.status(), 200);
  console.log('Chromium copied a reusable private channel invite; the second account joined with it.');

  for (const page of [owner, member]) {
    await page.goto(channelUrl, { waitUntil: 'domcontentloaded' });
    await composer(page).waitFor();
  }
  const text = `Live message ${randomUUID()}`;
  const committed = owner.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url() === `${origin}/dss/messages/channel/${channel}`,
  );
  await composer(owner).fill(text);
  await composer(owner).press('Enter');
  assert.equal((await committed).status(), 200);
  await member.getByText(text, { exact: true }).first().waitFor();
  await member.reload({ waitUntil: 'domcontentloaded' });
  await member.getByText(text, { exact: true }).first().waitFor();
  console.log('The second browser received the message before refresh and loaded it after refresh.');

  const other = await (await browser.newContext(options)).newPage();
  await signIn(other, origin, inbox, memberEmail);
  const retired = await bindSocket(member.context());
  const remaining = await bindSocket(other.context());
  assert.equal((await request(member, '/auth/logout', 'POST')).status, 200);
  await retired.waitForFunction(() => window.chatProbe.readyState === WebSocket.CLOSED, null, {
    timeout: 20_000,
  });
  await remaining.evaluate(() => window.chatProbe.send('ping'));
  await remaining.waitForFunction(() => window.chatPongs === 2, null, { timeout: 10_000 });
  console.log("Logout closed the original socket and the same user's other login still received a pong.");
} finally {
  await browser.close();
}
