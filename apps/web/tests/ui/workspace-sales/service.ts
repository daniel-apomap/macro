import type { Page } from '@playwright/test';
import {
  type Catalog,
  catalogSchema,
} from '../../../../../services/workspace-sales/shared/catalog';

/** What a test's own part of the service answers. */
export type Answer = { status?: number; json: unknown };

const OWNER_EMAIL = 'owner@example.com';
export const OWNER = `macro|${OWNER_EMAIL}`;
export const SELLER = 'macro|seller@example.com';
const WAREHOUSE = 'macro|warehouse@example.com';

export const none = {
  quotes: false,
  stock: false,
  forecast: false,
  discounts: false,
  manage: false,
};
export const all = {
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
  requiredItemIds: [],
  extras: [],
  usage: null,
};

export const startCatalog = (): Catalog => ({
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
export async function serve(
  page: Page,
  baseURL: string,
  {
    language = 'en',
    permissions = all,
    answer = () => undefined,
  }: {
    language?: 'en' | 'de';
    permissions?: typeof all;
    /** Answers what this file does not, by "METHOD /path". */
    answer?: (route: string, body: unknown) => Answer | undefined;
  } = {}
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
        return route.fulfill({ json: { permissions } });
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
    const own = answer(
      `${request.method()} ${url.pathname}`,
      request.postData() ? request.postDataJSON() : undefined
    );
    if (own) return route.fulfill({ status: own.status, json: own.json });
    if (
      request.method() === 'GET' &&
      !['fetch', 'xhr'].includes(request.resourceType())
    )
      return route.continue();
    return route.fulfill({ status: 404, json: {} });
  });
  return state;
}
