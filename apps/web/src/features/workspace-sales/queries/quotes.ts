import { salesRequest } from '@app/lib/service-clients/service-sales/sales';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { z } from 'zod';
import {
  type QuoteDetails,
  type QuoteDraft,
  quoteDetailsSchema,
  quoteListSchema,
} from '../core/quote';

const quotesKey = ['workspace-sales', 'quotes'] as const;
const listKey = [...quotesKey, 'list'] as const;
const quoteKey = (id: string) => [...quotesKey, 'quote', id] as const;

const listOptions = () =>
  queryOptions({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      throwOnErr(() => salesRequest('quotes', quoteListSchema, { signal })),
    // Customers open and sign quotes while the list is on screen.
    refetchInterval: 60_000,
  });

export const useQuotesQuery = () => useQuery(listOptions);

const quoteOptions = (id: string) =>
  queryOptions({
    queryKey: quoteKey(id),
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest(`quotes/${id}`, quoteDetailsSchema, { signal })
      ),
  });

export const useQuoteQuery = (id: Accessor<string>) =>
  useQuery(() => quoteOptions(id()));

/** Shows the answer of a change everywhere the quote appears. */
function keep(quote: QuoteDetails): void {
  queryClient.setQueryData(quoteOptions(quote.id).queryKey, quote);
  void queryClient.invalidateQueries({ queryKey: listKey });
}

const send = (path: string, method: 'POST' | 'PUT', body: object) =>
  throwOnErr(() =>
    salesRequest(path, quoteDetailsSchema, {
      method,
      body: JSON.stringify(body),
    })
  );

export type NewQuote = {
  companyId: string;
  /** Without a last day the service adds the usual number of days. */
  draft: Omit<QuoteDraft, 'validUntil'>;
};

export const useCreateQuote = () =>
  useMutation(() => ({
    mutationFn: (quote: NewQuote) => send('quotes', 'POST', quote),
    onSuccess: keep,
  }));

export const saveQuoteDraft = async (
  id: string,
  change: { version: number; draft: QuoteDraft }
): Promise<QuoteDetails> => {
  const saved = await send(`quotes/${id}`, 'PUT', change);
  keep(saved);
  return saved;
};

export type QuoteAction =
  | { action: 'send'; body: { version: number; via: 'mail' | 'link' | 'sign' } }
  | { action: 'extend'; body: { validUntil: string } }
  | { action: 'decline'; body: { reason: string } }
  | {
      action: 'recall' | 'follow-up' | 'retry';
      body: Record<string, never>;
    };

export const useQuoteAction = (id: Accessor<string>) =>
  useMutation(() => ({
    mutationFn: ({ action, body }: QuoteAction) =>
      send(`quotes/${id()}/${action}`, 'POST', body),
    onSuccess: keep,
    // Someone or the customer was faster; show how things stand.
    onError: () => queryClient.invalidateQueries({ queryKey: quoteKey(id()) }),
  }));

/** Only drafts nobody outside has seen can be deleted. */
export const useDeleteQuote = () =>
  useMutation(() => ({
    mutationFn: (id: string) =>
      throwOnErr(() =>
        salesRequest(`quotes/${id}`, z.object({}), { method: 'DELETE' })
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey }),
  }));

export const reloadQuote = (id: string) =>
  queryClient.invalidateQueries({ queryKey: quoteKey(id) });
