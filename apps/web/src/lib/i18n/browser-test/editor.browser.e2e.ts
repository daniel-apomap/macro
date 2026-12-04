import { expect, test } from '@playwright/test';

test('switches editor controls without translating source, search terms or replacements', async ({
  page,
}) => {
  await page.goto('/src/lib/i18n/browser-test/editor.html', {
    waitUntil: 'commit',
  });
  const content = page.locator('.cm-content');
  await expect(content).toHaveText('<p>March März March</p>', {
    timeout: 45_000,
  });
  await page.getByRole('button', { name: 'Open search panel' }).click();
  await page.getByRole('textbox', { name: 'Find', exact: true }).fill('March');
  await page.getByRole('button', { name: 'Deutsch', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Suchen' })).toHaveValue(
    'March'
  );
  await expect(content).toHaveText('<p>March März March</p>');
  await page.getByRole('button', { name: 'Ersetzen einblenden' }).click();
  await page
    .getByRole('textbox', { name: 'Ersetzen', exact: true })
    .fill('März');
  await page.getByRole('button', { name: 'Alle ersetzen' }).click();
  await expect(content).toHaveText('<p>März März März</p>');
  await page.getByText('Vorschau', { exact: true }).click();
  const preview = page.frameLocator('iframe[title="HTML-Vorschau"]');
  await expect(preview.locator('p')).toHaveText('März März März');
});
