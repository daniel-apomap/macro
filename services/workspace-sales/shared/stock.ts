import { z } from 'zod';
import { recipientSchema } from './quote.ts';

const instant = z.iso.datetime();
const text = (max: number) => z.string().trim().max(max);
const count = z.int().min(1).max(100_000);

/** What a product is called, costs and belongs to. */
export const productDraftSchema = z.strictObject({
  name: text(120).min(1),
  supplier: text(120),
  /** Net cents. */
  purchasePrice: z.int().min(0).max(100_000_000),
  minimum: z.int().min(0).max(100_000),
  hasSerials: z.boolean(),
  isActive: z.boolean(),
  /** The catalogue items that ship it, and how many of it each. */
  items: z
    .array(z.strictObject({ itemId: z.string().max(60), quantity: count }))
    .max(50),
});
export type ProductDraft = z.infer<typeof productDraftSchema>;

export const productSchema = productDraftSchema.extend({
  id: z.uuid(),
  onHand: z.number(),
  /** Needed by customers' orders that are not shipped. */
  reserved: z.number(),
  /** On its way from a supplier. */
  incoming: z.number(),
  /** In quotes customers can still sign. */
  wanted: z.number(),
});
export type Product = z.infer<typeof productSchema>;

export const freeUnits = (product: Product): number =>
  product.onHand - product.reserved;

/** How many to order so the minimum is free again. */
export const missingUnits = (product: Product): number =>
  product.isActive
    ? Math.max(0, product.minimum - freeUnits(product) - product.incoming)
    : 0;

export const orderStatuses = [
  'new',
  'packing',
  'shipped',
  'paid',
  'ordered',
  'received',
  'cancelled',
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

const orderLineSchema = z.object({
  productId: z.uuid(),
  name: z.string(),
  quantity: z.number(),
  received: z.number(),
});

export const orderSummarySchema = z.object({
  id: z.uuid(),
  number: z.string(),
  kind: z.enum(['customer', 'supply']),
  status: z.enum(orderStatuses),
  companyId: z.uuid().nullable(),
  /** The customer or the supplier. */
  name: z.string(),
  lines: z.array(orderLineSchema),
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  createdAt: instant,
  shippedAt: instant.nullable(),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;

const orderLinkSchema = z.object({ id: z.uuid(), number: z.string() });

export const orderDetailsSchema = orderSummarySchema.extend({
  recipient: recipientSchema.nullable(),
  note: z.string(),
  quote: orderLinkSchema.nullable(),
  /** The order this one completes, and the one that completes this one. */
  parent: orderLinkSchema.nullable(),
  rest: orderLinkSchema.nullable(),
  hasLabel: z.boolean(),
  isSample: z.boolean(),
  serials: z.array(z.object({ productId: z.uuid(), serial: z.string() })),
});
export type OrderDetails = z.infer<typeof orderDetailsSchema>;

export const deviceStatuses = [
  'in_use',
  'return_requested',
  'returning',
  'in_stock',
  'broken',
  'replaced',
] as const;
export type DeviceStatus = (typeof deviceStatuses)[number];

export const deviceSchema = z.object({
  id: z.uuid(),
  serial: z.string(),
  productId: z.uuid(),
  productName: z.string(),
  status: z.enum(deviceStatuses),
  companyId: z.uuid().nullable(),
  companyName: z.string(),
  since: instant,
});
export type Device = z.infer<typeof deviceSchema>;

export const deviceDetailsSchema = deviceSchema.extend({
  events: z.array(
    z.object({
      status: z.enum(deviceStatuses),
      companyName: z.string(),
      orderNumber: z.string().nullable(),
      note: z.string(),
      actor: z.string(),
      at: instant,
    })
  ),
});
export type DeviceDetails = z.infer<typeof deviceDetailsSchema>;

/** The whole of the stock pages in one answer. */
export const stockSchema = z.object({
  products: z.array(productSchema),
  orders: z.array(orderSummarySchema),
  devices: z.array(deviceSchema),
});
export type Stock = z.infer<typeof stockSchema>;

/** Where a device can go from each state. */
export const nextDeviceStatuses: Record<DeviceStatus, DeviceStatus[]> = {
  in_use: ['return_requested', 'broken', 'replaced'],
  return_requested: ['returning', 'in_use'],
  returning: ['in_stock', 'broken'],
  in_stock: ['broken'],
  broken: ['in_stock', 'replaced'],
  replaced: ['returning'],
};

/** The parcel sizes offered while packing, in centimetres and grams. */
export const parcelSizes = [
  { id: 's', length: 25, width: 18, height: 10, weight: 1000 },
  { id: 'm', length: 38, width: 30, height: 14, weight: 3000 },
  { id: 'l', length: 45, width: 35, height: 20, weight: 8000 },
] as const;

export const shipOrderSchema = z.strictObject({
  lines: z
    .array(z.strictObject({ productId: z.uuid(), quantity: count }))
    .max(200),
  serials: z
    .array(z.strictObject({ productId: z.uuid(), serial: text(80).min(1) }))
    .max(1000),
  recipient: recipientSchema,
  carrier: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('dhl'),
      size: z.enum(['s', 'm', 'l']),
      /** Grams; the size's usual weight when left out. */
      weight: z.int().min(10).max(31_500).optional(),
    }),
    z.strictObject({
      kind: z.literal('other'),
      name: text(80).min(1),
      trackingNumber: text(80),
    }),
  ]),
});
export type ShipOrder = z.infer<typeof shipOrderSchema>;

export const newOrderSchema = z.strictObject({
  companyId: z.uuid(),
  recipient: recipientSchema,
  note: text(1000),
  lines: shipOrderSchema.shape.lines.min(1),
});
export const supplySchema = z.strictObject({
  lines: newOrderSchema.shape.lines,
});
export const receiveSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        quantity: z.int().min(0).max(100_000),
      })
    )
    .max(200),
});
export const countSchema = z.strictObject({
  counted: z.int().min(0).max(1_000_000),
  note: text(200).min(1),
});
export const newDeviceSchema = z.strictObject({
  productId: z.uuid(),
  serial: text(80).min(1),
  /** A device a customer already has, from before Macro. */
  company: z.strictObject({ id: z.uuid(), name: text(200).min(1) }).nullable(),
});
export const deviceChangeSchema = z.strictObject({
  status: z.enum(deviceStatuses),
  note: text(200),
});
