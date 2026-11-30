// Run on a disposable native-editor release with the Channels profile.
// The owner must not belong to a team. Keep upstream link defaults enabled.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn, waitForEditorSocket } from './browser.mjs';

const origin = new URL(required('WORKSPACE_E2E_ORIGIN')).origin;
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const emails = [
  required('WORKSPACE_E2E_OWNER_EMAIL'),
  required('WORKSPACE_E2E_LINK_ONLY_EMAIL'),
  required('WORKSPACE_E2E_EDITOR_EMAIL'),
].map((email) => email.trim().toLowerCase());
assert.equal(new Set(emails).size, 3);
const options = {
  locale: 'en-US',
  viewport: { width: 1400, height: 900 },
  ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const graphql = '/dss/items/soup/graphql';
const operation = 'UpdateEntitySharePolicies';
const editor = (page) =>
  page.locator('[contenteditable=true][aria-label="Document content"]');
const linkScope = (page) =>
  page.getByRole('radiogroup', { name: 'Link sharing scope' });

async function changePolicy(page, id, policy) {
  const response = await request(page, graphql, 'POST', {
    query: `mutation ${operation}($inputs: [UpdateEntitySharePolicyInput!]!) {
      updateEntitySharePolicies(inputs: $inputs) {
        results { __typename ... on GraphqlMutationError { errorCode } }
      }
    }`,
    variables: { inputs: [{ entity: { id, type: 'DOCUMENT' }, policy }] },
  });
  assert.equal(response.status, 200);
  return response.data.data.updateEntitySharePolicies.results[0];
}

async function appendText(page, text) {
  await page.bringToFront();
  await editor(page).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(` ${text}`);
}

try {
  const [owner, linkOnly, channelEditor] = await Promise.all(
    emails.map(async () => (await browser.newContext(options)).newPage()),
  );
  for (const [page, email] of [
    [owner, emails[0]],
    [linkOnly, emails[1]],
    [channelEditor, emails[2]],
  ]) {
    await signIn(page, origin, mailpit, email);
    await page.waitForURL((url) => !url.pathname.startsWith('/app/login'));
  }

  const created = await request(owner, '/dss/documents/create_markdown', 'POST', {
    documentName: `Link policy fixture ${randomUUID()}`,
    markdown: 'Initial link content',
  });
  assert.equal(created.status, 200);
  const id = created.data.documentId;
  const documentPath = `/dss/documents/${id}`;
  const tokenPath = `/dss/documents/permissions_token/${id}`;
  const route = `${origin}/app/drive/md/${id}`;
  const initialPolicy = await request(owner, `${documentPath}/permissions`);
  assert.equal(initialPolicy.status, 200);
  assert.equal(initialPolicy.data.documentPermissions.linkShare, 'PUBLIC');
  assert.equal(
    initialPolicy.data.documentPermissions.linkShareAccessLevel,
    'edit',
  );

  const channel = await request(owner, '/dss/channels', 'POST', {
    name: `Link policy fixture ${randomUUID()}`,
    channel_type: 'private',
    participants: [`macro|${emails[2]}`],
  });
  assert.equal(channel.status, 200);
  const channelId = channel.data.id;
  const granted = await changePolicy(owner, id, {
    channelSharePermissions: [
      { channelId, operation: 'REPLACE', accessLevel: 'EDIT' },
    ],
  });
  assert.equal(granted.__typename, 'GraphqlMutationSuccess');

  const [, , independentSocket] = await Promise.all(
    [owner, linkOnly, channelEditor].map(async (page) => {
      const [socket] = await Promise.all([
        waitForEditorSocket(page, id),
        page.goto(route, { waitUntil: 'domcontentloaded' }),
      ]);
      await editor(page).filter({ hasText: 'Initial link content' }).waitFor();
      return socket;
    }),
  );
  await appendText(linkOnly, 'Edit through the link');
  await editor(owner).filter({ hasText: 'Edit through the link' }).waitFor();

  const refused = await changePolicy(linkOnly, id, {
    linkShare: null,
    linkShareAccessLevel: null,
  });
  assert.equal(refused.__typename, 'GraphqlMutationError');
  assert.equal(refused.errorCode, 'FORBIDDEN');
  const unchanged = await request(owner, `${documentPath}/permissions`);
  assert.equal(unchanged.status, 200);
  assert.equal(
    unchanged.data.documentPermissions.linkShare,
    'PUBLIC',
  );

  // Hold a socket outside the app so the browser cannot close it on a
  // metadata refresh. The room server must retire it based on current access.
  const probe = await linkOnly.context().newPage();
  await probe.goto(`${origin}/app/bundle-manifest.json`);
  const grant = await request(probe, tokenPath, 'POST');
  assert.equal(grant.status, 200);
  const [revokedSocket] = await Promise.all([
    waitForEditorSocket(probe, id),
    probe.evaluate(
      ({ id, token }) => {
        const url = new URL(`/sync/document/${id}/connect`, location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        url.searchParams.set('token', token);
        window.linkPolicySocket = new WebSocket(url);
      },
      { id, token: grant.data.token },
    ),
  ]);

  await owner.bringToFront();
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  await linkScope(owner)
    .getByRole('radio', { name: 'Anyone with the link', checked: true })
    .waitFor();
  assert.equal(revokedSocket.isClosed(), false);
  const [response] = await Promise.all([
    owner.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === graphql &&
        response.request().method() === 'POST' &&
        response.request().postData()?.includes(operation),
    ),
    linkScope(owner)
      .getByText('Only people with access', { exact: true })
      .click(),
  ]);
  assert.equal(response.status(), 200);
  const changed = (await response.json()).data.updateEntitySharePolicies.results[0];
  assert.equal(changed.__typename, 'GraphqlMutationSuccess');
  await owner
    .getByText('The link only works for people who already have access.', {
      exact: true,
    })
    .waitFor();
  const restricted = await request(owner, `${documentPath}/permissions`);
  assert.equal(restricted.status, 200);
  assert.equal(restricted.data.documentPermissions.linkShare, null);
  assert.equal(restricted.data.documentPermissions.linkShareAccessLevel, undefined);
  assert.deepEqual(restricted.data.documentPermissions.channelSharePermissions, [
    { channel_id: channelId, access_level: 'edit' },
  ]);

  if (!revokedSocket.isClosed()) {
    await revokedSocket.waitForEvent('close', { timeout: 20_000 });
  }
  const cold = await browser.newPage({
    ...options,
    storageState: await linkOnly.context().storageState(),
  });
  await cold.goto(`${origin}/app/bundle-manifest.json`);
  assert.equal((await request(cold, '/auth/user/me')).status, 200);
  for (const path of [
    documentPath,
    `${documentPath}/location_v3`,
    `/sync/document/${id}/snapshot`,
  ]) {
    assert.equal((await request(cold, path)).status, 403, path);
  }
  assert.equal((await request(cold, tokenPath, 'POST')).status, 403);

  await owner.keyboard.press('Escape');
  await owner.getByRole('dialog').waitFor({ state: 'hidden' });
  const marker = 'Independent grant edit after restriction';
  await appendText(channelEditor, marker);
  await editor(owner).filter({ hasText: marker }).waitFor();
  assert.equal(await editor(linkOnly).filter({ hasText: marker }).count(), 0);
  assert.equal(independentSocket.isClosed(), false);
  assert.equal((await request(channelEditor, tokenPath, 'POST')).status, 200);
  console.log('PASS: link Off revoked the link-only room and preserved channel Edit');
} finally {
  await browser.close();
}
