import { expect, type Page, test } from '@playwright/test';
import {
  type Catalog,
  catalogSchema,
} from '../../../../../services/workspace-sales/shared/catalog';

const FIXTURE = '/tests/ui/workspace-sales/index.html';
const OWNER_EMAIL = 'owner@example.com';
const OWNER = `macro|${OWNER_EMAIL}`;
const SELLER = 'macro|seller@example.com';
const WAREHOUSE = 'macro|warehouse@example.com';

const none = {
  quotes: false,
  stock: false,
  forecast: false,
  discounts: false,
  manage: false,
};
const all = {
  quotes: true,
  stock: true,
  forecast: true,
  discounts: true,
  manage: true,
};

const module = {
  active: true,
  kind: 'module' as const,
  firstUnitPrice: null,
  planPrices: {},
  billing: 'month' as const,
  unit: 'module',
  maxQuantity: 1,
  ships: false,
  extras: [],
  usage: null,
};

const startCatalog = (): Catalog => ({
  plans: [
    {
      id: 'basic',
      name: 'Basic',
      active: true,
      description: 'For one site',
      monthlyPrice: 6000,
      yearlyPrice: 5000,
      perSite: false,
      includedItemIds: ['reports'],
      usage: null,
    },
  ],
  items: [
    { ...module, id: 'reports', name: 'Reports', price: 2000 },
    {
      ...module,
      id: 'reader',
      name: 'Card reader',
      kind: 'device',
      price: 39900,
      billing: 'once',
      unit: 'device',
      maxQuantity: null,
      ships: true,
      extras: [
        {
          id: 'setup',
          name: 'Setup',
          price: 9900,
          billing: 'once',
          per: 'unit',
          adjustable: false,
        },
      ],
    },
    {
      ...module,
      id: 'start',
      name: 'Welcome call',
      kind: 'service',
      price: 14900,
      billing: 'once',
      unit: 'call',
    },
    {
      ...module,
      id: 'training',
      name: 'Training',
      kind: 'service',
      price: 49900,
      billing: 'once',
      unit: 'day',
    },
  ],
  groups: [],
  promotions: [
    {
      id: 'two-for-one',
      name: 'Two for one',
      active: false,
      itemId: 'reader',
      benefit: { kind: 'free_units', quantity: 1 },
      note: '',
    },
  ],
  bundles: [],
  shippingPrice: 1000,
  scheduledPrices: [],
});

/** The sales service's answers, kept in memory for one test. */
async function serve(
  page: Page,
  baseURL: string,
  language: 'en' | 'de' = 'en'
) {
  const origin = new URL(baseURL).origin;
  const state = {
    revision: 1,
    catalog: startCatalog(),
    people: [
      { userId: OWNER, hasCrmAccess: true, permissions: { ...all } },
      { userId: SELLER, hasCrmAccess: true, permissions: { ...none } },
      { userId: WAREHOUSE, hasCrmAccess: false, permissions: { ...none } },
    ],
    changes: [] as object[],
  };
  const stored = () => ({
    revision: state.revision,
    catalog: state.catalog,
    savedBy: OWNER,
    savedAt: '2027-01-15T09:00:00.000Z',
  });

  await page.routeWebSocket('**/*', (socket) => {
    if (new URL(socket.url()).host !== new URL(origin).host)
      return socket.close();
    socket.connectToServer();
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    switch (`${request.method()} ${url.pathname}`) {
      case 'GET /auth/jwt/macro_api_token':
        return route.fulfill({ json: { macro_api_token: 'fixture-only' } });
      case 'GET /auth/user/legacy_user_permissions':
        return route.fulfill({
          json: { userId: OWNER, email: OWNER_EMAIL, permissions: [] },
        });
      case 'GET /auth/user/language':
        return route.fulfill({ json: { language } });
      case 'POST /auth/user/get_names_with_email':
        return route.fulfill({
          json: {
            names: [
              { id: OWNER, first_name: 'Alex', last_name: 'Owner' },
              { id: SELLER, first_name: 'Sam', last_name: 'Seller' },
              { id: WAREHOUSE, first_name: 'Robin', last_name: 'Stock' },
            ],
          },
        });
      case 'GET /sales/people':
        return route.fulfill({
          json: { people: state.people, changes: state.changes },
        });
      case 'PUT /sales/people': {
        const { userId, permission, granted } = request.postDataJSON();
        state.people = state.people.map((person) =>
          person.userId === userId
            ? {
                ...person,
                permissions: { ...person.permissions, [permission]: granted },
              }
            : person
        );
        state.changes.unshift({
          userId,
          permission,
          granted,
          changedBy: OWNER,
          changedAt: '2027-01-15T09:00:00.000Z',
        });
        return route.fulfill({
          json: { people: state.people, changes: state.changes },
        });
      }
      case 'GET /sales/access':
        return route.fulfill({ json: { permissions: all } });
      case 'GET /sales/catalog':
        return route.fulfill({ json: stored() });
      case 'PUT /sales/catalog': {
        const change = request.postDataJSON();
        if (change.baseRevision !== state.revision)
          return route.fulfill({
            status: 409,
            json: { code: 'catalog_changed', message: '' },
          });
        state.catalog = catalogSchema.parse(change.catalog);
        state.revision += 1;
        return route.fulfill({ json: stored() });
      }
    }
    if (
      request.method() === 'GET' &&
      !['fetch', 'xhr'].includes(request.resourceType())
    )
      return route.continue();
    return route.fulfill({ status: 404, json: {} });
  });
  return state;
}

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
  const state = await serve(page, baseURL ?? '', 'de');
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
