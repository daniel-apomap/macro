import { formatLocale, t } from '@app/lib/i18n';
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import type { ForecastMonth } from '../core/forecast';
import { formatEuros } from '../core/format';

export const forecastParts = [
  { key: 'running', label: 'forecast.running', color: 'var(--forecast-1)' },
  { key: 'won', label: 'forecast.won', color: 'var(--forecast-2)' },
  { key: 'open', label: 'forecast.open', color: 'var(--forecast-3)' },
] as const;

/**
 * Checked for colour blindness and contrast on both backgrounds. Green and
 * orange are light on white, so the page offers the same numbers as a table.
 */
const palette =
  '[--forecast-1:#338ced] [--forecast-2:#e76624] [--forecast-3:#00a888] light-mode:[--forecast-1:#257de0] light-mode:[--forecast-2:#f47230] light-mode:[--forecast-3:#00b894]';

export const monthName = (month: string, style: 'short' | 'long') =>
  new Intl.DateTimeFormat(formatLocale(), {
    month: style,
    ...(style === 'long' ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

const height = 260;
const top = 12;
const bottom = 26;
const left = 48;
const gap = 2;
const widest = 28;

/** Round steps in cents, so an axis never shows an odd number. */
const steps = [1, 2, 2.5, 5].flatMap((base) =>
  [1e4, 1e5, 1e6, 1e7, 1e8].map((scale) => base * scale)
);

/** One bar a month, stacked by how certain the money is. */
export function ForecastChart(props: { months: ForecastMonth[] }) {
  const tipId = createUniqueId();
  const [width, setWidth] = createSignal(760);
  const [active, setActive] = createSignal<number>();
  let box: HTMLDivElement | undefined;
  onMount(() => {
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(280, entry.contentRect.width));
    });
    observer.observe(box);
    onCleanup(() => observer.disconnect());
  });

  const totalOf = (month: ForecastMonth) =>
    month.running + month.won + month.open;
  const axis = createMemo(() => {
    const highest = Math.max(1, ...props.months.map(totalOf));
    const step =
      [...steps].sort((a, b) => a - b).find((size) => highest / size <= 5) ??
      highest / 5;
    const count = Math.ceil(highest / step);
    return {
      max: step * count,
      ticks: Array.from({ length: count + 1 }, (_, index) => index * step),
    };
  });
  const y = (value: number) =>
    top + (height - top - bottom) * (1 - value / axis().max);
  const band = () => (width() - left) / Math.max(1, props.months.length);
  const barWidth = () => Math.min(widest, band() * 0.58);
  const x = (index: number) =>
    left + band() * index + (band() - barWidth()) / 2;
  const compact = (cents: number) =>
    new Intl.NumberFormat(formatLocale(), {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(cents / 100);

  /** The stack's visible parts, bottom to top, the last with a round end. */
  const segments = (month: ForecastMonth, index: number) => {
    const parts = forecastParts.filter((part) => month[part.key] > 0);
    let base = 0;
    return parts.map((part, position) => {
      const from = y(base);
      base += month[part.key];
      const to = y(base);
      const isLast = position === parts.length - 1;
      const size = Math.max(0, from - to - (position > 0 ? gap : 0));
      const start = from - (position > 0 ? gap : 0);
      const radius = isLast ? Math.min(4, size, barWidth() / 2) : 0;
      const at = x(index);
      const end = at + barWidth();
      return {
        color: part.color,
        path: `M${at} ${start}V${start - size + radius}Q${at} ${start - size} ${at + radius} ${start - size}H${end - radius}Q${end} ${start - size} ${end} ${start - size + radius}V${start}Z`,
      };
    });
  };

  return (
    <div class={palette}>
      <ul class="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <For each={forecastParts}>
          {(part) => (
            <li class="flex items-center gap-2">
              <span
                aria-hidden="true"
                class="size-2.5 rounded-sm"
                style={{ background: part.color }}
              />
              {t(part.label)}
            </li>
          )}
        </For>
      </ul>
      <div
        ref={box}
        class="relative"
        onPointerLeave={() => setActive(undefined)}
      >
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width()} ${height}`}
          role="group"
          aria-label={t('forecast.chartLabel')}
          class="block"
        >
          <For each={axis().ticks}>
            {(tick) => (
              <g>
                <line
                  x1={left}
                  x2={width()}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke="currentColor"
                  stroke-opacity={tick === 0 ? 0.25 : 0.08}
                />
                <text
                  x={left - 8}
                  y={y(tick) + 4}
                  text-anchor="end"
                  class="fill-current text-xs opacity-60"
                >
                  {compact(tick)}
                </text>
              </g>
            )}
          </For>
          <For each={props.months}>
            {(month, index) => (
              <g>
                <Show when={active() === index()}>
                  <rect
                    x={left + band() * index()}
                    y={top}
                    width={band()}
                    height={height - top - bottom}
                    fill="currentColor"
                    fill-opacity="0.05"
                  />
                </Show>
                <For each={segments(month, index())}>
                  {(segment) => <path d={segment.path} fill={segment.color} />}
                </For>
                <Show when={width() >= 520 || index() % 2 === 0}>
                  <text
                    x={left + band() * (index() + 0.5)}
                    y={height - 8}
                    text-anchor="middle"
                    class="fill-current text-xs opacity-60"
                  >
                    {monthName(month.month, 'short')}
                  </text>
                </Show>
                <rect
                  x={left + band() * index()}
                  y={0}
                  width={band()}
                  height={height}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={`${monthName(month.month, 'long')}: ${formatEuros(totalOf(month))}`}
                  aria-describedby={active() === index() ? tipId : undefined}
                  class="outline-none keyboard:focus-visible:stroke-accent keyboard:focus-visible:stroke-2"
                  onPointerEnter={() => setActive(index())}
                  onPointerDown={() => setActive(index())}
                  onFocus={() => setActive(index())}
                  onBlur={() => setActive(undefined)}
                />
              </g>
            )}
          </For>
        </svg>
        <Show when={props.months[active() ?? -1]}>
          {(month) => (
            <div
              id={tipId}
              role="tooltip"
              class="pointer-events-none absolute top-2 z-10 grid w-60 gap-1 rounded-xl border border-edge-muted bg-panel p-3 text-sm shadow-lg"
              style={{
                left: `${Math.min(
                  width() - 240,
                  Math.max(
                    0,
                    left +
                      band() * (active() ?? 0) +
                      ((active() ?? 0) > 6 ? -248 : band() + 8)
                  )
                )}px`,
              }}
            >
              <p class="font-medium">{monthName(month().month, 'long')}</p>
              <For each={[...forecastParts].reverse()}>
                {(part) => (
                  <p class="flex items-center justify-between gap-3">
                    <span class="flex items-center gap-2 text-ink/70">
                      <span
                        aria-hidden="true"
                        class="size-2 rounded-sm"
                        style={{ background: part.color }}
                      />
                      {t(part.label)}
                    </span>
                    <span class="tabular-nums">
                      {formatEuros(month()[part.key])}
                    </span>
                  </p>
                )}
              </For>
              <p class="flex justify-between border-t border-edge-muted pt-1 font-medium">
                {t('forecast.total')}
                <span class="tabular-nums">
                  {formatEuros(totalOf(month()))}
                </span>
              </p>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
