import { For, Show } from 'solid-js';
import type { DocumentSection, QuoteDocument } from '../core/quote';

function PaperSection(props: { section: DocumentSection }) {
  return (
    <section>
      <h3 class="mb-1 mt-5 text-[13px] font-semibold">{props.section.title}</h3>
      <For each={props.section.lines}>
        {(line) => (
          <div class="flex justify-between gap-6 border-t border-[#1b1b1f]/10 py-2">
            <span class="min-w-0">
              <span class="block font-medium">{line.title}</span>
              <span class="block text-[11px] text-[#1b1b1f]/60">
                {line.detail}
              </span>
            </span>
            <span class="shrink-0 font-medium tabular-nums">{line.amount}</span>
          </div>
        )}
      </For>
    </section>
  );
}

/**
 * The document as the customer gets it, from the same words and amounts as
 * the PDF. It stays white in dark mode, like the paper it stands for.
 */
export function QuotePaper(props: {
  document: QuoteDocument;
  color: string;
  logoUrl?: string;
  /** Stands in while nothing is chosen. */
  emptyText: string;
}) {
  const party = (block: QuoteDocument['recipient']) => (
    <div class="min-w-0">
      <p class="text-[11px] text-[#1b1b1f]/60">{block.label}</p>
      <For each={block.lines}>
        {(line, index) => (
          <p class="truncate" classList={{ 'font-semibold': index() === 0 }}>
            {line}
          </p>
        )}
      </For>
    </div>
  );
  return (
    <article class="mx-auto w-full max-w-[620px] rounded-lg bg-[#ffffff] p-[clamp(20px,6%,44px)] text-[12.5px] leading-normal text-[#1b1b1f] shadow-lg ring-1 ring-[#1b1b1f]/8">
      <header
        class="flex items-start justify-between gap-6 border-b-2 pb-4"
        style={{ 'border-color': props.color }}
      >
        <Show
          when={props.logoUrl}
          fallback={
            <p class="text-base font-semibold">
              {props.document.sender.lines[1]}
            </p>
          }
        >
          {(url) => (
            <img src={url()} alt="" class="max-h-11 max-w-44 object-contain" />
          )}
        </Show>
        <div class="text-right">
          <h2 class="text-lg font-semibold">{props.document.title}</h2>
          <p class="text-[#1b1b1f]/60">{props.document.number}</p>
          <p class="text-[#1b1b1f]/60">{props.document.dates}</p>
        </div>
      </header>
      <div class="mt-4 grid grid-cols-2 gap-6">
        {party(props.document.recipient)}
        {party(props.document.sender)}
      </div>
      <Show when={props.document.note}>
        <p class="mt-5 whitespace-pre-wrap">{props.document.note}</p>
      </Show>
      <For
        each={props.document.sections}
        fallback={
          <p class="py-10 text-center text-[#1b1b1f]/60">{props.emptyText}</p>
        }
      >
        {(section) => <PaperSection section={section} />}
      </For>
      <Show when={props.document.totals.length > 0}>
        <dl class="ml-auto mt-4 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-0.5 text-right tabular-nums">
          <For each={props.document.totals}>
            {(total, index) => (
              <div
                class="contents"
                classList={{ 'text-[15px] font-semibold': index() === 0 }}
              >
                <dt class="text-left">{total.label}</dt>
                <dd>{total.amount}</dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
      <Show when={props.document.savings}>
        <p class="mt-3 text-[#1b1b1f]/60">{props.document.savings}</p>
      </Show>
      <Show when={props.document.options}>
        {(options) => <PaperSection section={options()} />}
      </Show>
      <p class="mt-5 text-[11px] text-[#1b1b1f]/60">
        {props.document.terms.join(' ')}
      </p>
      <footer class="mt-10 grid grid-cols-[1fr_2fr] gap-6 text-[11px] text-[#1b1b1f]/60">
        <p class="border-t border-[#1b1b1f]/50 pt-1">
          {props.document.signature.dateLabel} {props.document.signature.date}
        </p>
        <p class="border-t border-[#1b1b1f]/50 pt-1">
          {props.document.signature.nameLabel} {props.document.signature.name}
        </p>
      </footer>
    </article>
  );
}
