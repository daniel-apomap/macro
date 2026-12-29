// The sales catalogue: every plan, item, discount and promotion a quote can
// hold. The browser and the server validate with these schemas and price with
// `pricing.ts`, so both reach the same total. Amounts are net cents.
import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/);
const name = z.string().trim().min(1).max(120);
const cents = z.int().min(0).max(100_000_000);
const quantity = z.int().min(1).max(9999);

/** When an amount falls due: each month, twelve months in advance, or once. */
const billingPeriod = z.enum(['month', 'year', 'once']);

/** A price per unit used, billed monthly after the fact. */
const usagePrice = z.strictObject({ name, price: cents });

const plan = z.strictObject({
  id,
  name,
  active: z.boolean(),
  description: z.string().max(300),
  /** Per month, paid monthly. Null when the plan is only sold yearly. */
  monthlyPrice: cents.nullable(),
  /** Per month, paid a year in advance. Null when only sold monthly. */
  yearlyPrice: cents.nullable(),
  /** Charge the price for each of the customer's sites. */
  perSite: z.boolean(),
  /** Items the plan already contains, which a quote never charges for. */
  includedItemIds: z.array(id).max(200),
  usage: usagePrice.nullable(),
});

/** A charge that comes with an item, such as its setup. */
const extra = z.strictObject({
  id,
  name,
  price: cents,
  billing: billingPeriod,
  per: z.enum(['unit', 'order']),
  /** The quote may hold fewer of these than units of the item. */
  adjustable: z.boolean(),
});

const item = z.strictObject({
  id,
  name,
  active: z.boolean(),
  kind: z.enum(['device', 'module', 'service', 'accessory', 'supply']),
  price: cents,
  /** What the first unit costs when it differs from the others. */
  firstUnitPrice: cents.nullable(),
  /** Prices that replace `price` and `firstUnitPrice` on certain plans. */
  planPrices: z.record(id, cents),
  /** `plan` follows how the customer pays for the plan. */
  billing: z.enum([...billingPeriod.options, 'plan']),
  unit: z.string().trim().min(1).max(40),
  maxQuantity: quantity.nullable(),
  /** Sent by post, so the quote carries the shipping charge. */
  ships: z.boolean(),
  /** Items this one does not work without. A quote points them out. */
  requiredItemIds: z.array(id).max(20).default([]),
  extras: z.array(extra).max(20),
  usage: usagePrice.nullable(),
});

/** Prices agreed for the members of a purchasing group, paid yearly. */
const group = z.strictObject({
  id,
  name,
  active: z.boolean(),
  /** Per month. The group's terms apply only on the plans listed here. */
  planPrices: z.record(id, cents),
  itemPrices: z.record(id, cents),
  freeItemIds: z.array(id).max(200),
});

const promotion = z.strictObject({
  id,
  name,
  active: z.boolean(),
  itemId: id,
  benefit: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('free_units'), quantity }),
    z.strictObject({ kind: z.literal('free_extra'), extraId: id }),
    z.strictObject({
      kind: z.literal('percent'),
      percent: z.int().min(1).max(100),
    }),
  ]),
  note: z.string().max(300),
});

const bundle = z.strictObject({
  id,
  name,
  active: z.boolean(),
  itemIds: z.array(id).min(2).max(20),
  price: cents,
});

const calendarDate = z.iso.date();

/** A price that replaces the current one from `date` on. */
const scheduledPrice = z.strictObject({
  id,
  date: calendarDate,
  target: z.enum(['plan_monthly', 'plan_yearly', 'item']),
  targetId: id,
  price: cents,
});

const catalogShape = z.strictObject({
  plans: z.array(plan).max(50),
  items: z.array(item).max(500),
  groups: z.array(group).max(100),
  promotions: z.array(promotion).max(100),
  bundles: z.array(bundle).max(50),
  /** Charged once for an order that ships something. */
  shippingPrice: cents,
  scheduledPrices: z.array(scheduledPrice).max(200),
});

export type Catalog = z.infer<typeof catalogShape>;
export type Plan = Catalog['plans'][number];
export type Item = Catalog['items'][number];
export type ItemExtra = Item['extras'][number];
export type Group = Catalog['groups'][number];
export type Promotion = Catalog['promotions'][number];
export type Bundle = Catalog['bundles'][number];
export type ScheduledPrice = Catalog['scheduledPrices'][number];
export type BillingPeriod = z.infer<typeof billingPeriod>;

/** Everything that points at an id the catalogue does not hold, or repeats one. */
function brokenReferences(catalog: Catalog): string[] {
  const broken: string[] = [];
  const planIds = new Set(catalog.plans.map((entry) => entry.id));
  const items = new Map(catalog.items.map((entry) => [entry.id, entry]));

  const requireAll = (
    ids: Iterable<string>,
    known: { has(id: string): boolean },
    owner: string
  ) => {
    for (const reference of ids)
      if (!known.has(reference))
        broken.push(`${owner} refers to unknown "${reference}"`);
  };
  const requireUnique = (entries: { id: string }[], owner: string) => {
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length)
      broken.push(`${owner} repeats an id`);
  };

  requireUnique(catalog.plans, 'Plans');
  requireUnique(catalog.items, 'Items');
  requireUnique(catalog.groups, 'Groups');
  requireUnique(catalog.promotions, 'Promotions');
  requireUnique(catalog.bundles, 'Bundles');
  requireUnique(catalog.scheduledPrices, 'Scheduled prices');

  for (const entry of catalog.plans) {
    requireAll(entry.includedItemIds, items, entry.name);
    if (entry.monthlyPrice === null && entry.yearlyPrice === null)
      broken.push(`${entry.name} has no price`);
  }
  for (const entry of catalog.items) {
    requireAll(Object.keys(entry.planPrices), planIds, entry.name);
    requireAll(entry.requiredItemIds, items, entry.name);
    requireUnique(entry.extras, entry.name);
  }
  for (const entry of catalog.groups) {
    requireAll(Object.keys(entry.planPrices), planIds, entry.name);
    requireAll(
      [...Object.keys(entry.itemPrices), ...entry.freeItemIds],
      items,
      entry.name
    );
  }
  for (const entry of catalog.bundles)
    requireAll(entry.itemIds, items, entry.name);
  for (const { name: owner, itemId, benefit } of catalog.promotions) {
    requireAll([itemId], items, owner);
    if (benefit.kind === 'free_extra')
      requireAll(
        [benefit.extraId],
        new Set(items.get(itemId)?.extras.map((entry) => entry.id)),
        owner
      );
  }
  for (const { target, targetId } of catalog.scheduledPrices)
    requireAll(
      [targetId],
      target === 'item' ? items : planIds,
      'A scheduled price'
    );

  return broken;
}

export const catalogSchema = catalogShape.superRefine((catalog, context) => {
  for (const message of brokenReferences(catalog))
    context.addIssue({ code: 'custom', message });
});

const discount = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('percent'),
    percent: z.number().min(0).max(100),
  }),
  /** For recurring costs this is the reduction per year. */
  z.strictObject({ kind: z.literal('amount'), amount: cents }),
]);
export type Discount = z.infer<typeof discount>;

/** What one quote chooses from the catalogue. */
export const selectionSchema = z.strictObject({
  /** Null for an existing customer who only buys items. */
  planId: id.nullable(),
  billing: z.enum(['month', 'year']),
  sites: quantity,
  /** Expected units a month for a plan with a usage price. */
  usage: z.int().min(0).max(100_000_000),
  items: z
    .array(
      z.strictObject({
        itemId: id,
        quantity,
        /** Offered at its own price, outside the total. */
        optional: z.boolean(),
        /** Adjusted counts of the item's adjustable extras, by extra id. */
        extraQuantities: z.record(id, z.int().min(0).max(9999)),
      })
    )
    .max(200)
    .refine(
      (chosen) =>
        new Set(chosen.map((entry) => entry.itemId)).size === chosen.length,
      'Each item may be chosen once'
    ),
  groupId: id.nullable(),
  promotionIds: z.array(id).max(50),
  /** Replace the items of a bundle by its price when all are chosen. */
  useBundles: z.boolean(),
  recurringDiscount: discount.nullable(),
  onceDiscount: discount.nullable(),
});
export type Selection = z.infer<typeof selectionSchema>;

export const emptyCatalog: Catalog = {
  plans: [],
  items: [],
  groups: [],
  promotions: [],
  bundles: [],
  shippingPrice: 0,
  scheduledPrices: [],
};
