import { isOpenQuote, type QuoteSummary } from './quote';

export type QuoteStage =
  | 'draft'
  | 'unopened'
  | 'opened'
  | 'expired'
  | 'accepted'
  | 'declined';

export function quoteStage(quote: QuoteSummary, today: string): QuoteStage {
  if (quote.status !== 'sent') return quote.status;
  if (quote.validUntil < today) return 'expired';
  return quote.views > 0 ? 'opened' : 'unopened';
}

export type QuoteGroup = {
  kind: 'followUp' | 'draft' | 'open' | 'accepted' | 'closed';
  quotes: QuoteSummary[];
};

/** The list in the order people work through it, without empty groups. */
export function groupQuotes(
  quotes: QuoteSummary[],
  today: string
): QuoteGroup[] {
  const kindOf = (quote: QuoteSummary): QuoteGroup['kind'] => {
    if (quote.followUp) return 'followUp';
    if (quote.status === 'draft' || quote.status === 'accepted')
      return quote.status;
    return isOpenQuote(quote, today) ? 'open' : 'closed';
  };
  const kinds: QuoteGroup['kind'][] = [
    'followUp',
    'draft',
    'open',
    'accepted',
    'closed',
  ];
  return kinds
    .map((kind) => ({
      kind,
      quotes: quotes.filter((quote) => kindOf(quote) === kind),
    }))
    .filter((group) => group.quotes.length > 0);
}

export function matchesQuote(quote: QuoteSummary, search: string): boolean {
  const { company, contact, city } = quote.recipient;
  const text = [quote.number, company, contact, city, ...quote.names]
    .join(' ')
    .toLocaleLowerCase();
  return search
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** How open quotes stand and how often a decision was a yes. */
export function quoteFigures(quotes: QuoteSummary[], today: string) {
  const open = quotes.filter((quote) => isOpenQuote(quote, today));
  const won = quotes.filter((quote) => quote.status === 'accepted').length;
  const lost = quotes.filter(
    (quote) =>
      quote.status === 'declined' || quoteStage(quote, today) === 'expired'
  ).length;
  return {
    open: open.length,
    openAmount: open.reduce((sum, quote) => sum + quote.total.firstYear, 0),
    acceptedPercent:
      won + lost > 0 ? Math.round((100 * won) / (won + lost)) : undefined,
  };
}
