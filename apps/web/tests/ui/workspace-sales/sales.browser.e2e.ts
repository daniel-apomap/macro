import { expect, type Page, test } from '@playwright/test';
import { none, serve, startCatalog } from './service';

const FIXTURE = '/tests/ui/workspace-sales/index.html';
const openTab = (page: Page, name: string) =>
  page.getByText(name, { exact: true }).first().click(visible);

/** Vite may still be bundling dependencies on the first visit. */
const visible = { timeout: 45_000 };

test('a manager hands out access, but never the last right to manage', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(`${FIXTURE}?page=access`);
  const toggle = (permission: string, person: string) =>
    page.getByRole('switch', { name: `${permission} for ${person}` });

  await expect(toggle('Manage access', 'Alex Owner')).toBeChecked(visible);
  await expect(toggle('Manage access', 'Alex Owner')).toBeDisabled();
  await expect(toggle('Quotes', 'Robin Stock')).toBeDisabled();
  await expect(page.getByText('No CRM access, so no quotes')).toBeVisible();

  await toggle('Stock', 'Robin Stock').press('Space');
  await expect(toggle('Stock', 'Robin Stock')).toBeChecked();
  await expect(page.getByText('Stock on for Robin Stock')).toBeVisible();
  expect(state.people[2]?.permissions).toEqual({ ...none, stock: true });

  await toggle('Manage access', 'Sam Seller').press('Space');
  await expect(toggle('Manage access', 'Alex Owner')).toBeEnabled();
});

test('a new plan shows its price before it is saved', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(FIXTURE);
  await page.getByRole('button', { name: 'New', exact: true }).click(visible);
  await page.getByRole('menuitem', { name: 'Plan' }).click();

  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Name', { exact: true }).fill('Field service');
  await expect(save).toBeDisabled();
  await dialog
    .getByRole('spinbutton', { name: 'Per month, paid monthly' })
    .fill('45.50');
  await expect(dialog.getByText('€546', { exact: true })).toBeVisible();
  await dialog.getByText('Reports').click();
  await save.click();

  await expect(page.getByText('Field service saved')).toBeVisible();
  expect(state.catalog.plans[1]).toEqual({
    id: 'field-service',
    name: 'Field service',
    active: true,
    description: '',
    monthlyPrice: 4550,
    yearlyPrice: null,
    perSite: false,
    includedItemIds: ['reports'],
    usage: null,
  });
});

test('a price is changed in the list and taken back', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(FIXTURE);
  await page.getByRole('searchbox').fill('card', visible);
  await expect(page.getByRole('button', { name: 'Edit Reports' })).toBeHidden();

  const price = page.getByRole('button', {
    name: 'change the price of Card reader',
  });
  const field = page.getByRole('spinbutton', { name: 'Card reader' });
  await price.click();
  await field.fill('1');
  await field.press('Escape');
  await expect(price).toContainText('€399');
  await expect(price).toBeFocused();

  await price.click();
  await field.fill('449.90');
  await field.press('Enter');
  await expect(price).toContainText('€449.90');
  await expect(page.getByText('Card reader now costs €449.90')).toBeVisible();
  expect(state.catalog.items[1]?.price).toBe(44990);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(price).toContainText('€399');
  await expect(page.getByText('Change taken back')).toBeVisible();
  expect(state.catalog).toEqual(startCatalog());
});

test('a later price is planned and can be discarded', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(FIXTURE);
  await openTab(page, 'Items');
  await page.getByRole('button', { name: 'Edit Card reader' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('spinbutton', { name: 'Price', exact: true })
    .fill('449');
  await expect(dialog.getByText('was €508')).toBeVisible();
  await dialog.getByText('From a date').click();
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('Planned prices')).toBeVisible();
  expect(state.catalog.items[1]?.price).toBe(39900);
  expect(state.catalog.scheduledPrices).toMatchObject([
    { target: 'item', targetId: 'reader', price: 44900 },
  ]);

  await page
    .getByRole('button', { name: 'Discard the planned price of Card reader' })
    .click();
  await expect(page.getByText('Planned prices')).toBeHidden();
  expect(state.catalog.scheduledPrices).toEqual([]);
});

test('an edit survives someone else saving first', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(FIXTURE);
  await openTab(page, 'Offers and discounts');
  await page.getByRole('button', { name: 'Edit Two for one' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('otherwise €1,006')).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill('Spring offer');

  state.catalog = { ...state.catalog, shippingPrice: 1500 };
  state.revision += 1;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(
    page.getByText('Someone else just saved the catalogue', { exact: false })
  ).toBeVisible();

  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(
    'Spring offer'
  );
  await expect(dialog.getByText('otherwise €1,011')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  expect(state.catalog.promotions[0]?.name).toBe('Spring offer');
  expect(state.catalog.shippingPrice).toBe(1500);
});

test('an item in use can be turned off but not deleted', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '');
  await page.goto(FIXTURE);
  await openTab(page, 'Items');
  await page.getByRole('button', { name: 'Edit Reports' }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText('Used by Basic', { exact: false })
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Delete' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('switch', { name: 'Offer Reports' }).press('Space');
  await expect(
    page.getByText('Reports no longer appears in new quotes')
  ).toBeVisible();
  expect(state.catalog.items[0]?.active).toBe(false);
});

test('German reads and writes amounts with a comma', async ({
  page,
  baseURL,
}) => {
  const state = await serve(page, baseURL ?? '', { language: 'de' });
  await page.goto(FIXTURE);
  await openTab(page, 'Positionen');
  await page.getByRole('button', { name: 'Reports bearbeiten' }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('spinbutton', { name: 'Preis', exact: true })
    .fill('1.234,50');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toBeHidden();
  expect(state.catalog.items[0]?.price).toBe(123450);
});
