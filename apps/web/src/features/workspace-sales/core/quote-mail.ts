import { documentFormats, type QuoteDetails, type Settings } from './quote';

type Mail = { subject: string; body: string };

/** Mails to the customer, in the language of the document. */
const texts = {
  de: {
    greeting: (name: string) => (name ? `Guten Tag ${name},` : 'Guten Tag,'),
    offerSubject: (number: string) => `Unser Angebot ${number}`,
    offer: (link: string, until: string) =>
      `vielen Dank für Ihr Interesse. Unser Angebot können Sie hier in Ruhe ansehen, Optionen dazuwählen und direkt online annehmen:\n\n${link}\n\nEs gilt bis zum ${until}. Das PDF finden Sie auch im Anhang.\n\nBei Fragen antworten Sie einfach auf diese E-Mail.`,
    followUpSubject: (number: string) => `Ihr Angebot ${number}`,
    opened: 'haben Sie noch Fragen zu unserem Angebot?',
    unopened: 'ist unser Angebot gut bei Ihnen angekommen?',
    until: (until: string) => `Es gilt noch bis zum ${until}.`,
    expired:
      'Es ist inzwischen abgelaufen, gern verlängern wir es für Sie. Sagen Sie einfach kurz Bescheid.',
    followUp: (link: string) =>
      `Hier kommen Sie direkt dorthin:\n\n${link}\n\nGern gehen wir die Punkte auch kurz am Telefon durch. Wann passt es Ihnen?`,
    closing: 'Viele Grüße',
  },
  en: {
    greeting: (name: string) => (name ? `Hello ${name},` : 'Hello,'),
    offerSubject: (number: string) => `Our quote ${number}`,
    offer: (link: string, until: string) =>
      `thank you for your interest. You can look at our quote, add options and accept it online here:\n\n${link}\n\nIt is valid until ${until}. The PDF is attached as well.\n\nIf you have any questions, simply reply to this email.`,
    followUpSubject: (number: string) => `Your quote ${number}`,
    opened: 'do you have any questions about our quote?',
    unopened: 'did our quote reach you?',
    until: (until: string) => `It is valid until ${until}.`,
    expired:
      'It has expired by now, but we are happy to extend it. Just let us know.',
    followUp: (link: string) =>
      `You can open it here:\n\n${link}\n\nWe are also happy to go through it on the phone. When would suit you?`,
    closing: 'Kind regards',
  },
};

export function offerMail(quote: QuoteDetails, settings: Settings): Mail {
  const text = texts[settings.quotes.language];
  const { day } = documentFormats(settings.quotes.language);
  return {
    subject: text.offerSubject(quote.number),
    body: [
      text.greeting(quote.recipient.contact),
      text.offer(quote.link ?? '', day(quote.validUntil)),
      `${text.closing}\n${quote.ownerName}`,
    ].join('\n\n'),
  };
}

/** A reminder that fits what the customer has done so far. */
export function followUpMail(quote: QuoteDetails, settings: Settings): Mail {
  const text = texts[settings.quotes.language];
  const { day } = documentFormats(settings.quotes.language);
  const isExpired = quote.validUntil < quote.today;
  return {
    subject: text.followUpSubject(quote.number),
    body: [
      text.greeting(quote.recipient.contact),
      `${quote.views > 0 ? text.opened : text.unopened} ${isExpired ? text.expired : text.until(day(quote.validUntil))}`,
      text.followUp(quote.link ?? ''),
      `${text.closing}\n${quote.ownerName}`,
    ].join('\n\n'),
  };
}
