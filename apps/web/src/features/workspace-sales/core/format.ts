import { formatLocale } from '@app/lib/i18n';

/** Net cents as money, without ",00" on whole amounts. */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat(formatLocale(), {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** Whole euros, for amounts that are not exact to the cent. */
export function formatEuros(cents: number): string {
  return new Intl.NumberFormat(formatLocale(), {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

/** A calendar date (YYYY-MM-DD), read as that day wherever the browser is. */
export function formatDay(date: string): string {
  return new Intl.DateTimeFormat(formatLocale(), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

export function formatNames(names: string[]): string {
  return new Intl.ListFormat(formatLocale(), { type: 'conjunction' }).format(
    names
  );
}

/** Today where the person is, as YYYY-MM-DD. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA').format(new Date());
}

export function dayAfter(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}
