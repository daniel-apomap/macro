import { formatLocale, type TranslationKey, t } from '@app/lib/i18n';
import PlusIcon from '@icon/system/regular/plus.svg';
import { Key } from '@solid-primitives/keyed';
import { Dropdown } from '@ui/components/Dropdown';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  type ColumnCalculation,
  summarizeColumn,
  summarizeMoney,
} from '../core/column-summary';
import type { DatabaseViewColumn } from '../core/database-view';
import { type DatabaseRow, formatCellValue } from '../core/table';

const calculations: {
  value: ColumnCalculation;
  labelKey: Extract<TranslationKey, `databaseEditor.calculation${string}`>;
  numeric?: boolean;
}[] = [
  { value: 'none', labelKey: 'databaseEditor.calculationNone' },
  { value: 'count', labelKey: 'databaseEditor.calculationCount' },
  { value: 'unique', labelKey: 'databaseEditor.calculationUnique' },
  { value: 'sum', labelKey: 'databaseEditor.calculationSum', numeric: true },
  {
    value: 'average',
    labelKey: 'databaseEditor.calculationAverage',
    numeric: true,
  },
  { value: 'min', labelKey: 'databaseEditor.calculationMin', numeric: true },
  { value: 'max', labelKey: 'databaseEditor.calculationMax', numeric: true },
];

/** Shares the grid's column tracks and scroll container so totals stay aligned. */
export function DatabaseTableSummary(props: {
  columns: DatabaseViewColumn[];
  rows: DatabaseRow[];
  hasMoreRows?: boolean;
  template: string;
  addColumn: boolean;
}) {
  return (
    <div
      role="row"
      data-grid-summary
      aria-label={
        props.hasMoreRows
          ? t('databaseEditor.loadedRecordsSummary')
          : t('databaseEditor.tableSummary')
      }
      class="sticky bottom-0 z-2 grid h-10 shrink-0 border-t border-edge-muted bg-panel text-xs"
      style={{ 'grid-template-columns': props.template }}
    >
      <div
        role="gridcell"
        aria-colspan={props.columns.length ? 2 : 1}
        class="sticky left-0 z-1 flex min-w-0 items-center gap-1 border-r border-edge-muted/40 bg-panel px-4 text-ink-muted"
        style={{ 'grid-column': props.columns.length ? 'span 2' : 'span 1' }}
      >
        <span class="tabular-nums">
          {props.hasMoreRows
            ? t('databaseEditor.loadedRecordCount', {
                count: props.rows.length,
              })
            : t('databaseEditor.inViewRecordCount', {
                count: props.rows.length,
              })}
        </span>
      </div>
      <Key each={props.columns.slice(1)} by="id">
        {(column) => <SummaryCell column={column()} rows={props.rows} />}
      </Key>
      <Show when={props.addColumn}>
        <div role="gridcell" />
      </Show>
    </div>
  );
}

function SummaryCell(props: {
  column: DatabaseViewColumn;
  rows: DatabaseRow[];
}) {
  const numeric = () =>
    props.column.dataType === 'NUMBER' &&
    !props.column.isMultiSelect &&
    !props.column.relation;
  const [choice, setChoice] = createSignal<ColumnCalculation>();
  const options = () =>
    calculations.filter((option) => !option.numeric || numeric());
  const calculation = () =>
    options().find(
      (option) => option.value === (choice() ?? (numeric() ? 'sum' : 'none'))
    ) ?? calculations[0];
  const value = createMemo(() =>
    summarizeColumn(
      props.rows.map((row) => row.cells[props.column.id] ?? null),
      calculation().value
    )
  );
  const format = createMemo(
    () => new Intl.NumberFormat(formatLocale(), { maximumFractionDigits: 6 })
  );
  const displayed = () => {
    if (props.column.percentage && calculation().numeric) {
      const current = value();
      return current === null ? '—' : formatCellValue(props.column, current);
    }
    if (props.column.currencyColumnId && calculation().numeric) {
      return (
        summarizeMoney(props.column, props.rows, calculation().value)
          .map(({ currency, value }) => `${currency} ${format().format(value)}`)
          .join(' · ') || '—'
      );
    }
    const current = value();
    return current === null ? '—' : format().format(current);
  };
  return (
    <div
      role="gridcell"
      class="flex min-w-0 items-center justify-start border-r border-edge-muted/40 px-2"
    >
      <Dropdown>
        <Dropdown.Trigger
          size="sm"
          variant="ghost"
          class="h-7 min-w-0 gap-1.5 rounded-none border-0 px-2 text-xs font-normal text-ink-muted"
          aria-label={t('databaseEditor.summaryCalculation', {
            name: props.column.name,
            calculation: t(calculation().labelKey),
          })}
        >
          <Show
            when={calculation().value !== 'none'}
            fallback={
              <>
                <PlusIcon class="size-3.5 shrink-0" />
                <span>{t('databaseEditor.addCalculation')}</span>
              </>
            }
          >
            <span class="truncate tabular-nums text-ink" title={displayed()}>
              {displayed()}
            </span>
            <span class="truncate">{t(calculation().labelKey)}</span>
          </Show>
        </Dropdown.Trigger>
        <Dropdown.Content>
          <Dropdown.Group>
            <Dropdown.GroupLabel>{props.column.name}</Dropdown.GroupLabel>
            <For each={options()}>
              {(option) => (
                <Dropdown.Item onSelect={() => setChoice(option.value)}>
                  {t(option.labelKey)}
                </Dropdown.Item>
              )}
            </For>
          </Dropdown.Group>
        </Dropdown.Content>
      </Dropdown>
    </div>
  );
}
