// What an installation configures for its quotes, orders and hand-over to
// Macro. Nothing here is secret: credentials live in `connections`.
import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);
const httpsUrl = z.union([
  z.literal(''),
  z.url({ protocol: /^https$/ }).max(500),
]);
const prefix = z.string().regex(/^[A-Z0-9-]{0,10}$/);

export const languages = ['de', 'en'] as const;

export const mailboxSchema = z.strictObject({ id: z.uuid(), email: z.email() });
export type Mailbox = z.infer<typeof mailboxSchema>;

export const settingsSchema = z.strictObject({
  /** One connected inbox for customer mail. Never use a personal fallback. */
  mailbox: mailboxSchema.nullable().default(null),
  /** The seller, as printed on documents and the customer's page. */
  company: z.strictObject({
    name: text(120),
    street: text(120),
    postalCode: text(12),
    city: text(80),
    /** ISO 3166-1 alpha-2. */
    country: z.string().regex(/^[A-Z]{2}$/),
    email: z.union([z.literal(''), z.email()]),
    phone: text(40),
    /** Register, tax and bank details at the foot of a document. */
    footer: text(600),
    imprintUrl: httpsUrl,
    privacyUrl: httpsUrl,
    color: z.string().regex(/^#[0-9a-f]{6}$/),
  }),
  quotes: z.strictObject({
    prefix,
    /** The lowest number a new quote gets, to go on from an earlier system. */
    firstNumber: z.int().min(1).max(9_999_999),
    validDays: z.int().min(1).max(365),
    taxPercent: z.number().min(0).max(50),
    paymentDays: z.int().min(0).max(120),
    /** Printed below the standard terms. */
    terms: text(4000),
    language: z.enum(languages),
  }),
  orders: z.strictObject({ prefix, supplyPrefix: prefix }),
  /** Where the team hears about signed quotes and shipped orders. */
  channel: z.strictObject({ id: z.uuid(), name: text(200) }).nullable(),
  /** The CRM pipeline whose deals follow the quotes, addressed by name. */
  deal: z
    .strictObject({
      pipelineId: z.uuid(),
      stageField: text(200).min(1),
      amountField: text(200),
      /** Holds the amount's currency; empty when the pipeline has none. */
      currencyField: text(200),
      stages: z.strictObject({
        sent: text(200),
        /** A new customer with a plan; empty to use `won` for them too. */
        trial: text(200),
        won: text(200),
        lost: text(200),
      }),
    })
    .nullable(),
  dhl: z.strictObject({
    /** `sample` prints a label without DHL; `sandbox` is DHL's test system. */
    mode: z.enum(['sample', 'sandbox', 'live']),
    /** What the printer takes: a sheet, or a 103 × 150 mm thermal label. */
    labelFormat: z.enum(['A4', '910-300-400']),
    /** 14 characters from the contract, for domestic parcels. */
    billingNumber: z.union([
      z.literal(''),
      z.string().regex(/^\d{10}[0-9A-Z]{4}$/),
    ]),
  }),
});
export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  mailbox: null,
  company: {
    name: '',
    street: '',
    postalCode: '',
    city: '',
    country: 'DE',
    email: '',
    phone: '',
    footer: '',
    imprintUrl: '',
    privacyUrl: '',
    color: '#1f1f23',
  },
  quotes: {
    prefix: 'A-',
    firstNumber: 1,
    validDays: 14,
    taxPercent: 19,
    paymentDays: 14,
    terms: '',
    language: 'de',
  },
  orders: { prefix: 'B-', supplyPrefix: 'N-' },
  channel: null,
  deal: null,
  dhl: { mode: 'sample', labelFormat: 'A4', billingNumber: '' },
};
