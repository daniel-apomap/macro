import {
  type Catalog,
  type Group,
  type Item,
  type Plan,
  type Price,
  type Promotion,
  priceSelection,
  type ScheduledPrice,
  type Selection,
} from './pricing';

/** The catalogue's lists of entries people edit one at a time. */
export type EntryKind = 'plans' | 'items' | 'groups' | 'promotions' | 'bundles';
export type Entry<K extends EntryKind = EntryKind> = Catalog[K][number];

const longestSlug = 40;

/** An id for a new entry, readable in the data and free in its list. */
export function newEntryId(name: string, taken: { id: string }[]): string {
  const slug =
    name
      .toLowerCase()
      .replaceAll('ß', 'ss')
      .normalize('NFKD')
      .replace(/\p{Diacritic}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, longestSlug)
      .replace(/^-+|-+$/g, '') || 'entry';

  const ids = new Set(taken.map((entry) => entry.id));
  if (!ids.has(slug)) return slug;
  let suffix = 2;
  while (ids.has(`${slug}-${suffix}`)) suffix += 1;
  return `${slug}-${suffix}`;
}

/** Replaces the entry with the same id, or adds it at the end. */
export function withEntry<K extends EntryKind>(
  catalog: Catalog,
  kind: K,
  entry: Entry<K>
): Catalog {
  const entries: Entry[] = catalog[kind];
  const isKnown = entries.some((existing) => existing.id === entry.id);
  const next = isKnown
    ? entries.map((existing) => (existing.id === entry.id ? entry : existing))
    : [...entries, entry];
  return { ...catalog, [kind]: next };
}

/** Changes some fields of the entry with this id, as it is in `catalog`. */
export function withEntryFields<K extends EntryKind>(
  catalog: Catalog,
  kind: K,
  id: string,
  fields: Partial<Entry<K>>
): Catalog {
  const entries: Entry[] = catalog[kind];
  return {
    ...catalog,
    [kind]: entries.map((entry) =>
      entry.id === id ? { ...entry, ...fields } : entry
    ),
  };
}

/** Removes an entry and the prices scheduled for it. */
export function withoutEntry(
  catalog: Catalog,
  kind: EntryKind,
  id: string
): Catalog {
  const entries: Entry[] = catalog[kind];
  return {
    ...catalog,
    [kind]: entries.filter((entry) => entry.id !== id),
    scheduledPrices: catalog.scheduledPrices.filter(
      (change) => change.targetId !== id || scheduledKind(change) !== kind
    ),
  };
}

const scheduledKind = (change: ScheduledPrice) =>
  change.target === 'item' ? 'items' : 'plans';

/** The names of the entries that would break if this one were removed. */
export function entriesUsing(
  catalog: Catalog,
  kind: EntryKind,
  id: string
): string[] {
  const users: { name: string }[] = [];
  if (kind === 'plans') {
    users.push(
      ...catalog.items.filter((item) => id in item.planPrices),
      ...catalog.groups.filter((group) => id in group.planPrices)
    );
  }
  if (kind === 'items') {
    users.push(
      ...catalog.plans.filter((plan) => plan.includedItemIds.includes(id)),
      ...catalog.items.filter((item) => item.requiredItemIds.includes(id)),
      ...catalog.groups.filter(
        (group) => id in group.itemPrices || group.freeItemIds.includes(id)
      ),
      ...catalog.promotions.filter((promotion) => promotion.itemId === id),
      ...catalog.bundles.filter((bundle) => bundle.itemIds.includes(id))
    );
  }
  return users.map((user) => user.name);
}

type PriceChange = Pick<ScheduledPrice, 'target' | 'targetId' | 'price'>;

function withScheduled(
  catalog: Catalog,
  changes: PriceChange[],
  date: string,
  createId: () => string
): Catalog {
  const isReplaced = (existing: ScheduledPrice) =>
    existing.date === date &&
    changes.some(
      (change) =>
        change.target === existing.target &&
        change.targetId === existing.targetId
    );
  return {
    ...catalog,
    scheduledPrices: [
      ...catalog.scheduledPrices.filter((existing) => !isReplaced(existing)),
      ...changes.map((change) => ({ ...change, id: createId(), date })),
    ],
  };
}

/**
 * Saves an edited plan now but starts its new prices on `date`. A price that
 * is added or dropped has no old amount to keep, so it changes at once.
 */
export function withPlanFrom(
  catalog: Catalog,
  plan: Plan,
  date: string,
  createId: () => string
): Catalog {
  const current = catalog.plans.find((entry) => entry.id === plan.id);
  const later = { ...plan };
  const changes: PriceChange[] = [];
  const postpone = (
    field: 'monthlyPrice' | 'yearlyPrice',
    target: 'plan_monthly' | 'plan_yearly'
  ) => {
    const before = current?.[field] ?? null;
    const price = plan[field];
    if (before === null || price === null || before === price) return;
    later[field] = before;
    changes.push({ target, targetId: plan.id, price });
  };
  postpone('monthlyPrice', 'plan_monthly');
  postpone('yearlyPrice', 'plan_yearly');
  return withScheduled(
    withEntry(catalog, 'plans', later),
    changes,
    date,
    createId
  );
}

/** Saves an edited item now but starts its new price on `date`. */
export function withItemFrom(
  catalog: Catalog,
  item: Item,
  date: string,
  createId: () => string
): Catalog {
  const before = catalog.items.find((entry) => entry.id === item.id)?.price;
  if (before === undefined || before === item.price)
    return withEntry(catalog, 'items', item);
  return withScheduled(
    withEntry(catalog, 'items', { ...item, price: before }),
    [{ target: 'item', targetId: item.id, price: item.price }],
    date,
    createId
  );
}

/** What an example costs in its first year, and what it is compared with. */
export type Example = { firstYear: number; comparedWith: number | null };

const exampleUsage = 1000;

const nothingChosen: Selection = {
  planId: null,
  billing: 'year',
  sites: 1,
  usage: 0,
  items: [],
  groupId: null,
  promotionIds: [],
  useBundles: true,
  recurringDiscount: null,
  onceDiscount: null,
};

const choose = (itemId: string, quantity = 1) => ({
  itemId,
  quantity,
  optional: false,
  extraQuantities: {},
});

const firstYear = (selection: Selection, catalog: Catalog): number =>
  priceSelection(selection, catalog).total.firstYear;

/** The plan for a year, next to what it costs in the saved catalogue. */
export function planExample(catalog: Catalog, plan: Plan): Example {
  const selection: Selection = {
    ...nothingChosen,
    planId: plan.id,
    usage: plan.usage ? exampleUsage : 0,
  };
  const isSaved = catalog.plans.some((entry) => entry.id === plan.id);
  return {
    firstYear: firstYear(selection, withEntry(catalog, 'plans', plan)),
    comparedWith: isSaved ? firstYear(selection, catalog) : null,
  };
}

/** One of the item with everything it brings, next to the saved catalogue. */
export function itemExample(catalog: Catalog, item: Item): Example {
  const selection = { ...nothingChosen, items: [choose(item.id)] };
  const isSaved = catalog.items.some((entry) => entry.id === item.id);
  return {
    firstYear: firstYear(selection, withEntry(catalog, 'items', item)),
    comparedWith: isSaved ? firstYear(selection, catalog) : null,
  };
}

/** The group's first plan for a year, next to the list price. */
export function groupExample(
  catalog: Catalog,
  group: Group
): Example | undefined {
  const planId = catalog.plans.find((plan) => plan.id in group.planPrices)?.id;
  if (planId === undefined) return undefined;
  const next = withEntry(catalog, 'groups', { ...group, active: true });
  return {
    firstYear: firstYear({ ...nothingChosen, planId, groupId: group.id }, next),
    comparedWith: firstYear({ ...nothingChosen, planId }, next),
  };
}

/** The promotion, next to buying the same number of units without it. */
export function promotionExample(
  catalog: Catalog,
  promotion: Promotion
): Example {
  const next = withEntry(catalog, 'promotions', { ...promotion, active: true });
  const delivered = 1 + freeUnits(promotion);
  return {
    firstYear: firstYear(
      {
        ...nothingChosen,
        items: [choose(promotion.itemId)],
        promotionIds: [promotion.id],
      },
      next
    ),
    comparedWith: firstYear(
      { ...nothingChosen, items: [choose(promotion.itemId, delivered)] },
      next
    ),
  };
}

export function freeUnits(promotion: Promotion): number {
  return promotion.benefit.kind === 'free_units'
    ? promotion.benefit.quantity
    : 0;
}

/** The bundled items one by one, which the bundle price should beat. */
export function separatePrice(
  catalog: Catalog,
  itemIds: string[]
): Price['total'] {
  return priceSelection(
    {
      ...nothingChosen,
      useBundles: false,
      items: itemIds.map((id) => choose(id)),
    },
    catalog
  ).total;
}
