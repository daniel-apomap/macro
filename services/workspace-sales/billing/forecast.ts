import type { App } from '../app.ts';
import type { Database } from '../database.ts';
import { RequestError } from '../errors.ts';
import { readConnection, readSettings } from '../settings-store.ts';
import {
  type BillingSnapshot,
  billingSnapshotSchema,
  type ForecastDeal,
  type ForecastInput,
} from '../shared/forecast.ts';
import type { Price } from '../shared/pricing.ts';
import { mollie } from './mollie.ts';
import { BillingError, type BillingProvider } from './provider.ts';
import { stripe } from './stripe.ts';

const providers = { stripe, mollie } satisfies Record<string, BillingProvider>;
type ProviderName = keyof typeof providers;

/** Both can be connected while moving from one to the other; Mollie wins. */
const preference: ProviderName[] = ['mollie', 'stripe'];

type StoredSnapshot = {
  provider: ProviderName;
  snapshot: BillingSnapshot;
  fetchedAt: string;
};

async function readSnapshot(
  db: Database,
  teamId: string
): Promise<StoredSnapshot | undefined> {
  const { rows } = await db.query<{
    provider: ProviderName;
    snapshot: unknown;
    fetchedAt: Date;
  }>(
    `SELECT provider, snapshot, fetched_at AS "fetchedAt"
     FROM workspace_sales.billing_snapshots WHERE team_id = $1`,
    [teamId]
  );
  const row = rows[0];
  if (!row) return undefined;
  return {
    provider: row.provider,
    snapshot: billingSnapshotSchema.parse(row.snapshot),
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

/** Reads the payment service again and keeps the amounts. */
export async function refreshBilling(app: App, teamId: string): Promise<void> {
  for (const provider of preference) {
    const connection = await readConnection(
      app.pool,
      app.secrets,
      teamId,
      provider
    );
    if (!connection) continue;
    const { settings } = await readSettings(app.pool, teamId);
    try {
      const snapshot = await providers[provider].read({
        key: connection.key,
        today: app.today(),
        taxPercent: settings.quotes.taxPercent,
        send: app.fetch,
      });
      await app.pool.query(
        `INSERT INTO workspace_sales.billing_snapshots (team_id, provider, snapshot)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (team_id) DO UPDATE SET provider = EXCLUDED.provider,
           snapshot = EXCLUDED.snapshot, fetched_at = now()`,
        [teamId, provider, JSON.stringify(snapshot)]
      );
      return;
    } catch (error) {
      if (error instanceof BillingError)
        throw new RequestError(
          502,
          error.code,
          'The payment service did not answer'
        );
      throw error;
    }
  }
  await app.pool.query(
    'DELETE FROM workspace_sales.billing_snapshots WHERE team_id = $1',
    [teamId]
  );
}

const dayOf = (moment: Date) => moment.toISOString().slice(0, 10);
const daysBetween = (from: Date, to: Date) =>
  Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000));

/** One-off amounts are invoiced within this time of the signature. */
const invoiceDays = 30;
/** With a payment service, a contract has to follow within this time. */
const contractDays = 120;

export async function readForecast(
  app: App,
  teamId: string
): Promise<ForecastInput> {
  const today = app.today();
  const stored = await readSnapshot(app.pool, teamId);
  const { rows } = await app.pool.query<{
    id: string;
    number: string;
    company: string;
    email: string;
    status: 'sent' | 'accepted' | 'declined';
    price: Price;
    sentAt: Date;
    decidedAt: Date | null;
    validUntil: string;
    isExpired: boolean;
  }>(
    `SELECT id, number, recipient ->> 'company' AS company, recipient ->> 'email' AS email,
       status, price, sent_at AS "sentAt", decided_at AS "decidedAt",
       valid_until::text AS "validUntil", valid_until < $2 AS "isExpired"
     FROM workspace_sales.quotes
     WHERE team_id = $1 AND status <> 'draft' AND sent_at > now() - interval '3 years'
     ORDER BY sent_at DESC`,
    [teamId, today]
  );
  const toDeal = (row: (typeof rows)[number], since: Date): ForecastDeal => ({
    id: row.id,
    number: row.number,
    company: row.company,
    monthly: row.price.total.month + Math.round(row.price.total.year / 12),
    once: row.price.total.once,
    since: dayOf(since),
  });
  /** The contract that a signature led to, found by the customer's address. */
  const isBilled = (row: (typeof rows)[number]) =>
    stored?.snapshot.contracts.some(
      (contract) =>
        row.email !== '' &&
        contract.email.toLowerCase() === row.email.toLowerCase() &&
        contract.startsOn >= dayOf(row.decidedAt ?? row.sentAt)
    ) ?? false;
  const now = new Date(`${today}T12:00:00Z`);

  return {
    today,
    billing: stored?.snapshot ?? null,
    provider: stored?.provider ?? null,
    fetchedAt: stored?.fetchedAt ?? null,
    won: rows
      .filter(
        (row) =>
          row.status === 'accepted' &&
          row.decidedAt !== null &&
          daysBetween(row.decidedAt, now) <= (stored ? contractDays : 365) &&
          !isBilled(row)
      )
      .map((row) => {
        const deal = toDeal(row, row.decidedAt ?? row.sentAt);
        const isInvoiced =
          daysBetween(row.decidedAt ?? row.sentAt, now) > invoiceDays;
        return isInvoiced ? { ...deal, once: 0 } : deal;
      }),
    open: rows
      .filter((row) => row.status === 'sent' && !row.isExpired)
      .map((row) => toDeal(row, row.sentAt)),
    history: rows
      .filter((row) => row.status !== 'sent' || row.isExpired)
      .map((row) => ({
        days: daysBetween(
          row.sentAt,
          row.decidedAt ?? new Date(`${row.validUntil}T12:00:00Z`)
        ),
        isWon: row.status === 'accepted',
      })),
  };
}
