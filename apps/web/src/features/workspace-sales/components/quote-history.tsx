import { t } from '@app/lib/i18n';
import { getDisplayName, tryMacroId } from '@core/user';
import { For, Show } from 'solid-js';
import type { QuoteEvent } from '../core/quote';
import { daysAgo, eventText } from '../core/quote-text';

function actorName(event: QuoteEvent): string {
  if (event.actor === 'customer')
    return typeof event.detail.name === 'string'
      ? event.detail.name
      : t('sales.theCustomer');
  const id = tryMacroId(event.actor);
  const name = id ? getDisplayName(id) : event.actor;
  return event.byAgent ? t('sales.agentFor', { name }) : name;
}

const saidText = ({ detail }: QuoteEvent): string => {
  const said = detail.text ?? detail.reason;
  return typeof said === 'string' ? said : '';
};

export function QuoteHistory(props: { events: QuoteEvent[]; today: string }) {
  return (
    <ol class="grid gap-3">
      <For each={props.events}>
        {(event) => (
          <li class="flex gap-3 text-sm">
            <span
              aria-hidden="true"
              class="mt-1.5 size-2 shrink-0 rounded-full bg-ink/25"
            />
            <div class="min-w-0 flex-1">
              <p>{eventText(event)}</p>
              <Show when={saidText(event)}>
                {(text) => (
                  <p class="mt-1 whitespace-pre-wrap rounded-lg bg-ink/4 px-3 py-2">
                    {text()}
                  </p>
                )}
              </Show>
              <p class="text-xs text-ink/60">
                {actorName(event)}, {daysAgo(event.at, props.today)}
              </p>
            </div>
          </li>
        )}
      </For>
    </ol>
  );
}
