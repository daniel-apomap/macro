import type {
  SalesAccess,
  SalesCatalog,
  SalesDevice,
  SalesDeviceDetails,
  SalesForecast,
  SalesOrder,
  SalesOrderDetails,
  SalesPrice,
  SalesStock,
} from '../../../generated/sales/types.gen';
import { unwrap } from '../../utils';
import type { MacroClient } from '../../utils/client';
import { rejectUnknownOptions } from '../../utils/options';
import type { Company } from '../crm/company';
import { type QuoteRecipient, SalesQuote } from './quote';
import { type QuoteContent, selectionFrom } from './selection';

/** A quote to draft for a CRM company. */
export interface DraftQuoteOptions extends QuoteContent {
  company: Company;
  /** Contact, email and address; what is missing comes from the CRM. */
  recipient?: Partial<QuoteRecipient>;
  /** Personal words on the document. */
  note?: string;
  /** The last day a customer can accept, as YYYY-MM-DD. */
  validUntil?: string;
}

/** Which quotes to list. */
export interface QuoteListOptions {
  status?: 'draft' | 'sent' | 'accepted' | 'declined';
  /** Words in the number, company, contact, town or content. */
  search?: string;
}

/** What the sales service knows about one company. */
export interface CompanySalesRecord {
  quotes: SalesQuote[];
  orders: SalesOrder[];
  devices: SalesDevice[];
}

/**
 * Quotes, prices, orders, stock, devices and expected revenue of a
 * self-hosted workspace.
 *
 * @routing Use when a request is about quotes or offers (Angebote), prices, orders, stock, delivered devices or expected revenue; not CRM pipelines, invoices or mail.
 *
 * @agent
 * Amounts are net cents: divide by 100 and say "net". Read
 * `macro.sales.catalog()` before naming a plan or item, and never invent a
 * price: `macro.sales.price()` calculates, with bundles, promotions and
 * purchasing groups applied.
 * You draft; a person sends. `draftQuote` stores a draft and returns its
 * handle: give the user `quote.webUrl()` to check and send it. Sending,
 * recalling, extending, special discounts, releasing or shipping an order,
 * counting stock and changing prices are done by a person in the app; say so
 * and give the link instead of looking for another way.
 * A customer signs through a secret link you never see. To remind a customer,
 * point the user to the quote's page, which writes the mail with the link.
 * `followUps()` lists the quotes worth a call today: `ending` in at most three
 * days, or opened again lately (`interested`).
 * A refusal with `no_permission` or `needs_crm` means the user was not given
 * this area; not even admins have it by themselves. Tell them who manages
 * sales access can turn it on.
 *
 * @mcp-exclude self-hosted workspaces only
 */
export class SalesNamespace {
  constructor(private readonly client: MacroClient) {}

  /** Construct a lazy quote handle. */
  byId(id: string): SalesQuote {
    return SalesQuote.byId(this.client, id);
  }

  /**
   * Which sales areas the user may use: quotes, stock, forecast, discounts, manage.
   *
   * @readonly
   */
  async access(): Promise<SalesAccess['permissions']> {
    return unwrap(await this.client.sales.getSalesAccess()).permissions;
  }

  /**
   * Every plan, item, promotion, purchasing group and bundle with its price in net cents.
   *
   * @readonly
   */
  async catalog(): Promise<SalesCatalog> {
    return unwrap(await this.client.sales.getSalesCatalog()).catalog;
  }

  /**
   * Calculate a price without storing anything; names come from the catalogue.
   *
   * @example
   * ```ts
   * const { total } = await macro.sales.price({
   *   plan: 'Plus',
   *   items: [{ item: 'Terminal', quantity: 2 }],
   * });
   * console.log(`${total.firstYear / 100} EUR net in the first year`);
   * ```
   *
   * @readonly
   */
  async price(content: QuoteContent): Promise<SalesPrice> {
    rejectUnknownOptions('macro.sales.price', content, {
      plan: true,
      billing: true,
      sites: true,
      items: true,
      group: true,
      promotions: true,
    });
    const selection = selectionFrom(content, await this.catalog());
    const answer = unwrap(
      await this.client.sales.priceSalesSelection({ body: { selection } }),
    );
    return answer.price;
  }

  /**
   * The team's quotes, newest first.
   *
   * @readonly
   */
  async quotes(options: QuoteListOptions = {}): Promise<SalesQuote[]> {
    rejectUnknownOptions('macro.sales.quotes', options, {
      status: true,
      search: true,
    });
    const words = (options.search ?? '')
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const { quotes } = unwrap(await this.client.sales.listSalesQuotes());
    return quotes
      .filter(({ status }) => !options.status || status === options.status)
      .filter(({ number, recipient, names }) => {
        const { company, contact, city } = recipient;
        const text = [number, company, contact, city, ...names]
          .join(' ')
          .toLocaleLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((quote) => SalesQuote.fromListed(this.client, quote));
  }

  /**
   * Quotes worth following up today, because they end soon or the customer opened them again.
   *
   * @readonly
   */
  async followUps(): Promise<SalesQuote[]> {
    const { quotes } = unwrap(await this.client.sales.listSalesQuotes());
    return quotes
      .filter(({ followUp }) => followUp !== null)
      .map((quote) => SalesQuote.fromListed(this.client, quote));
  }

  /**
   * Draft a quote for a CRM company; a person checks and sends it in the app.
   *
   * @example
   * ```ts
   * const company = await macro.crm.companyByDomain('example.com');
   * if (!company) throw new Error('No such company');
   * const quote = await macro.sales.draftQuote({
   *   company,
   *   plan: 'Plus',
   *   items: [{ item: 'Terminal', quantity: 2 }],
   * });
   * console.log(quote.webUrl());
   * ```
   *
   * @write
   */
  async draftQuote(options: DraftQuoteOptions): Promise<SalesQuote> {
    rejectUnknownOptions('macro.sales.draftQuote', options, {
      company: true,
      recipient: true,
      note: true,
      validUntil: true,
      plan: true,
      billing: true,
      sites: true,
      items: true,
      group: true,
      promotions: true,
    });
    const { company, recipient, note = '', validUntil } = options;
    const selection = selectionFrom(options, await this.catalog());
    const contact = recipient?.email ? undefined : await firstContact(company);
    const record = unwrap(
      await this.client.sales.createSalesQuote({
        body: {
          companyId: company.id,
          draft: {
            recipient: {
              company: (await company.name()) ?? (await company.domain()) ?? '',
              contact: contact?.name ?? '',
              email: contact?.email ?? '',
              street: '',
              postalCode: '',
              city: '',
              country: 'DE',
              ...recipient,
            },
            selection,
            note,
            discountReason: '',
            validUntil,
          },
        },
      }),
    );
    return SalesQuote.from(this.client, record);
  }

  /**
   * A company's quotes, orders and the devices it has in use.
   *
   * @readonly
   */
  async forCompany(company: Company): Promise<CompanySalesRecord> {
    const { quotes, orders, devices } = unwrap(
      await this.client.sales.getCompanySales({ path: { id: company.id } }),
    );
    return {
      quotes: quotes.map((quote) => SalesQuote.fromListed(this.client, quote)),
      orders,
      devices,
    };
  }

  /**
   * Products with what is on hand and reserved, all orders and every device.
   *
   * @readonly
   */
  async stock(): Promise<SalesStock> {
    return unwrap(await this.client.sales.getSalesStock());
  }

  /**
   * An order from {@link stock} with its address, parcel and serial numbers.
   *
   * @readonly
   */
  async order(order: Pick<SalesOrder, 'id'>): Promise<SalesOrderDetails> {
    return unwrap(
      await this.client.sales.getSalesOrder({ path: { id: order.id } }),
    );
  }

  /**
   * A device from {@link stock} with where it has been.
   *
   * @readonly
   */
  async device(device: Pick<SalesDevice, 'id'>): Promise<SalesDeviceDetails> {
    return unwrap(
      await this.client.sales.getSalesDevice({ path: { id: device.id } }),
    );
  }

  /**
   * Expected revenue for the next twelve months in net cents; open quotes count as likely as past ones were signed.
   *
   * @readonly
   */
  async forecast(): Promise<SalesForecast> {
    return unwrap(await this.client.sales.getSalesForecast());
  }
}

/** The contact the team heard from last, the likeliest one to decide. */
async function firstContact(
  company: Company,
): Promise<{ name?: string; email?: string } | undefined> {
  const contacts = await Promise.all(
    (await company.contacts()).map(async (contact) => ({
      name: await contact.name(),
      email: await contact.email(),
      lastSeen: await contact.lastInteraction(),
    })),
  );
  return contacts
    .filter(({ email }) => email)
    .sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''))[0];
}
