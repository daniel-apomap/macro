import { z } from 'zod';
import type { App } from '../app.ts';
import { plain, postToChannel } from '../quotes/handover.ts';
import { findQuote } from '../quotes/store.ts';
import { readSettings } from '../settings-store.ts';
import type { TaskHandler } from '../tasks.ts';
import { readOrder } from './orders.ts';

const shippedPayload = z.object({ orderId: z.uuid(), shippedBy: z.string() });

const trackingUrl = (number: string) =>
  `https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=${encodeURIComponent(number)}`;

const texts = {
  de: {
    shipped: 'wurde versendet',
    open: 'Öffnen',
    subject: 'Ihre Bestellung ist unterwegs',
    greeting: 'Guten Tag',
    body: 'Ihre Bestellung ist auf dem Weg zu Ihnen:',
    tracking: (carrier: string) => `Sendungsnummer (${carrier}):`,
    closing: 'Viele Grüße',
  },
  en: {
    shipped: 'was shipped',
    open: 'Open',
    subject: 'Your order is on its way',
    greeting: 'Hello',
    body: 'Your order is on its way to you:',
    tracking: (carrier: string) => `Tracking number (${carrier}):`,
    closing: 'Kind regards',
  },
};

export function orderTasks(app: App): Record<string, TaskHandler> {
  return {
    shippedMessage: async ({ teamId, payload }) => {
      const { orderId } = shippedPayload.parse(payload);
      const order = await readOrder(app.pool, teamId, orderId);
      const { settings } = await readSettings(app.pool, teamId);
      const text = texts[settings.quotes.language];
      await postToChannel(
        app,
        teamId,
        `**${plain(order.number)}** ${plain(order.name)} ${text.shipped}. [${text.open}](${app.origin}/app/stock/orders/${order.id})`
      );
    },

    /** Tells the customer how to follow the parcel. */
    shippedMail: async ({ teamId, payload }) => {
      const { orderId, shippedBy } = shippedPayload.parse(payload);
      const order = await readOrder(app.pool, teamId, orderId);
      const { settings } = await readSettings(app.pool, teamId);
      const text = texts[settings.quotes.language];
      const { recipient, trackingNumber, carrier } = order;
      // A sample label has no number, and nothing left the house.
      if (!recipient?.email || !trackingNumber || order.isSample) return;
      if (!app.macro.canSendMail || !settings.mailbox) return;
      const sender = order.quote
        ? (await findQuote(app.pool, teamId, order.quote.id)).ownerId
        : shippedBy;
      const number =
        carrier === 'DHL'
          ? `[${plain(trackingNumber)}](${trackingUrl(trackingNumber)})`
          : plain(trackingNumber);
      const goods = order.lines
        .map((line) => `- ${line.quantity} × ${plain(line.name)}`)
        .join('\n');
      await app.macro.sendMail(sender, settings.mailbox, {
        to: recipient.email,
        name: recipient.contact,
        subject: `${text.subject} (${order.number})`,
        markdown: [
          `${text.greeting} ${plain(recipient.contact || recipient.company)},`,
          text.body,
          goods,
          `${text.tracking(plain(carrier ?? ''))} ${number}`,
          `${text.closing}\n\n${plain(settings.company.name)}`,
        ].join('\n\n'),
      });
    },
  };
}
