import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import type { Member } from '../access.ts';
import type { App } from '../app.ts';
import { readCatalog, readCatalogRevision } from '../catalog-store.ts';
import { type Database, transaction } from '../database.ts';
import { RequestError } from '../errors.ts';
import type { Catalog, Selection } from '../shared/catalog.ts';
import { catalogOn, shippedItems } from '../shared/pricing.ts';
import type { countSchema, Product, ProductDraft } from '../shared/stock.ts';

export type StockNeed = { productId: string; quantity: number };

/** Which products some catalogue items ship, and what has no product yet. */
export async function productsFor(
  db: Database,
  teamId: string,
  items: { itemId: string; name: string; quantity: number }[]
): Promise<{ needs: StockNeed[]; unknown: string[] }> {
  const { rows } = await db.query<{
    itemId: string;
    productId: string;
    quantity: number;
  }>(
    `SELECT item_id AS "itemId", product_id AS "productId", quantity
     FROM workspace_sales.product_items WHERE team_id = $1 AND item_id = ANY($2)`,
    [teamId, items.map((item) => item.itemId)]
  );
  const needs = new Map<string, number>();
  const unknown: string[] = [];
  for (const item of items) {
    const parts = rows.filter((row) => row.itemId === item.itemId);
    if (parts.length === 0) unknown.push(`${item.quantity} × ${item.name}`);
    for (const { productId, quantity } of parts)
      needs.set(
        productId,
        (needs.get(productId) ?? 0) + quantity * item.quantity
      );
  }
  return {
    needs: [...needs].map(([productId, quantity]) => ({ productId, quantity })),
    unknown,
  };
}

/** Units in quotes that customers can still sign. */
async function wantedUnits(
  app: App,
  db: Database,
  teamId: string
): Promise<Map<string, number>> {
  const { rows } = await db.query<{
    selection: Selection;
    revision: number;
    pricedOn: string;
  }>(
    `SELECT selection, catalog_revision AS revision, priced_on::text AS "pricedOn"
     FROM workspace_sales.quotes
     WHERE team_id = $1 AND status = 'sent' AND valid_until >= $2`,
    [teamId, app.today()]
  );
  const catalogs = new Map<number, Promise<Catalog>>();
  const wanted = new Map<string, number>();
  for (const { selection, revision, pricedOn } of rows) {
    const catalog =
      catalogs.get(revision) ?? readCatalogRevision(db, teamId, revision);
    catalogs.set(revision, catalog);
    const items = shippedItems(selection, catalogOn(await catalog, pricedOn));
    const { needs } = await productsFor(db, teamId, items);
    for (const { productId, quantity } of needs)
      wanted.set(productId, (wanted.get(productId) ?? 0) + quantity);
  }
  return wanted;
}

export async function listProducts(
  app: App,
  db: Database,
  teamId: string
): Promise<Product[]> {
  const { rows } = await db.query<Omit<Product, 'wanted'>>(
    `SELECT product.id, product.name, product.supplier,
       product.purchase_price AS "purchasePrice", product.minimum,
       product.has_serials AS "hasSerials", product.is_active AS "isActive",
       product.on_hand AS "onHand",
       COALESCE(demand.reserved, 0)::integer AS reserved,
       COALESCE(demand.incoming, 0)::integer AS incoming,
       COALESCE(sold.items, '[]') AS items
     FROM workspace_sales.products product
     LEFT JOIN LATERAL (
       SELECT sum(line.quantity) FILTER (WHERE orders.status IN ('new', 'packing')) AS reserved,
         sum(line.quantity - line.received) FILTER (WHERE orders.status = 'ordered') AS incoming
       FROM workspace_sales.order_lines line
       JOIN workspace_sales.orders orders ON orders.id = line.order_id
       WHERE line.product_id = product.id
     ) demand ON true
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object('itemId', item_id, 'quantity', quantity)
         ORDER BY item_id) AS items
       FROM workspace_sales.product_items WHERE product_id = product.id
     ) sold ON true
     WHERE product.team_id = $1 ORDER BY lower(product.name)`,
    [teamId]
  );
  const wanted = await wantedUnits(app, db, teamId);
  return rows.map((row) => ({ ...row, wanted: wanted.get(row.id) ?? 0 }));
}

export async function saveProduct(
  app: App,
  member: Member,
  id: string | undefined,
  draft: ProductDraft
): Promise<void> {
  const { catalog } = await readCatalog(app.pool, member.teamId);
  const known = new Set(catalog.items.map((item) => item.id));
  if (draft.items.some((item) => !known.has(item.itemId)))
    throw new RequestError(400, 'unknown_item', 'No such catalogue item');

  await transaction(app.pool, async (client) => {
    const productId = id ?? randomUUID();
    const values = [
      productId,
      member.teamId,
      draft.name,
      draft.supplier,
      draft.purchasePrice,
      draft.minimum,
      draft.hasSerials,
      draft.isActive,
    ];
    try {
      const { rowCount } = await client.query(
        id === undefined
          ? `INSERT INTO workspace_sales.products (id, team_id, name, supplier, purchase_price,
               minimum, has_serials, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
          : `UPDATE workspace_sales.products
             SET name = $3, supplier = $4, purchase_price = $5, minimum = $6,
               has_serials = $7, is_active = $8
             WHERE id = $1 AND team_id = $2`,
        values
      );
      if (rowCount !== 1)
        throw new RequestError(404, 'unknown_product', 'No such product');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === '23505')
        throw new RequestError(
          409,
          'name_taken',
          'Another product has this name'
        );
      throw error;
    }
    await client.query(
      'DELETE FROM workspace_sales.product_items WHERE product_id = $1',
      [productId]
    );
    for (const { itemId, quantity } of draft.items)
      await client.query(
        `INSERT INTO workspace_sales.product_items (team_id, item_id, product_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [member.teamId, itemId, productId, quantity]
      );
  });
}

/**
 * Changes what lies on the shelf and writes down why. Callers that move
 * several products do so in the order of their ids, so two never deadlock.
 */
export async function moveStock(
  client: PoolClient,
  movement: {
    teamId: string;
    productId: string;
    quantity: number;
    reason: 'count' | 'received' | 'shipped' | 'returned';
    by: string;
    orderId?: string;
    note?: string;
  }
): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE workspace_sales.products SET on_hand = on_hand + $3
     WHERE id = $1 AND team_id = $2 AND on_hand + $3 >= 0`,
    [movement.productId, movement.teamId, movement.quantity]
  );
  if (rowCount !== 1)
    throw new RequestError(409, 'not_in_stock', 'Not enough in stock');
  await client.query(
    `INSERT INTO workspace_sales.stock_movements
       (product_id, quantity, reason, note, order_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      movement.productId,
      movement.quantity,
      movement.reason,
      movement.note ?? '',
      movement.orderId ?? null,
      movement.by,
    ]
  );
}

/** Corrects the shelf to what someone counted. */
export async function countProduct(
  app: App,
  member: Member,
  productId: string,
  { counted, note }: z.infer<typeof countSchema>
): Promise<void> {
  await transaction(app.pool, async (client) => {
    const { rows } = await client.query<{ onHand: number }>(
      `SELECT on_hand AS "onHand" FROM workspace_sales.products
       WHERE id = $1 AND team_id = $2 FOR UPDATE`,
      [productId, member.teamId]
    );
    const row = rows[0];
    if (!row) throw new RequestError(404, 'unknown_product', 'No such product');
    if (row.onHand === counted) return;
    await moveStock(client, {
      teamId: member.teamId,
      productId,
      quantity: counted - row.onHand,
      reason: 'count',
      by: member.userId,
      note,
    });
  });
}
