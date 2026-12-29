// The words and amounts of a quote. The PDF, the customer's page and the
// preview in the app all render this, so they cannot say different things.
import type { BillingPeriod } from './catalog.ts';
import type { Price, PriceLine } from './pricing.ts';
import type { Recipient } from './quote.ts';
import type { Settings } from './settings.ts';

export type DocumentLine = {
  key: string;
  title: string;
  detail: string;
  amount: string;
};
export type DocumentSection = { title: string; lines: DocumentLine[] };

export type QuoteDocument = {
  language: Settings['quotes']['language'];
  title: string;
  number: string;
  dates: string;
  recipient: { label: string; lines: string[] };
  sender: { label: string; lines: string[] };
  note: string;
  sections: DocumentSection[];
  /** Offered on top and not part of the totals. */
  options: DocumentSection | null;
  totals: { label: string; amount: string }[];
  savings: string | null;
  terms: string[];
  signature: {
    dateLabel: string;
    date: string;
    nameLabel: string;
    name: string;
  };
  footer: string[];
};

export type QuoteDocumentInput = {
  number: string;
  /** YYYY-MM-DD, like every day here. */
  date: string;
  validUntil: string;
  note: string;
  discountReason: string;
  recipient: Recipient;
  /** The person who looks after the quote. */
  contactPerson: string;
  price: Price;
  settings: Settings;
  signature?: { name: string; date: string };
};

const words = {
  de: {
    title: 'Angebot',
    dates: (date: string, until: string) => `${date}, gültig bis ${until}`,
    recipient: 'Für',
    sender: 'Ihre Ansprechperson',
    billed: {
      year: 'Jährlich im Voraus',
      month: 'Monatlich',
      once: 'Einmalig',
    },
    options: 'Optional, nicht im Preis enthalten',
    unit: {
      year: 'pro Monat, jährlich im Voraus',
      month: 'pro Monat',
      once: 'einmalig',
    },
    free: (count: number) => `davon ${count} gratis`,
    gift: 'gratis',
    first: (price: string) => `das erste Stück ${price}`,
    usage: (count: string, price: string) =>
      `geschätzt ${count} × ${price} pro Monat`,
    bundle: 'Paketpreis, einmalig',
    shipping: 'Versand',
    shippingDetail: 'einmalig je Auftrag',
    recurringDiscount: 'Rabatt auf laufende Kosten',
    onceDiscount: 'Rabatt auf einmalige Kosten',
    net: 'Erstes Jahr netto',
    tax: (percent: string) => `zzgl. ${percent} % MwSt.`,
    gross: 'Erstes Jahr brutto',
    savings: (amount: string) =>
      `Sie sparen im ersten Jahr ${amount} gegenüber den Listenpreisen.`,
    terms: (days: number) => [
      'Alle Preise zzgl. gesetzlicher MwSt.',
      days === 0
        ? 'Zahlbar sofort ohne Abzug.'
        : `Zahlbar innerhalb von ${days} Tagen ohne Abzug.`,
      'Jährliche Positionen werden für 12 Monate im Voraus abgerechnet.',
    ],
    usageTerms:
      'Nutzungsabhängige Positionen werden nach tatsächlicher Menge abgerechnet.',
    contract: 'Mit Ihrer Unterschrift wird dieses Angebot zum Vertrag.',
    signatureDate: 'Datum',
    signatureName: 'Unterschrift',
  },
  en: {
    title: 'Quote',
    dates: (date: string, until: string) => `${date}, valid until ${until}`,
    recipient: 'For',
    sender: 'Your contact',
    billed: { year: 'Yearly in advance', month: 'Monthly', once: 'One-off' },
    options: 'Optional, not included in the price',
    unit: {
      year: 'per month, yearly in advance',
      month: 'per month',
      once: 'one-off',
    },
    free: (count: number) => `${count} of them free`,
    gift: 'free',
    first: (price: string) => `the first one ${price}`,
    usage: (count: string, price: string) =>
      `estimated ${count} × ${price} per month`,
    bundle: 'Bundle price, one-off',
    shipping: 'Shipping',
    shippingDetail: 'once per order',
    recurringDiscount: 'Discount on recurring costs',
    onceDiscount: 'Discount on one-off costs',
    net: 'First year net',
    tax: (percent: string) => `plus ${percent}% VAT`,
    gross: 'First year gross',
    savings: (amount: string) =>
      `You save ${amount} in the first year compared with our list prices.`,
    terms: (days: number) => [
      'All prices plus statutory VAT.',
      days === 0
        ? 'Payable immediately.'
        : `Payable within ${days} days without deduction.`,
      'Yearly items are billed for 12 months in advance.',
    ],
    usageTerms: 'Usage-based items are billed by the actual quantity.',
    contract: 'Your signature turns this quote into a contract.',
    signatureDate: 'Date',
    signatureName: 'Signature',
  },
};

const locales = { de: 'de-DE', en: 'en-GB' } as const;

export function documentFormats(language: Settings['quotes']['language']) {
  const locale = locales[language];
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EUR',
  });
  const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const day = new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return {
    money: (cents: number) => money.format(cents / 100),
    count: (value: number) => count.format(value),
    day: (date: string) => day.format(new Date(`${date}T00:00:00Z`)),
  };
}

export const taxOn = (net: number, taxPercent: number): number =>
  Math.round((net * taxPercent) / 100);

export function quoteDocument(input: QuoteDocumentInput): QuoteDocument {
  const { price, settings, recipient, signature } = input;
  const { company, quotes } = settings;
  const { language } = quotes;
  const word = words[language];
  const { money, count, day } = documentFormats(language);

  function detailOf(line: PriceLine): string {
    const unit = word.unit[line.billing];
    switch (line.kind) {
      case 'usage':
        return word.usage(count(line.quantity), money(line.unitPrice));
      case 'bundle':
        return word.bundle;
      case 'shipping':
        return word.shippingDetail;
      case 'promotion':
        return '';
      case 'recurring_discount':
      case 'once_discount':
        return input.discountReason;
      default: {
        const priced = `${count(line.quantity)} × ${money(line.unitPrice)} ${unit}`;
        const parts = [
          line.quantity === 1 ? `${money(line.unitPrice)} ${unit}` : priced,
        ];
        if (line.firstUnitPrice !== null)
          parts.push(word.first(money(line.firstUnitPrice)));
        if (line.freeQuantity === line.quantity) parts.push(word.gift);
        else if (line.freeQuantity > 0)
          parts.push(word.free(line.freeQuantity));
        return parts.join(', ');
      }
    }
  }

  function titleOf(line: PriceLine): string {
    if (line.kind === 'shipping') return word.shipping;
    if (line.kind === 'recurring_discount') return word.recurringDiscount;
    if (line.kind === 'once_discount') return word.onceDiscount;
    return line.quantity > 1 && line.kind !== 'usage'
      ? `${count(line.quantity)} × ${line.name}`
      : line.name;
  }

  const linesOf = (lines: PriceLine[]): DocumentLine[] =>
    lines.map((line) => ({
      key: line.key,
      title: titleOf(line),
      detail: detailOf(line),
      amount: money(line.amount),
    }));

  const periods: BillingPeriod[] = ['year', 'month', 'once'];
  const net = price.total.firstYear;
  const tax = taxOn(net, quotes.taxPercent);

  return {
    language,
    title: word.title,
    number: input.number,
    dates: word.dates(day(input.date), day(input.validUntil)),
    recipient: {
      label: word.recipient,
      lines: addressLines(recipient),
    },
    sender: {
      label: word.sender,
      lines: [
        input.contactPerson,
        company.name,
        company.street,
        `${company.postalCode} ${company.city}`.trim(),
        company.phone,
        company.email,
      ].filter(Boolean),
    },
    note: input.note,
    sections: periods
      .map((period) => ({
        title: word.billed[period],
        lines: linesOf(price.lines.filter((line) => line.billing === period)),
      }))
      .filter((section) => section.lines.length > 0),
    options:
      price.optionalLines.length > 0
        ? { title: word.options, lines: linesOf(price.optionalLines) }
        : null,
    totals:
      price.lines.length > 0
        ? [
            { label: word.net, amount: money(net) },
            { label: word.tax(count(quotes.taxPercent)), amount: money(tax) },
            { label: word.gross, amount: money(net + tax) },
          ]
        : [],
    savings: price.saved > 0 ? word.savings(money(price.saved)) : null,
    terms: [
      ...word.terms(quotes.paymentDays),
      ...(price.lines.some((line) => line.kind === 'usage')
        ? [word.usageTerms]
        : []),
      ...quotes.terms.split('\n').filter((line) => line.trim() !== ''),
      word.contract,
    ],
    signature: {
      dateLabel: word.signatureDate,
      date: signature ? day(signature.date) : '',
      nameLabel: word.signatureName,
      name: signature?.name ?? '',
    },
    footer: company.footer.split('\n').filter((line) => line.trim() !== ''),
  };
}

export function addressLines(recipient: Recipient): string[] {
  return [
    recipient.company,
    recipient.contact,
    recipient.street,
    `${recipient.postalCode} ${recipient.city}`.trim(),
    recipient.country === 'DE' ? '' : recipient.country,
  ].filter(Boolean);
}
