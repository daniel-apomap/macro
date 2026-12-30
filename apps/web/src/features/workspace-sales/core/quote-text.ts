import { type TranslationKey, t } from '@app/lib/i18n';
import type { StatusTone } from '../components/status-text';
import { formatDay } from './format';
import { daysBetween, type QuoteEvent, type QuoteSummary } from './quote';
import { quoteStage } from './quote-state';

/** "today", "yesterday" or "3 days ago" for a moment in the past. */
export function daysAgo(moment: string, today: string): string {
  const days = daysBetween(moment.slice(0, 10), today);
  if (days <= 0) return t('sales.today');
  return days === 1
    ? t('sales.yesterday')
    : t('sales.daysAgo', { count: days });
}

/** "ends today", "3 days left" for a last day still to come. */
export function daysLeft(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days <= 0) return t('sales.endsToday');
  return days === 1
    ? t('sales.endsTomorrow')
    : t('sales.daysLeft', { count: days });
}

/** What a quote's state is, in the words of a list. */
export function quoteStatusText(
  quote: QuoteSummary,
  today: string
): { tone: StatusTone; text: string } {
  const visited = () =>
    t('sales.openedTimes', {
      count: quote.views,
      when: daysAgo(quote.lastViewedAt ?? today, today),
    });
  if (quote.followUp === 'ending')
    return { tone: 'warning', text: daysLeft(quote.validUntil, today) };
  if (quote.followUp === 'interested')
    return { tone: 'warning', text: visited() };
  switch (quoteStage(quote, today)) {
    case 'draft':
      return { tone: 'neutral', text: t('sales.stageDraft') };
    case 'unopened':
      return { tone: 'neutral', text: t('sales.stageUnopened') };
    case 'opened':
      return { tone: 'info', text: visited() };
    case 'expired':
      return { tone: 'bad', text: t('sales.stageExpired') };
    case 'accepted':
      return {
        tone: 'good',
        text: t('sales.stageAccepted', {
          when: daysAgo(quote.decidedAt ?? today, today),
        }),
      };
    case 'declined':
      return { tone: 'neutral', text: t('sales.stageDeclined') };
  }
}

const eventTexts: Record<string, TranslationKey> = {
  created: 'sales.eventCreated',
  recalled: 'sales.eventRecalled',
  opened: 'sales.eventOpened',
  question: 'sales.eventQuestion',
  extension: 'sales.eventExtension',
  followed_up: 'sales.eventFollowedUp',
  mail_failed: 'sales.mailFailed',
  accepted: 'sales.eventAccepted',
  declined: 'sales.eventDeclined',
  ordered: 'sales.eventOrdered',
};
const sentTexts: Record<string, TranslationKey> = {
  mail: 'sales.eventSentMail',
  link: 'sales.eventSentLink',
  sign: 'sales.eventSentSign',
};

export function eventText({ kind, detail }: QuoteEvent): string {
  if (kind === 'sent')
    return t(sentTexts[String(detail.via)] ?? 'sales.eventSentLink');
  if (kind === 'extended')
    return t('sales.eventExtended', {
      date: formatDay(String(detail.validUntil)),
    });
  const text = eventTexts[kind];
  return text ? t(text, { number: String(detail.number ?? '') }) : kind;
}

/** The names as one line, without listing everything. */
export function namesText(names: string[]): string {
  if (names.length === 0) return t('sales.nothingChosen');
  const shown = names.slice(0, 3).join(', ');
  const more = names.length - 3;
  return more > 0 ? t('sales.andMore', { names: shown, count: more }) : shown;
}
