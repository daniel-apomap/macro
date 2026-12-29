import { createSearchParamsCodec } from '@app/lib/split-router';
import { z } from 'zod';
import { salesTabs, stockTabs } from './core/areas';

/** The area someone looks at, kept in the address. */
export const salesTabSearch = {
  namespace: 'sales',
  schema: z.object({ tab: z.enum(salesTabs) }),
  defaults: { tab: 'quotes' as const },
};
export const salesTabSearchCodec = createSearchParamsCodec(salesTabSearch);

export const stockTabSearch = {
  namespace: 'stock',
  schema: z.object({ tab: z.enum(stockTabs) }),
  defaults: { tab: 'orders' as const },
};
export const stockTabSearchCodec = createSearchParamsCodec(stockTabSearch);
