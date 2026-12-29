import { describe, expect, it } from 'vitest';
import {
  entriesUsing,
  newEntryId,
  planExample,
  promotionExample,
  withEntry,
  withItemFrom,
  withoutEntry,
  withPlanFrom,
} from './catalog-edit';
import {
  type Catalog,
  catalogOn,
  catalogSchema,
  type Item,
  type Plan,
} from './pricing';

const basic: Plan = {
  id: 'basic',
  name: 'Basic',
  active: true,
  description: '',
  monthlyPrice: 6000,
  yearlyPrice: 5000,
  perSite: false,
  includedItemIds: ['chat'],
  usage: null,
};
const chat: Item = {
  id: 'chat',
  name: 'Chat',
  active: true,
  kind: 'module',
  price: 2000,
  firstUnitPrice: null,
  planPrices: {},
  billing: 'month',
  unit: 'module',
  maxQuantity: null,
  ships: false,
  requiredItemIds: [],
  extras: [],
  usage: null,
};
const device: Item = {
  ...chat,
  id: 'device',
  name: 'Device',
  kind: 'device',
  price: 40000,
  billing: 'once',
  extras: [
    {
      id: 'setup',
      name: 'Setup',
      price: 10000,
      billing: 'once',
      per: 'unit',
      adjustable: false,
    },
  ],
};
const catalog: Catalog = {
  plans: [basic],
  items: [chat, device],
  groups: [],
  promotions: [
    {
      id: 'two-for-one',
      name: 'Two for one',
      active: false,
      itemId: 'device',
      benefit: { kind: 'free_units', quantity: 1 },
      note: '',
    },
  ],
  bundles: [],
  shippingPrice: 0,
  scheduledPrices: [],
};
const nextId = () => 'change-1';

describe('newEntryId', () => {
  it('keeps German names readable and never reuses an id', () => {
    expect(newEntryId('Größe & Zubehör', [])).toBe('grosse-zubehor');
    expect(newEntryId('Basic', catalog.plans)).toBe('basic-2');
    expect(newEntryId('Basic', [{ id: 'basic' }, { id: 'basic-2' }])).toBe(
      'basic-3'
    );
    expect(newEntryId('!!!', [])).toBe('entry');
  });
});

describe('scheduling a price', () => {
  it('keeps the old price until the date but saves the other fields now', () => {
    const edited = { ...basic, name: 'Basic Plus', yearlyPrice: 5500 };
    const next = withPlanFrom(catalog, edited, '2027-02-01', nextId);

    expect(next.plans[0]).toEqual({ ...basic, name: 'Basic Plus' });
    expect(catalogOn(next, '2027-02-01').plans[0]?.yearlyPrice).toBe(5500);
    expect(catalogSchema.safeParse(next).success).toBe(true);
  });

  it('replaces an earlier change for the same date', () => {
    const at = (price: number, from: Catalog) =>
      withItemFrom(from, { ...chat, price }, '2027-02-01', nextId);
    const next = at(3000, at(2500, catalog));
    expect(next.scheduledPrices.map((change) => change.price)).toEqual([3000]);
  });

  it('adds or drops a payment option at once, since there is no price to keep', () => {
    const edited = { ...basic, monthlyPrice: null };
    const next = withPlanFrom(catalog, edited, '2027-02-01', nextId);
    expect(next.plans[0]?.monthlyPrice).toBeNull();
    expect(next.scheduledPrices).toEqual([]);
  });
});

describe('removing an entry', () => {
  it('names what still uses it', () => {
    expect(entriesUsing(catalog, 'items', 'chat')).toEqual(['Basic']);
    expect(entriesUsing(catalog, 'items', 'device')).toEqual(['Two for one']);
    expect(entriesUsing(catalog, 'plans', 'basic')).toEqual([]);
  });

  it('takes its scheduled prices along', () => {
    const planned = withPlanFrom(
      catalog,
      { ...basic, yearlyPrice: 5500 },
      '2027-02-01',
      nextId
    );
    const next = withoutEntry(planned, 'plans', 'basic');
    expect(next.scheduledPrices).toEqual([]);
    expect(catalogSchema.safeParse(next).success).toBe(true);
  });
});

describe('examples', () => {
  it('compares an edited plan with the saved one, and a new plan with nothing', () => {
    expect(planExample(catalog, { ...basic, yearlyPrice: 5500 })).toEqual({
      firstYear: 66000,
      comparedWith: 60000,
    });
    expect(planExample(catalog, { ...basic, id: 'new' }).comparedWith).toBe(
      null
    );
  });

  it('compares a promotion with buying as many units, even while it is off', () => {
    const [promotion] = catalog.promotions;
    if (!promotion) throw new Error('Expected a promotion');
    expect(promotionExample(catalog, promotion)).toEqual({
      firstYear: 60000,
      comparedWith: 100000,
    });
  });
});

it('replaces an entry in place', () => {
  const next = withEntry(catalog, 'items', { ...chat, name: 'Messages' });
  expect(next.items.map((item) => item.name)).toEqual(['Messages', 'Device']);
});
