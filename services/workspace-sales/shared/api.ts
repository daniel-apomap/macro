// What the service answers. The service builds these and the web app checks
// them, so a change on one side fails to compile on the other.
import { z } from 'zod';
import { selectionSchema } from './catalog.ts';
import type { Price } from './pricing.ts';
import { quoteStatuses, recipientSchema } from './quote.ts';
import { settingsSchema } from './settings.ts';

const instant = z.iso.datetime();
const totalsSchema = z.object({
  month: z.number(),
  year: z.number(),
  once: z.number(),
  firstYear: z.number(),
});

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
  price: z.custom<Price>((value) => typeof value === 'object').nullable(),
  /** The day on the document; null while the quote is a draft. */
  documentDate: z.iso.date().nullable(),
  ownerName: z.string(),
  /** Secret: whoever holds it can sign. */
  link: z.string().nullable(),
  signedAt: instant.nullable(),
  events: z.array(quoteEventSchema),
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
