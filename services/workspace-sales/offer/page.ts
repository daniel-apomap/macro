// The page a customer opens from their link. It holds only their own quote:
// no catalogue, no other customer, no session.
import type { DocumentSection, QuoteDocument } from '../shared/document.ts';
import type { Settings } from '../shared/settings.ts';
import {
  type Strokes,
  signaturePath,
  signatureSize,
} from '../shared/signature.ts';
import { type Html, html } from './html.ts';
import { type OfferWords, offerWords } from './words.ts';

export type OfferOption = { itemId: string; title: string; amount: string };

export type OfferView = {
  /** Where the page lives, without a slash at the end. */
  path: string;
  settings: Settings;
  hasLogo: boolean;
  document: QuoteDocument;
  company: string;
  contactName: string;
  contactPerson: string;
  email: string;
  validUntil: string;
  netCents: number;
  net: string;
  gross: string;
  isExpired: boolean;
  options: OfferOption[];
  signed: {
    name: string;
    date: string;
    strokes: Strokes | null;
    ships: boolean;
  } | null;
};

const languageOf = ({ quotes }: Settings) => quotes.language;

function shell(settings: Settings, title: string, body: Html): string {
  const { company } = settings;
  const word = offerWords[languageOf(settings)];
  const links = [
    [company.imprintUrl, word.imprint],
    [company.privacyUrl, word.privacy],
  ].filter(([url]) => url !== '');
  return html`<!doctype html>
<html lang="${languageOf(settings)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light">
<title>${title}</title>
<link rel="license" href="/offer/assets/OFL.txt" title="Inter">
<link rel="stylesheet" href="/offer/assets/theme.css">
<link rel="stylesheet" href="/offer/assets/offer.css">
</head>
<body>
${body}
<footer class="foot"><span>${company.name}</span>${links.map(
    ([url, label]) =>
      html`<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`
  )}</footer>
</body>
</html>`.text;
}

const sectionPart = ({ title, lines }: DocumentSection) => html`<section>
<h2>${title}</h2>
<dl>${lines.map(
  (line) =>
    html`<div class="line"><dt>${line.title}${
      line.detail && html`<small>${line.detail}</small>`
    }</dt><dd>${line.amount}</dd></div>`
)}</dl>
</section>`;

/** The part that changes with the chosen options. */
export const linesPart = (document: QuoteDocument): string =>
  html`${document.sections.map(sectionPart)}`.text;

const brand = (view: OfferView) =>
  view.hasLogo
    ? html`<img class="logo" src="${view.path}/logo" alt="${view.settings.company.name}">`
    : html`<strong class="logo">${view.settings.company.name}</strong>`;

const top = (view: OfferView, word: OfferWords) => html`<header class="top">
${brand(view)}<span class="number">${view.document.title} ${view.document.number}</span>
<a id="back" href="/app/sales" hidden>${word.back}</a>
</header>`;

function signedBody(view: OfferView, word: OfferWords): Html {
  const signed = view.signed;
  if (!signed) return html``;
  return html`${top(view, word)}
<main class="done">
<h1>${word.thanks(signed.name)}</h1>
<p>${word.accepted(signed.date)}${view.email && html` ${word.copyTo(view.email)}`}</p>
${
  signed.strokes &&
  html`<svg class="ink" viewBox="0 0 ${signatureSize.width} ${signatureSize.height}" role="img" aria-label="${word.padLabel}"><path d="${signaturePath(signed.strokes)}"/></svg>`
}
<p><a class="button primary" href="${view.path}/document" target="_blank">${word.downloadSigned}</a></p>
<h2>${word.next}</h2>
<ul class="next">${signed.ships && html`<li>${word.nextShipping}</li>`}<li>${word.nextContact(view.contactPerson)}</li></ul>
${html`${view.document.sections.map(sectionPart)}`}
</main>`;
}

const questionForm = (
  id: string,
  word: OfferWords
) => html`<form id="${id}" class="ask" hidden>
<label>${word.askLabel}<textarea name="text" rows="3" maxlength="1000" required placeholder="${word.askPlaceholder}"></textarea></label>
<button class="button" type="submit">${word.askSend}</button>
</form>`;

function openBody(view: OfferView, word: OfferWords): Html {
  const { document } = view;
  return html`${top(view, word)}
<main class="columns" data-changed="${word.changed}" data-failed="${word.failed}" data-limited="${word.limited}" data-asked="${word.asked}" data-extended="${word.extended}">
<div class="details">
<h1>${word.heading.start} <span>${word.heading.accent}</span> ${word.heading.for} ${view.company}</h1>
<p class="soft">${word.from(view.contactPerson, view.validUntil)}</p>
${
  view.isExpired &&
  html`<div class="notice"><p>${word.expired}</p><button id="extend" class="button" type="button">${word.extend}</button></div>`
}
${document.note && html`<p class="note">${document.note}</p>`}
<div id="lines">${document.sections.map(sectionPart)}</div>
${
  view.options.length > 0 &&
  html`<section><h2>${word.options}</h2>${view.options.map(
    (option) =>
      html`<label class="option"><input type="checkbox" name="option" value="${option.itemId}"${
        view.isExpired && html` disabled`
      }><span>${option.title}<small>${word.optionPrice}</small></span><b>+ ${option.amount}</b></label>`
  )}</section>`
}
<section><h2>${word.terms}</h2><p class="soft">${document.terms.join(' ')}</p></section>
<p class="actions"><a class="button" href="${view.path}/document" target="_blank">${word.download}</a><button id="ask" class="button" type="button" aria-expanded="false" aria-controls="question">${word.ask}</button></p>
${questionForm('question', word)}
<p id="answer" class="answer" role="status"></p>
</div>
<form id="sign" class="card" novalidate>
<div class="summary"><span class="soft">${word.net}</span><p id="net" class="sum" data-cents="${view.netCents}">${view.net}</p>
<span class="soft"><span id="gross">${word.gross(view.gross)}</span></span><p id="savings" class="soft">${document.savings}</p></div>
${
  !view.isExpired &&
  html`<div class="pad"><svg id="pad" viewBox="0 0 ${signatureSize.width} ${signatureSize.height}" aria-hidden="true"><path/></svg><span id="hint">${word.padHint}</span><button id="clear" type="button" hidden>${word.padClear}</button></div>
<label class="check"><input id="typed" type="checkbox"><span>${word.typed}</span></label>
<label>${word.name}<input id="name" autocomplete="name" maxlength="120" value="${view.contactName}"></label>
<label class="check"><input id="confirm" type="checkbox"><span>${word.confirm(view.company)}</span></label>
<button class="button primary" type="submit">${word.accept}</button>
<p id="problem" class="problem" role="alert" data-signature="${word.missingSignature}" data-name="${word.missingName}" data-confirm="${word.missingConfirm}"></p>`
}
</form>
</main>
${
  !view.isExpired &&
  html`<div class="bar"><span><small>${word.net}</small><b id="bar-net">${view.net}</b></span><a class="button primary" href="#sign">${word.toSign}</a></div>`
}
<script type="module" src="/offer/assets/offer.js"></script>`;
}

export function offerPage(view: OfferView): string {
  const word = offerWords[languageOf(view.settings)];
  const { document, settings } = view;
  return shell(
    settings,
    `${document.title} ${document.number}`,
    view.signed ? signedBody(view, word) : openBody(view, word)
  );
}

export function gonePage(settings: Settings): string {
  const word = offerWords[languageOf(settings)];
  return shell(
    settings,
    word.gone,
    html`<main class="done"><h1>${word.gone}</h1><p>${word.goneDetail}</p></main>`
  );
}
