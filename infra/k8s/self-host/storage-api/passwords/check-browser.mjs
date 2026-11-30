// Run only on a disposable, provisioned vault. No clipboard or secret values in logs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { chromium } from 'playwright';
import { required, signIn } from '../../../../../services/workspace-documents/tests/browser.mjs';

const origin = new URL(required('WORKSPACE_E2E_ORIGIN')).origin;
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const ownerEmail = required('WORKSPACE_E2E_OWNER_EMAIL');
const memberEmail = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(ownerEmail, memberEmail);
const importFile = fileURLToPath(new URL(
  '../../../../../crates/password_import/tests/fixtures/bitwarden.json', import.meta.url,
));
const title = `Disposable login ${randomUUID()}`;
const sample = `synthetic-${randomUUID()}`;
const external = new Set();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function signInToWorkspace(email) {
  const context = await browser.newContext({
    locale: 'en-US', viewport: { width: 1400, height: 900 },
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  });
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) external.add(url.origin);
  });
  const page = await context.newPage();
  await signIn(page, origin, mailpit, email);
  await page.waitForURL((url) => !url.pathname.startsWith('/app/login'));
  return page;
}

async function write(page, path, method, body) {
  return page.evaluate(async ({ path, method, body }) => {
    const result = await fetch(path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Macro-Passwords': '1' },
      body: JSON.stringify(body),
    });
    return result.status;
  }, { path, method, body });
}

try {
  const owner = await signInToWorkspace(ownerEmail);
  const member = await signInToWorkspace(memberEmail);
  await owner.goto(`${origin}/app/passwords`);
  const newItem = owner.getByRole('button', { name: /^New item in/ }).last();
  await newItem.click();
  await owner.getByRole('menuitem', { name: 'Login', exact: true }).click();
  await owner.getByLabel('Name', { exact: true }).fill(title);
  await owner.getByLabel('Username', { exact: true }).fill('fixture-user');
  await owner.getByLabel('Password', { exact: true }).fill(sample);
  await owner.getByRole('button', { name: 'Who can use this item' }).click();
  await owner.getByRole('menuitem', { name: 'Private', exact: true }).click();
  const create = owner.waitForResponse((r) => r.request().method() === 'POST'
    && /^\/dss\/passwords\/teams\/[^/]+\/items$/.test(new URL(r.url()).pathname));
  await owner.getByRole('button', { name: 'Save', exact: true }).last().click();
  const response = await create;
  assert.ok(response.ok(), `Create returned ${response.status()}`);
  const item = `${new URL(response.url()).pathname}/${(await response.json()).id}`;
  await expect(owner.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await owner.getByRole('button', { name: 'Reveal Password', exact: true }).click();
  await expect(owner.getByText(sample, { exact: true })).toBeVisible();
  assert.equal(await write(member, `${item}/copy`, 'POST', {}), 404);

  const share = (grants) => write(owner, `${item}/share`, 'PUT', { grants });
  assert.ok([200, 204].includes(await share([{ kind: 'user', id: `macro|${memberEmail}`, permission: 'view' }])));
  await member.goto(`${origin}/app/passwords`);
  await member.getByRole('button', { name: new RegExp(title) }).first().click();
  await expect(member.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await member.getByRole('button', { name: 'Reveal Password', exact: true }).click();
  await expect(member.getByText(sample, { exact: true })).toBeVisible();
  await expect(member.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  assert.equal(await write(member, `${item}/copy`, 'POST', {}), 200);
  assert.ok([200, 204].includes(await share([])));
  assert.equal(await write(member, `${item}/copy`, 'POST', {}), 404);

  await newItem.click();
  await owner.getByRole('menuitem', { name: 'Import…' }).click();
  const dialog = owner.locator('[data-passwords-import]');
  await dialog.locator('input[type=file]').setInputFiles(importFile);
  await expect(owner.locator('[data-passwords-import-preview]').getByText('Bitwarden JSON'))
    .toBeVisible({ timeout: 45_000 });
  await dialog.getByRole('button', { name: /^Import \d+ items$/ }).click();
  await expect(owner.locator('[data-passwords-import-result]')).toBeVisible({ timeout: 45_000 });
  await expect(dialog.getByText(/^\d+ imported$/)).toBeVisible();
  await expect(dialog.getByText(/failed$/)).toHaveCount(0);
  assert.deepEqual([...external], []);
  console.log('Private login creation, grant, reveal, copy, revocation and import passed on the packaged browser.');
} finally {
  await browser.close();
}
