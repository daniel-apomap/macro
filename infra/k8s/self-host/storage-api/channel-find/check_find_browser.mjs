// Run only on the disposable HTTPS stack seeded by fixture-messages.sql.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
  required,
  signIn,
} from '../../../../../services/workspace-documents/tests/browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const channel = '30000000-0000-4000-8000-000000000001';
const overBudget = '30000000-0000-4000-8000-000000000002';
const root = 'e0000000-0000-4000-8000-000000000001';
const reply = 'e0000000-0000-4000-8000-000000000005';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
});

try {
  const context = await browser.newContext({
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  });
  const page = await context.newPage();
  const revision = required('WORKSPACE_E2E_WEB_REVISION');
  const manifest = await context.request.get(`${origin}/app/bundle-manifest.json`);
  assert.equal((await manifest.json()).gitSha, revision);
  await signIn(page, origin, required('WORKSPACE_E2E_MAILPIT'), required('WORKSPACE_E2E_OWNER_EMAIL'));

  async function open(id) {
    await page.goto(`${origin}/app/channels/${id}`, { waitUntil: 'domcontentloaded' });
    const list = page.locator('[data-channel-message-list]:visible').last();
    await list.focus();
    await page.keyboard.press('ControlOrMeta+f');
    await list.getByPlaceholder('Find', { exact: true }).waitFor();
    return list;
  }

  async function search(list, query, expectedStatus) {
    const field = list.getByPlaceholder('Find', { exact: true });
    await field.fill(query);
    const result = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/dss/search/channel' &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.query === query);
    await field.press('Enter');
    const response = await result;
    assert.equal(response.status(), expectedStatus);
    return response;
  }

  const list = await open(channel);
  const response = await search(list, 'plan', 200);
  const data = await response.json();
  const hits = data.results[0].channel_message_search_results;
  assert.equal(data.total_count, 2);
  assert.deepEqual(new Set(hits.map(hit => hit.message_id)), new Set([root, reply]));
  assert.equal(hits.find(hit => hit.message_id === reply).thread_id, root);
  const targeted = id => list.locator(`[data-message-id="${id}"][data-targeted]`);
  await list.getByRole('status').filter({ hasText: /^1\/2$/ }).waitFor();
  await targeted(hits[0].message_id).waitFor();
  await list.getByRole('button', { name: 'Next match', exact: true }).click();
  await list.getByRole('status').filter({ hasText: /^2\/2$/ }).waitFor();
  await targeted(hits[1].message_id).waitFor();
  await list.getByRole('button', { name: 'Previous match', exact: true }).click();
  await targeted(hits[0].message_id).waitFor();

  await search(list, 'not-in-the-fixture', 200);
  await list.getByRole('status').filter({ hasText: /^0\/0$/ }).waitFor();
  const limited = await open(overBudget);
  await search(limited, 'roadmap', 503);
  await limited.getByRole('status').filter({ hasText: /^Unavailable$/ }).waitFor();
  assert.equal(await limited.getByRole('button', { name: 'Next match' }).isDisabled(), true);
  console.log('Packaged Find targeted both the root and reply; a true zero and a real 503 displayed differently.');
} finally {
  await browser.close();
}
