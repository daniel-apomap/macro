import { type ParentProps, Show } from 'solid-js';

export type StatusTone = 'neutral' | 'info' | 'good' | 'warning' | 'bad';

const dots: Record<StatusTone, string> = {
  neutral: 'bg-ink/30',
  info: 'bg-accent',
  good: 'bg-success',
  warning: 'bg-warning',
  bad: 'bg-failure',
};

/** A state in words, with a dot whose colour only repeats what they say. */
export function StatusText(
  props: ParentProps<{ tone: StatusTone; detail?: string }>
) {
  return (
    <span class="inline-flex min-w-0 items-center gap-2 text-sm">
      <span
        aria-hidden="true"
        class={`size-2 shrink-0 rounded-full ${dots[props.tone]}`}
      />
      <span class="truncate">
        {props.children}
        <Show when={props.detail}>
          <span class="text-ink/60"> {props.detail}</span>
        </Show>
      </span>
    </span>
  );
}
