import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import WarningIcon from '@icon/system/regular/warning-circle.svg';
import { Button, ConfirmDialog, DatePicker } from '@ui';
import { createSignal, Show } from 'solid-js';
import { QuoteHistory } from '../components/quote-history';
import { useSalesHost } from '../context/sales-host';
import { dayAfter, formatDay } from '../core/format';
import type { QuoteDetails, Settings } from '../core/quote';
import { daysLeft } from '../core/quote-text';
import { refusalText } from '../core/refusals';
import {
  type QuoteAction,
  useCreateQuote,
  useQuoteAction,
} from '../queries/quotes';
import { CustomerMail } from './customer-mail';

/** Where a quote stands once the customer has it, and what to do next. */
export function QuoteStatus(props: {
  quote: QuoteDetails;
  settings: Settings;
  canSendMail: boolean;
}) {
  const host = useSalesHost();
  const run = useQuoteAction(() => props.quote.id);
  const create = useCreateQuote();
  const [asking, setAsking] = createSignal<'recall' | 'decline'>();
  const [extendTo, setExtendTo] = createSignal<string>();
  const [writing, setWriting] = createSignal(false);

  const isWaiting = () => props.quote.status === 'sent';
  const isExpired = () =>
    isWaiting() && props.quote.validUntil < props.quote.today;
  const act = (action: QuoteAction, message?: string) =>
    run.mutate(action, {
      onSuccess: () => message && toast.success(message),
      onError: (error) => toast.failure(refusalText(error)),
    });

  const title = () => {
    const { quote } = props;
    if (quote.status === 'draft') return t('sales.mailPending');
    if (quote.status === 'accepted')
      return t('sales.signedBy', {
        name: quote.signerName ?? '',
        date: formatDay((quote.signedAt ?? quote.today).slice(0, 10)),
      });
    if (quote.status === 'declined') return t('sales.stageDeclined');
    return isExpired()
      ? t('sales.stageExpired')
      : t('sales.withCustomer', {
          left: daysLeft(quote.validUntil, quote.today),
        });
  };
  const explanation = () => {
    if (props.quote.status === 'draft') return t('sales.waitForMail');
    if (props.quote.status === 'accepted') return t('sales.acceptedDetail');
    return props.quote.status === 'declined'
      ? t('sales.declinedDetail')
      : t('sales.sentDetail');
  };

  const followUp = () => {
    if (!props.canSendMail || !props.settings.mailbox)
      return toast.failure(t('sales.mailboxUnavailable'));
    if (!props.quote.recipient.email) return toast.failure(t('sales.noEmail'));
    setWriting(true);
  };
  const copyLink = async () => {
    await navigator.clipboard.writeText(props.quote.link ?? '');
    toast.success(t('sales.linkCopied'));
  };
  const copyQuote = () => {
    const { companyId, recipient, selection, note } = props.quote;
    create.mutate(
      {
        companyId,
        draft: {
          recipient,
          note,
          discountReason: '',
          // A special discount is given once, for the quote it was agreed on.
          selection: {
            ...selection,
            recurringDiscount: null,
            onceDiscount: null,
          },
        },
      },
      {
        onSuccess: (quote) => host.openQuote(quote.id),
        onError: (error) => toast.failure(refusalText(error)),
      }
    );
  };

  return (
    <div class="grid gap-8">
      <section class="grid gap-3">
        <h2 class="text-lg font-medium">{title()}</h2>
        <p class="text-sm text-ink/60">{explanation()}</p>
        <Show when={isWaiting() && props.quote.mailPending}>
          <p role="status">{t('sales.mailPending')}</p>
        </Show>
        <Show when={writing() && isWaiting() && props.settings.mailbox}>
          {(mailbox) => (
            <CustomerMail
              quote={props.quote}
              settings={props.settings}
              mailbox={mailbox()}
              onClose={() => setWriting(false)}
            />
          )}
        </Show>
        <Show when={props.quote.failedTasks.length > 0}>
          <div class="flex items-center gap-3 rounded-xl bg-ink/4 px-3 py-2 text-sm">
            <WarningIcon class="size-4 shrink-0 text-warning" />
            <span class="min-w-0 flex-1">{t('sales.handoverFailed')}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => act({ action: 'retry', body: {} })}
            >
              {t('common.retry')}
            </Button>
          </div>
        </Show>
        <div class="flex flex-wrap gap-2">
          <Show when={isWaiting() && !props.quote.mailPending}>
            <Button variant="primary" onClick={followUp}>
              {t('sales.followUp')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => fireAndForget(copyLink(), 'sales-quote')}
            >
              {t('sales.copyLink')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => setExtendTo(dayAfter(props.quote.validUntil))}
            >
              {t('sales.extend')}
            </Button>
            <Button variant="secondary" onClick={() => setAsking('recall')}>
              {t('sales.edit')}
            </Button>
          </Show>
          <Button
            variant="secondary"
            loading={create.isPending}
            onClick={copyQuote}
          >
            {t('sales.copyQuote')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => host.openCompany(props.quote.companyId)}
          >
            {t('sales.toCompany')}
          </Button>
          <Show when={isWaiting() && !props.quote.mailPending}>
            <Button variant="ghost" onClick={() => setAsking('decline')}>
              {t('sales.markDeclined')}
            </Button>
          </Show>
        </div>
        <Show when={extendTo()}>
          {(date) => (
            <div class="flex flex-wrap items-center gap-2">
              <DatePicker
                aria-label={t('sales.validUntil')}
                value={date()}
                min={dayAfter(props.quote.validUntil)}
                required
                onChange={(next) => next && setExtendTo(next)}
              />
              <Button
                variant="primary"
                loading={run.isPending}
                onClick={() => {
                  act(
                    { action: 'extend', body: { validUntil: date() } },
                    t('sales.extended', { date: formatDay(date()) })
                  );
                  setExtendTo(undefined);
                }}
              >
                {t('sales.extend')}
              </Button>
            </div>
          )}
        </Show>
      </section>
      <section class="grid gap-3">
        <h2 class="text-sm font-medium">{t('sales.history')}</h2>
        <QuoteHistory events={props.quote.events} today={props.quote.today} />
      </section>

      <ConfirmDialog
        open={asking() === 'recall'}
        onOpenChange={() => setAsking(undefined)}
        title={t('sales.recallTitle')}
        body={t('sales.recallDetail')}
        confirmLabel={t('sales.edit')}
        onConfirm={() => {
          setAsking(undefined);
          act({ action: 'recall', body: {} });
        }}
      />
      <ConfirmDialog
        open={asking() === 'decline'}
        onOpenChange={() => setAsking(undefined)}
        title={t('sales.declineTitle')}
        body={t('sales.declineDetail')}
        confirmLabel={t('sales.markDeclined')}
        onConfirm={() => {
          setAsking(undefined);
          act({ action: 'decline', body: { reason: '' } });
        }}
      />
    </div>
  );
}
