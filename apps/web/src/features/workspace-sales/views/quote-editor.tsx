import { t } from '@app/lib/i18n';
import {
  salesFile,
  salesUrl,
} from '@app/lib/service-clients/service-sales/sales';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import SendIcon from '@icon/system/regular/paper-plane-tilt.svg';
import { queryReadyGate } from '@queries/gate';
import { Button, Dropdown, Tabs } from '@ui';
import { createSignal, type JSX, Match, Show, Switch } from 'solid-js';
import { QuotePaper } from '../components/quote-paper';
import { SendDialog, type SendVia } from '../components/send-dialog';
import { StatusText } from '../components/status-text';
import { useSalesHost } from '../context/sales-host';
import { formatCents, formatDay } from '../core/format';
import { type Catalog, catalogOn, priceSelection } from '../core/pricing';
import {
  type QuoteDetails,
  quoteDocument,
  type SettingsAnswer,
} from '../core/quote';
import { quoteStatusText } from '../core/quote-text';
import { refusalCode, refusalText } from '../core/refusals';
import { createQuoteDraft } from '../primitives/quote-draft';
import { useSalesPermissions } from '../queries/access';
import { useSalesCatalogQuery } from '../queries/catalog';
import {
  reloadQuote,
  saveQuoteDraft,
  useDeleteQuote,
  useQuoteAction,
  useQuoteQuery,
} from '../queries/quotes';
import { useSalesSettingsQuery } from '../queries/settings';
import { CustomerMail } from './customer-mail';
import { QuoteBuilder } from './quote-builder';
import { QuoteStatus } from './quote-status';
import { SalesContent, SalesTopBar } from './sales-frame';

/** Opens the PDF in a tab, which has to exist before the download ends. */
async function openPdf(quote: QuoteDetails): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const pdf = await salesFile(`quotes/${quote.id}/document`);
    const url = URL.createObjectURL(
      new Blob([pdf], { type: 'application/pdf' })
    );
    if (tab) tab.location.href = url;
    // The tab has read it by then.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    tab?.close();
    toast.failure(t('sales.pdfFailed'));
  }
}

/** One quote: its content on the left, the document on the right. */
export function QuoteEditor(props: { quoteId: string }) {
  const host = useSalesHost();
  const quote = useQuoteQuery(() => props.quoteId);
  const catalog = useSalesCatalogQuery();
  const settings = useSalesSettingsQuery();
  const queries = [quote, catalog, settings];
  const loaded = () => {
    if (
      !queryReadyGate(quote) ||
      !queryReadyGate(catalog) ||
      !queryReadyGate(settings)
    )
      return undefined;
    return {
      quote: quote.data,
      catalog: catalogOn(catalog.data.catalog, quote.data.today),
      catalogRevision: catalog.data.revision,
      answer: settings.data,
    };
  };
  return (
    <Switch
      fallback={
        <>
          <SalesTopBar title={t('sales.quote')} />
          <p class="p-6 text-sm text-ink/60" role="status">
            {t('sales.loading')}
          </p>
        </>
      }
    >
      <Match when={loaded()}>
        {(data) => (
          <Switch>
            <Match
              when={
                data().quote.status === 'draft' &&
                !data().quote.mailPending &&
                data().quote.id
              }
              keyed
            >
              <DraftQuote {...data()} />
            </Match>
            <Match when={true}>
              <SentQuote {...data()} />
            </Match>
          </Switch>
        )}
      </Match>
      <Match when={queries.some((query) => query.isError)}>
        <SalesTopBar title={t('sales.quote')} />
        <div class="grid justify-items-start gap-3 p-6">
          <p>{t('sales.quoteLoadFailed')}</p>
          <div class="flex gap-2">
            <Button variant="secondary" onClick={host.openQuotes}>
              {t('sales.toQuotes')}
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                fireAndForget(
                  Promise.all(queries.map((query) => query.refetch())),
                  'sales-quote'
                )
              }
            >
              {t('common.retry')}
            </Button>
          </div>
        </div>
      </Match>
    </Switch>
  );
}

type LoadedQuote = {
  quote: QuoteDetails;
  catalog: Catalog;
  catalogRevision: number;
  answer: SettingsAnswer;
};

/** Both halves beside each other, or one at a time where there is less room. */
function Halves(props: {
  title: JSX.Element;
  actions: JSX.Element;
  main: JSX.Element;
  sums?: JSX.Element;
  paper: JSX.Element;
}) {
  const host = useSalesHost();
  const [shown, setShown] = createSignal<'main' | 'paper'>('main');
  return (
    <div class="@container/quote flex h-full min-h-0 flex-col">
      <SalesTopBar
        onBack={host.openQuotes}
        title={props.title}
        titleClass="hidden @[900px]/quote:flex"
        actions={
          <>
            <Tabs
              class="@[900px]/quote:hidden"
              aria-label={t('sales.view')}
              size="sm"
              options={[
                { value: 'main', label: t('sales.content') },
                { value: 'paper', label: t('sales.preview') },
              ]}
              value={shown()}
              onChange={setShown}
            />
            {props.actions}
          </>
        }
      />
      <div class="flex min-h-0 flex-1">
        <div
          class="min-h-0 flex-1 flex-col @[900px]/quote:flex"
          classList={{ flex: shown() === 'main', hidden: shown() !== 'main' }}
        >
          <SalesContent class="touch:pb-0">
            <div class="mx-auto max-w-2xl p-5">
              <div class="mb-5 text-base @[900px]/quote:hidden">
                {props.title}
              </div>
              {props.main}
            </div>
          </SalesContent>
          {props.sums}
        </div>
        <div
          class="min-h-0 flex-1 bg-ink/4 @[900px]/quote:flex @[900px]/quote:max-w-[46%]"
          classList={{ flex: shown() === 'paper', hidden: shown() !== 'paper' }}
        >
          <SalesContent>
            <div class="p-5">{props.paper}</div>
          </SalesContent>
        </div>
      </div>
    </div>
  );
}

function Paper(props: {
  quote: QuoteDetails;
  answer: SettingsAnswer;
  document: ReturnType<typeof quoteDocument>;
}) {
  return (
    <QuotePaper
      document={props.document}
      color={props.answer.settings.company.color}
      logoUrl={props.answer.hasLogo ? salesUrl('logo') : undefined}
      emptyText={t('sales.paperEmpty')}
    />
  );
}

function QuoteTitle(props: { quote: QuoteDetails; status?: JSX.Element }) {
  return (
    <span class="flex min-w-0 items-center gap-2">
      <span class="shrink-0 font-medium">{props.quote.number}</span>
      <span class="truncate text-ink/60">{props.quote.recipient.company}</span>
      {props.status}
    </span>
  );
}

function DraftQuote(props: LoadedQuote) {
  const host = useSalesHost();
  const permissions = useSalesPermissions();
  const run = useQuoteAction(() => props.quote.id);
  const remove = useDeleteQuote();
  const [isSending, setIsSending] = createSignal(false);
  const [writing, setWriting] = createSignal(false);
  const editor = createQuoteDraft(props.quote, {
    save: (change) => saveQuoteDraft(props.quote.id, change),
    onError: (error) => {
      toast.failure(refusalText(error));
      // Someone else saved; their version replaces this one on screen.
      if (refusalCode(error) === 'quote_changed')
        fireAndForget(reloadQuote(props.quote.id), 'sales-quote');
    },
  });
  const settings = () => props.answer.settings;
  const price = () => priceSelection(editor.draft.selection, props.catalog);
  const document = () =>
    quoteDocument({
      number: props.quote.number,
      date: props.quote.today,
      contactPerson: props.quote.ownerName,
      price: price(),
      settings: settings(),
      ...editor.draft,
    });

  const send = async (via: SendVia) => {
    if (!(await editor.flush())) return;
    if (via === 'mail') {
      setIsSending(false);
      if (props.quote.version !== editor.version()) {
        toast.failure(t('sales.refusedQuoteChanged'));
        return;
      }
      setWriting(true);
      return;
    }
    run.mutate(
      { action: 'send', body: { version: editor.version(), via } },
      {
        onSuccess: (quote) => fireAndForget(deliver(quote, via), 'sales-quote'),
        onError: (error) => {
          setIsSending(false);
          const isSellerMissing = refusalCode(error) === 'seller_missing';
          toast.failure(refusalText(error), {
            actions: isSellerMissing
              ? [{ label: t('sales.openSettings'), onClick: host.openSettings }]
              : undefined,
          });
        },
      }
    );
  };
  const deliver = async (quote: QuoteDetails, via: SendVia) => {
    const link = quote.link ?? '';
    if (via === 'sign') {
      window.open(`${link}#team`, '_blank');
    } else if (via === 'link') {
      await navigator.clipboard.writeText(link);
      toast.success(t('sales.linkCopied'));
    }
  };

  const showSavedPdf = async () => {
    if (await editor.flush()) await openPdf(props.quote);
  };

  const stateText = () => {
    switch (editor.state()) {
      case 'saving':
        return t('sales.saving');
      case 'failed':
        return t('sales.notSaved');
      case 'saved':
        return t('sales.saved');
    }
  };

  return (
    <Halves
      title={
        <QuoteTitle
          quote={props.quote}
          status={
            <span class="shrink-0 text-xs text-ink/50" role="status">
              {stateText()}
            </span>
          }
        />
      }
      actions={
        <>
          <Dropdown>
            <Dropdown.Trigger variant="secondary" size="sm">
              {t('sales.moreActions')}
            </Dropdown.Trigger>
            <Dropdown.Content class="min-w-44">
              <Dropdown.Group>
                <Dropdown.Item
                  onSelect={() => fireAndForget(showSavedPdf(), 'sales-quote')}
                >
                  {t('sales.showPdf')}
                </Dropdown.Item>
                <Dropdown.Item
                  disabled={props.quote.sentAt !== null}
                  onSelect={() =>
                    remove.mutate(props.quote.id, {
                      onSuccess: () => {
                        toast.success(
                          t('sales.quoteDeleted', {
                            number: props.quote.number,
                          })
                        );
                        host.openQuotes();
                      },
                      onError: (error) => toast.failure(refusalText(error)),
                    })
                  }
                >
                  {t('sales.deleteDraft')}
                </Dropdown.Item>
              </Dropdown.Group>
            </Dropdown.Content>
          </Dropdown>
          <Button
            variant="primary"
            size="sm"
            disabled={price().lines.length === 0}
            onClick={() => setIsSending(true)}
          >
            <SendIcon class="size-4" />
            {t('sales.send')}
          </Button>
        </>
      }
      main={
        <>
          <Show when={props.quote.events[0]?.kind === 'mail_failed'}>
            <p role="alert" class="mb-3 text-sm text-warning">
              {t('sales.mailFailed')}
            </p>
          </Show>
          <QuoteBuilder
            draft={editor.draft}
            catalog={props.catalog}
            price={price()}
            today={props.quote.today}
            canDiscount={permissions()?.discounts ?? false}
            onChange={editor.change}
          />
        </>
      }
      sums={
        <Sums
          month={price().total.month + Math.round(price().total.year / 12)}
          once={price().total.once}
          saved={price().saved}
          firstYear={price().total.firstYear}
        />
      }
      paper={
        <>
          <Paper
            quote={props.quote}
            answer={props.answer}
            document={document()}
          />
          <Show when={isSending()}>
            <SendDialog
              number={props.quote.number}
              email={editor.draft.recipient.email}
              sender={
                props.answer.canSendMail ? settings().mailbox?.email : undefined
              }
              amount={formatCents(price().total.firstYear)}
              lastDay={formatDay(editor.draft.validUntil)}
              isPending={run.isPending}
              onSend={(via) => fireAndForget(send(via), 'sales-quote')}
              onClose={() => setIsSending(false)}
            />
          </Show>
          <Show when={writing() && settings().mailbox}>
            {(mailbox) => (
              <CustomerMail
                quote={props.quote}
                settings={settings()}
                mailbox={mailbox()}
                offer={{
                  settingsRevision: props.answer.revision,
                  catalogRevision: props.catalogRevision,
                }}
                onClose={() => setWriting(false)}
              />
            )}
          </Show>
        </>
      }
    />
  );
}

function SentQuote(props: LoadedQuote) {
  const status = () => quoteStatusText(props.quote, props.quote.today);
  const document = () => {
    const { quote } = props;
    return quoteDocument({
      number: quote.number,
      date: quote.documentDate ?? quote.today,
      validUntil: quote.validUntil,
      note: quote.note,
      discountReason: quote.discountReason,
      recipient: quote.recipient,
      contactPerson: quote.ownerName,
      price: quote.price ?? priceSelection(quote.selection, props.catalog),
      settings: props.answer.settings,
      ...(quote.signerName && quote.signedAt
        ? {
            signature: {
              name: quote.signerName,
              date: quote.signedAt.slice(0, 10),
            },
          }
        : {}),
    });
  };
  return (
    <Halves
      title={
        <QuoteTitle
          quote={props.quote}
          status={<StatusText tone={status().tone}>{status().text}</StatusText>}
        />
      }
      actions={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => fireAndForget(openPdf(props.quote), 'sales-quote')}
          >
            {t('sales.showPdf')}
          </Button>
          <Show when={props.quote.status === 'sent' && props.quote.link}>
            {(link) => (
              <Button
                variant="primary"
                size="sm"
                onClick={() => window.open(`${link()}#team`, '_blank')}
              >
                {t('sales.sign')}
              </Button>
            )}
          </Show>
        </>
      }
      main={
        <QuoteStatus
          quote={props.quote}
          settings={props.answer.settings}
          canSendMail={props.answer.canSendMail}
        />
      }
      paper={
        <Paper
          quote={props.quote}
          answer={props.answer}
          document={document()}
        />
      }
    />
  );
}

function Sums(props: {
  month: number;
  once: number;
  saved: number;
  firstYear: number;
}) {
  const sum = (label: string, amount: number, extraClass = '') => (
    <div class={extraClass}>
      <dt class="text-xs text-ink/60">{label}</dt>
      <dd class="text-base font-medium tabular-nums">{formatCents(amount)}</dd>
    </div>
  );
  return (
    <dl class="flex shrink-0 items-end gap-6 border-t border-edge-muted px-5 py-3 touch:pb-[calc(var(--mobile-content-inset-bottom,0px)+0.75rem)]">
      {sum(t('sales.aMonth'), props.month, 'hidden @[560px]/quote:block')}
      {sum(t('sales.onceSum'), props.once, 'hidden @[560px]/quote:block')}
      <Show when={props.saved > 0}>
        {sum(t('sales.savedSum'), props.saved)}
      </Show>
      <div class="ml-auto text-right">
        <dt class="text-xs text-ink/60">{t('sales.firstYear')}</dt>
        <dd class="text-xl font-semibold tabular-nums">
          {formatCents(props.firstYear)}
        </dd>
      </div>
    </dl>
  );
}
