import { salesRequest } from '@app/lib/service-clients/service-sales/sales';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { companySalesSchema } from '../core/quote';
import {
  type DeviceStatus,
  deviceDetailsSchema,
  type OrderDetails,
  orderDetailsSchema,
  type ProductDraft,
  type ShipOrder,
  type Stock,
  stockSchema,
} from '../core/stock';

const stockKey = ['workspace-sales', 'stock'] as const;
const orderKey = (id: string) => [...stockKey, 'order', id] as const;
const deviceKey = (id: string) => [...stockKey, 'device', id] as const;

const stockOptions = () =>
  queryOptions({
    queryKey: [...stockKey, 'all'] as const,
    queryFn: ({ signal }) =>
      throwOnErr(() => salesRequest('stock', stockSchema, { signal })),
    // Signed quotes bring new orders while the page is open.
    refetchInterval: 60_000,
  });
export const useStockQuery = () => useQuery(stockOptions);

const orderOptions = (id: string) =>
  queryOptions({
    queryKey: orderKey(id),
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest(`orders/${id}`, orderDetailsSchema, { signal })
      ),
  });
export const useOrderQuery = (id: Accessor<string>) =>
  useQuery(() => orderOptions(id()));

const deviceOptions = (id: string) =>
  queryOptions({
    queryKey: deviceKey(id),
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest(`devices/${id}`, deviceDetailsSchema, { signal })
      ),
  });
export const useDeviceQuery = (id: Accessor<string>) =>
  useQuery(() => deviceOptions(id()));

const companyOptions = (id: string) =>
  queryOptions({
    queryKey: ['workspace-sales', 'company', id] as const,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest(`companies/${id}`, companySalesSchema, { signal })
      ),
  });
/** Everything the sales service knows about a company. */
export const useCompanySalesQuery = (id: Accessor<string>) =>
  useQuery(() => companyOptions(id()));

type LineInput = { productId: string; quantity: number };

/** Changes that answer with the whole stock. */
export type StockChange =
  | { path: 'products'; body: ProductDraft }
  | { path: `products/${string}`; method: 'PUT'; body: ProductDraft }
  | {
      path: `products/${string}/count`;
      body: { counted: number; note: string };
    }
  | { path: 'orders/supply'; body: { lines: LineInput[] } }
  | {
      path: 'devices';
      body: {
        productId: string;
        serial: string;
        company: { id: string; name: string } | null;
      };
    };

export const useChangeStock = () =>
  useMutation(() => ({
    mutationFn: (change: StockChange): Promise<Stock> =>
      throwOnErr(() =>
        salesRequest(change.path, stockSchema, {
          method: 'method' in change ? change.method : 'POST',
          body: JSON.stringify(change.body),
        })
      ),
    onSuccess: (stock) =>
      queryClient.setQueryData(stockOptions().queryKey, stock),
    onError: () => queryClient.invalidateQueries({ queryKey: stockKey }),
  }));

export type OrderAction =
  | { action: 'release' | 'pay' | 'cancel'; body: Record<string, never> }
  | { action: 'ship'; body: ShipOrder }
  | { action: 'receive'; body: { lines: LineInput[] } };

const keepOrder = (order: OrderDetails) => {
  queryClient.setQueryData(orderOptions(order.id).queryKey, order);
  return queryClient.invalidateQueries({
    queryKey: stockOptions().queryKey,
  });
};

export const useOrderAction = () =>
  useMutation(() => ({
    mutationFn: ({ id, action, body }: OrderAction & { id: string }) =>
      throwOnErr(() =>
        salesRequest(`orders/${id}/${action}`, orderDetailsSchema, {
          method: 'POST',
          body: JSON.stringify(body),
        })
      ),
    onSuccess: keepOrder,
    onError: () => queryClient.invalidateQueries({ queryKey: stockKey }),
  }));

export const useCreateOrder = () =>
  useMutation(() => ({
    mutationFn: (order: {
      companyId: string;
      recipient: ShipOrder['recipient'];
      note: string;
      lines: LineInput[];
    }) =>
      throwOnErr(() =>
        salesRequest('orders', orderDetailsSchema, {
          method: 'POST',
          body: JSON.stringify(order),
        })
      ),
    onSuccess: keepOrder,
  }));

export const useMoveDevice = (id: Accessor<string>) =>
  useMutation(() => ({
    mutationFn: (change: { status: DeviceStatus; note: string }) =>
      throwOnErr(() =>
        salesRequest(`devices/${id()}/status`, deviceDetailsSchema, {
          method: 'POST',
          body: JSON.stringify(change),
        })
      ),
    onSuccess: (device) => {
      queryClient.setQueryData(deviceKey(device.id), device);
      return queryClient.invalidateQueries({
        queryKey: stockOptions().queryKey,
      });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: stockKey }),
  }));
