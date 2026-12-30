import { z } from 'zod';

/** The areas of sales and stock, in the order their sidebars list them. */
export const salesTabs = ['quotes', 'forecast', 'catalog'] as const;
export type SalesTab = (typeof salesTabs)[number];

export const stockTabs = ['orders', 'products', 'devices', 'supply'] as const;
export type StockTab = (typeof stockTabs)[number];

/** What Customers shows of sales: one of its areas, or a quote in it. */
export type SalesPlace = { tab: SalesTab; quoteId?: string };

const crmTabPrefix = 'sales:';

/** The Customers tab that shows a sales place. */
export const crmTabOfSales = ({ tab, quoteId }: SalesPlace): string =>
  crmTabPrefix + (quoteId ?? tab);

/** The sales place a Customers tab shows, if any. */
export function salesPlaceOfCrmTab(
  crmTab: string | undefined
): SalesPlace | undefined {
  if (!crmTab?.startsWith(crmTabPrefix)) return undefined;
  const name = crmTab.slice(crmTabPrefix.length);
  const tab = salesTabs.find((known) => known === name);
  if (tab) return { tab };
  const quoteId = z.uuid().safeParse(name);
  return { tab: 'quotes', quoteId: quoteId.data };
}
