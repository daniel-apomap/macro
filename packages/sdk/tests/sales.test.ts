import { afterEach, describe, expect, test } from 'bun:test';
import { Company } from '../src/entities/crm/company';
import { Macro } from '../src/macro';

const originalFetch = globalThis.fetch;
const salesHost = 'https://sales.example.test';
const storageHost = 'https://storage.example.test';
const companyId = '01a1fa5b-0000-7000-8000-000000000001';
const quoteId = '01a1fa5b-0000-7000-8000-000000000002';

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const item = (id: string, name: string, active = true) => ({
  id,
  name,
  active,
});
const catalog = {
  plans: [item('basic', 'Basic'), item('old', 'Old plan', false)],
  items: [
    item('reader', 'Card reader'),
    item('cover', 'Cover'),
    item('cover-large', 'Large cover'),
    item('printer', 'Printer'),
  ],
  groups: [item('north', 'North group')],
  promotions: [item('two-for-one', 'Two for one')],
};
const recipient = {
  company: 'Example Ltd',
  contact: 'Kim Example',
  email: 'kim@customer.test',
  street: 'Road 1',
  postalCode: '10115',
  city: 'Berlin',
  country: 'DE',
};
const summary = {
  id: quoteId,
  number: 'A-0001',
  status: 'sent',
  companyId,
  recipient,
  ownerId: 'macro|seller@example.com',
  names: ['Basic', '2 × Card reader'],
  total: { month: 0, year: 60_000, once: 80_000, firstYear: 140_000 },
  validUntil: '2027-01-20',
  views: 3,
  followUp: 'interested',
};
const details = {
  ...summary,
  status: 'draft',
  version: 4,
  selection: { planId: 'basic', items: [] },
  note: 'Hello',
  discountReason: '',
  followUp: null,
};

/** Answers the sales and storage services, and keeps what was asked. */
function serve(answers: Record<string, unknown>) {
  const requests: { route: string; body: unknown }[] = [];
  globalThis.fetch = (async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = await request.text();
    const route = `${request.method} ${new URL(request.url).pathname}`;
    requests.push({ route, body: text ? JSON.parse(text) : undefined });
    if (!(route in answers))
      return Response.json(
        { code: 'not_found', message: route },
        { status: 404 },
      );
    return Response.json(answers[route]);
  }) as typeof fetch;
  return requests;
}

const macro = () =>
  new Macro({
    token: 'user-token',
    hosts: { sales: salesHost, storage: storageHost },
    webAppUrl: 'https://workspace.example.test',
  });

const catalogAnswer = { revision: 1, catalog, savedBy: null, savedAt: null };

describe('macro.sales', () => {
  test('prices by the names the catalogue uses', async () => {
    const requests = serve({
      'GET /sales/catalog': catalogAnswer,
      'POST /sales/price': { price: { total: summary.total } },
    });
    const price = await macro().sales.price({
      plan: 'basic',
      items: [
        { item: 'card READER', quantity: 2 },
        { item: 'cover' },
        { item: 'Printer', optional: true },
        { item: 'Card reader' },
      ],
      promotions: ['Two for one'],
    });
    expect(price.total.firstYear).toBe(140_000);
    expect(requests[1]?.body).toMatchObject({
      selection: {
        planId: 'basic',
        billing: 'year',
        promotionIds: ['two-for-one'],
        items: [
          { itemId: 'reader', quantity: 3, optional: false },
          { itemId: 'cover', quantity: 1 },
          { itemId: 'printer', quantity: 1, optional: true },
        ],
      },
    });
  });

  test('names what there is when a name is unknown, unclear or no longer sold', async () => {
    serve({ 'GET /sales/catalog': catalogAnswer });
    const { sales } = macro();
    expect(sales.price({ items: [{ item: 'Scale' }] })).rejects.toThrow(
      'no item for "Scale". It offers: Card reader, Cover, Large cover, Printer',
    );
    expect(sales.price({ items: [{ item: 'cov' }] })).rejects.toThrow(
      'several matches for "cov". It offers: Cover, Large cover',
    );
    expect(sales.price({ plan: 'Old plan' })).rejects.toThrow('no plan');
  });

  test('drafts for a company with its latest contact and links to the page', async () => {
    const requests = serve({
      'GET /sales/catalog': catalogAnswer,
      [`GET /crm/companies/${companyId}`]: {
        id: companyId,
        name: 'Example Ltd',
        domains: [],
        contacts: [],
      },
      [`GET /crm/companies/${companyId}/contacts`]: [
        {
          id: '1',
          name: 'Alex',
          email: 'alex@customer.test',
          lastInteraction: '2026-01-01T00:00:00Z',
        },
        {
          id: '2',
          name: 'Kim Example',
          email: 'kim@customer.test',
          lastInteraction: '2026-12-01T00:00:00Z',
        },
        { id: '3', name: 'No mail', lastInteraction: '2026-12-20T00:00:00Z' },
      ],
      'POST /sales/quotes': details,
    });
    const client = macro();
    const quote = await client.sales.draftQuote({
      company: Company.byId(client._client, companyId),
      plan: 'Basic',
      recipient: { city: 'Berlin' },
    });
    expect(requests.at(-1)?.body).toMatchObject({
      companyId,
      draft: {
        recipient: {
          company: 'Example Ltd',
          contact: 'Kim Example',
          email: 'kim@customer.test',
          city: 'Berlin',
        },
        selection: { planId: 'basic', items: [] },
      },
    });
    expect(quote.webUrl()).toBe(
      `https://workspace.example.test/app/sales/quotes/${quoteId}`,
    );
    expect(await quote.number()).toBe('A-0001');
  });

  test('an edit keeps what it does not name and guards against a lost one', async () => {
    const requests = serve({
      [`GET /sales/quotes/${quoteId}`]: details,
      [`PUT /sales/quotes/${quoteId}`]: details,
    });
    await macro().sales.byId(quoteId).edit({ note: 'New words' });
    expect(requests.at(-1)).toEqual({
      route: `PUT /sales/quotes/${quoteId}`,
      body: {
        version: 4,
        draft: {
          recipient,
          selection: details.selection,
          note: 'New words',
          discountReason: '',
          validUntil: '2027-01-20',
        },
      },
    });
    expect(
      macro()
        .sales.byId(quoteId)
        .edit({ discount: 10 } as never),
    ).rejects.toThrow('quote.edit does not take `discount`');
  });

  test('lists by state and words, and what to follow up', async () => {
    const other = {
      ...summary,
      id: companyId,
      status: 'draft',
      followUp: null,
    };
    serve({
      'GET /sales/quotes': { today: '2027-01-10', quotes: [summary, other] },
    });
    const { sales } = macro();
    expect(
      (await sales.quotes({ status: 'draft' })).map(({ id }) => id),
    ).toEqual([companyId]);
    expect(await sales.quotes({ search: 'kim reader' })).toHaveLength(2);
    expect(await sales.quotes({ search: 'hamburg' })).toHaveLength(0);
    const [first, ...rest] = await sales.followUps();
    expect(rest).toHaveLength(0);
    expect(await first?.followUp()).toBe('interested');
  });

  test('says so where no sales service is installed', async () => {
    const { sales } = new Macro({ token: 'user-token' });
    expect(sales.catalog()).rejects.toThrow('no sales service');
  });
});
