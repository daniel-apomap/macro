import { z } from 'zod';
import { type Catalog, type Selection, selectionSchema } from './catalog.ts';

const text = (max: number) => z.string().trim().max(max);

/** Whom a quote or parcel is for, kept as it was when it was written. */
export const recipientSchema = z.strictObject({
  company: text(200).min(1),
  contact: text(200),
  email: z.union([z.literal(''), z.email()]),
  street: text(200),
  postalCode: text(12),
  city: text(120),
  country: z.string().regex(/^[A-Z]{2}$/),
});
export type Recipient = z.infer<typeof recipientSchema>;

/** The service supplies the recipient and inserts the signing link between the two parts. */
export const customerMailSchema = z.strictObject({
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\r\n]+$/),
  beforeLink: text(8000).min(1),
  afterLink: text(8000),
});
export type CustomerMail = z.infer<typeof customerMailSchema>;

export const offerAttachmentSchema = z.strictObject({
  draftId: z.uuid(),
  generation: z.int().nonnegative(),
  attachmentId: z.uuid(),
});
export type OfferAttachment = z.infer<typeof offerAttachmentSchema>;

export const quoteDraftSchema = z.strictObject({
  recipient: recipientSchema,
  selection: selectionSchema,
  /** Personal words on the document. */
  note: text(2000),
  /** Why a special discount was given, printed next to it. */
  discountReason: text(200),
  validUntil: z.iso.date(),
});
export type QuoteDraft = z.infer<typeof quoteDraftSchema>;

export const quoteStatuses = ['draft', 'sent', 'accepted', 'declined'] as const;
export type QuoteStatus = (typeof quoteStatuses)[number];

export const emptySelection: Selection = {
  planId: null,
  billing: 'year',
  sites: 1,
  usage: 0,
  items: [],
  groupId: null,
  promotionIds: [],
  useBundles: true,
  recurringDiscount: null,
  onceDiscount: null,
};

/** The selection once the customer has added some of its options. */
export function withOptions(
  selection: Selection,
  itemIds: string[]
): Selection {
  return {
    ...selection,
    items: selection.items.map((item) =>
      itemIds.includes(item.itemId) ? { ...item, optional: false } : item
    ),
  };
}

/** What a quote sells, for lists: the plan and its firm items. */
export function selectionNames(
  selection: Selection,
  catalog: Catalog
): string[] {
  const plan = catalog.plans.find((entry) => entry.id === selection.planId);
  const items = selection.items
    .filter((chosen) => !chosen.optional)
    .flatMap((chosen) => {
      const item = catalog.items.find((entry) => entry.id === chosen.itemId);
      if (!item) return [];
      return chosen.quantity > 1
        ? `${chosen.quantity} × ${item.name}`
        : item.name;
    });
  return plan ? [plan.name, ...items] : items;
}

export function hasSpecialDiscount(selection: Selection): boolean {
  const { recurringDiscount, onceDiscount } = selection;
  return recurringDiscount !== null || onceDiscount !== null;
}

export const createQuoteSchema = z.strictObject({
  companyId: z.uuid(),
  /** The CRM pipeline entry it was started from, which it then moves. */
  deal: z
    .strictObject({ pipelineId: z.uuid(), entryId: z.uuid() })
    .optional(),
  draft: quoteDraftSchema.partial({ validUntil: true }),
});
export const saveQuoteSchema = z.strictObject({
  /** The version this edit started from. */
  version: z.int().min(1),
  draft: quoteDraftSchema,
});
