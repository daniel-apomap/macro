import { expect, type Page, test } from '@playwright/test';
import type {
  Pipeline,
  QuoteDetails,
} from '../../../../../services/workspace-sales/shared/api';
import { priceSelection } from '../../../../../services/workspace-sales/shared/pricing';
import {
  emptySelection,
  type QuoteDraft,
  selectionNames,
} from '../../../../../services/workspace-sales/shared/quote';
import {
  defaultSettings,
  type Settings,
} from '../../../../../services/workspace-sales/shared/settings';
import {
  countSchema,
  type OrderDetails,
  type Stock,
} from '../../../../../services/workspace-sales/shared/stock';
import { type Answer, all, none, OWNER, serve, startCatalog } from './service';

const FIXTURE = '/tests/ui/workspace-sales/index.html';
/** Vite may still be bundling dependencies on the first visit. */
const visible = { timeout: 45_000 };

const today = '2027-01-15';
const now = `${today}T09:00:00.000Z`;
const id = (last: number) =>
  `00000000-0000-4000-8000-${String(last).padStart(12, '0')}`;
const quoteId = id(100);
const orderId = id(200);
const readerId = id(301);
const coverId = id(302);

const recipient = {
  company: 'Example Shop',
  contact: 'Kim Example',
  email: 'kim@shop.example',
  street: 'Road 1',
  postalCode: '10115',
  city: 'Berlin',
  country: 'DE',
};
const settings: Settings = {
  ...defaultSettings,
  mailbox: { id: id(90), email: 'sales@example.test' },
  company: {
    ...defaultSettings.company,
    name: 'Seller Ltd',
    street: 'Sales Street 2',
    postalCode: '20095',
    city: 'Hamburg',
  },
  quotes: { ...defaultSettings.quotes, language: 'en' },
};
const settingsAnswer = {
  revision: 1,
  settings,
  hasLogo: false,
  connections: [] as string[],
  canSendMail: true,
};

/** One quote, kept the way the service keeps it. */
function quoteService() {
  const state = {
    draft: undefined as QuoteDraft | undefined,
    status: 'draft' as QuoteDetails['status'],
    version: 0,
    /** The next save meets a version someone else made. */
    isOvertaken: false,
    calls: [] as { route: string; body: unknown }[],
  };
  const details = (): QuoteDetails => {
    const draft = state.draft;
    if (!draft) throw new Error('No quote yet');
    const catalog = startCatalog();
    const price = priceSelection(draft.selection, catalog);
    const isSent = state.status !== 'draft';
    return {
      ...draft,
      id: quoteId,
      number: 'A-0001',
      status: state.status,
      companyId: id(1),
      ownerId: OWNER,
      ownerName: 'Alex Owner',
      names: selectionNames(draft.selection, catalog),
      total: price.total,
      createdAt: now,
      sentAt: isSent ? now : null,
      decidedAt: null,
      signedAt: null,
      views: 0,
      lastViewedAt: null,
      signerName: null,
      followUp: null,
      today,
      version: state.version,
      price: isSent ? price : null,
      documentDate: isSent ? today : null,
      link: isSent ? 'https://workspace.example.test/offer/secret' : null,
      events: [
        {
          kind: isSent ? 'sent' : 'created',
          actor: OWNER,
          byAgent: false,
          detail: {},
          at: now,
        },
      ],
      failedTasks: [],
      mailPending: false,
    };
  };
  const store = (draft: Omit<QuoteDraft, 'validUntil'>): Answer => {
    state.draft = { validUntil: '2027-01-29', ...draft };
    state.version += 1;
    return { json: details() };
  };
  const answer = (route: string, body: unknown): Answer | undefined => {
    if (!route.startsWith('GET')) state.calls.push({ route, body });
    switch (route) {
      case 'GET /sales/settings':
        return { json: settingsAnswer };
      case 'GET /sales/quotes':
        return { json: { today, quotes: state.draft ? [details()] : [] } };
      case 'POST /sales/quotes':
        return store((body as { draft: QuoteDraft }).draft);
      case `GET /sales/quotes/${quoteId}`:
        return { json: details() };
      case `PUT /sales/quotes/${quoteId}`:
        if (state.isOvertaken)
          return { status: 409, json: { code: 'quote_changed', message: '' } };
        return store((body as { draft: QuoteDraft }).draft);
      case `POST /sales/quotes/${quoteId}/send`:
        state.status = 'sent';
        return { json: details() };
    }
    return undefined;
  };
  return { state, answer, details };
}

const openEditor = (page: Page) =>
  page.goto(`${FIXTURE}?page=sales&id=${quoteId}`);

test('a quote is drafted by typing, saves itself and is sent as a link', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = quoteService();
  await serve(page, baseURL ?? '', { answer });
  await page.goto(`${FIXTURE}?page=sales`);
  await page.getByRole('button', { name: 'New quote' }).first().click(visible);
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill('exam');
  await expect(picker.getByText('Sample Store')).toHaveCount(0);
  await picker.getByText('Example Shop').click();

  await page.getByText('Basic', { exact: true }).first().click(visible);
  const adder = page.getByRole('combobox');
  await adder.fill('2 card readers, training optional');
  await adder.press('Enter');
  // 12 × €50, 2 × (€399 + €99 setup) and €10 shipping.
  await expect(page.getByText('€1,606').first()).toBeVisible();
  await expect
    .poll(() => state.draft?.selection.items)
    .toMatchObject([
      { itemId: 'reader', quantity: 2, optional: false },
      { itemId: 'training', quantity: 1, optional: true },
    ]);
  expect(state.draft?.recipient.email).toBe(recipient.email);

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Write email' }).click();
  await expect(
    dialog.getByText('From sales@example.test to kim@shop.example')
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.calls.some(({ route }) => route.endsWith('/send'))).toBe(false);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await dialog.getByText('Only the link').click();
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.calls.at(-1)).toEqual({
    route: `POST /sales/quotes/${quoteId}/send`,
    body: { version: state.version, via: 'link' },
  });
});

test('a company shows its latest quotes in the overview and all of them on its tab', async ({
  page,
  baseURL,
}) => {
  const { state, answer, details } = quoteService();
  answer('POST /sales/quotes', {
    draft: {
      recipient,
      selection: { ...emptySelection, planId: 'basic' },
      note: '',
      discountReason: '',
    },
  });
  const quotes = [1, 2, 3, 4, 5, 6, 7].map((number) => ({
    ...details(),
    id: id(100 + number),
    number: `A-000${number}`,
  }));
  await serve(page, baseURL ?? '', {
    answer: (route, body) =>
      route === `GET /sales/companies/${id(1)}`
        ? { json: { today, quotes, orders: [], devices: [] } }
        : answer(route, body),
  });
  const rows = page.getByRole('button', { name: /Basic/ });

  await page.goto(`${FIXTURE}?page=company&id=${id(1)}`);
  await expect(rows).toHaveCount(5, visible);
  await page.getByRole('button', { name: 'Show all 7' }).click();
  await expect(rows).toHaveCount(7);

  await page.goto(`${FIXTURE}?page=company-tab&id=${id(1)}`);
  await expect(rows).toHaveCount(7, visible);
  await expect(page.getByRole('button', { name: /Show all/ })).toHaveCount(0);
  const drafted = state.calls.length;
  await page.getByRole('button', { name: 'New quote' }).click();
  await expect.poll(() => state.calls.length).toBe(drafted + 1);
  expect(state.calls.at(-1)).toMatchObject({
    route: 'POST /sales/quotes',
    body: { companyId: id(1) },
  });
});

test('email stages the reviewed PDF in the selected inbox only on Send', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = quoteService();
  answer('POST /sales/quotes', {
    draft: {
      recipient,
      selection: { ...emptySelection, planId: 'basic' },
      note: '',
      discountReason: '',
    },
  });
  await serve(page, baseURL ?? '', { answer });
  const draftId = id(401);
  const attachmentId = id(402);
  const inboxes: (string | null)[] = [];
  await page.route(`**/sales/quotes/${quoteId}/document`, (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-example' })
  );
  await page.route(/\/email\/drafts(?:\/|$)/, async (route) => {
    const request = route.request();
    inboxes.push(await request.headerValue('x-email-link-id'));
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/drafts'))
      return route.fulfill({
        json: {
          draft: { db_id: draftId, draft_generation: 1, link_id: id(90) },
        },
      });
    if (path.endsWith('/attachments'))
      return route.fulfill({
        json: {
          attachment_id: attachmentId,
          content_type: 'application/pdf',
          upload_url: `${baseURL}/test-upload`,
        },
      });
    return route.fulfill({ json: {} });
  });
  await page.route('**/test-upload', (route) => {
    expect(route.request().postData()).toBe('%PDF-example');
    return route.fulfill({ status: 200 });
  });
  await openEditor(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click(visible);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Write email' }).click();
  await dialog.getByLabel('Subject').fill('Your quote');
  expect(inboxes).toEqual([]);
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(inboxes).toEqual([id(90), id(90), id(90)]);
  expect(state.calls.at(-1)).toMatchObject({
    route: `POST /sales/quotes/${quoteId}/send`,
    body: {
      via: 'mail',
      mailbox: settings.mailbox,
      mail: { subject: 'Your quote' },
      attachment: { draftId, generation: 1, attachmentId },
    },
  });
});

test('a quote someone else changed is not overwritten', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = quoteService();
  answer('POST /sales/quotes', {
    draft: {
      recipient,
      selection: { ...emptySelection, planId: 'basic' },
      note: 'Theirs',
      discountReason: '',
    },
  });
  await serve(page, baseURL ?? '', { answer });
  await openEditor(page);
  const note = page.getByLabel('Note on the document');
  await expect(note).toHaveValue('Theirs', visible);
  state.isOvertaken = true;
  await note.fill('Mine');
  await expect(page.getByText(/changed/i).first()).toBeVisible();
  expect(state.draft?.note).toBe('Theirs');
});

test('people without access see why, not the numbers', async ({
  page,
  baseURL,
}) => {
  await serve(page, baseURL ?? '', { permissions: none });
  await page.goto(`${FIXTURE}?page=stock`);
  await expect(page.getByText('You have no access here')).toBeVisible(visible);
});

function stockService() {
  const product = (productId: string, name: string, onHand: number) => ({
    id: productId,
    name,
    supplier: 'Supplier',
    purchasePrice: 1000,
    minimum: 0,
    hasSerials: productId === readerId,
    isActive: true,
    items: [],
    onHand,
    reserved: 0,
    incoming: 0,
    wanted: 0,
  });
  const line = (productId: string, name: string, quantity: number) => ({
    productId,
    name,
    quantity,
    received: 0,
  });
  const order: OrderDetails = {
    id: orderId,
    number: 'B-0001',
    kind: 'customer',
    status: 'packing',
    companyId: id(1),
    name: recipient.company,
    lines: [line(readerId, 'Card reader', 1), line(coverId, 'Cover', 5)],
    carrier: null,
    trackingNumber: null,
    createdAt: now,
    shippedAt: null,
    recipient,
    note: '',
    quote: { id: quoteId, number: 'A-0001' },
    parent: null,
    rest: null,
    hasLabel: false,
    isSample: false,
    serials: [],
  };
  let stock: Stock = {
    products: [
      product(readerId, 'Card reader', 2),
      product(coverId, 'Cover', 3),
    ],
    orders: [order],
    devices: [
      {
        id: id(400),
        serial: 'R-100',
        productId: readerId,
        productName: 'Card reader',
        status: 'in_use',
        companyId: id(2),
        companyName: 'Other Shop',
        since: now,
      },
    ],
  };
  const shipped: unknown[] = [];
  const answer = (route: string, body: unknown): Answer | undefined => {
    switch (route) {
      case 'GET /sales/settings':
        return { json: settingsAnswer };
      case 'GET /sales/stock':
        return { json: stock };
      case `GET /sales/orders/${orderId}`:
        return { json: order };
      case `POST /sales/products/${coverId}/count`: {
        const { counted } = countSchema.parse(body);
        stock = {
          ...stock,
          products: stock.products.map((entry) =>
            entry.id === coverId ? { ...entry, onHand: counted } : entry
          ),
        };
        return { json: stock };
      }
      case `POST /sales/orders/${orderId}/ship`:
        shipped.push(body);
        Object.assign(order, {
          status: 'shipped',
          carrier: 'Courier',
          trackingNumber: 'T-1',
          shippedAt: now,
          rest: { id: id(201), number: 'B-0002' },
        });
        return { json: order };
    }
    return undefined;
  };
  return { answer, shipped };
}

test('a parcel takes the scanned device and what is in stock', async ({
  page,
  baseURL,
}) => {
  const { answer, shipped } = stockService();
  await serve(page, baseURL ?? '', { answer });
  await page.goto(`${FIXTURE}?page=stock`);
  await page.getByText('Example Shop').first().click(visible);
  await expect(page.getByText(/Only 3 of 5/)).toBeVisible(visible);

  const serial = page.getByRole('textbox', { name: 'Serial number' });
  await serial.fill('r-100');
  await serial.press('Enter');
  await expect(page.getByText('R-100 belongs to Other Shop')).toBeVisible();
  await serial.fill('r-200');
  await serial.press('Enter');
  await expect(page.getByText('R-200')).toBeVisible();

  await page.getByText('Other', { exact: true }).click();
  await page.getByLabel('Carrier', { exact: true }).last().fill('Courier');
  await page.getByRole('button', { name: 'Book as shipped' }).click();
  await expect(page.getByText('B-0002').first()).toBeVisible();
  expect(shipped).toMatchObject([
    {
      lines: [
        { productId: readerId, quantity: 1 },
        { productId: coverId, quantity: 3 },
      ],
      serials: [{ productId: readerId, serial: 'R-200' }],
      carrier: { kind: 'other', name: 'Courier' },
    },
  ]);
});

test('a quote started from a free-form deal asks for the company and names the deal', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = quoteService();
  await serve(page, baseURL ?? '', { answer });
  await page.goto(`${FIXTURE}?page=deal&pipeline=${id(500)}&entry=${id(501)}`);
  await page.getByRole('button', { name: 'New quote' }).click(visible);
  await page.getByRole('dialog').getByText('Example Shop').click();

  // The quote opens; on a phone its number is not in the top bar.
  await expect(page.getByLabel('Note on the document')).toBeVisible();
  expect(state.calls[0]).toMatchObject({
    route: 'POST /sales/quotes',
    body: {
      companyId: id(1),
      deal: { pipelineId: id(500), entryId: id(501) },
    },
  });
});

test('a counted product shows the new stock and closes its dialog', async ({
  page,
  baseURL,
}) => {
  const { answer } = stockService();
  await serve(page, baseURL ?? '', { answer });
  await page.goto(`${FIXTURE}?page=stock&tab=products`);
  await page.getByRole('button', { name: 'Actions for Cover' }).click(visible);
  await page.getByRole('menuitem', { name: 'Correct count' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('spinbutton', { name: 'Counted' }).fill('12');
  await dialog.getByLabel('Reason').fill('Count');
  await dialog.getByRole('button', { name: 'Book' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Cover saved')).toBeVisible();
  await expect(
    page.getByRole('cell', { name: '12', exact: true })
  ).toBeVisible();
});

test('the forecast follows an assumption, and sample data stays apart', async ({
  page,
  baseURL,
}) => {
  await serve(page, baseURL ?? '', {
    answer: (route) =>
      route === 'GET /sales/forecast'
        ? {
            json: {
              today,
              billing: null,
              provider: null,
              fetchedAt: null,
              won: [],
              open: [
                {
                  id: quoteId,
                  number: 'A-0001',
                  company: 'Example Shop',
                  monthly: 0,
                  once: 100_000,
                  since: '2027-01-10',
                },
              ],
              history: [],
            },
          }
        : undefined,
  });
  await page.goto(`${FIXTURE}?page=sales&tab=forecast`);
  // 45% of quotes this young are usually signed.
  await expect(page.getByText('€450', { exact: true }).first()).toBeVisible(
    visible
  );
  await page.getByText('Certain', { exact: true }).click();
  await expect(page.getByText('€450', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Show sample data' }).click();
  await expect(page.getByText('Example Shop')).toHaveCount(0);
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(page.getByText('Example Shop')).toBeVisible();
});

function setupService() {
  const state = {
    revision: 1,
    settings: structuredClone(settings),
    connections: [] as string[],
    saves: 0,
    credentials: undefined as unknown,
  };
  const pipeline: Pipeline = {
    id: id(500),
    name: 'New business',
    fields: [
      {
        name: 'Stage',
        type: 'select',
        options: ['Lead', 'Quote sent', 'Won', 'Lost'],
      },
      {
        name: 'Amount',
        type: 'number',
        options: [],
        currencyField: 'Currency',
      },
    ],
  };
  const current = () => ({
    revision: state.revision,
    settings: state.settings,
    hasLogo: false,
    connections: state.connections,
    canSendMail: true,
  });
  const answer = (route: string, body: unknown): Answer | undefined => {
    switch (route) {
      case 'GET /sales/settings':
        return { json: current() };
      case 'GET /sales/mailboxes':
        return {
          json: {
            mailboxes: [
              settings.mailbox,
              { id: id(91), email: 'team@example.test' },
            ],
          },
        };
      case 'PUT /sales/settings': {
        const change = body as { baseRevision: number; settings: Settings };
        if (change.baseRevision !== state.revision)
          return {
            status: 409,
            json: { code: 'settings_changed', message: '' },
          };
        state.settings = change.settings;
        state.revision += 1;
        state.saves += 1;
        return { json: current() };
      }
      case 'GET /sales/pipelines':
        return { json: { pipelines: [pipeline] } };
      case 'PUT /sales/connections/mollie':
        state.credentials = body;
        state.connections = ['mollie'];
        return { json: current() };
    }
    return undefined;
  };
  return { state, answer };
}

test('a setting saves when its field is left, unless it is wrong', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = setupService();
  await serve(page, baseURL ?? '', { answer, permissions: all });
  await page.goto(`${FIXTURE}?page=setup`);
  await page.getByLabel('Company name').fill('New Name Ltd', visible);
  await page.getByLabel('Phone').fill('030 1234');
  await page.getByLabel('Imprint').fill('http://shop.example');
  await page.getByLabel('Imprint').press('Tab');
  await expect(page.getByText('Links start with https://')).toBeVisible();
  await expect(page.getByText('All changes are saved')).toBeVisible();
  expect(state.settings.company).toMatchObject({
    name: 'New Name Ltd',
    phone: '030 1234',
    imprintUrl: '',
  });
  // Rendering the page or its menus stores nothing by itself.
  expect(state.saves).toBe(2);
  await page.getByRole('button', { name: 'Sender for customer email' }).click();
  await page.getByRole('option', { name: 'team@example.test' }).press('Enter');
  await expect
    .poll(() => state.settings.mailbox)
    .toEqual({ id: id(91), email: 'team@example.test' });
  expect(state.settings.company.email).toBe('');
});

test('a pipeline brings a first mapping, and credentials are not shown again', async ({
  page,
  baseURL,
}) => {
  const { state, answer } = setupService();
  await serve(page, baseURL ?? '', { answer });
  await page.goto(`${FIXTURE}?page=setup`);
  await page
    .getByRole('button', { name: 'Deals follow the quotes in' })
    .click(visible);
  // The menu ignores a click in the instant it opens.
  await page.getByRole('option', { name: 'New business' }).press('Enter');
  await expect
    .poll(() => state.settings.deal)
    .toEqual({
      pipelineId: id(500),
      stageField: 'Stage',
      amountField: 'Amount',
      currencyField: 'Currency',
      stages: { sent: 'Quote sent', trial: '', won: 'Won', lost: 'Lost' },
    });

  await page.getByRole('button', { name: 'Connect' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Key').fill('live_secret');
  await dialog.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('Mollie connected')).toBeVisible();
  expect(state.credentials).toEqual({ key: 'live_secret' });
  expect(await page.content()).not.toContain('live_secret');
});
