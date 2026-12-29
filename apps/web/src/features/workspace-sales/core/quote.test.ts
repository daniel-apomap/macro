import { describe, expect, it } from 'vitest';
import { type Catalog, catalogSchema } from './pricing';
import { emptySelection, followUpReason, type QuoteSummary } from './quote';
import { quoteHints } from './quote-hints';
import { groupQuotes, matchesQuote } from './quote-state';
import { readTypedItems, withItems } from './typed-items';

const item = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  active: true,
  kind: 'device' as const,
  price: 1000,
  firstUnitPrice: null,
  planPrices: {},
  billing: 'once' as const,
  unit: 'piece',
  maxQuantity: null,
  ships: false,
  extras: [],
  usage: null,
  ...more,
});
const catalog: Catalog = catalogSchema.parse({
  plans: [
    {
      id: 'basic',
      name: 'Basic',
      active: true,
      description: '',
      monthlyPrice: 6000,
      yearlyPrice: 5000,
      perSite: false,
      includedItemIds: [],
      usage: null,
    },
  ],
  items: [
    item('reader', 'Card reader'),
    item('cover', 'Cover for reader'),
    item('rolls10', 'Paper rolls set of 10'),
    item('rolls50', 'Paper rolls set of 50'),
    item('scan', 'Scan mode', { maxQuantity: 1, requiredItemIds: ['reader'] }),
    item('training', 'Schulung'),
  ],
  groups: [],
  promotions: [],
  bundles: [
    {
      id: 'start',
      name: 'Start',
      active: true,
      itemIds: ['reader', 'training'],
      price: 1500,
    },
  ],
  shippingPrice: 0,
  scheduledPrices: [],
});
const typed = (text: string) =>
  readTypedItems(text, catalog).map(
    ({ itemId, quantity, isOptional }) =>
      `${quantity} ${itemId}${isOptional ? '?' : ''}`
  );

describe('typed items', () => {
  it('reads counts, plurals, options and several items', () => {
    expect(typed('2 card readers, cover optional')).toEqual([
      '2 reader',
      '1 cover?',
    ]);
    expect(typed('3x Schulungen und scan')).toEqual(['3 training', '1 scan']);
  });

  it('takes a number inside a name as part of the name', () => {
    expect(typed('2 rolls 50')).toEqual(['2 rolls50']);
  });

  it('does not guess between equal names or invent items', () => {
    expect(typed('paper rolls')).toEqual([]);
    expect(typed('coffee machine')).toEqual([]);
    expect(typed('5')).toEqual([]);
  });

  it('adds to items already chosen, up to their limit', () => {
    const once = withItems(
      emptySelection,
      readTypedItems('reader, scan', catalog),
      catalog
    );
    const twice = withItems(
      once,
      readTypedItems('2 readers, scan', catalog),
      catalog
    );
    expect(
      twice.items.map(({ itemId, quantity }) => [itemId, quantity])
    ).toEqual([
      ['reader', 3],
      ['scan', 1],
    ]);
  });
});

describe('quote hints', () => {
  const choose = (...ids: string[]) =>
    ids.map((itemId) => ({
      itemId,
      quantity: 1,
      optional: false,
      extraQuantities: {},
    }));

  it('says what paying yearly and a bundle would save', () => {
    const selection = {
      ...emptySelection,
      planId: 'basic',
      billing: 'month' as const,
      useBundles: false,
      items: choose('reader', 'training'),
    };
    expect(
      quoteHints(selection, catalog).map(({ kind, saves }) => [kind, saves])
    ).toEqual([
      ['yearly', 12_000],
      ['bundle', 500],
    ]);
  });

  it('offers what an item needs until it is there', () => {
    const selection = { ...emptySelection, items: choose('scan') };
    const [hint] = quoteHints(selection, catalog);
    expect(hint).toMatchObject({ kind: 'requires', otherName: 'Card reader' });
    expect(quoteHints(hint!.apply, catalog)).toEqual([]);
  });
});

describe('quote list', () => {
  const today = '2027-01-15';
  const quote = (more: Partial<QuoteSummary>): QuoteSummary => ({
    id: '',
    number: 'A-0001',
    status: 'sent',
    companyId: '',
    recipient: {
      company: 'Example Shop',
      contact: 'Kim',
      email: '',
      street: '',
      postalCode: '',
      city: 'Ulm',
      country: 'DE',
    },
    ownerId: '',
    names: ['Basic'],
    total: { month: 0, year: 0, once: 0, firstYear: 100 },
    validUntil: '2027-01-29',
    createdAt: '2027-01-10T10:00:00Z',
    sentAt: null,
    decidedAt: null,
    views: 0,
    lastViewedAt: null,
    signerName: null,
    followUp: null,
    ...more,
  });

  it('asks to follow up near the end and after repeated visits', () => {
    const seen = { views: 2, lastViewedAt: '2027-01-14T10:00:00Z' };
    expect(followUpReason(quote({ validUntil: '2027-01-18' }), today)).toBe(
      'ending'
    );
    expect(followUpReason(quote(seen), today)).toBe('interested');
    expect(followUpReason(quote({ ...seen, views: 1 }), today)).toBeUndefined();
    expect(
      followUpReason(quote({ validUntil: '2027-01-14' }), today)
    ).toBeUndefined();
  });

  it('puts what needs someone first and keeps every quote once', () => {
    const quotes = [
      quote({ status: 'accepted' }),
      quote({ validUntil: '2027-01-14' }),
      quote({}),
      quote({ status: 'draft' }),
      quote({ validUntil: today, followUp: 'ending' }),
    ];
    expect(groupQuotes(quotes, today).map((group) => group.kind)).toEqual([
      'followUp',
      'draft',
      'open',
      'accepted',
      'closed',
    ]);
  });

  it('finds quotes by words from any field', () => {
    expect(matchesQuote(quote({}), 'ulm example')).toBe(true);
    expect(matchesQuote(quote({}), 'berlin')).toBe(false);
  });
});
