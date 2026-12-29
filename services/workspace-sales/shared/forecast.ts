// The revenue forecast. The browser calculates it, so an assumption someone
// changes shows at once. Amounts are net cents.
import { z } from 'zod';
import { daysBetween } from './follow-up.ts';

const cents = z.number();
const day = z.iso.date();

/** A running contract, spread over the months it covers. */
const contractSchema = z.object({
  /** Net per month. */
  monthly: cents,
  startsOn: day,
  /** The first day without it; null while nobody has cancelled. */
  endsOn: day.nullable(),
  email: z.string(),
});
export type Contract = z.infer<typeof contractSchema>;

export const billingSnapshotSchema = z.object({
  contracts: z.array(contractSchema),
  /** Net paid in each of the last twelve full months, oldest first. */
  paid: z.array(cents).length(12),
});
export type BillingSnapshot = z.infer<typeof billingSnapshotSchema>;

const dealSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  company: z.string(),
  /** Net per month from recurring items. */
  monthly: cents,
  once: cents,
  /** The day it was sent or signed. */
  since: day,
});
export type ForecastDeal = z.infer<typeof dealSchema>;

export const forecastInputSchema = z.object({
  today: day,
  /** Null until a payment service is connected and was read. */
  billing: billingSnapshotSchema.nullable(),
  provider: z.enum(['stripe', 'mollie']).nullable(),
  fetchedAt: z.iso.datetime().nullable(),
  /** Signed, and not among the running contracts yet. */
  won: z.array(dealSchema),
  open: z.array(dealSchema),
  /** Quotes decided so far, by the age at which they were. */
  history: z.array(z.object({ days: z.number(), isWon: z.boolean() })),
});
export type ForecastInput = z.infer<typeof forecastInputSchema>;

/** What someone knows better than the average. */
export type Assumption = 'likely' | 'certain' | 'lost';

const forecastMonthSchema = z.object({
  /** YYYY-MM */
  month: z.string(),
  running: cents,
  won: cents,
  /** Weighted by how likely each quote is signed. */
  open: cents,
});
export type ForecastMonth = z.infer<typeof forecastMonthSchema>;

export const forecastSchema = z.object({
  months: z.array(forecastMonthSchema),
  /** Under contract or signed. */
  safe: cents,
  expected: cents,
  /** When every open quote is signed. */
  best: cents,
  /** Paid over the last twelve full months; null without a payment service. */
  lastYear: cents.nullable(),
});
export type Forecast = z.infer<typeof forecastSchema>;

const monthCount = 12;

/** The month `offset` after the one `date` is in. */
export function monthAfter(date: string, offset: number): string {
  const [year = 0, month = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1))
    .toISOString()
    .slice(0, 7);
}

/** Enough decisions to say something about the next one. */
const enoughDecisions = 10;
/** How likely a quote of an age is signed, until there is a history. */
const usualChances = [
  { upTo: 14, chance: 0.45 },
  { upTo: 30, chance: 0.3 },
  { upTo: 60, chance: 0.15 },
  { upTo: Number.POSITIVE_INFINITY, chance: 0.05 },
];

/**
 * How likely a quote that is still open after `age` days gets signed: the
 * share that was, among those that were also still open at that age.
 */
export function chanceAt(
  age: number,
  history: ForecastInput['history']
): { chance: number; isFromHistory: boolean } {
  const stillOpen = history.filter((quote) => quote.days >= age);
  if (stillOpen.length < enoughDecisions) {
    const usual = usualChances.find((entry) => age <= entry.upTo);
    return { chance: usual?.chance ?? 0, isFromHistory: false };
  }
  const won = stillOpen.filter((quote) => quote.isWon).length;
  return { chance: won / stillOpen.length, isFromHistory: true };
}

export function forecast(
  input: ForecastInput,
  assumptions: Record<string, Assumption | undefined>
): Forecast {
  const months = Array.from({ length: monthCount }, (_, index) =>
    monthAfter(input.today, index + 1)
  );
  /** What a deal brings in month `index` when it starts in `start`. */
  const share = (deal: ForecastDeal, index: number, start: number) =>
    (index >= start ? deal.monthly : 0) + (index === start ? deal.once : 0);

  let best = 0;
  const result = months.map((month, index): ForecastMonth => {
    const first = `${month}-01`;
    const running = (input.billing?.contracts ?? [])
      .filter(
        (contract) =>
          contract.startsOn.slice(0, 7) <= month &&
          (contract.endsOn === null || contract.endsOn > first)
      )
      .reduce((sum, contract) => sum + contract.monthly, 0);
    const won = input.won.reduce((sum, deal) => sum + share(deal, index, 0), 0);
    let open = 0;
    for (const deal of input.open) {
      const assumption = assumptions[deal.id] ?? 'likely';
      if (assumption === 'lost') continue;
      const age = daysBetween(deal.since, input.today);
      // An undecided customer starts a month later than one who has signed.
      const amount = share(deal, index, 1);
      best += amount;
      open +=
        amount *
        (assumption === 'certain' ? 1 : chanceAt(age, input.history).chance);
    }
    best += running + won;
    return {
      month,
      running: Math.round(running),
      won: Math.round(won),
      open: Math.round(open),
    };
  });

  const sum = (part: (month: ForecastMonth) => number) =>
    result.reduce((total, month) => total + part(month), 0);
  return {
    months: result,
    safe: sum((month) => month.running + month.won),
    expected: sum((month) => month.running + month.won + month.open),
    best: Math.round(best),
    lastYear:
      input.billing?.paid.reduce((total, amount) => total + amount, 0) ?? null,
  };
}
