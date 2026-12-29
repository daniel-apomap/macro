import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import type { Member } from '../access.ts';
import type { App } from '../app.ts';
import { type Database, transaction } from '../database.ts';
import { RequestError } from '../errors.ts';
import { addEvent, nextNumber } from '../quotes/store.ts';
import { readConnection, readSettings } from '../settings-store.ts';
import type { Recipient } from '../shared/quote.ts';
import type { Settings } from '../shared/settings.ts';
import {
  type newOrderSchema,
  type OrderDetails,
  type OrderStatus,
  type OrderSummary,
  parcelSizes,
  type receiveSchema,
  type ShipOrder,
  type supplySchema,
} from '../shared/stock.ts';
import { type DhlAccount, DhlError, type Parcel } from '../shipping/dhl.ts';
import { sampleLabel } from '../shipping/sample-label.ts';
import { addTask } from '../tasks.ts';
import { cleanSerial, giveDevice } from './devices.ts';
import { moveStock, type StockNeed } from './products.ts';

type OrderRow = Omit<OrderSummary, 'createdAt' | 'shippedAt'> & {
  recipient: Recipient | null;
  note: string;
  quoteId: string | null;
  parentId: string | null;
  hasLabel: boolean;
  isSample: boolean;
  createdAt: Date;
  shippedAt: Date | null;
};

const orderQuery = `SELECT orders.id, orders.number, orders.kind, orders.status,
    orders.company_id AS "companyId",
    COALESCE(orders.recipient ->> 'company', orders.supplier) AS name,
    orders.recipient, orders.note, orders.quote_id AS "quoteId",
    orders.parent_id AS "parentId",
    shipment.carrier, shipment.tracking_number AS "trackingNumber",
    shipment.label IS NOT NULL AS "hasLabel",
    COALESCE(shipment.is_sample, false) AS "isSample",
    orders.created_at AS "createdAt", orders.shipped_at AS "shippedAt",
    COALESCE(contents.lines, '[]') AS lines
  FROM workspace_sales.orders orders
  LEFT JOIN workspace_sales.shipments shipment ON shipment.order_id = orders.id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('productId', line.product_id, 'name', product.name,
      'quantity', line.quantity, 'received', line.received) ORDER BY lower(product.name)) AS lines
    FROM workspace_sales.order_lines line
    JOIN workspace_sales.products product ON product.id = line.product_id
    WHERE line.order_id = orders.id
  ) contents ON true`;

function toSummary(row: OrderRow): OrderSummary {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    status: row.status,
    companyId: row.companyId,
    name: row.name,
    lines: row.lines,
    carrier: row.carrier,
    trackingNumber: row.trackingNumber,
    createdAt: row.createdAt.toISOString(),
    shippedAt: row.shippedAt?.toISOString() ?? null,
  };
}

export async function listOrders(
  db: Database,
  teamId: string,
  companyId?: string
): Promise<OrderSummary[]> {
  const { rows } = await db.query<OrderRow>(
    `${orderQuery}
     WHERE orders.team_id = $1 AND ($2::uuid IS NULL OR orders.company_id = $2::uuid)
     ORDER BY orders.created_at DESC LIMIT 1000`,
    [teamId, companyId ?? null]
  );
  return rows.map(toSummary);
}

async function findOrder(
  db: Database,
  teamId: string,
  id: string
): Promise<OrderRow> {
  const { rows } = await db.query<OrderRow>(
    `${orderQuery} WHERE orders.team_id = $1 AND orders.id = $2`,
    [teamId, id]
  );
  const row = rows[0];
  if (!row) throw new RequestError(404, 'unknown_order', 'No such order');
  return row;
}

export async function readOrder(
  db: Database,
  teamId: string,
  id: string
): Promise<OrderDetails> {
  const row = await findOrder(db, teamId, id);
  const links = await db.query<{ id: string; number: string; role: string }>(
    `SELECT id, number, 'parent' AS role FROM workspace_sales.orders WHERE id = $1
     UNION ALL SELECT id, number, 'rest' FROM workspace_sales.orders WHERE parent_id = $2
     UNION ALL SELECT id, number, 'quote' FROM workspace_sales.quotes WHERE id = $3`,
    [row.parentId, id, row.quoteId]
  );
  const link = (role: string) => {
    const found = links.rows.find((entry) => entry.role === role);
    return found ? { id: found.id, number: found.number } : null;
  };
  const serials = await db.query<{ productId: string; serial: string }>(
    `SELECT DISTINCT device.product_id AS "productId", device.serial
     FROM workspace_sales.device_events event
     JOIN workspace_sales.devices device ON device.id = event.device_id
     WHERE event.order_id = $1 ORDER BY device.serial`,
    [id]
  );
  return {
    ...toSummary(row),
    recipient: row.recipient,
    note: row.note,
    quote: link('quote'),
    parent: link('parent'),
    rest: link('rest'),
    hasLabel: row.hasLabel,
    isSample: row.isSample,
    serials: serials.rows,
  };
}

const changed = () =>
  new RequestError(409, 'order_changed', 'The order has changed');

/** Locks the order and refuses when it is no longer in one of `statuses`. */
async function orderIn(
  client: PoolClient,
  teamId: string,
  id: string,
  ...statuses: OrderStatus[]
): Promise<OrderRow> {
  await client.query(
    'SELECT 1 FROM workspace_sales.orders WHERE id = $1 AND team_id = $2 FOR UPDATE',
    [id, teamId]
  );
  const order = await findOrder(client, teamId, id);
  if (!statuses.includes(order.status)) throw changed();
  return order;
}

async function insertOrder(
  client: PoolClient,
  order: {
    teamId: string;
    kind: 'customer' | 'supply';
    by: string;
    lines: StockNeed[];
    companyId?: string;
    recipient?: Recipient;
    supplier?: string;
    quoteId?: string | null;
    parentId?: string;
    note?: string;
  }
): Promise<{ id: string; number: string }> {
  const { settings } = await readSettings(client, order.teamId);
  const isSupply = order.kind === 'supply';
  const id = randomUUID();
  const number = await nextNumber(
    client,
    order.teamId,
    isSupply ? 'supply' : 'order',
    isSupply ? settings.orders.supplyPrefix : settings.orders.prefix,
    1
  );
  await client.query(
    `INSERT INTO workspace_sales.orders (id, team_id, number, kind, status, company_id,
       recipient, supplier, quote_id, parent_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)`,
    [
      id,
      order.teamId,
      number,
      order.kind,
      isSupply ? 'ordered' : 'new',
      order.companyId ?? null,
      order.recipient ? JSON.stringify(order.recipient) : null,
      order.supplier ?? '',
      order.quoteId ?? null,
      order.parentId ?? null,
      order.note ?? '',
      order.by,
    ]
  );
  const total = new Map<string, number>();
  for (const { productId, quantity } of order.lines)
    total.set(productId, (total.get(productId) ?? 0) + quantity);
  for (const [productId, quantity] of total) {
    // Another team's product must not slip in through its id.
    const { rowCount } = await client.query(
      `INSERT INTO workspace_sales.order_lines (order_id, product_id, quantity)
       SELECT $1, id, $3 FROM workspace_sales.products WHERE id = $2 AND team_id = $4`,
      [id, productId, quantity, order.teamId]
    );
    if (rowCount !== 1)
      throw new RequestError(404, 'unknown_product', 'No such product');
  }
  return { id, number };
}

/** The order a signed quote leads to, with the goods reserved. */
export async function orderForQuote(
  client: PoolClient,
  quote: {
    id: string;
    teamId: string;
    companyId: string;
    recipient: Recipient;
  },
  goods: { needs: StockNeed[]; unknown: string[] }
): Promise<void> {
  if (goods.needs.length + goods.unknown.length === 0) return;
  const { number } = await insertOrder(client, {
    teamId: quote.teamId,
    kind: 'customer',
    by: 'macro',
    companyId: quote.companyId,
    recipient: quote.recipient,
    quoteId: quote.id,
    lines: goods.needs,
    // Items nobody has linked to a product still have to reach the customer.
    note: goods.unknown.join(', '),
  });
  await addEvent(client, quote.id, {
    kind: 'ordered',
    actor: 'macro',
    detail: { number },
  });
}

export async function createOrder(
  app: App,
  member: Member,
  request: z.infer<typeof newOrderSchema>
): Promise<OrderDetails> {
  const { id } = await transaction(app.pool, (client) =>
    insertOrder(client, {
      ...request,
      teamId: member.teamId,
      kind: 'customer',
      by: member.userId,
    })
  );
  return readOrder(app.pool, member.teamId, id);
}

/** Orders goods, with one order for each supplier. */
export async function orderSupply(
  app: App,
  member: Member,
  { lines }: z.infer<typeof supplySchema>
): Promise<number> {
  return transaction(app.pool, async (client) => {
    const { rows } = await client.query<{ id: string; supplier: string }>(
      'SELECT id, supplier FROM workspace_sales.products WHERE team_id = $1 AND id = ANY($2)',
      [member.teamId, lines.map((line) => line.productId)]
    );
    const suppliers = new Map(rows.map((row) => [row.id, row.supplier]));
    const bySupplier = Map.groupBy(lines, (line) => {
      const supplier = suppliers.get(line.productId);
      if (supplier === undefined)
        throw new RequestError(404, 'unknown_product', 'No such product');
      return supplier;
    });
    for (const [supplier, supplierLines] of bySupplier)
      await insertOrder(client, {
        teamId: member.teamId,
        kind: 'supply',
        by: member.userId,
        supplier,
        lines: supplierLines,
      });
    return bySupplier.size;
  });
}

const inIdOrder = <T extends { productId: string }>(lines: T[]): T[] =>
  [...lines].sort((a, b) => a.productId.localeCompare(b.productId));

/** Counts a delivery in. What is missing stays open. */
export async function receiveSupply(
  app: App,
  member: Member,
  id: string,
  { lines }: z.infer<typeof receiveSchema>
): Promise<OrderDetails> {
  await transaction(app.pool, async (client) => {
    await orderIn(client, member.teamId, id, 'ordered');
    for (const { productId, quantity } of inIdOrder(lines)) {
      if (quantity === 0) continue;
      const { rowCount } = await client.query(
        `UPDATE workspace_sales.order_lines SET received = received + $3
         WHERE order_id = $1 AND product_id = $2 AND received + $3 <= quantity`,
        [id, productId, quantity]
      );
      if (rowCount !== 1) throw changed();
      await moveStock(client, {
        teamId: member.teamId,
        productId,
        quantity,
        reason: 'received',
        by: member.userId,
        orderId: id,
      });
    }
    await client.query(
      `UPDATE workspace_sales.orders SET status = 'received'
       WHERE id = $1 AND NOT EXISTS (
         SELECT 1 FROM workspace_sales.order_lines WHERE order_id = $1 AND received < quantity)`,
      [id]
    );
  });
  return readOrder(app.pool, member.teamId, id);
}

const steps = {
  release: { from: ['new'], to: 'packing' },
  pay: { from: ['shipped'], to: 'paid' },
  cancel: { from: ['new', 'packing', 'ordered'], to: 'cancelled' },
} as const satisfies Record<string, { from: OrderStatus[]; to: OrderStatus }>;
export type OrderStep = keyof typeof steps;

export async function moveOrder(
  app: App,
  member: Member,
  id: string,
  step: OrderStep
): Promise<OrderDetails> {
  await transaction(app.pool, async (client) => {
    await orderIn(client, member.teamId, id, ...steps[step].from);
    // Not while someone is printing its label.
    const { rowCount } = await client.query(
      `UPDATE workspace_sales.orders SET status = $2
       WHERE id = $1 AND (shipping_until IS NULL OR shipping_until < now())`,
      [id, steps[step].to]
    );
    if (rowCount !== 1) throw changed();
  });
  return readOrder(app.pool, member.teamId, id);
}

/** Refuses what could not be booked, before a label costs anything. */
async function checkShipment(
  client: PoolClient,
  order: OrderRow,
  request: ShipOrder
): Promise<void> {
  const ordered = new Map(
    order.lines.map((line) => [line.productId, line.quantity])
  );
  if (order.lines.length > 0 && request.lines.length === 0)
    throw new RequestError(409, 'nothing_chosen', 'Nothing to ship');
  const { rows } = await client.query<{
    id: string;
    onHand: number;
    hasSerials: boolean;
  }>(
    `SELECT id, on_hand AS "onHand", has_serials AS "hasSerials"
     FROM workspace_sales.products WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
    [request.lines.map((line) => line.productId)]
  );
  const products = new Map(rows.map((row) => [row.id, row]));
  for (const { productId, quantity } of request.lines) {
    const product = products.get(productId);
    if (!product || quantity > (ordered.get(productId) ?? 0)) throw changed();
    if (quantity > product.onHand)
      throw new RequestError(409, 'not_in_stock', 'Not enough in stock');
    const serials = request.serials.filter(
      (entry) => entry.productId === productId
    );
    if (product.hasSerials && serials.length !== quantity)
      throw new RequestError(409, 'serials_missing', 'Scan every device');
  }
  const serials = request.serials.map((entry) => cleanSerial(entry.serial));
  const isKnown = await client.query(
    `SELECT 1 FROM workspace_sales.devices
     WHERE team_id = (SELECT team_id FROM workspace_sales.orders WHERE id = $1)
       AND serial = ANY($2) AND status <> 'in_stock' LIMIT 1`,
    [order.id, serials]
  );
  if (new Set(serials).size !== serials.length || isKnown.rowCount !== 0)
    throw new RequestError(409, 'serial_taken', 'A serial number is in use');
}

export function dhlAccountOf(
  { dhl }: Settings,
  connection: DhlAccount['connection'] | undefined
): DhlAccount | undefined {
  if (dhl.mode === 'sample') return undefined;
  if (!connection || !dhl.billingNumber)
    throw new RequestError(409, 'dhl_missing', 'DHL is not set up');
  return {
    mode: dhl.mode,
    billingNumber: dhl.billingNumber,
    labelFormat: dhl.labelFormat,
    connection,
  };
}

export function dhlRefusal(error: DhlError): RequestError {
  return new RequestError(
    502,
    error.code,
    error.reasons.join(' ').slice(0, 500)
  );
}

type Shipment = {
  carrier: string;
  trackingNumber: string;
  label: Buffer | null;
  isSample: boolean;
  /** Takes the label back when the order could not be booked after all. */
  undo?: () => Promise<void>;
};

async function getShipment(
  app: App,
  teamId: string,
  order: OrderRow,
  { carrier, recipient }: ShipOrder
): Promise<Shipment> {
  if (carrier.kind === 'other')
    return {
      carrier: carrier.name,
      trackingNumber: carrier.trackingNumber,
      label: null,
      isSample: false,
    };
  const { settings } = await readSettings(app.pool, teamId);
  const account = dhlAccountOf(
    settings,
    await readConnection(app.pool, app.secrets, teamId, 'dhl')
  );
  const parcel = {
    reference: parcelReference(order),
    sender: settings.company,
    recipient,
  };
  if (!account)
    return {
      carrier: 'DHL',
      trackingNumber: '',
      label: await sampleLabel(parcel),
      isSample: true,
    };
  const size =
    parcelSizes.find((entry) => entry.id === carrier.size) ?? parcelSizes[0];
  const full: Parcel = {
    ...parcel,
    size,
    weight: carrier.weight ?? size.weight,
  };
  try {
    const created = await app.dhl.createLabel(account, {
      ...full,
      size: { length: size.length, width: size.width, height: size.height },
    });
    return {
      carrier: 'DHL',
      ...created,
      isSample: account.mode === 'sandbox',
      undo: () => app.dhl.cancelLabel(account, created.trackingNumber),
    };
  } catch (error) {
    if (error instanceof DhlError) throw dhlRefusal(error);
    throw error;
  }
}

/** The order number, padded to the eight characters DHL asks for. */
const parcelReference = (order: { number: string; createdAt: Date }) =>
  `${order.number}-${order.createdAt.toISOString().slice(0, 10).replaceAll('-', '')}`;

/**
 * Gets the label and books the goods out. The carrier is asked outside any
 * transaction, while the order is reserved for this one attempt.
 */
export async function shipOrder(
  app: App,
  member: Member,
  id: string,
  request: ShipOrder
): Promise<OrderDetails> {
  const { teamId, userId } = member;
  const order = await transaction(app.pool, async (client) => {
    const current = await orderIn(client, teamId, id, 'new', 'packing');
    await checkShipment(client, current, request);
    const { rowCount } = await client.query(
      `UPDATE workspace_sales.orders SET shipping_until = now() + interval '2 minutes'
       WHERE id = $1 AND (shipping_until IS NULL OR shipping_until < now())`,
      [id]
    );
    if (rowCount !== 1) throw changed();
    return current;
  });

  let shipment: Shipment | undefined;
  try {
    shipment = await getShipment(app, teamId, order, request);
    await bookShipment(app, member, id, request, shipment);
  } catch (error) {
    await app.pool.query(
      `UPDATE workspace_sales.orders SET shipping_until = NULL
       WHERE id = $1 AND status IN ('new', 'packing')`,
      [id]
    );
    // An unused label is not charged, so a failure here changes nothing.
    await shipment?.undo?.().catch(() => undefined);
    throw error;
  }
  return readOrder(app.pool, teamId, id);
}

async function bookShipment(
  app: App,
  member: Member,
  id: string,
  request: ShipOrder,
  shipment: Shipment
): Promise<void> {
  const { teamId, userId } = member;
  await transaction(app.pool, async (client) => {
    const order = await orderIn(client, teamId, id, 'new', 'packing');
    await checkShipment(client, order, request);
    if (!order.companyId) throw changed();
    const company = { id: order.companyId, name: request.recipient.company };

    for (const { productId, quantity } of inIdOrder(request.lines))
      await moveStock(client, {
        teamId,
        productId,
        quantity: -quantity,
        reason: 'shipped',
        by: userId,
        orderId: id,
      });
    for (const { productId, serial } of request.serials)
      await giveDevice(client, {
        teamId,
        productId,
        serial,
        company,
        actor: userId,
        orderId: id,
      });

    // What does not fit now follows in an order of its own.
    const shipped = new Map(
      request.lines.map((line) => [line.productId, line.quantity])
    );
    const rest = order.lines
      .map(({ productId, quantity }) => ({
        productId,
        quantity: quantity - (shipped.get(productId) ?? 0),
      }))
      .filter((line) => line.quantity > 0);
    if (rest.length > 0) {
      await insertOrder(client, {
        teamId,
        kind: 'customer',
        by: userId,
        companyId: order.companyId,
        recipient: request.recipient,
        quoteId: order.quoteId,
        parentId: id,
        lines: rest,
      });
      await client.query(
        'DELETE FROM workspace_sales.order_lines WHERE order_id = $1',
        [id]
      );
      for (const [productId, quantity] of shipped)
        await client.query(
          `INSERT INTO workspace_sales.order_lines (order_id, product_id, quantity)
           VALUES ($1, $2, $3)`,
          [id, productId, quantity]
        );
    }

    await client.query(
      `INSERT INTO workspace_sales.shipments
         (order_id, carrier, tracking_number, label, is_sample, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        shipment.carrier,
        shipment.trackingNumber,
        shipment.label,
        shipment.isSample,
        userId,
      ]
    );
    await client.query(
      `UPDATE workspace_sales.orders
       SET status = 'shipped', shipped_at = now(), shipping_until = NULL, recipient = $2::jsonb
       WHERE id = $1`,
      [id, JSON.stringify(request.recipient)]
    );
    // Two tasks, so that a mail tried again does not repeat the message.
    const payload = { orderId: id, shippedBy: userId };
    await addTask(client, { teamId, kind: 'shippedMessage', payload });
    await addTask(client, { teamId, kind: 'shippedMail', payload });
  });
}

export async function readLabel(
  db: Database,
  teamId: string,
  id: string
): Promise<{ name: string; pdf: Buffer }> {
  const { rows } = await db.query<{ number: string; label: Buffer }>(
    `SELECT orders.number, shipment.label
     FROM workspace_sales.shipments shipment
     JOIN workspace_sales.orders orders ON orders.id = shipment.order_id
     WHERE orders.team_id = $1 AND orders.id = $2 AND shipment.label IS NOT NULL`,
    [teamId, id]
  );
  const row = rows[0];
  if (!row) throw new RequestError(404, 'no_label', 'No label');
  return { name: `${row.number}-label.pdf`, pdf: row.label };
}
