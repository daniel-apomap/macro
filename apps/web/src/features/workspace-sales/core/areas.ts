/** The areas of the two workspaces, in the order their sidebars list them. */
export const salesTabs = ['quotes', 'forecast', 'catalog'] as const;
export type SalesTab = (typeof salesTabs)[number];

export const stockTabs = ['orders', 'products', 'devices', 'supply'] as const;
export type StockTab = (typeof stockTabs)[number];
