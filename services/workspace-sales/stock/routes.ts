import { z } from 'zod';
import { type Permission, requirePermission } from '../access.ts';
import type { App } from '../app.ts';
import { listQuotes } from '../quotes/store.ts';
import { parseBody, pdfResponse, type Route } from '../router.ts';
import type { CompanySales } from '../shared/api.ts';
import {
  countSchema,
  deviceChangeSchema,
  newDeviceSchema,
  newOrderSchema,
  productDraftSchema,
  receiveSchema,
  type Stock,
  shipOrderSchema,
  supplySchema,
} from '../shared/stock.ts';
import { addDevice, changeDevice, listDevices, readDevice } from './devices.ts';
import {
  createOrder,
  listOrders,
  moveOrder,
  type OrderStep,
  orderSupply,
  readLabel,
  readOrder,
  receiveSupply,
  shipOrder,
} from './orders.ts';
import { countProduct, listProducts, saveProduct } from './products.ts';

const nothing = z.strictObject({});

const allowed =
  (run: Route['run'], ...anyOf: Permission[]): Route['run'] =>
  async (call) => {
    requirePermission(call.member, ...anyOf);
    return run(call);
  };

const stockOf = async (app: App, teamId: string): Promise<Stock> => ({
  products: await listProducts(app, app.pool, teamId),
  orders: await listOrders(app.pool, teamId),
  devices: await listDevices(app.pool, teamId),
});

const stepRoute = (step: OrderStep): Route => ({
  method: 'POST',
  path: `/sales/orders/:id/${step}`,
  by: 'person',
  run: allowed(({ app, member, id, body }) => {
    parseBody(nothing, body);
    return moveOrder(app, member, id, step);
  }, 'stock'),
});

export const stockRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/stock',
    by: 'person, script or agent',
    run: allowed(({ app, member }) => stockOf(app, member.teamId), 'stock'),
  },
  {
    method: 'GET',
    path: '/sales/companies/:id',
    by: 'person, script or agent',
    run: allowed(
      async ({ app, member, id }): Promise<CompanySales> => {
        const { quotes, stock } = member.permissions;
        return {
          today: app.today(),
          quotes: quotes
            ? (await listQuotes(app.pool, member.teamId, app.today(), id))
                .quotes
            : [],
          orders: stock ? await listOrders(app.pool, member.teamId, id) : [],
          devices: await listDevices(app.pool, member.teamId, id),
        };
      },
      'quotes',
      'stock'
    ),
  },
  {
    method: 'POST',
    path: '/sales/products',
    by: 'person or script',
    run: allowed(async ({ app, member, body }) => {
      await saveProduct(
        app,
        member,
        undefined,
        parseBody(productDraftSchema, body)
      );
      return stockOf(app, member.teamId);
    }, 'stock'),
  },
  {
    method: 'PUT',
    path: '/sales/products/:id',
    by: 'person or script',
    run: allowed(async ({ app, member, id, body }) => {
      await saveProduct(app, member, id, parseBody(productDraftSchema, body));
      return stockOf(app, member.teamId);
    }, 'stock'),
  },
  {
    method: 'POST',
    path: '/sales/products/:id/count',
    by: 'person or script',
    run: allowed(async ({ app, member, id, body }) => {
      await countProduct(app, member, id, parseBody(countSchema, body));
      return stockOf(app, member.teamId);
    }, 'stock'),
  },
  {
    method: 'POST',
    path: '/sales/orders',
    by: 'person',
    run: allowed(
      ({ app, member, body }) =>
        createOrder(app, member, parseBody(newOrderSchema, body)),
      'stock'
    ),
  },
  {
    method: 'POST',
    path: '/sales/orders/supply',
    by: 'person or script',
    run: allowed(async ({ app, member, body }) => {
      await orderSupply(app, member, parseBody(supplySchema, body));
      return stockOf(app, member.teamId);
    }, 'stock'),
  },
  {
    method: 'GET',
    path: '/sales/orders/:id',
    by: 'person, script or agent',
    run: allowed(
      ({ app, member, id }) => readOrder(app.pool, member.teamId, id),
      'stock'
    ),
  },
  stepRoute('release'),
  stepRoute('pay'),
  stepRoute('cancel'),
  {
    method: 'POST',
    path: '/sales/orders/:id/ship',
    by: 'person',
    run: allowed(
      ({ app, member, id, body }) =>
        shipOrder(app, member, id, parseBody(shipOrderSchema, body)),
      'stock'
    ),
  },
  {
    method: 'POST',
    path: '/sales/orders/:id/receive',
    by: 'person or script',
    run: allowed(
      ({ app, member, id, body }) =>
        receiveSupply(app, member, id, parseBody(receiveSchema, body)),
      'stock'
    ),
  },
  {
    method: 'GET',
    path: '/sales/orders/:id/label',
    by: 'person',
    run: allowed(async ({ app, member, id }) => {
      const { name, pdf } = await readLabel(app.pool, member.teamId, id);
      return pdfResponse(name, pdf);
    }, 'stock'),
  },
  {
    method: 'POST',
    path: '/sales/devices',
    by: 'person or script',
    run: allowed(async ({ app, member, body }) => {
      await addDevice(app, member, parseBody(newDeviceSchema, body));
      return stockOf(app, member.teamId);
    }, 'stock'),
  },
  {
    method: 'GET',
    path: '/sales/devices/:id',
    by: 'person, script or agent',
    run: allowed(
      ({ app, member, id }) => readDevice(app.pool, member.teamId, id),
      'quotes',
      'stock'
    ),
  },
  {
    method: 'POST',
    path: '/sales/devices/:id/status',
    by: 'person or script',
    run: allowed(async ({ app, member, id, body }) => {
      await changeDevice(app, member, id, parseBody(deviceChangeSchema, body));
      return readDevice(app.pool, member.teamId, id);
    }, 'stock'),
  },
];
