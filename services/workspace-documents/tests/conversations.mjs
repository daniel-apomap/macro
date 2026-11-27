// Run on a disposable installation with two enrolled users and a mail sink.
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
try {
  const options = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const a = await browser.newPage(options),
    b = await browser.newPage(options);
  await Promise.all([
    signIn(a, origin, mail, owner),
    signIn(b, origin, mail, peer),
  ]);
  const group = await request(
    a,
    '/dss/channels/get_or_create_private',
    'POST',
    { recipients: [`macro|${owner}`] },
  );
  assert.equal(group.status, 200);
  assert.ok(
    [403, 404].includes(
      (await request(b, `/dss/messages/channel/${group.data.channel_id}`))
        .status,
    ),
  );
  const channelPath = `/dss/channels/${group.data.channel_id}`;
  const peerMember = { participants: [`macro|${peer}`] };
  const name = `Review ${randomUUID()}`;
  assert.equal(
    (await request(a, channelPath, 'PATCH', { channel_name: name })).status,
    200,
  );
  assert.equal(
    (await request(a, `${channelPath}/participants`, 'POST', peerMember))
      .status,
    200,
  );
  const memberList = await request(b, '/dss/workspace/conversations');
  assert.ok(
    memberList.data.some((row) => row.name === name && !row.can_manage),
  );
  assert.equal(
    (
      await request(b, `${channelPath}/participants`, 'DELETE', {
        participants: [`macro|${owner}`],
      })
    ).status,
    403,
  );
  const groupMessages = `/dss/messages/channel/${group.data.channel_id}`;
  assert.equal((await request(b, groupMessages)).status, 200);
  assert.equal(
    (await request(a, `${channelPath}/participants`, 'DELETE', peerMember))
      .status,
    200,
  );
  assert.ok([403, 404].includes((await request(b, groupMessages)).status));
  const missing = await request(a, '/dss/channels/get_or_create_dm', 'POST', {
    recipient_id: `macro|${randomUUID()}@example.test`,
  });
  assert.equal(missing.status, 404);
  const open = async (page, email) => {
    await page.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('button', { name: 'Employee messages', exact: true })
      .click();
    await page.getByLabel('Message employees').fill(email);
    const response = page.waitForResponse((r) =>
      r.url().endsWith('/channels/get_or_create_dm'),
    );
    await page
      .getByRole('button', { name: 'Open conversation', exact: true })
      .click();
    const result = await response;
    assert.equal(result.status(), 200);
    return (await result.json()).channel_id;
  };
  const id = await open(a, peer);
  assert.equal(await open(b, owner), id);
  assert.ok(
    (await request(b, '/dss/workspace/conversations')).data.some(
      (row) => row.id === id,
    ),
  );
  const text = `Private message ${randomUUID()}`;
  const composer = a
    .locator('[data-entity-conversation] [contenteditable=true]')
    .first();
  await composer.fill(text);
  await composer.getByText(text, { exact: true }).waitFor();
  const sent = a.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith(`/messages/channel/${id}`),
  );
  await composer.press('Enter');
  assert.equal((await sent).status(), 200);
  await b
    .locator('[data-entity-conversation]')
    .getByText(text, { exact: true })
    .first()
    .waitFor();
  console.log(
    'PASS: owner-managed group membership, revocation, DM reuse and live delivery to a second browser.',
  );
} finally {
  await browser.close();
}
