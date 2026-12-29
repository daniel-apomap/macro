// https://docs.mollie.com/reference/list-all-subscriptions and /list-payments.
// Mollie only knows amounts with tax, so the usual rate is taken off.
import { z } from 'zod';
import { type Contract, monthAfter } from '../shared/forecast.ts';
import {
  type BillingProvider,
  getJson,
  paidByMonth,
  readPages,
  withoutTax,
} from './provider.ts';

const api = 'https://api.mollie.com/v2';

const amountSchema = z.object({ value: z.string(), currency: z.string() });
const linksSchema = z.object({
  next: z.object({ href: z.string() }).nullish(),
});
const subscriptionSchema = z.object({
  customerId: z.string(),
  status: z.string(),
  amount: amountSchema,
  interval: z.string(),
  startDate: z.iso.date(),
  /** Payments still to come when the number is limited. */
  timesRemaining: z.number().nullish(),
  nextPaymentDate: z.iso.date().nullish(),
});
const paymentSchema = z.object({
  status: z.string(),
  amount: amountSchema,
  amountRefunded: amountSchema.nullish(),
  createdAt: z.string(),
  paidAt: z.string().nullish(),
});
const customerSchema = z.object({
  id: z.string(),
  email: z.string().nullish(),
});

const cents = (amount: { value: string }) =>
  Math.round(Number(amount.value) * 100);

/** "1 month", "12 months", "2 weeks" or "30 days", as a share of a month. */
function monthsOf(interval: string): number {
  const [count = 1, unit = ''] = interval.split(' ');
  const length = unit.startsWith('month')
    ? 1
    : unit.startsWith('week')
      ? 84 / 365.25
      : 12 / 365.25;
  return Number(count) * length;
}

/** The day after the last payment of a limited subscription has run out. */
function endOf(
  subscription: z.infer<typeof subscriptionSchema>
): string | null {
  const { timesRemaining, nextPaymentDate, interval } = subscription;
  if (timesRemaining == null || !nextPaymentDate) return null;
  const end = new Date(`${nextPaymentDate}T00:00:00Z`);
  end.setUTCDate(
    end.getUTCDate() +
      Math.round((timesRemaining * monthsOf(interval) * 365.25) / 12)
  );
  return end.toISOString().slice(0, 10);
}

export const mollie: BillingProvider = {
  async read({ key, today, taxPercent, send }) {
    const list = <T>(
      name: string,
      schema: z.ZodType<T>,
      isDone: (entries: T[]) => boolean = () => false
    ) => {
      const page = z.object({
        _embedded: z.record(z.string(), z.array(schema)),
        _links: linksSchema,
      });
      return readPages(`${api}/${name}?limit=250`, async (url) => {
        const answer = page.parse(await getJson(send, url, key));
        const entries = answer._embedded[name] ?? [];
        const next = answer._links.next?.href;
        // The key only ever goes to Mollie, whatever a page says.
        const isSafe = next?.startsWith(`${api}/`) && !isDone(entries);
        return { entries, next: isSafe ? next : undefined };
      });
    };

    const months = Array.from({ length: 12 }, (_, index) =>
      monthAfter(today, index - 12)
    );
    const [subscriptions, customers, payments] = await Promise.all([
      list('subscriptions', subscriptionSchema),
      list('customers', customerSchema),
      // Newest first, so older pages than the first month are not needed.
      list('payments', paymentSchema, (entries) =>
        entries.some((payment) => payment.createdAt < `${months[0]}-01`)
      ),
    ]);
    const emails = new Map(customers.map(({ id, email }) => [id, email ?? '']));

    return {
      contracts: subscriptions
        .filter(({ status }) => status === 'active' || status === 'pending')
        .map(
          (subscription): Contract => ({
            monthly: withoutTax(
              cents(subscription.amount) / monthsOf(subscription.interval),
              taxPercent
            ),
            startsOn: subscription.startDate,
            endsOn: endOf(subscription),
            email: emails.get(subscription.customerId) ?? '',
          })
        ),
      paid: paidByMonth(
        payments
          .filter((payment) => payment.status === 'paid')
          .map((payment) => ({
            paidOn: (payment.paidAt ?? payment.createdAt).slice(0, 10),
            amount: withoutTax(
              cents(payment.amount) -
                (payment.amountRefunded ? cents(payment.amountRefunded) : 0),
              taxPercent
            ),
          })),
        months
      ),
    };
  },
};
