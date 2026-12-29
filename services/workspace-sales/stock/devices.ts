import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import type { Member } from '../access.ts';
import type { App } from '../app.ts';
import { type Database, transaction } from '../database.ts';
import { RequestError } from '../errors.ts';
import {
  type Device,
  type DeviceDetails,
  type DeviceStatus,
  type deviceChangeSchema,
  type newDeviceSchema,
  nextDeviceStatuses,
} from '../shared/stock.ts';
import { moveStock } from './products.ts';

type DeviceRow = Omit<Device, 'since'> & { since: Date };

const deviceColumns = `device.id, device.serial, device.product_id AS "productId",
  product.name AS "productName", device.status, device.company_id AS "companyId",
  device.company_name AS "companyName", device.since
  FROM workspace_sales.devices device
  JOIN workspace_sales.products product ON product.id = device.product_id`;

const toDevice = (row: DeviceRow): Device => ({
  ...row,
  since: row.since.toISOString(),
});

/** Scanners and people write the same number differently. */
export const cleanSerial = (serial: string) =>
  serial.trim().replace(/\s+/g, '').toUpperCase();

export async function listDevices(
  db: Database,
  teamId: string,
  companyId?: string
): Promise<Device[]> {
  const { rows } = await db.query<DeviceRow>(
    `SELECT ${deviceColumns}
     WHERE device.team_id = $1 AND ($2::uuid IS NULL OR device.company_id = $2::uuid)
     ORDER BY device.since DESC LIMIT 5000`,
    [teamId, companyId ?? null]
  );
  return rows.map(toDevice);
}

export async function readDevice(
  db: Database,
  teamId: string,
  id: string
): Promise<DeviceDetails> {
  const { rows } = await db.query<DeviceRow>(
    `SELECT ${deviceColumns} WHERE device.team_id = $1 AND device.id = $2`,
    [teamId, id]
  );
  const row = rows[0];
  if (!row) throw new RequestError(404, 'unknown_device', 'No such device');
  const events = await db.query<
    Omit<DeviceDetails['events'][number], 'at'> & { at: Date }
  >(
    `SELECT event.status, event.company_name AS "companyName", event.note, event.actor,
       orders.number AS "orderNumber", event.created_at AS at
     FROM workspace_sales.device_events event
     LEFT JOIN workspace_sales.orders orders ON orders.id = event.order_id
     WHERE event.device_id = $1 ORDER BY event.id DESC LIMIT 100`,
    [id]
  );
  return {
    ...toDevice(row),
    events: events.rows.map((event) => ({
      ...event,
      at: event.at.toISOString(),
    })),
  };
}

async function addDeviceEvent(
  client: PoolClient,
  deviceId: string,
  event: {
    status: DeviceStatus;
    companyName: string;
    actor: string;
    note?: string;
    orderId?: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO workspace_sales.device_events
       (device_id, status, company_name, order_id, note, actor)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      deviceId,
      event.status,
      event.companyName,
      event.orderId ?? null,
      event.note ?? '',
      event.actor,
    ]
  );
}

const taken = () =>
  new RequestError(409, 'serial_taken', 'This serial number is in use');

/**
 * Hands a unit to a customer. A serial number that is known must be back in
 * stock first: it never moves from one customer to the next unnoticed.
 */
export async function giveDevice(
  client: PoolClient,
  device: {
    teamId: string;
    productId: string;
    serial: string;
    company: { id: string; name: string };
    actor: string;
    orderId?: string;
  }
): Promise<void> {
  const serial = cleanSerial(device.serial);
  const { rows } = await client.query<{
    id: string;
    productId: string;
    status: DeviceStatus;
  }>(
    `SELECT id, product_id AS "productId", status FROM workspace_sales.devices
     WHERE team_id = $1 AND serial = $2 FOR UPDATE`,
    [device.teamId, serial]
  );
  const known = rows[0];
  if (
    known &&
    (known.status !== 'in_stock' || known.productId !== device.productId)
  )
    throw taken();

  const id = known?.id ?? randomUUID();
  await client.query(
    known
      ? `UPDATE workspace_sales.devices
         SET status = 'in_use', company_id = $2, company_name = $3, since = now() WHERE id = $1`
      : `INSERT INTO workspace_sales.devices
           (id, company_id, company_name, team_id, product_id, serial, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'in_use')`,
    known
      ? [id, device.company.id, device.company.name]
      : [
          id,
          device.company.id,
          device.company.name,
          device.teamId,
          device.productId,
          serial,
        ]
  );
  await addDeviceEvent(client, id, {
    status: 'in_use',
    companyName: device.company.name,
    actor: device.actor,
    ...(device.orderId ? { orderId: device.orderId } : {}),
  });
}

/** Records a unit that exists already. The count on the shelf stays as it is. */
export async function addDevice(
  app: App,
  member: Member,
  { productId, serial, company }: z.infer<typeof newDeviceSchema>
): Promise<void> {
  await transaction(app.pool, async (client) => {
    const product = await client.query(
      `SELECT 1 FROM workspace_sales.products
       WHERE id = $1 AND team_id = $2 AND has_serials`,
      [productId, member.teamId]
    );
    if (product.rowCount !== 1)
      throw new RequestError(404, 'unknown_product', 'No such product');
    const existing = await client.query(
      'SELECT 1 FROM workspace_sales.devices WHERE team_id = $1 AND serial = $2',
      [member.teamId, cleanSerial(serial)]
    );
    if (existing.rowCount !== 0) throw taken();
    if (company) {
      await giveDevice(client, {
        teamId: member.teamId,
        productId,
        serial,
        company,
        actor: member.userId,
      });
      return;
    }
    const id = randomUUID();
    await client.query(
      `INSERT INTO workspace_sales.devices (id, team_id, product_id, serial, status)
       VALUES ($1, $2, $3, $4, 'in_stock')`,
      [id, member.teamId, productId, cleanSerial(serial)]
    );
    await addDeviceEvent(client, id, {
      status: 'in_stock',
      companyName: '',
      actor: member.userId,
    });
  });
}

/** Moves a device along, and the shelf with it when it leaves or returns. */
export async function changeDevice(
  app: App,
  member: Member,
  id: string,
  { status, note }: z.infer<typeof deviceChangeSchema>
): Promise<void> {
  await transaction(app.pool, async (client) => {
    const { rows } = await client.query<{
      productId: string;
      status: DeviceStatus;
      companyName: string;
    }>(
      `SELECT product_id AS "productId", status, company_name AS "companyName"
       FROM workspace_sales.devices WHERE id = $1 AND team_id = $2 FOR UPDATE`,
      [id, member.teamId]
    );
    const device = rows[0];
    if (!device)
      throw new RequestError(404, 'unknown_device', 'No such device');
    if (!nextDeviceStatuses[device.status].includes(status))
      throw new RequestError(409, 'device_changed', 'The device moved on');

    const arrives = status === 'in_stock';
    const leaves = device.status === 'in_stock';
    if (arrives || leaves)
      await moveStock(client, {
        teamId: member.teamId,
        productId: device.productId,
        quantity: arrives ? 1 : -1,
        reason: arrives ? 'returned' : 'count',
        by: member.userId,
        note,
      });
    await client.query(
      `UPDATE workspace_sales.devices
       SET status = $2, since = now(),
         company_id = CASE WHEN $2 = 'in_stock' THEN NULL ELSE company_id END,
         company_name = CASE WHEN $2 = 'in_stock' THEN '' ELSE company_name END
       WHERE id = $1`,
      [id, status]
    );
    await addDeviceEvent(client, id, {
      status,
      companyName: device.companyName,
      actor: member.userId,
      note,
    });
  });
}
