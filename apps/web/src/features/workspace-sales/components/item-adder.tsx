import { t } from '@app/lib/i18n';
import PlusIcon from '@icon/system/regular/plus.svg';
import { InputGroup, Layer, Surface } from '@ui';
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { itemPriceCaption } from '../core/describe';
import { formatCents } from '../core/format';
import type { Catalog, Item, Plan } from '../core/pricing';
import { readTypedItems, type TypedItem } from '../core/typed-items';

type Suggestion = { items: TypedItem[]; label: string; detail: string };

/** How many suggestions still read as a list. */
const mostSuggestions = 40;

/**
 * Adds items by typing: a name to pick from the list, or a whole line such as
 * "2 readers, cover optional" that Enter adds at once.
 */
export function ItemAdder(props: {
  catalog: Catalog;
  plan: Plan | undefined;
  onAdd: (items: TypedItem[]) => void;
}) {
  const listId = createUniqueId();
  const [text, setText] = createSignal('');
  const [isOpen, setIsOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  let root: HTMLDivElement | undefined;

  const nameOf = (id: string) =>
    props.catalog.items.find((item) => item.id === id)?.name ?? '';
  const describe = (item: Item): Suggestion => ({
    items: [{ itemId: item.id, quantity: 1, isOptional: false }],
    label: item.name,
    detail: `${formatCents(item.price)} ${itemPriceCaption(item)}`,
  });

  const suggestions = createMemo((): Suggestion[] => {
    const typed = readTypedItems(text(), props.catalog);
    const word = text().trim().toLocaleLowerCase();
    const listed = props.catalog.items
      .filter(
        (item) =>
          item.active &&
          !props.plan?.includedItemIds.includes(item.id) &&
          item.name.toLocaleLowerCase().includes(word)
      )
      .slice(0, mostSuggestions)
      .map(describe);
    const [only] = typed;
    const saysMore =
      typed.length > 1 ||
      (only !== undefined && (only.quantity > 1 || only.isOptional)) ||
      (only !== undefined && listed.length === 0);
    if (!saysMore) return listed;
    const line = typed
      .map(
        ({ itemId, quantity, isOptional }) =>
          `${quantity} × ${nameOf(itemId)}${isOptional ? ` (${t('sales.option')})` : ''}`
      )
      .join(', ');
    return [
      { items: typed, label: line, detail: t('sales.pressEnter') },
      ...listed,
    ];
  });

  const add = (suggestion: Suggestion | undefined) => {
    if (!suggestion) return;
    props.onAdd(suggestion.items);
    setText('');
    setActive(0);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const count = suggestions().length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setIsOpen(true);
        if (count > 0) setActive((active() + step + count) % count);
        break;
      }
      case 'Enter':
        if (isOpen()) add(suggestions()[active()]);
        break;
      case 'Escape':
        if (!isOpen()) return;
        setIsOpen(false);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  onMount(() => {
    const close = (event: PointerEvent) => {
      if (!root?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', close);
    onCleanup(() => document.removeEventListener('pointerdown', close));
  });

  return (
    <div
      ref={root}
      class="relative"
      onFocusOut={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !root?.contains(next)) setIsOpen(false);
      }}
    >
      <InputGroup size="lg">
        <InputGroup.Addon>
          <PlusIcon class="size-4" />
        </InputGroup.Addon>
        <InputGroup.Input
          role="combobox"
          aria-label={t('sales.addItem')}
          aria-expanded={isOpen()}
          aria-controls={listId}
          aria-activedescendant={
            isOpen() && suggestions().length > 0
              ? `${listId}-${active()}`
              : undefined
          }
          autocomplete="off"
          placeholder={t('sales.addItemPlaceholder')}
          value={text()}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          onInput={(event) => {
            setText(event.currentTarget.value);
            setIsOpen(true);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </InputGroup>
      <Show when={isOpen()}>
        <Layer depth={2}>
          <Surface
            depth={2}
            class="absolute inset-x-0 top-full z-10 mt-1 max-h-80 overflow-y-auto rounded-xl border border-edge-muted p-1 shadow-lg"
          >
            <ul id={listId} role="listbox" aria-label={t('sales.items')}>
              <For
                each={suggestions()}
                fallback={
                  <li class="px-3 py-2 text-sm text-ink/60">
                    {t('sales.noItem', { search: text().trim() })}
                  </li>
                }
              >
                {(suggestion, index) => (
                  <li
                    id={`${listId}-${index()}`}
                    role="option"
                    aria-selected={index() === active()}
                    class="flex cursor-default items-baseline justify-between gap-4 rounded-lg px-3 py-2 text-sm aria-selected:bg-hover"
                    onPointerMove={() => setActive(index())}
                    // Before the field loses the focus.
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => add(suggestion)}
                  >
                    <span class="min-w-0 truncate">{suggestion.label}</span>
                    <span class="shrink-0 text-xs text-ink/60">
                      {suggestion.detail}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Surface>
        </Layer>
      </Show>
    </div>
  );
}
