import { z } from 'zod';
import { requirePermission } from '../access.ts';
import { type Call, parseBody, pdfResponse, type Route } from '../router.ts';
import type { QuoteDetails } from '../shared/api.ts';
import { createQuoteSchema, saveQuoteSchema } from '../shared/quote.ts';
import {
  createQuote,
  declineQuote,
  declineQuoteSchema,
  deleteQuote,
  extendQuote,
  extendQuoteSchema,
  followUpSchema,
  listQuotes,
  readDocument,
  readQuote,
  recallQuote,
  retryTasks,
  saveQuote,
  sendFollowUp,
  sendQuote,
  sendQuoteSchema,
} from './store.ts';

const nothing = z.strictObject({});

/**
 * Whoever holds the link can sign, so it goes to people only. An agent that
 * should remind a customer leaves the link to the app's own mail.
 */
const forCaller = async (
  { member }: Call,
  quote: Promise<QuoteDetails>
): Promise<QuoteDetails> =>
  member.byAgent ? { ...(await quote), link: null } : quote;

const withQuotes =
  (run: Route['run']): Route['run'] =>
  async (call: Call) => {
    requirePermission(call.member, 'quotes');
    return run(call);
  };

export const quoteRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/quotes',
    by: 'person, script or agent',
    run: withQuotes(({ app, member }) =>
      listQuotes(app.pool, member.teamId, app.today())
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes',
    by: 'person, script or agent',
    run: withQuotes((call) =>
      forCaller(
        call,
        createQuote(
          call.app,
          call.member,
          parseBody(createQuoteSchema, call.body)
        )
      )
    ),
  },
  {
    method: 'GET',
    path: '/sales/quotes/:id',
    by: 'person, script or agent',
    run: withQuotes((call) =>
      forCaller(
        call,
        readQuote(call.app, call.app.pool, call.member.teamId, call.id)
      )
    ),
  },
  {
    method: 'PUT',
    path: '/sales/quotes/:id',
    by: 'person, script or agent',
    run: withQuotes((call) =>
      forCaller(
        call,
        saveQuote(
          call.app,
          call.member,
          call.id,
          parseBody(saveQuoteSchema, call.body)
        )
      )
    ),
  },
  {
    method: 'DELETE',
    path: '/sales/quotes/:id',
    by: 'person',
    run: withQuotes(async ({ app, member, id }) => {
      await deleteQuote(app, member, id);
      return {};
    }),
  },
  {
    method: 'GET',
    path: '/sales/quotes/:id/document',
    by: 'person',
    run: withQuotes(async ({ app, member, id }) => {
      const { name, pdf } = await readDocument(app, member.teamId, id);
      return pdfResponse(name, pdf);
    }),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/send',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) =>
      sendQuote(app, member, id, parseBody(sendQuoteSchema, body))
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/recall',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) => {
      parseBody(nothing, body);
      return recallQuote(app, member, id);
    }),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/extend',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) =>
      extendQuote(app, member, id, parseBody(extendQuoteSchema, body))
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/decline',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) =>
      declineQuote(app, member, id, parseBody(declineQuoteSchema, body))
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/follow-up',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) =>
      sendFollowUp(app, member, id, parseBody(followUpSchema, body))
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes/:id/retry',
    by: 'person',
    run: withQuotes(({ app, member, id, body }) => {
      parseBody(nothing, body);
      return retryTasks(app, member, id);
    }),
  },
];
