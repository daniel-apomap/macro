import { fireAndForget } from '@core/util/fireAndForget';
import { createSignal, onCleanup } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import type { QuoteDetails, QuoteDraft } from '../core/quote';

export type DraftState = 'saved' | 'saving' | 'failed';

/** Long enough to type a word, short enough to feel saved. */
const pauseMs = 700;

const draftOf = (quote: QuoteDetails): QuoteDraft => ({
  recipient: quote.recipient,
  selection: quote.selection,
  note: quote.note,
  discountReason: quote.discountReason,
  validUntil: quote.validUntil,
});

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/**
 * An edited quote that saves itself. One save runs at a time, so each one
 * names the version the last one made and none refuses the next.
 */
export function createQuoteDraft(
  quote: QuoteDetails,
  options: {
    save: (change: {
      version: number;
      draft: QuoteDraft;
    }) => Promise<QuoteDetails>;
    onError: (error: unknown) => void;
  }
) {
  const [draft, setDraft] = createStore<QuoteDraft>(copy(draftOf(quote)));
  const [state, setState] = createSignal<DraftState>('saved');
  let version = quote.version;
  let isChanged = false;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = async (): Promise<void> => {
    while (isChanged) {
      isChanged = false;
      setState('saving');
      try {
        const saved = await options.save({
          version,
          draft: copy(unwrap(draft)),
        });
        version = saved.version;
      } catch (error) {
        isChanged = true;
        setState('failed');
        options.onError(error);
        return;
      }
    }
    setState('saved');
  };
  /** Saves what is left and resolves once it is; false when that failed. */
  const flush = async (): Promise<boolean> => {
    clearTimeout(timer);
    running ??= save().finally(() => {
      running = undefined;
    });
    await running;
    return state() === 'saved';
  };
  onCleanup(() => {
    if (isChanged) fireAndForget(flush(), 'sales-quote');
  });

  return {
    draft,
    state,
    flush,
    version: () => version,
    change(next: Partial<QuoteDraft>): void {
      for (const [key, value] of Object.entries(next))
        setDraft(key as keyof QuoteDraft, reconcile(copy(value) as never));
      isChanged = true;
      setState('saving');
      clearTimeout(timer);
      timer = setTimeout(() => {
        fireAndForget(flush(), 'sales-quote');
      }, pauseMs);
    },
  };
}
