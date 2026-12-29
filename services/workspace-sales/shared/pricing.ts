// Prices a selection from the catalogue. Pure, so the browser can show a
// total while someone types and the server can store the one it computed.
import type {
  BillingPeriod,
  Bundle,
  Catalog,
  Discount,
  Group,
  Item,
  Plan,
  Promotion,
  Selection,
} from './catalog.ts';

export const lineKinds = [
  'plan',
  'usage',
  'item',
  'extra',
  'bundle',
  'promotion',
  'shipping',
  'recurring_discount',
  'once_discount',
] as const;
export type LineKind = (typeof lineKinds)[number];

export type PriceLine = {
  key: string;
  kind: LineKind;
  /** The catalogue's name, or empty where the kind says it all. */
  name: string;
  /** Units delivered, including `freeQuantity`. */
  quantity: number;
  freeQuantity: number;
  /** Per unit, and per month where the line recurs. */
  unitPrice: number;
  /** What the first unit costs when it differs from `unitPrice`. */
  firstUnitPrice: number | null;
  /** The charge each time the line falls due. A reduction is negative. */
  amount: number;
  billing: BillingPeriod;
  /** The item a line belongs to. */
  itemId: string | null;
};

export type Totals = {
  month: number;
  year: number;
  once: number;
  /** Everything due within twelve months. */
  firstYear: number;
};

export type Price = {
  billing: 'month' | 'year';
  lines: PriceLine[];
  total: Totals;
  /** Offered on top; not part of `total`. */
  optionalLines: PriceLine[];
  optionalTotal: Totals;
  /** Saved in the first year against the list prices. */
  saved: number;
};

const billedMonths = (billing: BillingPeriod) => (billing === 'year' ? 12 : 1);
const timesInFirstYear = (billing: BillingPeriod) =>
  billing === 'month' ? 12 : 1;

function sumOf(lines: PriceLine[], billing: BillingPeriod): number {
  return lines
    .filter((line) => line.billing === billing)
    .reduce((sum, line) => sum + line.amount, 0);
}

function totalsOf(lines: PriceLine[]): Totals {
  const month = sumOf(lines, 'month');
  const year = sumOf(lines, 'year');
  const once = sumOf(lines, 'once');
  return { month, year, once, firstYear: 12 * month + year + once };
}

/** The group whose terms apply, which needs a price for the chosen plan. */
function applicableGroup(
  selection: Selection,
  catalog: Catalog
): Group | undefined {
  const { planId, groupId } = selection;
  if (planId === null) return undefined;
  return catalog.groups.find(
    (group) =>
      group.active &&
      group.id === groupId &&
      group.planPrices[planId] !== undefined
  );
}

function billingFor(
  selection: Selection,
  plan: Plan | undefined,
  group: Group | undefined
) {
  if (!plan) return selection.billing;
  if (plan.yearlyPrice === null) return 'month';
  if (group || plan.monthlyPrice === null) return 'year';
  return selection.billing;
}

type UnitPrices = { first: number; next: number };

function listPrices(item: Item, planId: string | null): UnitPrices {
  const onPlan = planId === null ? undefined : item.planPrices[planId];
  if (onPlan !== undefined) return { first: onPlan, next: onPlan };
  return { first: item.firstUnitPrice ?? item.price, next: item.price };
}

function agreedPrices(
  item: Item,
  planId: string | null,
  group: Group | undefined
): UnitPrices {
  const agreed = group?.freeItemIds.includes(item.id)
    ? 0
    : group?.itemPrices[item.id];
  if (agreed !== undefined) return { first: agreed, next: agreed };
  return listPrices(item, planId);
}

const priceFor = (prices: UnitPrices, quantity: number) =>
  prices.first + prices.next * (quantity - 1);

function discountOn(base: number, discount: Discount): number {
  const wanted =
    discount.kind === 'percent'
      ? Math.round((base * discount.percent) / 100)
      : discount.amount;
  return Math.min(base, wanted);
}

export function priceSelection(selection: Selection, catalog: Catalog): Price {
  const plan = catalog.plans.find((entry) => entry.id === selection.planId);
  const group = applicableGroup(selection, catalog);
  const billing = billingFor(selection, plan, group);

  const lines: PriceLine[] = [];
  const optionalLines: PriceLine[] = [];
  let saved = 0;

  const line = (
    fields: Pick<PriceLine, 'key' | 'kind' | 'name' | 'amount' | 'billing'> &
      Partial<PriceLine>
  ): PriceLine => ({
    quantity: 1,
    freeQuantity: 0,
    unitPrice: fields.amount,
    firstUnitPrice: null,
    itemId: null,
    ...fields,
  });

  if (plan) {
    const quantity = plan.perSite ? selection.sites : 1;
    const listPrice = billing === 'year' ? plan.yearlyPrice : plan.monthlyPrice;
    const unitPrice = (group ? group.planPrices[plan.id] : listPrice) ?? 0;
    lines.push(
      line({
        key: 'plan',
        kind: 'plan',
        name: plan.name,
        quantity,
        unitPrice,
        amount: unitPrice * quantity * billedMonths(billing),
        billing,
      })
    );
    // Paying yearly and a group's price both count against paying monthly.
    const highestPrice = plan.monthlyPrice ?? plan.yearlyPrice ?? 0;
    saved += Math.max(0, highestPrice - unitPrice) * quantity * 12;

    if (plan.usage && selection.usage > 0) {
      lines.push(
        line({
          key: 'usage',
          kind: 'usage',
          name: plan.usage.name,
          quantity: selection.usage,
          unitPrice: plan.usage.price,
          amount: plan.usage.price * selection.usage,
          billing: 'month',
        })
      );
    }
  }

  const chosenBundles = selection.useBundles
    ? catalog.bundles.filter(
        (bundle) => bundle.active && holdsWholeBundle(selection, bundle, plan)
      )
    : [];
  const bundledItemIds = new Set<string>();
  for (const bundle of chosenBundles) {
    if (bundle.itemIds.some((itemId) => bundledItemIds.has(itemId))) continue;

    const items = bundle.itemIds.flatMap(
      (itemId) => catalog.items.find((item) => item.id === itemId) ?? []
    );
    const planId = plan?.id ?? null;
    const separately = items.reduce(
      (sum, item) => sum + agreedPrices(item, planId, group).first,
      0
    );
    const listed = items.reduce(
      (sum, item) => sum + listPrices(item, planId).first,
      0
    );
    // A group can make single items cheaper than the bundle. The bundle must
    // never cost more than buying its items one by one.
    const amount = Math.min(bundle.price, separately);
    lines.push(
      line({
        key: `bundle:${bundle.id}`,
        kind: 'bundle',
        name: bundle.name,
        amount,
        billing: 'once',
      })
    );
    saved += Math.max(0, listed - amount);
    for (const itemId of bundle.itemIds) bundledItemIds.add(itemId);
  }

  let shipsBound = false;
  let shipsOptional = false;
  for (const chosen of selection.items) {
    const item = catalog.items.find((entry) => entry.id === chosen.itemId);
    if (!item || plan?.includedItemIds.includes(item.id)) continue;

    // A bundle covers one of each item; further units are charged as usual.
    const bundledUnits =
      !chosen.optional && bundledItemIds.has(item.id) ? 1 : 0;
    const charged = chosen.quantity - bundledUnits;
    if (item.ships) {
      if (chosen.optional) shipsOptional = true;
      else shipsBound = true;
    }
    if (charged === 0) continue;

    const target = chosen.optional ? optionalLines : lines;
    const itemBilling = item.billing === 'plan' ? billing : item.billing;
    const months = billedMonths(itemBilling);
    const prices = agreedPrices(item, plan?.id ?? null, group);
    const listed = listPrices(item, plan?.id ?? null);
    const promotion = activePromotion(selection, catalog, item.id);
    const freeQuantity =
      promotion?.benefit.kind === 'free_units' ? promotion.benefit.quantity : 0;
    const delivered = charged + freeQuantity;
    const amount = priceFor(prices, charged) * months;
    const yearly = timesInFirstYear(itemBilling);

    target.push(
      line({
        key: `item:${item.id}`,
        kind: 'item',
        name: item.name,
        itemId: item.id,
        quantity: delivered,
        freeQuantity,
        unitPrice: prices.next,
        firstUnitPrice: prices.first === prices.next ? null : prices.first,
        amount,
        billing: itemBilling,
      })
    );
    if (!chosen.optional) {
      saved +=
        Math.max(0, priceFor(listed, charged) * months - amount) * yearly;
      saved += prices.next * freeQuantity * months * yearly;
    }

    if (promotion?.benefit.kind === 'percent') {
      const reduction = Math.round((amount * promotion.benefit.percent) / 100);
      target.push(
        line({
          key: `promotion:${promotion.id}`,
          kind: 'promotion',
          name: promotion.name,
          itemId: item.id,
          amount: -reduction,
          billing: itemBilling,
        })
      );
      if (!chosen.optional) saved += reduction * yearly;
    }

    for (const extra of item.extras) {
      const adjusted = extra.adjustable
        ? chosen.extraQuantities[extra.id]
        : undefined;
      const quantity =
        extra.per === 'order' ? 1 : Math.min(delivered, adjusted ?? delivered);
      if (quantity === 0) continue;

      const isGift =
        promotion?.benefit.kind === 'free_extra' &&
        promotion.benefit.extraId === extra.id;
      const price = extra.price * quantity * billedMonths(extra.billing);
      target.push(
        line({
          key: `extra:${item.id}:${extra.id}`,
          kind: 'extra',
          name: extra.name,
          itemId: item.id,
          quantity,
          freeQuantity: isGift ? quantity : 0,
          unitPrice: extra.price,
          amount: isGift ? 0 : price,
          billing: extra.billing,
        })
      );
      if (isGift && !chosen.optional)
        saved += price * timesInFirstYear(extra.billing);
    }
  }

  // One charge an order. It is optional only while nothing else ships.
  if (shipsBound || shipsOptional) {
    const target = shipsBound ? lines : optionalLines;
    target.push(
      line({
        key: 'shipping',
        kind: 'shipping',
        name: '',
        amount: catalog.shippingPrice,
        billing: 'once',
      })
    );
  }

  // Discounts come last and leave usage alone, since its amount is a guess.
  const fixed = lines.filter((entry) => entry.kind !== 'usage');
  const base = totalsOf(fixed);
  const reduce = (kind: LineKind, amount: number, period: BillingPeriod) => {
    if (amount === 0) return;
    lines.push(
      line({
        key: `${kind}:${period}`,
        kind,
        name: '',
        amount: -amount,
        billing: period,
      })
    );
    saved += amount * timesInFirstYear(period);
  };
  const { recurringDiscount, onceDiscount } = selection;
  if (recurringDiscount) {
    const fromYear = discountOn(base.year, recurringDiscount);
    const remainder: Discount =
      recurringDiscount.kind === 'percent'
        ? recurringDiscount
        : {
            kind: 'amount',
            amount: Math.round((recurringDiscount.amount - fromYear) / 12),
          };
    reduce('recurring_discount', fromYear, 'year');
    reduce('recurring_discount', discountOn(base.month, remainder), 'month');
  }
  if (onceDiscount)
    reduce('once_discount', discountOn(base.once, onceDiscount), 'once');

  return {
    billing,
    lines,
    total: totalsOf(lines),
    optionalLines,
    optionalTotal: totalsOf(optionalLines),
    saved,
  };
}

function holdsWholeBundle(
  selection: Selection,
  bundle: Bundle,
  plan: Plan | undefined
): boolean {
  return bundle.itemIds.every(
    (itemId) =>
      !plan?.includedItemIds.includes(itemId) &&
      selection.items.some(
        (chosen) => chosen.itemId === itemId && !chosen.optional
      )
  );
}

/** One promotion an item: the first chosen that is still offered. */
function activePromotion(
  selection: Selection,
  catalog: Catalog,
  itemId: string
): Promotion | undefined {
  return catalog.promotions.find(
    (entry) =>
      entry.active &&
      entry.itemId === itemId &&
      selection.promotionIds.includes(entry.id)
  );
}

/** What leaves the warehouse for a selection: its firm items that ship. */
export function shippedItems(
  selection: Selection,
  catalog: Catalog
): { itemId: string; name: string; quantity: number }[] {
  return selection.items.flatMap((chosen) => {
    const item = catalog.items.find((entry) => entry.id === chosen.itemId);
    if (!item?.ships || chosen.optional) return [];
    const benefit = activePromotion(selection, catalog, item.id)?.benefit;
    const free = benefit?.kind === 'free_units' ? benefit.quantity : 0;
    return {
      itemId: item.id,
      name: item.name,
      quantity: chosen.quantity + free,
    };
  });
}

/** The catalogue on `date` (YYYY-MM-DD), with each scheduled price that has begun. */
export function catalogOn(catalog: Catalog, date: string): Catalog {
  const begun = catalog.scheduledPrices
    .filter((change) => change.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (begun.length === 0) return catalog;

  const latest = (target: string, targetId: string) =>
    begun.findLast(
      (change) => change.target === target && change.targetId === targetId
    )?.price;
  return {
    ...catalog,
    plans: catalog.plans.map((plan) => ({
      ...plan,
      monthlyPrice: latest('plan_monthly', plan.id) ?? plan.monthlyPrice,
      yearlyPrice: latest('plan_yearly', plan.id) ?? plan.yearlyPrice,
    })),
    items: catalog.items.map((item) => ({
      ...item,
      price: latest('item', item.id) ?? item.price,
    })),
    scheduledPrices: catalog.scheduledPrices.filter(
      (change) => change.date > date
    ),
  };
}
