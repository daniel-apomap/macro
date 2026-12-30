import {
  salesFile,
  salesRequest,
} from '@app/lib/service-clients/service-sales/sales';
import { fireAndForget } from '@core/util/fireAndForget';
import { throwOnErr } from '@core/util/result';
import { Telemetry } from '@macro-inc/observability';
import { queryClient } from '@queries/client';
import { useUploadDraftAttachmentsMutation } from '@queries/email/attachment';
import { emailClient } from '@service-email/client';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { z } from 'zod';
import {
  type CustomerMail,
  type Mailbox,
  type OfferAttachment,
  type QuoteDetails,
  type QuoteDraft,
  quoteDetailsSchema,
  quoteListSchema,
} from '../core/quote';
import { refusalCode } from '../core/refusals';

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
  queryOptions<QuoteDetails>({
    queryKey: quoteKey(id),
    refetchInterval: (query) =>
      query.state.data?.mailPending &&
      !query.state.data.failedTasks.includes('quoteMail')
        ? 5000
        : false,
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
  fireAndForget(
    queryClient.invalidateQueries({ queryKey: listKey }),
    'sales-quote'
  );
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
  /** The pipeline entry it was started from, which it then moves. */
  deal?: { pipelineId: string; entryId: string };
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
  | { action: 'send'; body: { version: number; via: 'link' | 'sign' } }
  | { action: 'extend'; body: { validUntil: string } }
  | { action: 'decline'; body: { reason: string } }
  | {
      action: 'recall' | 'retry';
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

/** Reuse Mail's draft upload. No recipient or live signing link is put on
 * the staging draft. Only an explicit Send hands it to the sales worker. */
export function useSendCustomerMail() {
  const upload = useUploadDraftAttachmentsMutation();
  async function attach(
    quote: QuoteDetails,
    mailbox: Mailbox,
    subject: string
  ): Promise<OfferAttachment> {
    const pdf = await salesFile(`quotes/${quote.id}/document`);
    const { draft } = await throwOnErr(() =>
      emailClient.createDraft(
        { draft: { subject, from: mailbox.email } },
        mailbox.id
      )
    );
    const draftId = draft.db_id;
    const generation = draft.draft_generation;
    if (!draftId || draft.link_id !== mailbox.id)
      throw new Error('Invalid sending inbox');
    let attachmentId: string | undefined;
    try {
      await upload.mutateAsync({
        draftID: draftId,
        draftGeneration: generation,
        linkId: mailbox.id,
        attachments: [
          new File([pdf], `${quote.number}.pdf`, { type: 'application/pdf' }),
        ],
        onAttachmentUploaded: (_, id) => {
          attachmentId = id;
        },
      });
      if (!attachmentId) throw new Error('No attachment');
      return { draftId, generation, attachmentId };
    } catch (error) {
      await emailClient.deleteDraft(
        { id: draftId, draftGeneration: generation },
        mailbox.id
      );
      throw error;
    }
  }
  return useMutation(() => ({
    mutationFn: (input: {
      quote: QuoteDetails;
      mailbox: Mailbox;
      mail: CustomerMail;
      offer?: { settingsRevision: number; catalogRevision: number };
    }) =>
      Telemetry.span('sales.customer_mail', async (span) => {
        const { quote, mailbox, mail, offer } = input;
        span.setAttr('quote.id', quote.id);
        const path = `quotes/${quote.id}`;
        const common = { version: quote.version, mailbox, mail };
        if (!offer) return send(`${path}/follow-up`, 'POST', common);
        const attachment = await span.span('sales.attach_pdf', () =>
          attach(quote, mailbox, mail.subject)
        );
        try {
          return await span.span('sales.queue_offer', () =>
            send(`${path}/send`, 'POST', {
              ...common,
              ...offer,
              date: quote.today,
              via: 'mail',
              attachment,
            })
          );
        } catch (error) {
          // A lost response might mean the worker already owns this draft.
          // Remove it only when Sales explicitly refused the submission.
          if (
            [
              'mailbox_unavailable',
              'email_missing',
              'quote_changed',
              'seller_missing',
              'address_missing',
              'expired',
              'nothing_chosen',
              'no_permission',
            ].includes(refusalCode(error) ?? '')
          ) {
            await emailClient.deleteDraft(
              {
                id: attachment.draftId,
                draftGeneration: attachment.generation,
              },
              mailbox.id
            );
          }
          throw error;
        }
      }),
    retry: false,
    onSuccess: keep,
    onError: (_, input) => reloadQuote(input.quote.id),
  }));
}
