import { t } from '@app/lib/i18n';
import { Key } from '@solid-primitives/keyed';
import { ToggleSwitch } from '@ui';
import { createSignal, Index, Show } from 'solid-js';
import { SettingsCard } from '../../settings/primitives';
import { formatCents } from '../core/format';
import { PriceInput } from './fields';

export type ListedPrice = {
  /** What the price is for, such as "per device, once". */
  caption: string;
  /** Null when the entry is not sold this way. */
  cents: number | null;
  onChange: (cents: number) => void;
};

export type PriceListRow = {
  id: string;
  name: string;
  details: string;
  isOffered: boolean;
  prices: ListedPrice[];
  onOffer: (isOffered: boolean) => void;
  onOpen: () => void;
};

/**
 * Entries with their prices. Pressing a row opens the entry, and pressing a
 * price edits it in place. Rows are keyed by id, so a saved change keeps the
 * focus and lets the switch finish moving.
 */
export function PriceList(props: { rows: PriceListRow[] }) {
  return (
    <SettingsCard>
      <Key each={props.rows} by="id">
        {(row) => (
          <div class="relative flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 transition-colors hover:bg-hover">
            <div class="min-w-0 flex-1 basis-40">
              <button
                type="button"
                aria-label={t('workspaceSales.edit', { name: row().name })}
                class="block max-w-full truncate text-left text-base outline-none after:absolute after:inset-0 after:rounded-lg keyboard:focus-visible:after:ring-2 keyboard:focus-visible:after:ring-inset keyboard:focus-visible:after:ring-accent"
                classList={{ 'text-ink-muted': !row().isOffered }}
                onClick={() => row().onOpen()}
              >
                {row().name}
              </button>
              <Show when={row().details}>
                {(details) => (
                  <p class="line-clamp-2 text-sm text-ink/60">{details()}</p>
                )}
              </Show>
            </div>
            <div class="order-last flex w-full gap-x-6 empty:hidden @[600px]:order-none @[600px]:w-auto @[600px]:gap-x-2">
              <Index each={row().prices}>
                {(price) => (
                  <PriceCell
                    name={row().name}
                    price={price()}
                    isMuted={!row().isOffered}
                  />
                )}
              </Index>
            </div>
            <ToggleSwitch
              class="z-1"
              size="md"
              label={t('workspaceSales.offer', { name: row().name })}
              labelClass="sr-only"
              checked={row().isOffered}
              onChange={(isOffered) => row().onOffer(isOffered)}
            />
          </div>
        )}
      </Key>
    </SettingsCard>
  );
}

/** Enter or leaving the field saves the price; Escape keeps the old one. */
export function PriceCell(props: {
  name: string;
  price: ListedPrice;
  isMuted?: boolean;
}) {
  // Undefined while the price is only shown, null while the field is empty.
  const [draft, setDraft] = createSignal<number | null>();
  let trigger: HTMLButtonElement | undefined;

  const amount = () =>
    props.price.cents === null ? '–' : formatCents(props.price.cents);

  const finish = (isKept: boolean) => {
    const cents = draft();
    // Removing the field moves the focus once more.
    if (cents === undefined) return;
    setDraft(undefined);
    if (isKept && cents !== null && cents !== props.price.cents)
      props.price.onChange(cents);
  };
  const finishWithKey = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === 'Enter');
    trigger?.focus();
  };

  return (
    <div class="z-1 @[600px]:w-44">
      <Show
        when={draft() !== undefined}
        fallback={
          <button
            ref={trigger}
            type="button"
            aria-label={t('workspaceSales.changePrice', {
              price: amount(),
              caption: props.price.caption,
              name: props.name,
            })}
            class="-ml-2 block rounded-lg px-2 py-0.5 text-left outline-none hover:bg-ink/6 keyboard:focus-visible:ring-2 keyboard:focus-visible:ring-accent @[600px]:ml-auto @[600px]:text-right"
            onClick={() => setDraft(props.price.cents)}
          >
            <span
              class="block text-base tabular-nums"
              classList={{ 'text-ink-muted': props.isMuted }}
            >
              {amount()}
            </span>
            <span class="block text-xs text-ink/60">{props.price.caption}</span>
          </button>
        }
      >
        <div
          class="@[600px]:flex @[600px]:justify-end"
          // Native, so that Escape ends here and does not leave the page.
          on:keydown={finishWithKey}
          onFocusOut={() => finish(true)}
        >
          <PriceInput
            isFocused
            label={`${props.name}, ${props.price.caption}`}
            value={props.price.cents}
            // The field reports its value once more while it is removed.
            onChange={(cents) => draft() !== undefined && setDraft(cents)}
          />
        </div>
      </Show>
    </div>
  );
}
