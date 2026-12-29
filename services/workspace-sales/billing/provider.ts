import type { BillingSnapshot } from '../shared/forecast.ts';

/** A refusal or outage. The code is safe to log; the reply is not. */
export class BillingError extends Error {
  readonly code: 'billing_refused' | 'billing_unreachable';

  constructor(code: BillingError['code']) {
    super(code);
    this.code = code;
  }
}

/**
 * A payment service the forecast can read. Adding one means a file like
 * `stripe.ts` and an entry in `providers`; nothing else knows them apart.
 */
export type BillingProvider = {
  /** Only reads, with a key that needs no more than that. */
  read(options: {
    key: string;
    /** YYYY-MM-DD */
    today: string;
    /** For services that only know amounts with tax. */
    taxPercent: number;
    send: typeof fetch;
  }): Promise<BillingSnapshot>;
};

const timeoutMs = 20_000;
/** A page holds up to 250 entries, so this is far beyond a small company. */
const mostPages = 200;

export async function getJson(
  send: typeof fetch,
  url: string,
  key: string
): Promise<unknown> {
  let response: Response;
  try {
    response = await send(url, {
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new BillingError('billing_unreachable');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new BillingError(
      response.status === 401 || response.status === 403
        ? 'billing_refused'
        : 'billing_unreachable'
    );
  }
  return response.json().catch(() => {
    throw new BillingError('billing_unreachable');
  });
}

/** Follows a paged list. `next` names the following page or ends it. */
export async function readPages<T>(
  first: string,
  read: (url: string) => Promise<{ entries: T[]; next: string | undefined }>
): Promise<T[]> {
  const entries: T[] = [];
  let url: string | undefined = first;
  for (let page = 0; url !== undefined && page < mostPages; page += 1) {
    const result: { entries: T[]; next: string | undefined } = await read(url);
    entries.push(...result.entries);
    url = result.next;
  }
  return entries;
}

/** Adds payments up by month: the last twelve full months, oldest first. */
export function paidByMonth(
  payments: { paidOn: string; amount: number }[],
  months: string[]
): number[] {
  return months.map((month) =>
    payments
      .filter((payment) => payment.paidOn.startsWith(month))
      .reduce((sum, payment) => sum + payment.amount, 0)
  );
}

export const withoutTax = (gross: number, taxPercent: number): number =>
  Math.round(gross / (1 + taxPercent / 100));
