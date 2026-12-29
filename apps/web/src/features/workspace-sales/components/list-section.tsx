import { type JSX, type ParentProps, Show } from 'solid-js';

/** A titled group of rows on a full page. */
export function ListSection(
  props: ParentProps<{ title: string; count?: number; action?: JSX.Element }>
) {
  return (
    <section class="grid gap-1">
      <header class="flex min-h-8 items-center gap-2 px-3">
        <h2 class="text-sm font-medium">{props.title}</h2>
        <Show when={props.count !== undefined}>
          <span class="text-sm tabular-nums text-ink/50">{props.count}</span>
        </Show>
        <div class="ml-auto">{props.action}</div>
      </header>
      <div class="grid">{props.children}</div>
    </section>
  );
}

/** A row that opens something. Its cells sit in the columns of `class`. */
export function ListRow(props: {
  class: string;
  onOpen: () => void;
  children: JSX.Element;
}) {
  return (
    <button
      type="button"
      class={`grid min-h-13 w-full items-center gap-x-4 rounded-xl border-b border-edge-divider px-3 py-2 text-left outline-none hover:bg-hover keyboard:focus-visible:ring-2 keyboard:focus-visible:ring-inset keyboard:focus-visible:ring-accent ${props.class}`}
      onClick={() => props.onOpen()}
    >
      {props.children}
    </button>
  );
}
