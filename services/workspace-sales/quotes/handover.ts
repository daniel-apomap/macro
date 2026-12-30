// What a quote changes elsewhere in Macro: its deal, a channel message, and a
// mail to the customer. Each runs as a task, so it arrives even when the other
// service is down for a while.
import { z } from 'zod';
import type { App } from '../app.ts';
import { type FieldValue, MacroError } from '../macro.ts';
import { readConnection, readSettings } from '../settings-store.ts';
import { documentFormats } from '../shared/document.ts';
import type { Settings } from '../shared/settings.ts';
import { addTask, type TaskHandler } from '../tasks.ts';
import { postToPerson } from './personal-channel.ts';
import { deliverQuoteMail, findQuote, type QuoteRow } from './store.ts';

const dealPayload = z.object({
  outcome: z.enum(['sent', 'won', 'trial', 'lost']),
});
const messagePayload = z.object({
  about: z.enum(['accepted', 'question', 'extension']),
  detail: z.string().optional(),
});
const reminderPayload = z.object({ validUntil: z.string() });

type Deal = NonNullable<Settings['deal']>;

/** The stages a deal can still move on from. */
function isOpen(stage: unknown, { stages }: Deal): boolean {
  const closed = [stages.trial, stages.won, stages.lost].filter(Boolean);
  // A select field reads as a list of its labels.
  const labels = Array.isArray(stage) ? stage.map(String) : [];
  return !labels.some((label) => closed.includes(label));
}

function dealFields(deal: Deal, stage: string, quote: QuoteRow): FieldValue[] {
  const set: FieldValue[] = [];
  if (stage) set.push({ field: deal.stageField, value: stage });
  if (deal.amountField && quote.price)
    set.push({
      field: deal.amountField,
      value: (quote.price.total.firstYear / 100).toFixed(2),
    });
  if (deal.amountField && deal.currencyField)
    set.push({ field: deal.currencyField, value: 'EUR' });
  return set;
}

async function addDeal(
  app: App,
  quote: QuoteRow,
  pipelineId: string,
  set: FieldValue[]
): Promise<string> {
  const { ownerId, companyId, recipient } = quote;
  const pipelines = await app.macro.listPipelines(ownerId);
  const pipeline = pipelines.find(({ id }) => id === pipelineId);
  if (!pipeline || pipeline.recordType)
    return app.macro.addDeal(ownerId, pipelineId, companyId, set);
  // Free-form rows are not linked to a company, so the title names it.
  const title = pipeline.fields[0]?.name;
  const named =
    title && set.every(({ field }) => field !== title)
      ? [{ field: title, value: recipient.company }, ...set]
      : set;
  return app.macro.addDeal(ownerId, pipelineId, null, named);
}

/** Moves the quote's deal, or adds one when the company has none open. */
async function moveDeal(app: App, quote: QuoteRow, outcome: string) {
  const { settings } = await readSettings(app.pool, quote.teamId);
  const { deal } = settings;
  if (!deal) return;
  const stage =
    outcome === 'trial'
      ? deal.stages.trial || deal.stages.won
      : deal.stages[outcome as 'sent' | 'won' | 'lost'];
  const set = dealFields(deal, stage, quote);
  if (set.length === 0) return;

  // The quote keeps its deal, so a later step never moves another one.
  if (quote.dealPipelineId === deal.pipelineId && quote.dealEntryId) {
    await app.macro.updateDeal(
      quote.ownerId,
      deal.pipelineId,
      quote.dealEntryId,
      set
    );
    return;
  }
  const existing = await app.macro.companyDeals(
    quote.ownerId,
    deal.pipelineId,
    quote.companyId
  );
  const open = existing.find((entry) => {
    const field = Object.entries(entry.fields).find(
      ([name]) => name.toLowerCase() === deal.stageField.toLowerCase()
    );
    return isOpen(field?.[1].value, deal);
  });
  let entryId = open?.entryId;
  if (entryId)
    await app.macro.updateDeal(quote.ownerId, deal.pipelineId, entryId, set);
  else entryId = await addDeal(app, quote, deal.pipelineId, set);
  await app.pool.query(
    `UPDATE workspace_sales.quotes SET deal_pipeline_id = $2, deal_entry_id = $3 WHERE id = $1`,
    [quote.id, deal.pipelineId, entryId]
  );
}

const texts = {
  de: {
    channel: 'Meine Angebote',
    accepted: 'wurde unterschrieben',
    question: 'hat eine Frage',
    extension: 'möchte eine Verlängerung',
    ends: (date: string) =>
      `läuft am ${date} ab und ist noch nicht unterschrieben`,
    open: 'Öffnen',
    mail: (quote: QuoteRow, link: string, seller: string) => ({
      subject: `Ihr unterschriebenes Angebot ${quote.number}`,
      markdown: `Guten Tag ${quote.recipient.contact || quote.recipient.company},\n\nvielen Dank für Ihren Auftrag. Das unterschriebene Angebot können Sie hier jederzeit ansehen und herunterladen:\n\n[Angebot ${quote.number}](${link})\n\nWir melden uns zu den nächsten Schritten.\n\nViele Grüße\n\n${seller}`,
    }),
  },
  en: {
    channel: 'My quotes',
    accepted: 'was signed',
    question: 'has a question',
    extension: 'asks for more time',
    ends: (date: string) => `ends on ${date} and is not signed yet`,
    open: 'Open',
    mail: (quote: QuoteRow, link: string, seller: string) => ({
      subject: `Your signed quote ${quote.number}`,
      markdown: `Hello ${quote.recipient.contact || quote.recipient.company},\n\nthank you for your order. You can view and download the signed quote here at any time:\n\n[Quote ${quote.number}](${link})\n\nWe will be in touch about the next steps.\n\nKind regards\n\n${seller}`,
    }),
  },
};

/** Markdown that shows typed text as it is: names can hold any character. */
export const plain = (text: string) =>
  text.replace(/[\\`*_{}[\]()#+\-.!|<>~@]/g, '\\$&').replace(/\s+/g, ' ');

/**
 * Posts in the team's channel, without prices: more people read it. Answers
 * whether the team has one.
 */
export async function postToChannel(
  app: App,
  teamId: string,
  content: string
): Promise<boolean> {
  const { settings } = await readSettings(app.pool, teamId);
  const bot = await readConnection(app.pool, app.secrets, teamId, 'channel');
  if (!settings.channel || bot?.channelId !== settings.channel.id) return false;
  await app.macro.postMessage(bot.channelId, bot.token, content);
  return true;
}

export function quoteTasks(app: App): Record<string, TaskHandler> {
  const quoteOf = (task: { teamId: string; quoteId: string | null }) => {
    if (!task.quoteId) throw new MacroError('no_quote');
    return findQuote(app.pool, task.teamId, task.quoteId);
  };
  const languageOf = async (teamId: string) =>
    (await readSettings(app.pool, teamId)).settings.quotes.language;
  const linkTo = (quote: QuoteRow) =>
    `${app.origin}/app/sales/quotes/${quote.id}`;
  const messageOf = async (
    quote: QuoteRow,
    { about, detail }: z.infer<typeof messagePayload>
  ) => {
    const text = texts[await languageOf(quote.teamId)];
    const quoted = detail ? `\n\n> ${plain(detail)}` : '';
    return `**${plain(quote.number)}** ${plain(quote.recipient.company)} ${text[about]}. [${text.open}](${linkTo(quote)})${quoted}`;
  };
  const tellOwner = async (quote: QuoteRow, content: string) =>
    postToPerson(
      app,
      quote.teamId,
      quote.ownerId,
      texts[await languageOf(quote.teamId)].channel,
      content
    );

  return {
    quoteMail: (task) => deliverQuoteMail(app, task),
    deal: async (task) => {
      const { outcome } = dealPayload.parse(task.payload);
      await moveDeal(app, await quoteOf(task), outcome);
    },

    message: async (task) => {
      const payload = messagePayload.parse(task.payload);
      const quote = await quoteOf(task);
      const content = await messageOf(quote, payload);
      if (await postToChannel(app, task.teamId, content)) return;
      // Without a team channel the owner hears of a signature. What a
      // customer asks reaches them through a task of its own.
      if (payload.about === 'accepted') await tellOwner(quote, content);
    },

    /** The customer waits for an answer, so this never depends on settings. */
    ownerMessage: async (task) => {
      const quote = await quoteOf(task);
      await tellOwner(
        quote,
        await messageOf(quote, messagePayload.parse(task.payload))
      );
    },

    reminder: async (task) => {
      const { validUntil } = reminderPayload.parse(task.payload);
      const quote = await quoteOf(task);
      // Signed, recalled or extended since the reminder was planned.
      if (quote.status !== 'sent' || quote.validUntil !== validUntil) return;
      const language = await languageOf(task.teamId);
      const text = texts[language];
      const day = documentFormats(language).day(validUntil);
      const content = `**${plain(quote.number)}** ${plain(quote.recipient.company)} ${text.ends(day)}. [${text.open}](${linkTo(quote)})`;
      if (!(await postToChannel(app, task.teamId, content)))
        await tellOwner(quote, content);
    },

    mail: async (task) => {
      const quote = await quoteOf(task);
      if (!app.macro.canSendMail || !quote.recipient.email) return;
      const { settings } = await readSettings(app.pool, task.teamId);
      if (!settings.mailbox) return;
      const link = `${app.origin}/offer/${app.secrets.linkToken(quote.id, quote.linkVersion)}`;
      const mail = texts[settings.quotes.language].mail(
        quote,
        link,
        settings.company.name
      );
      await app.macro.sendMail(quote.ownerId, settings.mailbox, {
        to: quote.recipient.email,
        name: quote.recipient.contact,
        ...mail,
      });
    },
  };
}

/** Follows a signature: the deal, the team and the customer's copy. */
export async function planAfterSignature(
  db: Parameters<typeof addTask>[0],
  quote: QuoteRow,
  outcome: 'won' | 'trial'
): Promise<void> {
  const base = { teamId: quote.teamId, quoteId: quote.id };
  await addTask(db, { ...base, kind: 'deal', payload: { outcome } });
  await addTask(db, {
    ...base,
    kind: 'message',
    payload: { about: 'accepted' },
  });
  await addTask(db, { ...base, kind: 'mail' });
}
