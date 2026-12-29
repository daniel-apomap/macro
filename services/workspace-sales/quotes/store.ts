import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Member, readPersonName, requirePermission } from '../access.ts';
import type { App } from '../app.ts';
import { readCatalog, readCatalogRevision } from '../catalog-store.ts';
import { type Database, transaction } from '../database.ts';
import { RequestError } from '../errors.ts';
import { readLogo, readSettings } from '../settings-store.ts';
import type { Catalog } from '../shared/catalog.ts';
import { quoteDocument } from '../shared/document.ts';
import { catalogOn, type Price, priceSelection } from '../shared/pricing.ts';
import {
  hasSpecialDiscount,
  type QuoteDraft,
  type QuoteStatus,
  quoteDraftSchema,
  type Recipient,
  selectionNames,
} from '../shared/quote.ts';
import type { Settings } from '../shared/settings.ts';
import type { Strokes } from '../shared/signature.ts';
import { addTask } from '../tasks.ts';
import { renderQuotePdf } from './pdf.ts';

export type QuoteEvent = {
  kind: string;
  /** A user id, 'customer' or 'macro'. */
  actor: string;
  byAgent: boolean;
  detail: Record<string, unknown>;
  at: string;
};

export type QuoteRow = {
  id: string;
  teamId: string;
  number: string;
  status: QuoteStatus;
  companyId: string;
  recipient: Recipient;
  selection: QuoteDraft['selection'];
  note: string;
  discountReason: string;
  validUntil: string;
  ownerId: string;
  version: number;
  catalogRevision: number | null;
  pricedOn: string | null;
  price: Price | null;
  sentAt: Date | null;
  linkVersion: number;
  views: number;
  lastViewedAt: Date | null;
  decidedAt: Date | null;
  dealPipelineId: string | null;
  dealEntryId: string | null;
  createdAt: Date;
  signerName: string | null;
  signedAt: Date | null;
};

// Dates leave the database as text: a driver would make them local midnights.
const quoteColumns = `
  quote.id, quote.team_id AS "teamId", quote.number, quote.status,
  quote.company_id AS "companyId", quote.recipient, quote.selection, quote.note,
  quote.discount_reason AS "discountReason", quote.valid_until::text AS "validUntil",
  quote.owner_id AS "ownerId", quote.version,
  quote.catalog_revision AS "catalogRevision", quote.priced_on::text AS "pricedOn",
  quote.price, quote.sent_at AS "sentAt", quote.link_version AS "linkVersion",
  quote.views, quote.last_viewed_at AS "lastViewedAt", quote.decided_at AS "decidedAt",
  quote.deal_pipeline_id AS "dealPipelineId", quote.deal_entry_id AS "dealEntryId",
  quote.created_at AS "createdAt",
  signature.signer_name AS "signerName", signature.signed_at AS "signedAt"`;
const quoteTables = `workspace_sales.quotes quote
  LEFT JOIN workspace_sales.signatures signature ON signature.quote_id = quote.id`;

/** Newest first; old decided quotes stay reachable through their company. */
const listedQuotes = 1000;

export const createQuoteSchema = z.strictObject({
  companyId: z.uuid(),
  draft: quoteDraftSchema.partial({ validUntil: true }),
});
export const saveQuoteSchema = z.strictObject({
  /** The version this edit started from. */
  version: z.int().min(1),
  draft: quoteDraftSchema,
});
export const sendQuoteSchema = z.strictObject({
  version: z.int().min(1),
  via: z.enum(['mail', 'link', 'sign']),
});
export const extendQuoteSchema = z.strictObject({ validUntil: z.iso.date() });
export const declineQuoteSchema = z.strictObject({
  reason: z.string().trim().max(500),
});

export async function findQuote(
  db: Database,
  teamId: string,
  id: string,
  lock: '' | 'FOR UPDATE OF quote' = ''
): Promise<QuoteRow> {
  const { rows } = await db.query<QuoteRow>(
    `SELECT ${quoteColumns} FROM ${quoteTables}
     WHERE quote.team_id = $1 AND quote.id = $2 ${lock}`,
    [teamId, id]
  );
  const row = rows[0];
  if (!row) throw new RequestError(404, 'unknown_quote', 'No such quote');
  return row;
}

export async function addEvent(
  db: Database,
  quoteId: string,
  event: {
    kind: string;
    actor: string;
    byAgent?: boolean;
    detail?: Record<string, unknown>;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO workspace_sales.quote_events (quote_id, kind, actor, by_agent, detail)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      quoteId,
      event.kind,
      event.actor,
      event.byAgent ?? false,
      JSON.stringify(event.detail ?? {}),
    ]
  );
}

/** Today's catalogue for a draft, the one it was sent with otherwise. */
export async function catalogOf(
  db: Database,
  quote: QuoteRow,
  today: string
): Promise<Catalog> {
  if (quote.catalogRevision === null || quote.pricedOn === null) {
    const { catalog } = await readCatalog(db, quote.teamId);
    return catalogOn(catalog, today);
  }
  const catalog = await readCatalogRevision(
    db,
    quote.teamId,
    quote.catalogRevision
  );
  return catalogOn(catalog, quote.pricedOn);
}

function summaryOf(quote: QuoteRow, catalog: Catalog) {
  const price = quote.price ?? priceSelection(quote.selection, catalog);
  return {
    id: quote.id,
    number: quote.number,
    status: quote.status,
    companyId: quote.companyId,
    recipient: quote.recipient,
    ownerId: quote.ownerId,
    names: selectionNames(quote.selection, catalog),
    total: price.total,
    validUntil: quote.validUntil,
    createdAt: quote.createdAt.toISOString(),
    sentAt: quote.sentAt?.toISOString() ?? null,
    decidedAt: quote.decidedAt?.toISOString() ?? null,
    views: quote.views,
    lastViewedAt: quote.lastViewedAt?.toISOString() ?? null,
    signerName: quote.signerName,
  };
}
export type QuoteSummary = ReturnType<typeof summaryOf>;

export async function listQuotes(
  db: Database,
  teamId: string,
  today: string,
  companyId?: string
): Promise<{ today: string; quotes: QuoteSummary[] }> {
  const { rows } = await db.query<QuoteRow>(
    `SELECT ${quoteColumns} FROM ${quoteTables}
     WHERE quote.team_id = $1 AND ($2::uuid IS NULL OR quote.company_id = $2::uuid)
     ORDER BY quote.created_at DESC LIMIT ${listedQuotes}`,
    [teamId, companyId ?? null]
  );
  // Names come from the catalogue each quote was sent with, which many share.
  const catalogs = new Map<string, Promise<Catalog>>();
  const quotes = [];
  for (const row of rows) {
    const key = `${row.catalogRevision}:${row.pricedOn}`;
    const catalog = catalogs.get(key) ?? catalogOf(db, row, today);
    catalogs.set(key, catalog);
    quotes.push(summaryOf(row, await catalog));
  }
  return { today, quotes };
}

export async function readQuote(
  app: App,
  db: Database,
  teamId: string,
  id: string
) {
  const quote = await findQuote(db, teamId, id);
  const catalog = await catalogOf(db, quote, app.today());
  const events = await db.query<Omit<QuoteEvent, 'at'> & { at: Date }>(
    `SELECT kind, actor, by_agent AS "byAgent", detail, created_at AS at
     FROM workspace_sales.quote_events WHERE quote_id = $1 ORDER BY id DESC LIMIT 200`,
    [id]
  );
  const failed = await db.query<{ kind: string }>(
    `SELECT DISTINCT kind FROM workspace_sales.tasks
     WHERE quote_id = $1 AND status = 'failed' ORDER BY kind`,
    [id]
  );
  const hasLink = quote.status === 'sent' || quote.status === 'accepted';
  return {
    ...summaryOf(quote, catalog),
    today: app.today(),
    version: quote.version,
    selection: quote.selection,
    note: quote.note,
    discountReason: quote.discountReason,
    /** What the customer sees; null while the quote is a draft. */
    price: quote.price,
    documentDate: quote.pricedOn,
    ownerName: await readPersonName(db, quote.ownerId),
    /** Secret: whoever holds it can sign. */
    link: hasLink
      ? `${app.origin}/offer/${app.secrets.linkToken(quote.id, quote.linkVersion)}`
      : null,
    signedAt: quote.signedAt?.toISOString() ?? null,
    events: events.rows.map((event) => ({
      ...event,
      at: event.at.toISOString(),
    })),
    /** Hand-overs that were given up, such as a deal that no longer exists. */
    failedTasks: failed.rows.map((row) => row.kind),
  };
}
export type QuoteDetails = Awaited<ReturnType<typeof readQuote>>;

/** Issues the next number of a series. Two callers never get the same one. */
export async function nextNumber(
  client: PoolClient,
  teamId: string,
  series: 'quote' | 'order' | 'supply',
  prefix: string,
  first: number
): Promise<string> {
  const { rows } = await client.query<{ number: number }>(
    `INSERT INTO workspace_sales.counters AS counter (team_id, series, next_number)
     VALUES ($1, $2, $3 + 1)
     ON CONFLICT (team_id, series) DO UPDATE
       SET next_number = GREATEST(counter.next_number, $3) + 1
     RETURNING next_number - 1 AS number`,
    [teamId, series, first]
  );
  const number = rows[0]?.number;
  if (number === undefined) throw new Error('No number was issued');
  return prefix + String(number).padStart(4, '0');
}

export function addDays(date: string, days: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** A special discount needs its own permission, and never comes from an agent. */
function checkDiscount(
  member: Member,
  next: QuoteDraft['selection'],
  before?: QuoteDraft['selection']
): void {
  const discountOf = (selection?: QuoteDraft['selection']) =>
    JSON.stringify([
      selection?.recurringDiscount ?? null,
      selection?.onceDiscount ?? null,
    ]);
  if (discountOf(next) === discountOf(before)) return;
  if (!hasSpecialDiscount(next)) return;
  if (member.byAgent)
    throw new RequestError(
      403,
      'needs_person',
      'Only a person gives discounts'
    );
  requirePermission(member, 'discounts');
}

function checkValidity(validUntil: string, today: string): void {
  if (validUntil < today || validUntil > addDays(today, 366))
    throw new RequestError(400, 'wrong_date', 'Choose a day within a year');
}

export async function createQuote(
  app: App,
  member: Member,
  request: z.infer<typeof createQuoteSchema>
) {
  const { draft, companyId } = request;
  checkDiscount(member, draft.selection);
  const today = app.today();
  const id = randomUUID();
  await transaction(app.pool, async (client) => {
    const { settings } = await readSettings(client, member.teamId);
    const validUntil =
      draft.validUntil ?? addDays(today, settings.quotes.validDays);
    checkValidity(validUntil, today);
    const number = await nextNumber(
      client,
      member.teamId,
      'quote',
      settings.quotes.prefix,
      settings.quotes.firstNumber
    );
    await client.query(
      `INSERT INTO workspace_sales.quotes (id, team_id, number, company_id, recipient,
         selection, note, discount_reason, valid_until, owner_id, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $10)`,
      [
        id,
        member.teamId,
        number,
        companyId,
        JSON.stringify(draft.recipient),
        JSON.stringify(draft.selection),
        draft.note,
        draft.discountReason,
        validUntil,
        member.userId,
      ]
    );
    await addEvent(client, id, {
      kind: 'created',
      actor: member.userId,
      byAgent: member.byAgent,
    });
  });
  return readQuote(app, app.pool, member.teamId, id);
}

const changed = () =>
  new RequestError(409, 'quote_changed', 'Someone else changed the quote');

/** Locks the quote and refuses when it is no longer in one of `statuses`. */
export async function quoteIn(
  client: PoolClient,
  teamId: string,
  id: string,
  ...statuses: QuoteStatus[]
): Promise<QuoteRow> {
  const quote = await findQuote(client, teamId, id, 'FOR UPDATE OF quote');
  if (!statuses.includes(quote.status)) throw changed();
  return quote;
}

export async function saveQuote(
  app: App,
  member: Member,
  id: string,
  request: z.infer<typeof saveQuoteSchema>
) {
  const { draft, version } = request;
  await transaction(app.pool, async (client) => {
    const quote = await quoteIn(client, member.teamId, id, 'draft');
    if (quote.version !== version) throw changed();
    checkDiscount(member, draft.selection, quote.selection);
    checkValidity(draft.validUntil, app.today());
    await client.query(
      `UPDATE workspace_sales.quotes
       SET recipient = $2::jsonb, selection = $3::jsonb, note = $4, discount_reason = $5,
           valid_until = $6, version = version + 1, updated_at = now()
       WHERE id = $1`,
      [
        id,
        JSON.stringify(draft.recipient),
        JSON.stringify(draft.selection),
        draft.note,
        draft.discountReason,
        draft.validUntil,
      ]
    );
  });
  return readQuote(app, app.pool, member.teamId, id);
}

/** Only a draft can go: everything a customer has seen stays on record. */
export async function deleteQuote(
  app: App,
  member: Member,
  id: string
): Promise<void> {
  await transaction(app.pool, async (client) => {
    const quote = await quoteIn(client, member.teamId, id, 'draft');
    if (quote.sentAt !== null)
      throw new RequestError(409, 'was_sent', 'The customer had this quote');
    await client.query('DELETE FROM workspace_sales.quotes WHERE id = $1', [
      id,
    ]);
  });
}

function requireSeller({ company }: Settings): void {
  if (!company.name || !company.street || !company.postalCode || !company.city)
    throw new RequestError(
      409,
      'seller_missing',
      'Add the company in Settings'
    );
}

function requireAddress(recipient: Recipient): void {
  if (!recipient.street || !recipient.postalCode || !recipient.city)
    throw new RequestError(409, 'address_missing', 'Add the address first');
}

/** The days before the end on which the team hears that a quote runs out. */
export const reminderDays = 3;

/** The team's morning on `date`, near enough for a reminder. */
const morningOf = (date: string) => new Date(`${date}T06:00:00Z`);

async function planReminder(
  client: PoolClient,
  quote: QuoteRow,
  validUntil: string
): Promise<void> {
  await client.query(
    `DELETE FROM workspace_sales.tasks
     WHERE quote_id = $1 AND kind = 'reminder' AND status = 'waiting'`,
    [quote.id]
  );
  await addTask(client, {
    teamId: quote.teamId,
    kind: 'reminder',
    quoteId: quote.id,
    payload: { validUntil },
    runAfter: morningOf(addDays(validUntil, -reminderDays)),
  });
}

export async function storeDocument(
  client: PoolClient,
  quote: QuoteRow,
  kind: 'offer' | 'signed',
  document: { pdf: Buffer; sha256: string }
): Promise<void> {
  await client.query(
    `INSERT INTO workspace_sales.quote_documents (quote_id, kind, pdf, sha256)
     VALUES ($1, $2, $3, $4)`,
    [quote.id, kind, document.pdf, document.sha256]
  );
}

/** Renders the quote as it stands, signed or not. */
export async function documentOf(
  db: Database,
  quote: QuoteRow,
  price: Price,
  date: string,
  signature?: { name: string; date: string; strokes: Strokes | null }
): Promise<{ pdf: Buffer; sha256: string }> {
  const { settings } = await readSettings(db, quote.teamId);
  const document = quoteDocument({
    number: quote.number,
    date,
    validUntil: quote.validUntil,
    note: quote.note,
    discountReason: quote.discountReason,
    recipient: quote.recipient,
    contactPerson: await readPersonName(db, quote.ownerId),
    price,
    settings,
    ...(signature
      ? { signature: { name: signature.name, date: signature.date } }
      : {}),
  });
  return renderQuotePdf(document, {
    color: settings.company.color,
    logo: await readLogo(db, quote.teamId),
    strokes: signature?.strokes ?? undefined,
  });
}

/** Fixes the prices and the document, and opens the customer's link. */
export async function sendQuote(
  app: App,
  member: Member,
  id: string,
  request: z.infer<typeof sendQuoteSchema>
) {
  const today = app.today();
  await transaction(app.pool, async (client) => {
    const quote = await quoteIn(client, member.teamId, id, 'draft');
    if (quote.version !== request.version) throw changed();
    if (quote.validUntil < today)
      throw new RequestError(409, 'expired', 'Choose a later last day');

    const { settings } = await readSettings(client, member.teamId);
    requireSeller(settings);
    requireAddress(quote.recipient);
    const { revision, catalog } = await readCatalog(client, member.teamId);
    const price = priceSelection(quote.selection, catalogOn(catalog, today));
    if (price.lines.length === 0)
      throw new RequestError(409, 'nothing_chosen', 'The quote is empty');

    await client.query(
      `UPDATE workspace_sales.quotes
       SET status = 'sent', catalog_revision = $2, priced_on = $3, price = $4::jsonb,
           sent_at = now(), version = version + 1, updated_at = now()
       WHERE id = $1`,
      [id, revision, today, JSON.stringify(price)]
    );
    await storeDocument(
      client,
      quote,
      'offer',
      await documentOf(client, quote, price, today)
    );
    await addEvent(client, id, {
      kind: 'sent',
      actor: member.userId,
      detail: { via: request.via },
    });
    await addTask(client, {
      teamId: member.teamId,
      kind: 'deal',
      quoteId: id,
      payload: { outcome: 'sent' },
    });
    await planReminder(client, quote, quote.validUntil);
  });
  return readQuote(app, app.pool, member.teamId, id);
}

/** Takes a sent quote back to change it. The customer's link stops working. */
export async function recallQuote(app: App, member: Member, id: string) {
  await transaction(app.pool, async (client) => {
    await quoteIn(client, member.teamId, id, 'sent', 'declined');
    await client.query(
      `UPDATE workspace_sales.quotes
       SET status = 'draft', catalog_revision = NULL, priced_on = NULL, price = NULL,
           decided_at = NULL, link_version = link_version + 1, version = version + 1,
           views = 0, last_viewed_at = NULL, updated_at = now(),
           valid_until = GREATEST(valid_until, $2::date)
       WHERE id = $1`,
      [id, app.today()]
    );
    await client.query(
      `DELETE FROM workspace_sales.quote_documents WHERE quote_id = $1`,
      [id]
    );
    await client.query(
      `DELETE FROM workspace_sales.tasks
       WHERE quote_id = $1 AND kind = 'reminder' AND status = 'waiting'`,
      [id]
    );
    await addEvent(client, id, { kind: 'recalled', actor: member.userId });
  });
  return readQuote(app, app.pool, member.teamId, id);
}

export async function extendQuote(
  app: App,
  member: Member,
  id: string,
  { validUntil }: z.infer<typeof extendQuoteSchema>
) {
  checkValidity(validUntil, app.today());
  await transaction(app.pool, async (client) => {
    const quote = await quoteIn(client, member.teamId, id, 'sent');
    if (validUntil <= quote.validUntil)
      throw new RequestError(400, 'wrong_date', 'Choose a later day');
    const { price, pricedOn } = quote;
    if (!price || !pricedOn) throw changed();

    await client.query(
      `UPDATE workspace_sales.quotes
       SET valid_until = $2, version = version + 1, updated_at = now() WHERE id = $1`,
      [id, validUntil]
    );
    // The document names the last day, so the customer gets a new one.
    await client.query(
      'DELETE FROM workspace_sales.quote_documents WHERE quote_id = $1',
      [id]
    );
    const extended = { ...quote, validUntil };
    await storeDocument(
      client,
      extended,
      'offer',
      await documentOf(client, extended, price, pricedOn)
    );
    await addEvent(client, id, {
      kind: 'extended',
      actor: member.userId,
      detail: { validUntil },
    });
    await planReminder(client, quote, validUntil);
  });
  return readQuote(app, app.pool, member.teamId, id);
}

export async function declineQuote(
  app: App,
  member: Member,
  id: string,
  { reason }: z.infer<typeof declineQuoteSchema>
) {
  await transaction(app.pool, async (client) => {
    await quoteIn(client, member.teamId, id, 'sent');
    await client.query(
      `UPDATE workspace_sales.quotes
       SET status = 'declined', decided_at = now(), version = version + 1, updated_at = now()
       WHERE id = $1`,
      [id]
    );
    await addEvent(client, id, {
      kind: 'declined',
      actor: member.userId,
      detail: { reason },
    });
    await addTask(client, {
      teamId: member.teamId,
      kind: 'deal',
      quoteId: id,
      payload: { outcome: 'lost' },
    });
  });
  return readQuote(app, app.pool, member.teamId, id);
}

export async function noteFollowUp(app: App, member: Member, id: string) {
  await findQuote(app.pool, member.teamId, id);
  await addEvent(app.pool, id, { kind: 'followed_up', actor: member.userId });
  return readQuote(app, app.pool, member.teamId, id);
}

/** Tries the hand-overs again that were given up. */
export async function retryTasks(app: App, member: Member, id: string) {
  await findQuote(app.pool, member.teamId, id);
  await app.pool.query(
    `UPDATE workspace_sales.tasks
     SET status = 'waiting', attempts = 0, run_after = now(), finished_at = NULL
     WHERE quote_id = $1 AND status = 'failed'`,
    [id]
  );
  return readQuote(app, app.pool, member.teamId, id);
}

/** The signed document, else the one sent, else today's draft. */
export async function readDocument(
  app: App,
  teamId: string,
  id: string
): Promise<{ name: string; pdf: Buffer }> {
  const quote = await findQuote(app.pool, teamId, id);
  const { rows } = await app.pool.query<{ pdf: Buffer }>(
    `SELECT pdf FROM workspace_sales.quote_documents
     WHERE quote_id = $1 ORDER BY kind = 'signed' DESC LIMIT 1`,
    [id]
  );
  const stored = rows[0]?.pdf;
  if (stored) return { name: `${quote.number}.pdf`, pdf: stored };

  const today = app.today();
  const price = priceSelection(
    quote.selection,
    await catalogOf(app.pool, quote, today)
  );
  const { pdf } = await documentOf(app.pool, quote, price, today);
  return { name: `${quote.number}.pdf`, pdf };
}
