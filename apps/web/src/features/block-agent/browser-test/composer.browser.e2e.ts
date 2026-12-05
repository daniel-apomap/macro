import { expect, test } from '@playwright/test';

test('typing after leaving a database cell stays in the agent draft', async ({
  page,
}) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await page.goto('/composer.html');
  const cell = page.getByRole('button', { name: 'Notes: Original note' });
  const composer = page.locator(
    '[data-markdown-editable][contenteditable=true]'
  );
  await cell.click();
  await expect(page.getByRole('textbox', { name: 'Edit Notes' })).toBeFocused();
  await composer.click();
  await page.keyboard.type('Add two rows');
  await expect(composer).toHaveText('Add two rows');
  await expect(composer).toBeFocused();
  await expect(cell).toHaveText('Original note');
});

test('the session composer plus button lists connections and opens their settings', async ({
  page,
}) => {
  // Never reach a real service; the menu reads only the connector list.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 404, json: [] })
  );
  await page.route('**/cognition/connectors', (route) =>
    route.fulfill({
      json: [
        {
          key: 'app/notion',
          target: { type: 'app', slug: 'notion' },
          name: 'Notion',
          status: 'connected',
          connectable: true,
          mcp: true,
          api: true,
          importAvailable: false,
        },
      ],
    })
  );
  await page.goto('/composer.html');

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Notion', { exact: true })).toBeVisible();
  await expect(page.getByText('Add connections')).toBeVisible();
  await expect(page.getByText('Manage connections')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('plus-menu.png') });

  await page.getByText('Add connections').click();
  await expect(
    page.getByRole('dialog').getByText('Connections', { exact: true })
  ).toBeVisible();
});
