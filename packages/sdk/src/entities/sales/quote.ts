import type {
  SalesQuoteDetails,
  SalesQuote as SalesQuoteRecord,
} from '../../../generated/sales/types.gen';
import { unwrap } from '../../utils';
import type { MacroClient } from '../../utils/client';
import { rejectUnknownOptions } from '../../utils/options';
import { Company } from '../crm/company';
import { MacroEntity } from '../entity';
import { User } from '../users/user';
import { type QuoteContent, selectionFrom } from './selection';

/** Whom a quote is for, as printed on it. */
export type QuoteRecipient = SalesQuoteDetails['recipient'];

/** Changes to a draft; what is left out stays as it is. */
export interface QuoteChanges extends QuoteContent {
  /** Contact, email and address; fields left out stay as they are. */
  recipient?: Partial<QuoteRecipient>;
  /** Personal words on the document. */
  note?: string;
  /** The last day a customer can accept, as YYYY-MM-DD. */
  validUntil?: string;
}

const contentKeys = [
  'plan',
  'billing',
  'sites',
  'items',
  'group',
  'promotions',
] as const satisfies readonly (keyof QuoteContent)[];

/**
 * A quote of a self-hosted workspace. Amounts are net cents.
 *
 * @mcp-exclude self-hosted workspaces only
 */
export class SalesQuote extends MacroEntity<SalesQuoteDetails> {
  /** Quote handle by id. Details load on first access. */
  static byId(client: MacroClient, id: string): SalesQuote {
    return new SalesQuote(client, id);
  }

  /** Quote from an API record (pre-seeded, no fetch). */
  static from(client: MacroClient, data: SalesQuoteDetails): SalesQuote {
    return new SalesQuote(client, data.id, data);
  }

  /** Quote from a listing, which leaves out its content and history. */
  static fromListed(client: MacroClient, data: SalesQuoteRecord): SalesQuote {
    return new SalesQuote(client, data.id).withListed(data);
  }

  protected async fetch(): Promise<SalesQuoteDetails> {
    return unwrap(
      await this.client.sales.getSalesQuote({ path: { id: this.id } }),
    );
  }

  /** The number on the document, such as `A-0334`. */
  readonly number = this.field('number');

  /** `draft`, `sent`, `accepted` or `declined`; a sent one past `validUntil` has expired. */
  readonly status = this.field('status');

  /** Name, contact and address as printed on the quote. */
  readonly recipient = this.field('recipient');

  /** The CRM company it is for. */
  readonly company = this.mappedField('companyId', (id) =>
    Company.byId(this.client, id),
  );

  /** The person who looks after it. */
  readonly owner = this.mappedField('ownerId', (id) =>
    User.byId(this.client, id),
  );

  /** What it sells, for one line of text. */
  readonly names = this.field('names');

  /** Net cents per month, per year, once and in the first year. */
  readonly total = this.field('total');

  /** The last day a customer can accept, as YYYY-MM-DD. */
  readonly validUntil = this.field('validUntil');

  /** When it went to the customer. */
  readonly sentAt = this.field('sentAt');

  /** When the customer accepted or declined. */
  readonly decidedAt = this.field('decidedAt');

  /** How often the customer opened it. */
  readonly views = this.field('views');

  /** When the customer last opened it. */
  readonly lastViewedAt = this.field('lastViewedAt');

  /** Why someone should follow up today: it is `ending` or the customer is `interested`. */
  readonly followUp = this.field('followUp');

  /** What was chosen, by catalogue id. */
  readonly selection = this.field('selection');

  /** Every line with its amount; undefined while the quote is a draft. */
  readonly price = this.field('price');

  /** What happened to it, newest first. */
  readonly history = this.field('events');

  /**
   * Change a draft; a quote that was sent stays as it is until a person
   * recalls it in the app. Naming a plan or items replaces the whole choice.
   *
   * @write
   */
  async edit(changes: QuoteChanges): Promise<this> {
    rejectUnknownOptions('quote.edit', changes, {
      plan: true,
      billing: true,
      sites: true,
      items: true,
      group: true,
      promotions: true,
      recipient: true,
      note: true,
      validUntil: true,
    });

    // Read again: the version guards against overwriting someone's edit.
    const current = await this.fetch();
    const isNewContent = contentKeys.some((key) => changes[key] !== undefined);
    const selection = isNewContent
      ? selectionFrom(
          changes,
          unwrap(await this.client.sales.getSalesCatalog()).catalog,
        )
      : current.selection;
    await this.mutate((client) =>
      client.sales.saveSalesQuote({
        path: { id: this.id },
        body: {
          version: current.version,
          draft: {
            recipient: { ...current.recipient, ...changes.recipient },
            selection,
            note: changes.note ?? current.note,
            discountReason: current.discountReason,
            validUntil: changes.validUntil ?? current.validUntil,
          },
        },
      }),
    );
    return this;
  }

  /**
   * The quote's page in the app, where a person sends it; hand it to users.
   *
   * @readonly
   */
  webUrl(): string {
    return `${this.client.webAppUrl}/app/sales/quotes/${this.id}`;
  }

  /** Identity, loaded detail and {@link webUrl}, so serialized handles carry their link. */
  override toJSON() {
    return { ...super.toJSON(), url: this.webUrl() };
  }
}
