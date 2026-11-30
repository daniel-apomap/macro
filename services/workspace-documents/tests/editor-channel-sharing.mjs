// Run on a disposable native-editor release with the Channels profile and
// channel-sharing-grants.sql. Test through the unmodified Share dialog.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn, waitForEditorSocket } from './browser.mjs';

const origin = new URL(required('WORKSPACE_E2E_ORIGIN')).origin;
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const ownerEmail = required('WORKSPACE_E2E_OWNER_EMAIL');
const memberEmail = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(ownerEmail.toLowerCase(), memberEmail.toLowerCase());
const options = {
  locale: 'en-US',
  viewport: { width: 1400, height: 900 },
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});

const content = (page) =>
  page.getByRole('textbox', { name: 'Document content', exact: true });

async function appendText(page, text) {
  await content(page).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(` ${text}`);
}

function waitForShareChange(page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/dss/items/soup/graphql' &&
      response.request().postData()?.includes('UpdateEntitySharePolicies'),
  );
}

async function assertShareCommitted(response) {
  assert.equal(response.status(), 200);
  const result = (await response.json()).data?.updateEntitySharePolicies;
  assert.equal(result?.results[0]?.__typename, 'GraphqlMutationSuccess');
}

try {
  const owner = await browser.newPage(options);
  const member = await browser.newPage(options);
  for (const [page, email] of [[owner, ownerEmail], [member, memberEmail]]) {
    await signIn(page, origin, mailpit, email);
    await page.waitForURL((url) => !url.pathname.startsWith('/app/login'));
  }

  const channelName = `Editor fixture ${randomUUID()}`;
  const channel = await request(owner, '/dss/channels', 'POST', {
    name: channelName,
    channel_type: 'private',
    participants: [`macro|${memberEmail.toLowerCase()}`],
  });
  assert.equal(channel.status, 200);
  const created = await request(owner, '/dss/documents/create_markdown', 'POST', {
    documentName: `Share fixture ${randomUUID()}`,
    markdown: 'Initial private content',
  });
  assert.equal(created.status, 200);
  const id = created.data.documentId;
  const route = `${origin}/app/drive/md/${id}`;
  const token = `/dss/documents/permissions_token/${id}`;
  assert.equal((await request(member, token, 'POST')).status, 403);

  await owner.goto(route, { waitUntil: 'domcontentloaded' });
  await content(owner).filter({ hasText: 'Initial private content' }).waitFor();
  const shareButton = owner.getByRole('button', { name: 'Share', exact: true });
  const dialog = owner.getByRole('dialog');
  await shareButton.click();
  await dialog.getByPlaceholder('To: Email or group').fill(channelName);
  await owner.getByText(channelName, { exact: true }).click();
  await dialog.getByRole('button', { name: 'Can edit', exact: true }).waitFor();
  const [grant, forwarded] = await Promise.all([
    waitForShareChange(owner),
    owner.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/dss/messages/channel/${channel.data.id}` &&
        response.request().method() === 'POST',
    ),
    dialog.getByRole('button', { name: /^Share/ }).click(),
  ]);
  await assertShareCommitted(grant);
  assert.equal(forwarded.status(), 200);

  const [memberSocket] = await Promise.all([
    waitForEditorSocket(member, id),
    member.goto(route, { waitUntil: 'domcontentloaded' }),
  ]);
  await content(member).filter({ hasText: 'Initial private content' }).waitFor();
  await appendText(owner, 'Owner edit');
  await content(member).filter({ hasText: 'Owner edit' }).waitFor();
  await appendText(member, 'Channel member edit');
  await content(owner).filter({ hasText: 'Channel member edit' }).waitFor();

  await shareButton.click();
  // The recipient roster follows the composer. The roster can display
  // participant names instead of the channel name, but it has one grant.
  await dialog
    .getByRole('button', { name: 'Can edit', exact: true })
    .nth(1)
    .click();
  assert.equal(memberSocket.isClosed(), false);
  const [revoked] = await Promise.all([
    waitForShareChange(owner),
    dialog.getByRole('menuitemradio', { name: 'Remove Access' }).click(),
  ]);
  await assertShareCommitted(revoked);
  if (!memberSocket.isClosed()) {
    await memberSocket.waitForEvent('close', { timeout: 20_000 });
  }
  assert.equal((await request(member, token, 'POST')).status, 403);
  console.log('PASS: Share dialog granted live Edit and revoked the channel room');
} finally {
  await browser.close();
}
