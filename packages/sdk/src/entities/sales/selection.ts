import type {
  SalesCatalog,
  SalesSelection,
} from '../../../generated/sales/types.gen';
import { MacroError } from '../../utils';

/** One line of a quote, named as the catalogue names it. */
export interface QuoteItem {
  /** The item's name in {@link SalesNamespace.catalog}. */
  item: string;
  /** How many; one unless given. */
  quantity?: number;
  /** Offered at its own price, outside the total. The customer may add it. */
  optional?: boolean;
}

/** What a quote sells, by the names the catalogue uses. */
export interface QuoteContent {
  /** The plan's name; leave it out for a customer who only buys items. */
  plan?: string;
  /** How the plan is paid; yearly unless given. */
  billing?: 'month' | 'year';
  /** The customer's sites, for a plan charged per site. */
  sites?: number;
  items?: QuoteItem[];
  /** The purchasing group whose prices apply, by name. */
  group?: string;
  /** Promotions that apply, by name. */
  promotions?: string[];
}

const plain = (text: string): string => text.trim().toLocaleLowerCase();

/**
 * Finds the entry someone means: the exact name, or the only active one that
 * contains it. Throws with the names there are, so a program can correct itself.
 */
function findEntry<T extends { id: string; name: string; active: boolean }>(
  kind: string,
  entries: T[],
  wanted: string,
): T {
  const offered = entries.filter((entry) => entry.active);
  const text = plain(wanted);
  const exact = offered.find(
    (entry) => plain(entry.name) === text || entry.id === text,
  );
  if (exact) return exact;

  const similar = offered.filter((entry) => plain(entry.name).includes(text));
  const [only] = similar;
  if (only && similar.length === 1) return only;

  const names = (similar.length > 0 ? similar : offered)
    .map((entry) => entry.name)
    .join(', ');
  throw new MacroError(
    `The sales catalogue has ${similar.length > 0 ? 'several matches' : `no ${kind}`} for "${wanted}". It offers: ${names || 'nothing yet'}.`,
  );
}

/** The selection the service prices and stores, with ids in place of names. */
export function selectionFrom(
  content: QuoteContent,
  catalog: SalesCatalog,
): SalesSelection {
  const chosen = new Map<string, SalesSelection['items'][number]>();
  for (const { item, quantity = 1, optional = false } of content.items ?? []) {
    const { id } = findEntry('item', catalog.items, item);
    // The same item twice means more of it.
    const units = (chosen.get(id)?.quantity ?? 0) + quantity;
    chosen.set(id, {
      itemId: id,
      quantity: units,
      optional,
      extraQuantities: {},
    });
  }

  return {
    planId: content.plan
      ? findEntry('plan', catalog.plans, content.plan).id
      : null,
    billing: content.billing ?? 'year',
    sites: content.sites ?? 1,
    usage: 0,
    items: [...chosen.values()],
    groupId: content.group
      ? findEntry('group', catalog.groups, content.group).id
      : null,
    promotionIds: (content.promotions ?? []).map(
      (name) => findEntry('promotion', catalog.promotions, name).id,
    ),
    useBundles: true,
    recurringDiscount: null,
    onceDiscount: null,
  };
}
