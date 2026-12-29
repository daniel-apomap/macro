import { type TranslationKey, t } from '@app/lib/i18n';
import { separatePrice } from './catalog-edit';
import { formatCents, formatDay, formatNames } from './format';
import type {
  Bundle,
  Catalog,
  Group,
  Item,
  Plan,
  Promotion,
  ScheduledPrice,
} from './pricing';

const itemPriceCaptions = {
  once: 'workspaceSales.perUnitOnce',
  month: 'workspaceSales.perUnitMonth',
  year: 'workspaceSales.perUnitYear',
  plan: 'workspaceSales.perUnitPlan',
} as const satisfies Record<Item['billing'], TranslationKey>;

const nameOf = (entries: { id: string; name: string }[], id: string) =>
  entries.find((entry) => entry.id === id)?.name ?? id;

export function planDetails(plan: Plan): string {
  const usage = plan.usage
    ? `${plan.usage.name}: ${t('workspaceSales.usagePerUnit', { price: formatCents(plan.usage.price) })}`
    : '';
  return [plan.description, usage].filter(Boolean).join(' · ');
}

export function itemDetails(item: Item): string {
  if (item.extras.length === 0) return '';
  return t('workspaceSales.comesWith', {
    names: formatNames(item.extras.map((extra) => extra.name)),
  });
}

/** What an item's price is for, such as "per device, once". */
export const itemPriceCaption = (item: Item): string =>
  t(itemPriceCaptions[item.billing], { unit: item.unit });

export function groupDetails(group: Group, catalog: Catalog): string {
  const parts = Object.entries(group.planPrices).map(
    ([id, price]) => `${nameOf(catalog.plans, id)} ${formatCents(price)}`
  );
  const free = group.freeItemIds.map((id) => nameOf(catalog.items, id));
  if (free.length > 0)
    parts.push(t('workspaceSales.freeFor', { names: formatNames(free) }));
  return parts.join(' · ');
}

export function promotionDetails(
  promotion: Promotion,
  catalog: Catalog
): string {
  const { benefit, itemId } = promotion;
  const item = nameOf(catalog.items, itemId);
  if (benefit.kind === 'percent')
    return t('workspaceSales.promotionPercent', {
      percent: benefit.percent,
      item,
    });
  if (benefit.kind === 'free_units')
    return t('workspaceSales.promotionFreeUnits', {
      count: benefit.quantity,
      item,
    });
  const extras = catalog.items.find((entry) => entry.id === itemId)?.extras;
  return t('workspaceSales.promotionFreeExtra', {
    extra: nameOf(extras ?? [], benefit.extraId),
    item,
  });
}

export const bundleDetails = (bundle: Bundle, catalog: Catalog): string =>
  formatNames(bundle.itemIds.map((id) => nameOf(catalog.items, id)));

export const bundlePriceCaption = (bundle: Bundle, catalog: Catalog): string =>
  t('workspaceSales.exampleOtherwise', {
    price: formatCents(separatePrice(catalog, bundle.itemIds).once),
  });

export function scheduledName(
  change: ScheduledPrice,
  catalog: Catalog
): string {
  const entries = change.target === 'item' ? catalog.items : catalog.plans;
  return nameOf(entries, change.targetId);
}

export const scheduledDetails = (change: ScheduledPrice): string =>
  t('workspaceSales.scheduledFrom', {
    date: formatDay(change.date),
    price: formatCents(change.price),
  });
