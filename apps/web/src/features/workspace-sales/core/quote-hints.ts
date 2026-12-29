import type { Catalog, Selection } from './pricing';
import { priceSelection } from './pricing';

/** Something worth telling the person who writes the quote. */
export type QuoteHint = {
  id: string;
  kind: 'yearly' | 'bundle' | 'requires' | 'group';
  /** Cents saved in the first year. */
  saves?: number;
  /** The entry the hint is about, and what it needs or offers. */
  name?: string;
  otherName?: string;
  /** The selection with the hint applied. */
  apply: Selection;
};

/** What the catalogue says could be better about this selection. */
export function quoteHints(
  selection: Selection,
  catalog: Catalog
): QuoteHint[] {
  const hints: QuoteHint[] = [];
  const total = (next: Selection) =>
    priceSelection(next, catalog).total.firstYear;
  const now = total(selection);
  const plan = catalog.plans.find((entry) => entry.id === selection.planId);
  const chosen = new Map(selection.items.map((item) => [item.itemId, item]));

  if (
    plan?.monthlyPrice != null &&
    plan.yearlyPrice !== null &&
    selection.billing === 'month'
  ) {
    const apply: Selection = { ...selection, billing: 'year' };
    const saves = now - total(apply);
    if (saves > 0) hints.push({ id: 'yearly', kind: 'yearly', saves, apply });
  }

  if (!selection.useBundles) {
    const apply = { ...selection, useBundles: true };
    const saves = now - total(apply);
    if (saves > 0) hints.push({ id: 'bundle', kind: 'bundle', saves, apply });
  }

  for (const { itemId, quantity, optional } of selection.items) {
    const item = catalog.items.find((entry) => entry.id === itemId);
    for (const requiredId of item?.requiredItemIds ?? []) {
      const required = catalog.items.find((entry) => entry.id === requiredId);
      if (!item || !required?.active || chosen.has(requiredId)) continue;
      if (plan?.includedItemIds.includes(requiredId)) continue;
      hints.push({
        id: `requires:${itemId}:${requiredId}`,
        kind: 'requires',
        name: item.name,
        otherName: required.name,
        apply: {
          ...selection,
          items: [
            ...selection.items,
            {
              itemId: requiredId,
              quantity: Math.min(quantity, required.maxQuantity ?? quantity),
              optional,
              extraQuantities: {},
            },
          ],
        },
      });
    }
  }
  return hints;
}
