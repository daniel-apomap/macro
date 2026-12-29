import { t } from '@app/lib/i18n';
import { type ForecastInput, monthAfter } from './forecast';

const day = (today: string, daysAgo: number) =>
  new Date(Date.parse(today) - daysAgo * 86_400_000).toISOString().slice(0, 10);

const id = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

/** Monthly and one-off cents, and the age in days. */
const open = [
  [89_400, 418_800, 9],
  [13_000, 150_500, 4],
  [19_400, 110_500, 11],
  [14_000, 65_700, 12],
  [17_000, 50_800, 22],
  [5300, 14_900, 38],
] as const;
const won = [
  [12_500, 60_700, 3],
  [17_900, 160_500, 9],
] as const;

/**
 * Invented numbers that show what the page looks like once it has data. They
 * stay in the browser: nothing is stored, and no real number is mixed in.
 */
export function sampleForecast(today: string): ForecastInput {
  const deal = (
    [monthly, once, age]: readonly [number, number, number],
    index: number
  ) => ({
    id: id(index),
    number: `A-${String(1000 + index)}`,
    company: t('forecast.sampleCustomer', { number: index + 1 }),
    monthly,
    once,
    since: day(today, age),
  });
  return {
    today,
    billing: {
      contracts: [
        {
          monthly: 1_180_000,
          startsOn: day(today, 900),
          endsOn: null,
          email: '',
        },
        {
          monthly: 140_000,
          startsOn: day(today, 400),
          endsOn: `${monthAfter(today, 6)}-01`,
          email: '',
        },
        {
          monthly: 95_000,
          startsOn: `${monthAfter(today, 4)}-01`,
          endsOn: null,
          email: '',
        },
      ],
      paid: Array.from(
        { length: 12 },
        (_, index) => 1_020_000 + index * 27_000 + (index % 4) * 38_000
      ),
    },
    provider: null,
    fetchedAt: null,
    won: won.map((entry, index) => deal(entry, 100 + index)),
    open: open.map((entry, index) => deal(entry, index)),
    history: [],
  };
}
