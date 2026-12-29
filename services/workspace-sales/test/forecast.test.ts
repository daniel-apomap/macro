import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mollie } from '../billing/mollie.ts';
import type { BillingError } from '../billing/provider.ts';
import { stripe } from '../billing/stripe.ts';
import {
  chanceAt,
  type ForecastDeal,
  type ForecastInput,
  forecast,
  monthAfter,
} from '../shared/forecast.ts';

const today = '2027-01-15';
const deal = (more: Partial<ForecastDeal> = {}): ForecastDeal => ({
  id: 'a',
  number: 'A-0001',
  company: 'Example',
  monthly: 10_000,
  once: 50_000,
  since: '2027-01-10',
  ...more,
});
const input = (more: Partial<ForecastInput> = {}): ForecastInput => ({
  today,
  billing: null,
  provider: null,
  fetchedAt: null,
  won: [],
  open: [],
  history: [],
  ...more,
});
const contract = {
  monthly: 100_000,
  startsOn: '2026-01-01',
  endsOn: null,
  email: '',
};

test('a contract counts from its start until it ends', () => {
  const { months } = forecast(
    input({
      billing: {
        contracts: [
          contract,
          { ...contract, startsOn: '2027-04-20' },
          { ...contract, endsOn: '2027-03-01' },
        ],
        paid: Array.from({ length: 12 }, () => 1000),
      },
    }),
    {}
  );
  assert.equal(months.length, 12);
  assert.equal(months[0]?.month, '2027-02');
  assert.deepEqual(
    months.slice(0, 4).map((month) => month.running),
    [200_000, 100_000, 200_000, 200_000]
  );
});

test('open quotes count by their chance, and an assumption overrides it', () => {
  const won = [deal()];
  const open = [deal({ id: 'b' })];
  const likely = forecast(input({ won, open }), {});
  assert.deepEqual(
    likely.months.slice(0, 3).map(({ won, open }) => [won, open]),
    [
      [60_000, 0],
      [10_000, 27_000],
      [10_000, 4500],
    ]
  );
  assert.equal(likely.safe, 170_000);
  assert.equal(likely.best, 170_000 + 160_000);
  assert.equal(
    forecast(input({ won, open }), { b: 'certain' }).expected,
    330_000
  );
  const lost = forecast(input({ won, open }), { b: 'lost' });
  assert.deepEqual([lost.expected, lost.best], [170_000, 170_000]);
});

test('the chance comes from earlier quotes once there are enough', () => {
  const decided = (days: number, isWon: boolean) => ({ days, isWon });
  assert.deepEqual(chanceAt(20, [decided(30, true)]), {
    chance: 0.3,
    isFromHistory: false,
  });
  const history = [
    ...Array.from({ length: 8 }, () => decided(5, true)),
    ...Array.from({ length: 3 }, () => decided(40, true)),
    ...Array.from({ length: 9 }, () => decided(40, false)),
  ];
  // Those decided after five days say nothing about one open for twenty.
  assert.deepEqual(chanceAt(20, history), {
    chance: 0.25,
    isFromHistory: true,
  });
});

test('months run over the end of a year', () => {
  assert.equal(monthAfter('2026-12-31', 1), '2027-01');
  assert.equal(monthAfter('2027-01-15', -12), '2026-01');
});

const seconds = (day: string) => Date.parse(`${day}T12:00:00Z`) / 1000;
type Reply = (url: URL) => unknown;
const answering =
  (reply: Reply, keys: string[] = []) =>
  async (url: string | URL | Request, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get('authorization') ?? '');
    const body = reply(new URL(String(url)));
    return body === undefined
      ? new Response('{}', { status: 401 })
      : Response.json(body);
  };

test('Stripe: pages, intervals, coupons, trials and tax', async () => {
  const price = (unit: string, interval: string, more: object = {}) => ({
    unit_amount_decimal: unit,
    tax_behavior: 'exclusive',
    recurring: { interval, interval_count: 1, usage_type: 'licensed' },
    ...more,
  });
  const subscription = (id: string, items: object[], more: object = {}) => ({
    id,
    status: 'active',
    start_date: seconds('2026-05-01'),
    trial_end: null,
    cancel_at: null,
    customer: { email: `${id}@example.test` },
    discounts: [],
    items: { data: items },
    ...more,
  });
  const keys: string[] = [];
  const first = [
    subscription('sub_1', [{ quantity: 2, price: price('5000', 'month') }]),
  ];
  const second = [
    subscription('sub_2', [{ quantity: 1, price: price('120000', 'year') }], {
      discounts: [{ source: { coupon: { percent_off: 50 } } }],
      cancel_at: seconds('2027-06-01'),
    }),
    subscription(
      'sub_3',
      [
        {
          quantity: 1,
          price: price('11900', 'month', { tax_behavior: 'inclusive' }),
        },
        {
          quantity: null,
          price: price('10', 'month', {
            recurring: {
              interval: 'month',
              interval_count: 1,
              usage_type: 'metered',
            },
          }),
        },
      ],
      { status: 'trialing', trial_end: seconds('2027-02-10') }
    ),
    subscription('sub_4', [{ quantity: 1, price: price('9900', 'month') }], {
      status: 'canceled',
    }),
  ];
  const { contracts, paid } = await stripe.read({
    key: 'rk_test',
    today,
    taxPercent: 19,
    send: answering((url) => {
      if (url.pathname === '/v1/subscriptions')
        return url.searchParams.has('starting_after')
          ? { data: second, has_more: false }
          : { data: first, has_more: true };
      return {
        data: [
          {
            id: 'in_1',
            total: 11_900,
            total_excluding_tax: 10_000,
            created: seconds('2026-12-01'),
            status_transitions: { paid_at: seconds('2026-12-20') },
          },
          {
            id: 'in_2',
            total: 500,
            total_excluding_tax: null,
            created: seconds('2026-01-05'),
            status_transitions: null,
          },
        ],
        has_more: false,
      };
    }, keys) as typeof fetch,
  });
  assert.deepEqual(
    contracts.map(({ monthly, startsOn, endsOn }) => [
      monthly,
      startsOn,
      endsOn,
    ]),
    [
      [10_000, '2026-05-01', null],
      [5000, '2026-05-01', '2027-06-01'],
      [10_000, '2027-02-10', null],
    ]
  );
  assert.deepEqual([paid[0], paid[11], paid.length], [500, 10_000, 12]);
  assert.ok(keys.every((key) => key === 'Bearer rk_test'));
});

test('Mollie: links, intervals, limited contracts, refunds and tax', async () => {
  const euros = (value: string) => ({ value, currency: 'EUR' });
  const api = 'https://api.mollie.com/v2';
  const { contracts, paid } = await mollie.read({
    key: 'live_key',
    today,
    taxPercent: 19,
    send: answering((url) => {
      const embed = (name: string, entries: object[], next?: string) => ({
        _embedded: { [name]: entries },
        _links: { next: next ? { href: next } : null },
      });
      if (url.pathname.endsWith('/customers'))
        return embed('customers', [{ id: 'cst_1', email: 'kim@example.test' }]);
      if (url.pathname.endsWith('/subscriptions'))
        return url.searchParams.has('from')
          ? embed(
              'subscriptions',
              [
                {
                  customerId: 'cst_2',
                  status: 'active',
                  amount: euros('1428.00'),
                  interval: '12 months',
                  startDate: '2026-03-01',
                  timesRemaining: 1,
                  nextPaymentDate: '2027-03-01',
                },
                {
                  customerId: 'cst_2',
                  status: 'canceled',
                  amount: euros('10.00'),
                  interval: '1 month',
                  startDate: '2026-03-01',
                },
              ],
              'https://elsewhere.test/v2/subscriptions?from=x'
            )
          : embed(
              'subscriptions',
              [
                {
                  customerId: 'cst_1',
                  status: 'active',
                  amount: euros('119.00'),
                  interval: '1 month',
                  startDate: '2026-03-01',
                },
              ],
              `${api}/subscriptions?from=sub_2&limit=250`
            );
      return embed('payments', [
        {
          status: 'paid',
          amount: euros('238.00'),
          amountRefunded: euros('119.00'),
          createdAt: '2026-12-30T10:00:00+00:00',
          paidAt: '2026-12-31T10:00:00+00:00',
        },
        {
          status: 'failed',
          amount: euros('500.00'),
          createdAt: '2026-12-30T10:00:00+00:00',
        },
      ]);
    }) as typeof fetch,
  });
  assert.deepEqual(contracts, [
    {
      monthly: 10_000,
      startsOn: '2026-03-01',
      endsOn: null,
      email: 'kim@example.test',
    },
    {
      monthly: 10_000,
      startsOn: '2026-03-01',
      endsOn: '2028-02-29',
      email: '',
    },
  ]);
  assert.equal(paid[11], 10_000);
});

test('a refused key is told apart from an outage', async () => {
  const read = (send: typeof fetch) =>
    stripe.read({ key: 'x', today, taxPercent: 19, send });
  await assert.rejects(
    read(answering(() => undefined) as typeof fetch),
    (error: BillingError) => error.code === 'billing_refused'
  );
  await assert.rejects(
    read((async () => {
      throw new TypeError('offline');
    }) as typeof fetch),
    (error: BillingError) => error.code === 'billing_unreachable'
  );
});
