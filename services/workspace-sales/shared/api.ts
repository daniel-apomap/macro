// What the service answers. The service builds these and the web app checks
// them, so a change on one side fails to compile on the other.
import { z } from 'zod';
import { catalogSchema, selectionSchema } from './catalog.ts';
import { forecastInputSchema, forecastSchema } from './forecast.ts';
import { lineKinds, type Price } from './pricing.ts';
import { quoteStatuses, recipientSchema } from './quote.ts';
import { settingsSchema } from './settings.ts';
import { deviceSchema, orderSummarySchema } from './stock.ts';

const instant = z.iso.datetime();
const totalsSchema = z.object({
  month: z.number(),
  year: z.number(),
  once: z.number(),
  firstYear: z.number(),
});

export const permissionsSchema = z.object({
  quotes: z.boolean(),
  stock: z.boolean(),
  forecast: z.boolean(),
  discounts: z.boolean(),
  manage: z.boolean(),
});
export const accessSchema = z.object({ permissions: permissionsSchema });
export type Access = z.infer<typeof accessSchema>;

export const storedCatalogSchema = z.object({
  /** 0 until the first catalogue is saved. */
  revision: z.number(),
  catalog: catalogSchema,
  savedBy: z.string().nullable(),
  savedAt: z.string().nullable(),
});

const priceLineSchema = z.object({
  key: z.string(),
  kind: z.enum(lineKinds),
  name: z.string(),
  quantity: z.number(),
  freeQuantity: z.number(),
  unitPrice: z.number(),
  firstUnitPrice: z.number().nullable(),
  amount: z.number(),
  billing: z.enum(['month', 'year', 'once']),
  itemId: z.string().nullable(),
});
export const priceSchema = z.object({
  billing: z.enum(['month', 'year']),
  lines: z.array(priceLineSchema),
  total: totalsSchema,
  optionalLines: z.array(priceLineSchema),
  optionalTotal: totalsSchema,
  saved: z.number(),
}) satisfies z.ZodType<Price>;

export const priceRequestSchema = z.strictObject({
  selection: selectionSchema,
});
export const priceAnswerSchema = z.object({
  revision: z.number(),
  /** The day whose prices were used. */
  date: z.iso.date(),
  price: priceSchema,
});

/** The forecast as the app first shows it, without the numbers behind it. */
export const forecastMonthsSchema = forecastSchema.extend({
  provider: forecastInputSchema.shape.provider,
  fetchedAt: forecastInputSchema.shape.fetchedAt,
});
export type ForecastMonths = z.infer<typeof forecastMonthsSchema>;

export const quoteSummarySchema = z.object({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(quoteStatuses),
  companyId: z.uuid(),
  recipient: recipientSchema,
  ownerId: z.string(),
  /** The plan and firm items, for a one-line description. */
  names: z.array(z.string()),
  total: totalsSchema,
  validUntil: z.iso.date(),
  createdAt: instant,
  sentAt: instant.nullable(),
  decidedAt: instant.nullable(),
  views: z.number(),
  lastViewedAt: instant.nullable(),
  signerName: z.string().nullable(),
  /** Why someone should follow up today; null when it can wait. */
  followUp: z.enum(['ending', 'interested']).nullable(),
});
export type QuoteSummary = z.infer<typeof quoteSummarySchema>;

export const quoteListSchema = z.object({
  /** The workspace's day, which decides what has expired. */
  today: z.iso.date(),
  quotes: z.array(quoteSummarySchema),
});
export type QuoteList = z.infer<typeof quoteListSchema>;

const quoteEventSchema = z.object({
  kind: z.string(),
  /** A user id, 'customer' or 'macro'. */
  actor: z.string(),
  /** An agent acted for `actor`. */
  byAgent: z.boolean(),
  detail: z.record(z.string(), z.unknown()),
  at: instant,
});
export type QuoteEvent = z.infer<typeof quoteEventSchema>;

export const quoteDetailsSchema = quoteSummarySchema.extend({
  today: z.iso.date(),
  version: z.number(),
  selection: selectionSchema,
  note: z.string(),
  discountReason: z.string(),
  /** What the customer sees; null while the quote is a draft. */
  price: priceSchema.nullable(),
  /** The day on the document; null while the quote is a draft. */
  documentDate: z.iso.date().nullable(),
  ownerName: z.string(),
  /** Secret: whoever holds it can sign. */
  link: z.string().nullable(),
  signedAt: instant.nullable(),
  events: z.array(quoteEventSchema),
  /** Mail has not yet reported a terminal result. A queued offer is still a draft. */
  mailPending: z.boolean(),
  /** Hand-overs that were given up, such as a deal that no longer exists. */
  failedTasks: z.array(z.string()),
});
export type QuoteDetails = z.infer<typeof quoteDetailsSchema>;

export const settingsAnswerSchema = z.object({
  revision: z.number(),
  settings: settingsSchema,
  hasLogo: z.boolean(),
  /** Which services have credentials, never the credentials. */
  connections: z.array(z.enum(['channel', 'dhl', 'stripe', 'mollie'])),
  canSendMail: z.boolean(),
});
export type SettingsAnswer = z.infer<typeof settingsAnswerSchema>;

/** What the company page shows. Each part needs its own permission. */
export const companySalesSchema = z.object({
  today: z.iso.date(),
  quotes: z.array(quoteSummarySchema),
  orders: z.array(orderSummarySchema),
  devices: z.array(deviceSchema),
});
export type CompanySales = z.infer<typeof companySalesSchema>;

/** A CRM pipeline, as far as the settings offer it for deals. */
export const pipelineSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** What each entry is about; null where entries are free-form rows. */
  recordType: z.enum(['company', 'contact']).nullish(),
  fields: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      options: z.array(z.string()),
      /** For an amount, the field that holds its currency. */
      currencyField: z.string().nullish(),
    })
  ),
});
export type Pipeline = z.infer<typeof pipelineSchema>;

export const pipelineListSchema = z.object({
  pipelines: z.array(pipelineSchema),
});
