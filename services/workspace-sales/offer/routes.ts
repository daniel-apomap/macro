// Everything a customer can reach without an account. The link is the only
// credential: it names one quote and stops working when the quote is recalled.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { z } from 'zod';
import { readPersonName, soleTeam } from '../access.ts';
import type { App } from '../app.ts';
import { type Database, transaction } from '../database.ts';
import { RequestError } from '../errors.ts';
import { planAfterSignature } from '../quotes/handover.ts';
import {
  addEvent,
  catalogOf,
  documentOf,
  findQuote,
  type QuoteRow,
  quoteIn,
  storeDocument,
} from '../quotes/store.ts';
import { readLogo, readSettings } from '../settings-store.ts';
import type { Catalog } from '../shared/catalog.ts';
import { documentFormats, quoteDocument, taxOn } from '../shared/document.ts';
import { type Price, priceSelection, shippedItems } from '../shared/pricing.ts';
import { withOptions } from '../shared/quote.ts';
import type { Settings } from '../shared/settings.ts';
import { type Strokes, strokesSchema } from '../shared/signature.ts';
import { orderForQuote } from '../stock/orders.ts';
import { productsFor } from '../stock/products.ts';
import { addTask } from '../tasks.ts';
import { gonePage, linesPart, offerPage } from './page.ts';
import { offerWords } from './words.ts';

const optionsSchema = z.array(z.string().max(60)).max(200);
const priceSchema = z.strictObject({ options: optionsSchema });
const questionSchema = z.strictObject({
  text: z.string().trim().min(1).max(1000),
});
const emptySchema = z.strictObject({});
const acceptSchema = z.strictObject({
  name: z.string().trim().min(3).max(120),
  strokes: strokesSchema.nullable(),
  options: optionsSchema,
  /** The total the customer saw, in cents. It must be the one they accept. */
  net: z.int().min(0),
});

/** Messages one quote may send the team in a day. */
const dailyMessages = 10;

const pagePolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const assetFile = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8');
const assets = {
  'inter.woff2': {
    type: 'font/woff2',
    body: new Uint8Array(
      readFileSync(new URL('./inter.woff2', import.meta.url))
    ),
  },
  'OFL.txt': {
    type: 'text/plain; charset=utf-8',
    body: assetFile('./OFL.txt'),
  },
  'offer.css': {
    type: 'text/css; charset=utf-8',
    body: assetFile('./offer.css'),
  },
  'offer.js': {
    type: 'text/javascript; charset=utf-8',
    body: stripTypeScriptTypes(assetFile('./client.ts')),
  },
};

const headers = (type: string, more: Record<string, string> = {}) => ({
  'content-type': type,
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
  ...more,
});
const page = (status: number, body: string) =>
  new Response(body, {
    status,
    headers: headers('text/html; charset=utf-8', {
      'content-security-policy': pagePolicy,
    }),
  });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: headers('application/json'),
  });

/** Black or white, whichever reads better on `color` (WCAG luminance). */
function textOn(color: string): string {
  const channel = (at: number) => {
    const value = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.18 ? '#000' : '#fff';
}

/** The quote a link opens, or undefined for a wrong, old or recalled one. */
async function openedQuote(
  app: App,
  db: Database,
  teamId: string,
  token: string
): Promise<QuoteRow | undefined> {
  const id = app.secrets.quoteOfLink(token);
  if (!id) return undefined;
  try {
    const quote = await findQuote(db, teamId, id);
    const isOpen = quote.status === 'sent' || quote.status === 'accepted';
    return isOpen && app.secrets.isLinkValid(token, quote.linkVersion)
      ? quote
      : undefined;
  } catch (error) {
    if (error instanceof RequestError) return undefined;
    throw error;
  }
}

const isExpired = (app: App, quote: QuoteRow) => quote.validUntil < app.today();

/** Only what the quote offers as an option can be added. */
function optionsOf(quote: QuoteRow, wanted: string[]): string[] {
  return quote.selection.items
    .filter((item) => item.optional && wanted.includes(item.itemId))
    .map((item) => item.itemId);
}

function documentFor(
  quote: QuoteRow,
  price: Price,
  settings: Settings,
  contactPerson: string
) {
  return quoteDocument({
    number: quote.number,
    date: quote.pricedOn ?? '',
    validUntil: quote.validUntil,
    note: quote.note,
    discountReason: quote.discountReason,
    recipient: quote.recipient,
    contactPerson,
    // The options have their own list on the page.
    price: { ...price, optionalLines: [] },
    settings,
  });
}

const priceWith = (
  quote: QuoteRow,
  catalog: Catalog,
  options: string[]
): Price => priceSelection(withOptions(quote.selection, options), catalog);

async function showOffer(
  app: App,
  quote: QuoteRow,
  token: string
): Promise<Response> {
  const { settings } = await readSettings(app.pool, quote.teamId);
  const { money, day } = documentFormats(settings.quotes.language);
  const catalog = await catalogOf(app.pool, quote, app.today());
  const price = quote.price ?? priceWith(quote, catalog, []);
  const net = price.total.firstYear;
  const contactPerson = await readPersonName(app.pool, quote.ownerId);

  let signed = null;
  if (quote.status === 'accepted') {
    const { rows } = await app.pool.query<{ strokes: Strokes | null }>(
      'SELECT strokes FROM workspace_sales.signatures WHERE quote_id = $1',
      [quote.id]
    );
    signed = {
      name: quote.signerName ?? '',
      date: day((quote.signedAt ?? new Date()).toISOString().slice(0, 10)),
      strokes: rows[0]?.strokes ?? null,
      ships: price.lines.some((line) => line.kind === 'shipping'),
    };
  }

  return page(
    200,
    offerPage({
      path: `/offer/${token}`,
      settings,
      hasLogo: (await readLogo(app.pool, quote.teamId)) !== undefined,
      document: documentFor(quote, price, settings, contactPerson),
      company: quote.recipient.company,
      contactName: quote.recipient.contact,
      contactPerson,
      email: app.macro.canSendMail ? quote.recipient.email : '',
      validUntil: day(quote.validUntil),
      netCents: net,
      net: money(net),
      gross: money(net + taxOn(net, settings.quotes.taxPercent)),
      isExpired: isExpired(app, quote),
      options: quote.selection.items
        .filter((item) => item.optional)
        .map((item) => {
          const name =
            catalog.items.find((entry) => entry.id === item.itemId)?.name ?? '';
          const added =
            priceWith(quote, catalog, [item.itemId]).total.firstYear - net;
          return {
            itemId: item.itemId,
            title: item.quantity > 1 ? `${item.quantity} × ${name}` : name,
            amount: money(added),
          };
        }),
      signed,
    })
  );
}

async function priceOffer(app: App, quote: QuoteRow, options: string[]) {
  const { settings } = await readSettings(app.pool, quote.teamId);
  const { money } = documentFormats(settings.quotes.language);
  const catalog = await catalogOf(app.pool, quote, app.today());
  const price = priceWith(quote, catalog, optionsOf(quote, options));
  const document = documentFor(quote, price, settings, '');
  const net = price.total.firstYear;
  return {
    lines: linesPart(document),
    netCents: net,
    net: money(net),
    gross: offerWords[settings.quotes.language].gross(
      money(net + taxOn(net, settings.quotes.taxPercent))
    ),
    savings: document.savings ?? '',
  };
}

const changed = () =>
  new RequestError(409, 'quote_changed', 'The quote changed');

/** Turns the quote into a contract, once. */
async function acceptOffer(
  app: App,
  quote: QuoteRow,
  request: z.infer<typeof acceptSchema>
): Promise<void> {
  const today = app.today();
  await transaction(app.pool, async (client) => {
    // A second tab, a recall or an extension may have been faster.
    const current = await quoteIn(client, quote.teamId, quote.id, 'sent');
    if (current.linkVersion !== quote.linkVersion || isExpired(app, current))
      throw changed();

    const options = optionsOf(current, request.options);
    const catalog = await catalogOf(client, current, today);
    const price = priceWith(current, catalog, options);
    if (price.total.firstYear !== request.net) throw changed();

    const offer = await client.query<{ sha256: string }>(
      `SELECT sha256 FROM workspace_sales.quote_documents WHERE quote_id = $1 AND kind = 'offer'`,
      [quote.id]
    );
    await client.query(
      `INSERT INTO workspace_sales.signatures (quote_id, signer_name, strokes, offer_sha256)
       VALUES ($1, $2, $3::jsonb, $4)`,
      [
        quote.id,
        request.name,
        request.strokes && JSON.stringify(request.strokes),
        offer.rows[0]?.sha256 ?? '',
      ]
    );
    // What was not chosen is not part of the contract.
    const signedPrice: Price = {
      ...price,
      optionalLines: [],
      optionalTotal: { month: 0, year: 0, once: 0, firstYear: 0 },
    };
    const selection = withOptions(current.selection, options);
    selection.items = selection.items.filter((item) => !item.optional);
    await client.query(
      `UPDATE workspace_sales.quotes
       SET status = 'accepted', selection = $2::jsonb, price = $3::jsonb,
           decided_at = now(), version = version + 1, updated_at = now()
       WHERE id = $1`,
      [quote.id, JSON.stringify(selection), JSON.stringify(signedPrice)]
    );
    await storeDocument(
      client,
      current,
      'signed',
      await documentOf(
        client,
        current,
        signedPrice,
        current.pricedOn ?? today,
        {
          name: request.name,
          date: today,
          strokes: request.strokes,
        }
      )
    );
    await addEvent(client, quote.id, {
      kind: 'accepted',
      actor: 'customer',
      detail: { name: request.name, options: options.length },
    });

    await orderForQuote(
      client,
      current,
      await productsFor(client, quote.teamId, shippedItems(selection, catalog))
    );

    const isRecurring = price.total.month + price.total.year > 0;
    const earlier = await client.query(
      `SELECT 1 FROM workspace_sales.quotes
       WHERE team_id = $1 AND company_id = $2 AND status = 'accepted' AND id <> $3 LIMIT 1`,
      [quote.teamId, quote.companyId, quote.id]
    );
    const isNewCustomer = isRecurring && earlier.rowCount === 0;
    await planAfterSignature(client, current, isNewCustomer ? 'trial' : 'won');
  });
}

/** Records what the customer wants to know and tells the team. */
async function askTeam(
  app: App,
  quote: QuoteRow,
  about: 'question' | 'extension',
  text?: string
): Promise<void> {
  await transaction(app.pool, async (client) => {
    await quoteIn(client, quote.teamId, quote.id, 'sent', 'accepted');
    const { rows } = await client.query<{ count: number }>(
      `SELECT count(*)::integer AS count FROM workspace_sales.quote_events
       WHERE quote_id = $1 AND actor = 'customer' AND kind IN ('question', 'extension')
         AND created_at > now() - interval '1 day'`,
      [quote.id]
    );
    if ((rows[0]?.count ?? 0) >= dailyMessages)
      throw new RequestError(429, 'too_many', 'Too many messages today');
    await addEvent(client, quote.id, {
      kind: about,
      actor: 'customer',
      detail: text ? { text } : {},
    });
    const message = {
      teamId: quote.teamId,
      quoteId: quote.id,
      payload: { about, ...(text ? { detail: text } : {}) },
    };
    await addTask(client, { ...message, kind: 'message' });
    await addTask(client, { ...message, kind: 'ownerMessage' });
  });
}

/** Counts a visit, not every reload of it. */
async function countView(app: App, quote: QuoteRow): Promise<void> {
  if (quote.status !== 'sent') return;
  const { rows } = await app.pool.query<{ views: number }>(
    `UPDATE workspace_sales.quotes SET views = views + 1, last_viewed_at = now()
     WHERE id = $1 AND (last_viewed_at IS NULL OR last_viewed_at < now() - interval '30 minutes')
     RETURNING views`,
    [quote.id]
  );
  if (rows[0]?.views === 1)
    await addEvent(app.pool, quote.id, { kind: 'opened', actor: 'customer' });
}

async function sendDocument(app: App, quote: QuoteRow): Promise<Response> {
  const { rows } = await app.pool.query<{ pdf: Buffer }>(
    `SELECT pdf FROM workspace_sales.quote_documents
     WHERE quote_id = $1 ORDER BY kind = 'signed' DESC LIMIT 1`,
    [quote.id]
  );
  const pdf = rows[0]?.pdf;
  if (!pdf) throw new RequestError(404, 'not_found', 'No document');
  return new Response(new Uint8Array(pdf), {
    headers: headers('application/pdf', {
      'content-disposition': `inline; filename="${quote.number}.pdf"`,
    }),
  });
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new RequestError(400, 'invalid_request', 'Unexpected request');
}

async function readBody(request: Request, origin: string): Promise<unknown> {
  if (request.headers.get('origin') !== origin)
    throw new RequestError(403, 'wrong_origin', 'Cross-origin request');
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new RequestError(415, 'invalid_request', 'Expected JSON');
  return request.json().catch(() => {
    throw new RequestError(400, 'invalid_request', 'Invalid JSON');
  });
}

async function answer(
  app: App,
  request: Request,
  path: string[]
): Promise<Response> {
  const teamId = await soleTeam(app.pool);
  const [token = '', part = ''] = path;

  if (token === 'assets') {
    if (part === 'theme.css') {
      const { color } = (await readSettings(app.pool, teamId)).settings.company;
      const foreground = textOn(color);
      const highlight = foreground === '#fff' ? color : '#0a0a0c';
      return new Response(
        `:root{--accent:${color};--on-accent:${foreground};--highlight:${highlight}}`,
        {
          headers: headers('text/css; charset=utf-8'),
        }
      );
    }
    const asset =
      Object.hasOwn(assets, part) && assets[part as keyof typeof assets];
    if (!asset || request.method !== 'GET')
      throw new RequestError(404, 'not_found', 'No such file');
    return new Response(asset.body, {
      headers: headers(asset.type, { 'cache-control': 'public, max-age=300' }),
    });
  }

  const quote = await openedQuote(app, app.pool, teamId, token);
  if (!quote) {
    if (request.method !== 'GET') throw changed();
    return page(404, gonePage((await readSettings(app.pool, teamId)).settings));
  }

  if (request.method === 'GET') {
    switch (part) {
      case '':
        return showOffer(app, quote, token);
      case 'document':
        return sendDocument(app, quote);
      case 'logo': {
        const logo = await readLogo(app.pool, teamId);
        if (!logo) break;
        return new Response(new Uint8Array(logo.content), {
          headers: headers(logo.mediaType),
        });
      }
    }
    throw new RequestError(404, 'not_found', 'No such page');
  }

  const body = await readBody(request, app.origin);
  switch (part) {
    case 'seen':
      parse(emptySchema, body);
      await countView(app, quote);
      return json(200, {});
    case 'price':
      return json(
        200,
        await priceOffer(app, quote, parse(priceSchema, body).options)
      );
    case 'question':
      await askTeam(app, quote, 'question', parse(questionSchema, body).text);
      return json(200, {});
    case 'extension':
      parse(emptySchema, body);
      await askTeam(app, quote, 'extension');
      return json(200, {});
    case 'accept':
      await acceptOffer(app, quote, parse(acceptSchema, body));
      return json(200, {});
    default:
      throw new RequestError(404, 'not_found', 'No such action');
  }
}

export async function handleOffer(
  app: App,
  request: Request
): Promise<Response> {
  // ['', 'offer', token, part]
  const [, , ...path] = new URL(request.url).pathname.split('/');
  try {
    if (path.length > 2 || !['GET', 'POST'].includes(request.method))
      throw new RequestError(404, 'not_found', 'No such page');
    return await answer(app, request, path);
  } catch (error) {
    if (error instanceof RequestError)
      return json(error.status, { code: error.code });
    // Never log the address: it is the customer's credential.
    console.error(
      'Offer request failed:',
      error instanceof Error ? error.name : 'unknown'
    );
    return json(503, { code: 'unavailable' });
  }
}
