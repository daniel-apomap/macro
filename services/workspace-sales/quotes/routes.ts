import { z } from 'zod';
import { requirePermission } from '../access.ts';
import { type Call, parseBody, pdfResponse, type Route } from '../router.ts';
import {
  createQuote,
  createQuoteSchema,
  declineQuote,
  declineQuoteSchema,
  deleteQuote,
  extendQuote,
  extendQuoteSchema,
  listQuotes,
  noteFollowUp,
  readDocument,
  readQuote,
  recallQuote,
  retryTasks,
  saveQuote,
  saveQuoteSchema,
  sendQuote,
  sendQuoteSchema,
} from './store.ts';

const nothing = z.strictObject({});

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
    by: 'person or agent',
    run: withQuotes(({ app, member }) =>
      listQuotes(app.pool, member.teamId, app.today())
    ),
  },
  {
    method: 'POST',
    path: '/sales/quotes',
    by: 'person or agent',
    run: withQuotes(({ app, member, body }) =>
      createQuote(app, member, parseBody(createQuoteSchema, body))
    ),
  },
  {
    method: 'GET',
    path: '/sales/quotes/:id',
    by: 'person or agent',
    run: withQuotes(({ app, member, id }) =>
      readQuote(app, app.pool, member.teamId, id)
    ),
  },
  {
    method: 'PUT',
    path: '/sales/quotes/:id',
    by: 'person or agent',
    run: withQuotes(({ app, member, id, body }) =>
      saveQuote(app, member, id, parseBody(saveQuoteSchema, body))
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
    run: withQuotes(({ app, member, id, body }) => {
      parseBody(nothing, body);
      return noteFollowUp(app, member, id);
    }),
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
