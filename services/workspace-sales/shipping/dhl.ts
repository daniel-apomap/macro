// DHL Parcel DE Shipping 2.x and its sign-in (OAuth 2 password grant):
// https://developer.dhl.com/api-reference/parcel-de-shipping-post-parcel-germany-v2
import { z } from 'zod';
import type { Connection } from '../settings-store.ts';
import type { Recipient } from '../shared/quote.ts';
import type { Settings } from '../shared/settings.ts';

export type DhlAccount = {
  mode: 'sandbox' | 'live';
  billingNumber: string;
  labelFormat: Settings['dhl']['labelFormat'];
  connection: Connection<'dhl'>;
};
export type Parcel = {
  /** Printed on the label. DHL wants at least eight characters. */
  reference: string;
  sender: Settings['company'];
  recipient: Recipient;
  /** Centimetres. */
  size: { length: number; width: number; height: number };
  /** Grams. */
  weight: number;
};

/**
 * A refusal, with DHL's own words for what is wrong. Those can name the
 * address, so they go to the person who ships and never into a log.
 */
export class DhlError extends Error {
  readonly code: 'dhl_unreachable' | 'dhl_sign_in' | 'dhl_refused';
  readonly reasons: string[];

  constructor(code: DhlError['code'], reasons: string[] = []) {
    super(code);
    this.code = code;
    this.reasons = reasons;
  }
}

const hosts = {
  live: 'https://api-eu.dhl.com',
  sandbox: 'https://api-sandbox.dhl.com',
};
const domesticParcel = 'V01PAK';
/** The group profile every business account has. */
const profile = 'STANDARD_GRUPPENPROFIL';
const timeoutMs = 20_000;

const tokenSchema = z.object({ access_token: z.string().min(1) });
const statusSchema = z
  .object({ title: z.string().optional(), detail: z.string().optional() })
  .optional();
const answerSchema = z.object({
  status: statusSchema,
  detail: z.string().optional(),
  items: z
    .array(
      z.object({
        shipmentNo: z.string().optional(),
        sstatus: statusSchema,
        label: z.object({ b64: z.string().optional() }).optional(),
        validationMessages: z
          .array(
            z.object({
              validationMessage: z.string().optional(),
              validationState: z.string().optional(),
            })
          )
          .optional(),
      })
    )
    .optional(),
});

/** ISO 3166-1 alpha-3 for the countries a domestic contract reaches. */
const countryCodes: Record<string, string> = { DE: 'DEU' };

const line = (text: string) => text.slice(0, 50);

function address(recipient: Omit<Recipient, 'contact' | 'email'>) {
  const country = countryCodes[recipient.country];
  if (!country) throw new DhlError('dhl_refused', [recipient.country]);
  return {
    name1: line(recipient.company),
    addressStreet: line(recipient.street),
    postalCode: recipient.postalCode,
    city: recipient.city.slice(0, 40),
    country,
  };
}

export type DhlClient = ReturnType<typeof createDhlClient>;

export function createDhlClient(send: typeof fetch = fetch) {
  async function request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await send(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new DhlError('dhl_unreachable');
    }
  }

  async function signIn(account: DhlAccount): Promise<string> {
    const { apiKey, apiSecret, user, password } = account.connection;
    const response = await request(
      `${hosts[account.mode]}/parcel/de/account/auth/ropc/v1/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'password',
          username: user,
          password,
          client_id: apiKey,
          client_secret: apiSecret,
        }).toString(),
      }
    );
    const token = tokenSchema.safeParse(
      await response.json().catch(() => null)
    );
    if (!response.ok || !token.success) throw new DhlError('dhl_sign_in');
    return token.data.access_token;
  }

  async function order(
    account: DhlAccount,
    parcel: Parcel,
    validateOnly: boolean
  ) {
    const token = await signIn(account);
    const query = new URLSearchParams({
      validate: String(validateOnly),
      docFormat: 'PDF',
      includeDocs: 'include',
      printFormat: account.labelFormat,
    });
    const { sender, recipient } = parcel;
    const response = await request(
      `${hosts[account.mode]}/parcel/de/shipping/v2/orders?${query}`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'accept-language': 'de-DE',
        },
        body: JSON.stringify({
          profile,
          shipments: [
            {
              product: domesticParcel,
              billingNumber: account.billingNumber,
              refNo: parcel.reference.slice(0, 35),
              shipper: address({ ...sender, company: sender.name }),
              consignee: {
                ...address(recipient),
                ...(recipient.contact
                  ? { name2: line(recipient.contact) }
                  : {}),
              },
              details: {
                dim: { uom: 'cm', ...parcel.size },
                weight: { uom: 'g', value: parcel.weight },
              },
            },
          ],
        }),
      }
    );
    const answer = answerSchema.safeParse(
      await response.json().catch(() => null)
    );
    const item = answer.data?.items?.[0];
    const reasons = (item?.validationMessages ?? [])
      .filter((message) => message.validationState?.toLowerCase() !== 'warning')
      .flatMap((message) => message.validationMessage ?? []);
    if (!response.ok || !answer.success || !item) {
      const detail =
        item?.sstatus?.detail ??
        answer.data?.status?.detail ??
        answer.data?.detail;
      throw new DhlError(
        'dhl_refused',
        reasons.length > 0 ? reasons : detail ? [detail] : []
      );
    }
    return item;
  }

  return {
    async createLabel(
      account: DhlAccount,
      parcel: Parcel
    ): Promise<{ trackingNumber: string; label: Buffer }> {
      const item = await order(account, parcel, false);
      if (!item.shipmentNo || !item.label?.b64)
        throw new DhlError('dhl_refused');
      return {
        trackingNumber: item.shipmentNo,
        label: Buffer.from(item.label.b64, 'base64'),
      };
    },

    /** Checks account, contract and sender without creating anything. */
    async check(account: DhlAccount, parcel: Parcel): Promise<void> {
      await order(account, parcel, true);
    },

    /** Takes a label back that could not be used after all. */
    async cancelLabel(
      account: DhlAccount,
      trackingNumber: string
    ): Promise<void> {
      const token = await signIn(account);
      const query = new URLSearchParams({ profile, shipment: trackingNumber });
      const response = await request(
        `${hosts[account.mode]}/parcel/de/shipping/v2/orders?${query}`,
        { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }
      );
      await response.body?.cancel();
      if (!response.ok) throw new DhlError('dhl_refused');
    },
  };
}
