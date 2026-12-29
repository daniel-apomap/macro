// https://docs.stripe.com/api/subscriptions/list and /api/invoices/list. A
// restricted key with read access to both, customers and prices is enough.
import { z } from 'zod';
import { type Contract, monthAfter } from '../shared/forecast.ts';
import {
  type BillingProvider,
  getJson,
  paidByMonth,
  readPages,
  withoutTax,
} from './provider.ts';

const api = 'https://api.stripe.com/v1';

const priceSchema = z.object({
  unit_amount_decimal: z.string().nullish(),
  tax_behavior: z.string().nullish(),
  recurring: z
    .object({
      interval: z.enum(['day', 'week', 'month', 'year']),
      interval_count: z.number(),
      usage_type: z.string(),
    })
    .nullish(),
});
const couponSchema = z.object({
  percent_off: z.number().nullish(),
  amount_off: z.number().nullish(),
});
const discountSchema = z.union([
  z.string(),
  z.object({
    coupon: couponSchema.nullish(),
    source: z
      .object({ coupon: z.union([z.string(), couponSchema]).nullish() })
      .nullish(),
  }),
]);
const subscriptionSchema = z.object({
  id: z.string(),
  status: z.string(),
  start_date: z.number(),
  trial_end: z.number().nullish(),
  cancel_at: z.number().nullish(),
  customer: z.union([z.string(), z.object({ email: z.string().nullish() })]),
  discounts: z.array(discountSchema).nullish(),
  items: z.object({
    data: z.array(
      z.object({ quantity: z.number().nullish(), price: priceSchema })
    ),
  }),
});
const invoiceSchema = z.object({
  id: z.string(),
  total: z.number(),
  total_excluding_tax: z.number().nullish(),
  created: z.number(),
  status_transitions: z.object({ paid_at: z.number().nullish() }).nullish(),
});
const listOf = <T extends z.ZodType>(entry: T) =>
  z.object({ data: z.array(entry), has_more: z.boolean() });

const dayOf = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(0, 10);

/** How many of these intervals fit into a month. */
const perMonth = {
  day: 365.25 / 12,
  week: 365.25 / 12 / 7,
  month: 1,
  year: 1 / 12,
};

/** Contracts that bring money. The others ended, never began or are on hold. */
const runningStatuses = new Set(['active', 'trialing', 'past_due', 'unpaid']);

function monthlyAmount(
  subscription: z.infer<typeof subscriptionSchema>,
  taxPercent: number
): number {
  let amount = 0;
  for (const { quantity, price } of subscription.items.data) {
    const { recurring } = price;
    // What usage will cost is unknown, so it is left out.
    if (!recurring || recurring.usage_type === 'metered') continue;
    const unit = Number(price.unit_amount_decimal ?? 0);
    const each =
      price.tax_behavior === 'inclusive' ? withoutTax(unit, taxPercent) : unit;
    amount +=
      (each * (quantity ?? 1) * perMonth[recurring.interval]) /
      recurring.interval_count;
  }
  for (const discount of subscription.discounts ?? []) {
    if (typeof discount === 'string') continue;
    // The coupon moved below `source` in newer versions of the API.
    const inner = discount.source?.coupon;
    const coupon =
      discount.coupon ?? (typeof inner === 'object' ? inner : undefined);
    if (coupon?.percent_off) amount *= 1 - coupon.percent_off / 100;
    if (coupon?.amount_off) amount -= coupon.amount_off;
  }
  return Math.max(0, Math.round(amount));
}

export const stripe: BillingProvider = {
  async read({ key, today, taxPercent, send }) {
    const list = async <T extends { id: string }>(
      path: string,
      query: URLSearchParams,
      schema: z.ZodType<{ data: T[]; has_more: boolean }>
    ) => {
      query.set('limit', '100');
      return readPages(`${api}/${path}?${query}`, async (url) => {
        const page = schema.parse(await getJson(send, url, key));
        const last = page.data.at(-1);
        if (!page.has_more || !last)
          return { entries: page.data, next: undefined };
        const next = new URL(url);
        next.searchParams.set('starting_after', last.id);
        return { entries: page.data, next: next.href };
      });
    };

    const subscriptions = await list(
      'subscriptions',
      new URLSearchParams([
        ['expand[]', 'data.customer'],
        ['expand[]', 'data.discounts'],
      ]),
      listOf(subscriptionSchema)
    );
    const months = Array.from({ length: 12 }, (_, index) =>
      monthAfter(today, index - 12)
    );
    const since = Date.parse(`${months[0]}-01T00:00:00Z`) / 1000;
    const invoices = await list(
      'invoices',
      new URLSearchParams({ status: 'paid', 'created[gte]': String(since) }),
      listOf(invoiceSchema)
    );

    return {
      contracts: subscriptions
        .filter(({ status }) => runningStatuses.has(status))
        .map(
          (subscription): Contract => ({
            monthly: monthlyAmount(subscription, taxPercent),
            // A trial brings nothing until it ends.
            startsOn: dayOf(subscription.trial_end ?? subscription.start_date),
            endsOn: subscription.cancel_at
              ? dayOf(subscription.cancel_at)
              : null,
            email:
              typeof subscription.customer === 'object'
                ? (subscription.customer.email ?? '')
                : '',
          })
        ),
      paid: paidByMonth(
        invoices.map((invoice) => ({
          paidOn: dayOf(invoice.status_transitions?.paid_at ?? invoice.created),
          amount: invoice.total_excluding_tax ?? invoice.total,
        })),
        months
      ),
    };
  },
};
