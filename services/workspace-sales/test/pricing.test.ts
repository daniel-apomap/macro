import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type Catalog,
  catalogSchema,
  type Selection,
  selectionSchema,
} from '../shared/catalog.ts';
import { catalogOn, priceSelection } from '../shared/pricing.ts';

const item = {
  active: true,
  kind: 'module' as const,
  firstUnitPrice: null,
  planPrices: {},
  billing: 'once' as const,
  unit: 'unit',
  maxQuantity: null,
  ships: false,
  extras: [],
  usage: null,
};

const plan = {
  active: true,
  description: '',
  perSite: false,
  includedItemIds: [],
  usage: null,
};

const catalog: Catalog = catalogSchema.parse({
  plans: [
    {
      ...plan,
      id: 'basic',
      name: 'Basic',
      monthlyPrice: 6000,
      yearlyPrice: 5000,
      includedItemIds: ['chat'],
    },
    {
      ...plan,
      id: 'metered',
      name: 'Metered',
      monthlyPrice: 3000,
      yearlyPrice: null,
      perSite: true,
      usage: { name: 'Units', price: 10 },
    },
  ],
  items: [
    { ...item, id: 'chat', name: 'Chat', price: 2000, billing: 'month' },
    { ...item, id: 'reports', name: 'Reports', price: 2000, billing: 'month' },
    {
      ...item,
      id: 'device',
      name: 'Device',
      kind: 'device',
      price: 40000,
      ships: true,
      extras: [
        {
          id: 'setup',
          name: 'Setup',
          price: 10000,
          billing: 'once',
          per: 'unit',
          adjustable: false,
        },
        {
          id: 'licence',
          name: 'Licence',
          price: 1500,
          billing: 'year',
          per: 'unit',
          adjustable: true,
        },
      ],
    },
    {
      ...item,
      id: 'sensor',
      name: 'Sensor',
      kind: 'device',
      price: 1000,
      billing: 'year',
      ships: true,
      extras: [
        {
          id: 'activation',
          name: 'Activation',
          price: 5000,
          billing: 'once',
          per: 'order',
          adjustable: false,
        },
      ],
    },
    {
      ...item,
      id: 'start',
      name: 'Start',
      price: 15000,
      planPrices: { metered: 9000 },
    },
    { ...item, id: 'training', name: 'Training', price: 50000 },
    {
      ...item,
      id: 'scanner',
      name: 'Scanner',
      price: 8000,
      firstUnitPrice: 12000,
    },
  ],
  groups: [
    {
      id: 'buyers',
      name: 'Buyers',
      active: true,
      planPrices: { basic: 4000 },
      itemPrices: {},
      freeItemIds: ['start'],
    },
  ],
  promotions: [
    {
      id: 'two-for-one',
      name: 'Two for one',
      active: true,
      itemId: 'device',
      benefit: { kind: 'free_units', quantity: 1 },
      note: '',
    },
    {
      id: 'free-setup',
      name: 'Free setup',
      active: true,
      itemId: 'device',
      benefit: { kind: 'free_extra', extraId: 'setup' },
      note: '',
    },
    {
      id: 'ten-off',
      name: 'Ten off',
      active: true,
      itemId: 'device',
      benefit: { kind: 'percent', percent: 10 },
      note: '',
    },
    {
      id: 'ended',
      name: 'Ended',
      active: false,
      itemId: 'device',
      benefit: { kind: 'percent', percent: 50 },
      note: '',
    },
  ],
  bundles: [
    {
      id: 'welcome',
      name: 'Welcome',
      active: true,
      itemIds: ['start', 'training'],
      price: 60000,
    },
  ],
  shippingPrice: 1000,
  scheduledPrices: [
    {
      id: 'later',
      date: '2027-02-01',
      target: 'plan_yearly',
      targetId: 'basic',
      price: 5500,
    },
    {
      id: 'latest',
      date: '2027-03-01',
      target: 'plan_yearly',
      targetId: 'basic',
      price: 5800,
    },
  ],
});

type Chosen = Selection['items'][number];
const choose = (
  itemId: string,
  quantity = 1,
  more: Partial<Chosen> = {}
): Chosen => ({
  itemId,
  quantity,
  optional: false,
  extraQuantities: {},
  ...more,
});

function price(selection: Partial<Selection>, from = catalog) {
  return priceSelection(
    selectionSchema.parse({
      planId: 'basic',
      billing: 'year',
      sites: 1,
      usage: 0,
      items: [],
      groupId: null,
      promotionIds: [],
      useBundles: true,
      recurringDiscount: null,
      onceDiscount: null,
      ...selection,
    }),
    from
  );
}

test('an item brings its extras and one shipping charge', () => {
  const { total } = price({ items: [choose('device', 2), choose('sensor')] });
  // Yearly: plan 600, two licences 360, sensor 120. Once: 800 + 200 + 50 + 10.
  assert.deepEqual(total, {
    month: 0,
    year: 108000,
    once: 106000,
    firstYear: 214000,
  });
});

test('yearly items count towards the first year of a plan paid monthly', () => {
  const { billing, total } = price({
    planId: 'metered',
    sites: 2,
    items: [choose('device')],
  });
  assert.equal(billing, 'month');
  assert.deepEqual(total, {
    month: 6000,
    year: 18000,
    once: 51000,
    firstYear: 141000,
  });
});

test('optional items are priced apart and never charge shipping twice', () => {
  const optional = { optional: true };
  const mixed = price({
    items: [choose('device'), choose('sensor', 1, optional)],
  });
  assert.deepEqual(mixed.total, {
    month: 0,
    year: 78000,
    once: 51000,
    firstYear: 129000,
  });
  assert.deepEqual(mixed.optionalTotal, {
    month: 0,
    year: 12000,
    once: 5000,
    firstYear: 17000,
  });

  const onlyOptional = price({ items: [choose('sensor', 1, optional)] });
  assert.equal(onlyOptional.total.once, 0);
  assert.equal(onlyOptional.optionalTotal.once, 6000);
});

test('an item the plan contains is free', () => {
  assert.equal(price({ items: [choose('chat')] }).total.firstYear, 60000);
  assert.equal(price({ items: [choose('reports')] }).total.firstYear, 84000);
});

test('a group applies only on its plans and forces yearly payment', () => {
  const grouped = price({ billing: 'month', groupId: 'buyers' });
  assert.equal(grouped.billing, 'year');
  assert.equal(grouped.total.year, 48000);
  assert.equal(grouped.saved, 24000);

  const elsewhere = price({
    planId: 'metered',
    groupId: 'buyers',
    items: [choose('start')],
  });
  assert.equal(elsewhere.total.once, 9000);
});

test('a bundle never costs more than its items one by one', () => {
  const items = [choose('start'), choose('training')];
  assert.equal(price({ items }).total.once, 60000);
  assert.equal(price({ items, useBundles: false }).total.once, 65000);
  assert.equal(price({ items, groupId: 'buyers' }).total.once, 50000);
  // Only one of each is part of the bundle.
  assert.equal(
    price({ items: [choose('start'), choose('training', 3)] }).total.once,
    160000
  );
  assert.equal(
    price({
      items: [choose('start'), choose('training', 1, { optional: true })],
    }).total.once,
    15000
  );
});

test('the first unit and certain plans can cost something else', () => {
  assert.equal(price({ items: [choose('scanner', 3)] }).total.once, 28000);
  assert.equal(
    price({ planId: 'metered', items: [choose('start')] }).total.once,
    9000
  );
});

test('each kind of promotion', () => {
  const items = [choose('device')];
  // The free unit still needs its setup and licence.
  const free = price({ items, promotionIds: ['two-for-one'] });
  assert.equal(
    free.lines.find((line) => line.key === 'item:device')?.quantity,
    2
  );
  assert.deepEqual(free.total, {
    month: 0,
    year: 96000,
    once: 61000,
    firstYear: 157000,
  });

  assert.equal(
    price({ items, promotionIds: ['free-setup'] }).total.once,
    41000
  );
  assert.equal(price({ items, promotionIds: ['ten-off'] }).total.once, 47000);
  assert.equal(price({ items, promotionIds: ['ended'] }).total.once, 51000);
});

test('an adjustable extra can be fewer than the units but never more', () => {
  const licences = (licence: number) =>
    price({ items: [choose('device', 3, { extraQuantities: { licence } })] })
      .total.year - 60000;
  assert.equal(licences(1), 18000);
  assert.equal(licences(0), 0);
  assert.equal(licences(9), 54000);
});

test('discounts stop at the sum they reduce and leave usage alone', () => {
  const percent = price({
    billing: 'month',
    recurringDiscount: { kind: 'percent', percent: 10 },
  });
  assert.equal(percent.total.month, 5400);

  const amount = price({
    items: [choose('reports')],
    recurringDiscount: { kind: 'amount', amount: 72000 },
  });
  // 600 off the yearly plan, the remaining 120 spread over twelve months.
  assert.deepEqual([amount.total.year, amount.total.month], [0, 1000]);

  const everything = price({
    planId: 'metered',
    usage: 100,
    items: [choose('training')],
    recurringDiscount: { kind: 'percent', percent: 100 },
    onceDiscount: { kind: 'amount', amount: 99999999 },
  });
  assert.deepEqual(everything.total, {
    month: 1000,
    year: 0,
    once: 0,
    firstYear: 12000,
  });
});

test('a scheduled price starts on its date and the latest one wins', () => {
  const yearly = (date: string) =>
    price({}, catalogOn(catalog, date)).total.year;
  assert.equal(yearly('2027-01-31'), 60000);
  assert.equal(yearly('2027-02-01'), 66000);
  assert.equal(yearly('2027-12-24'), 69600);
});

test('a catalogue with a dangling or repeated reference is refused', () => {
  const refused = (change: (draft: Catalog) => void) => {
    const draft = structuredClone(catalog);
    change(draft);
    return !catalogSchema.safeParse(draft).success;
  };
  assert.ok(refused((draft) => draft.items.splice(0, 1)));
  assert.ok(
    refused((draft) => draft.plans.push(structuredClone(draft.plans[0]!)))
  );
  assert.ok(
    refused((draft) =>
      Object.assign(draft.plans[0]!, { monthlyPrice: null, yearlyPrice: null })
    )
  );
  assert.ok(
    refused((draft) =>
      Object.assign(draft.promotions[1]!, {
        benefit: { kind: 'free_extra', extraId: 'gone' },
      })
    )
  );
  assert.ok(
    refused((draft) =>
      Object.assign(draft.scheduledPrices[0]!, { targetId: 'gone' })
    )
  );
  assert.ok(!refused(() => {}));
});
