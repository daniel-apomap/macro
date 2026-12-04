import { expect, test } from '@playwright/test';

test.use({ locale: 'de-DE' });

test('renames a sheet with German controls and keeps formula syntax and cell text', async ({
  page,
}) => {
  await page.goto('/', { waitUntil: 'commit' });
  await page.getByRole('tab', { name: 'Sheet1', exact: true }).dblclick();
  await page.getByRole('textbox', { name: 'Blattname' }).fill('Forecast März');
  await page.getByRole('button', { name: 'Namen speichern' }).click();
  await expect(page.getByRole('tab', { name: 'Forecast März' })).toBeVisible();
  const [sheet] = await page.evaluate(() =>
    window.spreadsheetFixture.snapshot()
  );
  expect(sheet.cells.A3.value).toBe('Engineering');
  expect(sheet.cells.B4.value).toBe('=SUM(B2:B3)');
});
