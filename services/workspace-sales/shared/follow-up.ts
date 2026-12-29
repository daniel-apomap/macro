import type { QuoteStatus } from './quote.ts';

const millisecondsPerDay = 86_400_000;

/** Whole days from `from` to `to`, both YYYY-MM-DD. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / millisecondsPerDay);

/** What the decision needs to know about a quote. */
type FollowedQuote = {
  status: QuoteStatus;
  validUntil: string;
  views: number;
  lastViewedAt: string | null;
};

export const isOpenQuote = (
  quote: Pick<FollowedQuote, 'status' | 'validUntil'>,
  today: string
): boolean => quote.status === 'sent' && quote.validUntil >= today;

/** A quote ends soon enough to call. */
const lastDays = 3;
/** A customer who opened it this recently has it on their mind. */
const freshVisitDays = 2;

/** Why someone should follow up today; undefined when it can wait. */
export function followUpReason(
  quote: FollowedQuote,
  today: string
): 'ending' | 'interested' | undefined {
  if (!isOpenQuote(quote, today)) return undefined;
  if (daysBetween(today, quote.validUntil) <= lastDays) return 'ending';
  const { lastViewedAt, views } = quote;
  if (views < 2 || lastViewedAt === null) return undefined;
  return daysBetween(lastViewedAt.slice(0, 10), today) <= freshVisitDays
    ? 'interested'
    : undefined;
}
