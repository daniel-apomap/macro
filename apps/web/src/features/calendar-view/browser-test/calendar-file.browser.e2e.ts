import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles' });

test('opens an inert calendar file and downloads only its preview', async ({
  page,
}) => {
  await page.goto('/calendar-file.html');
  expect(await page.evaluate(() => window.innerWidth)).toBe(
    page.viewportSize()?.width
  );
  const open = page.getByRole('button', { name: 'Open .ics file' });
  await expect(open).toBeVisible();

  const network: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on('request', (request) => {
    if (
      !request.url().startsWith(`${origin}/`) ||
      request.resourceType() === 'fetch' ||
      request.resourceType() === 'xhr'
    ) {
      network.push(request.url());
    }
  });

  const title = '<img src="https://example.invalid/tracker">';
  const calendar = {
    name: 'calendar.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(
      `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Example//Calendar//EN
BEGIN:VEVENT
UID:do-not-export-this-id
DTSTART;VALUE=DATE:20261127
SUMMARY:${title}
ATTACH:https://example.invalid/attach
LOCATION:Private location
END:VEVENT
BEGIN:VEVENT
UID:recurring-series
DTSTART:20261127T120000Z
RRULE:FREQ=DAILY
END:VEVENT
END:VCALENDAR`
    ),
  };
  const chooser = page.waitForEvent('filechooser');
  await open.click();
  await (await chooser).setFiles(calendar);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect(page.getByText('Nov 27, 2026', { exact: true })).toBeVisible();
  await expect(page.getByText(/Skipped 1 item/)).toBeVisible();
  expect(await page.locator('.calendar-agenda-event img').count()).toBe(0);

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download snapshot (.ics)' }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('calendar-snapshot.ics');
  const path = await file.path();
  if (!path) throw new Error('No snapshot downloaded');
  const output = await readFile(path, 'utf-8');
  expect(output).toContain(
    'DTSTART;VALUE=DATE:20261127\r\nDTEND;VALUE=DATE:20261128'
  );
  expect(output).not.toMatch(
    /do-not-export-this-id|Private location|ATTACH:|RRULE:/
  );

  const input = page.locator('input[type=file]');
  await input.setInputFiles({
    ...calendar,
    buffer: Buffer.from('not a calendar'),
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Clear preview' }).click();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await input.setInputFiles(calendar);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await input.setInputFiles(calendar);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await page.reload();
  await expect(open).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  expect(network).toEqual([]);
});
