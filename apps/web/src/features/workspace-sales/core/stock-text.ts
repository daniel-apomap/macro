import { type TranslationKey, t } from '@app/lib/i18n';
import type { StatusTone } from '../components/status-text';
import type { DeviceStatus, OrderStatus, OrderSummary } from './stock';

export const orderStatusTexts: Record<
  OrderStatus,
  { tone: StatusTone; text: TranslationKey }
> = {
  new: { tone: 'info', text: 'stock.orderNew' },
  packing: { tone: 'warning', text: 'stock.orderPacking' },
  shipped: { tone: 'good', text: 'stock.orderShipped' },
  paid: { tone: 'good', text: 'stock.orderPaid' },
  ordered: { tone: 'info', text: 'stock.orderOrdered' },
  received: { tone: 'good', text: 'stock.orderReceived' },
  cancelled: { tone: 'neutral', text: 'stock.orderCancelled' },
};

export const deviceStatusTexts: Record<
  DeviceStatus,
  { tone: StatusTone; text: TranslationKey; action: TranslationKey }
> = {
  in_use: {
    tone: 'good',
    text: 'stock.deviceInUse',
    action: 'stock.moveInUse',
  },
  return_requested: {
    tone: 'warning',
    text: 'stock.deviceReturnRequested',
    action: 'stock.moveReturnRequested',
  },
  returning: {
    tone: 'info',
    text: 'stock.deviceReturning',
    action: 'stock.moveReturning',
  },
  in_stock: {
    tone: 'neutral',
    text: 'stock.deviceInStock',
    action: 'stock.moveInStock',
  },
  broken: {
    tone: 'bad',
    text: 'stock.deviceBroken',
    action: 'stock.moveBroken',
  },
  replaced: {
    tone: 'neutral',
    text: 'stock.deviceReplaced',
    action: 'stock.moveReplaced',
  },
};

/** The contents in one line, such as "2 × Reader, 6 × Cover". */
export const contentsText = (order: Pick<OrderSummary, 'lines'>): string =>
  order.lines.length > 0
    ? order.lines.map((line) => `${line.quantity} × ${line.name}`).join(', ')
    : t('stock.noProducts');
