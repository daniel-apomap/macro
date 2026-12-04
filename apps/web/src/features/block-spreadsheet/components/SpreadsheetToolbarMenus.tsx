import { formatLocale, t } from '@app/lib/i18n';
import AlignMiddle from '@icon/system/regular/align-center-vertical-simple.svg';
import CaretRight from '@icon/system/regular/caret-right.svg';
import Check from '@icon/system/regular/check.svg';
import PaintBucket from '@icon/system/regular/paint-bucket.svg';
import Sigma from '@icon/system/regular/sigma.svg';
import Table from '@icon/system/regular/table.svg';
import TextColor from '@icon/system/regular/text-a-underline.svg';
import TextAlignCenter from '@icon/system/regular/text-align-center.svg';
import TextAlignLeft from '@icon/system/regular/text-align-left.svg';
import TextAlignRight from '@icon/system/regular/text-align-right.svg';
import { Dropdown } from '@ui/components/Dropdown';
import {
  createMemo,
  For,
  type JSX,
  Match,
  type ParentProps,
  Show,
  Switch,
} from 'solid-js';
import {
  SPREADSHEET_DATE_FORMATS,
  SPREADSHEET_FUNCTIONS,
  SPREADSHEET_NUMBER_FORMATS,
  SPREADSHEET_ZOOM_LEVELS,
  type SpreadsheetToolbarProps,
} from '../core/toolbar-types';

function ToolbarMenu(
  props: ParentProps<{
    label: string;
    trigger: JSX.Element;
    disabled?: boolean;
    narrow?: boolean;
    onRestoreFocus?: () => void;
  }>
) {
  let dismissedByPointer = false;
  return (
    <Dropdown placement="bottom-start" modal={false}>
      <Dropdown.Trigger
        aria-label={props.label}
        tooltip={props.label}
        size="sm"
        variant="ghost"
        disabled={props.disabled}
        class="h-7 min-h-7 gap-1 px-1.5 text-[13px] font-normal text-ink-muted touch:h-[44px] touch:min-h-[44px] touch:min-w-[44px] touch:px-2 touch:text-[max(14px,0.875rem)]"
      >
        {props.trigger}
        <span
          aria-hidden="true"
          class="ml-0.5 h-0 w-0 shrink-0 border-x-[4px] border-t-[4px] border-x-transparent border-t-current opacity-70"
        />
      </Dropdown.Trigger>
      <Dropdown.Content
        onPointerDownOutside={() => {
          dismissedByPointer = true;
        }}
        onCloseAutoFocus={(event) => {
          const preservePointerFocus = dismissedByPointer;
          dismissedByPointer = false;
          if (preservePointerFocus) return;
          if (!props.onRestoreFocus) return;
          event.preventDefault();
          // Kobalte restores its trigger after this callback, even when the
          // event is cancelled. Reclaim editor focus after that teardown.
          queueMicrotask(() => props.onRestoreFocus?.());
        }}
        class="max-h-[min(30rem,70dvh)] max-w-[calc(100vw-1rem)] overflow-y-auto text-sm text-ink overscroll-contain touch:text-[max(14px,0.875rem)]"
        classList={{ 'min-w-28': props.narrow, 'min-w-52': !props.narrow }}
      >
        <Dropdown.Group>{props.children}</Dropdown.Group>
      </Dropdown.Content>
    </Dropdown>
  );
}

function Choice(
  props: ParentProps<{
    selected?: boolean;
    disabled?: boolean;
    description?: string;
    onSelect: () => void;
  }>
) {
  return (
    <Dropdown.Item
      closeOnSelect
      disabled={props.disabled}
      onSelect={props.onSelect}
      class="h-8 gap-2 touch:h-auto touch:min-h-[44px]"
    >
      <span class="flex size-3.5 items-center text-accent">
        <Show when={props.selected}>
          <Check class="size-3.5" />
        </Show>
      </span>
      <span class="flex-1">{props.children}</span>
      <Show when={props.description}>
        <span class="pl-4 text-[13px] text-ink-extra-muted">
          {props.description}
        </span>
      </Show>
    </Dropdown.Item>
  );
}

export function ZoomMenu(props: SpreadsheetToolbarProps) {
  const percent = createMemo(
    () => new Intl.NumberFormat(formatLocale(), { style: 'percent' })
  );
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.zoom')}
      narrow
      trigger={
        <span class="w-12 text-center tabular-nums">
          {percent().format(props.zoom / 100)}
        </span>
      }
    >
      <For each={SPREADSHEET_ZOOM_LEVELS}>
        {(zoom) => (
          <Choice
            selected={props.zoom === zoom}
            onSelect={() => props.onZoom(zoom)}
          >
            {percent().format(zoom / 100)}
          </Choice>
        )}
      </For>
    </ToolbarMenu>
  );
}

function DateFormatsMenu(props: SpreadsheetToolbarProps) {
  return (
    <Dropdown.Sub>
      <Dropdown.SubTrigger
        disabled={props.readonly}
        class="h-8 gap-2 touch:h-auto touch:min-h-[44px]"
      >
        <span class="size-3.5 shrink-0" />
        <span class="flex-1">{t('spreadsheetEditor.dateFormats')}</span>
        <CaretRight class="size-3.5 shrink-0" />
      </Dropdown.SubTrigger>
      <Dropdown.SubContent class="max-w-[calc(100vw-1rem)] text-sm text-ink touch:text-[max(14px,0.875rem)]">
        <Dropdown.Group>
          <For each={SPREADSHEET_DATE_FORMATS}>
            {(date) => (
              <Choice
                disabled={props.readonly}
                selected={
                  props.cell?.format === 'date' &&
                  props.cell.numberFormat === date.numberFormat
                }
                onSelect={() =>
                  props.onStyle({
                    format: 'date',
                    numberFormat: date.numberFormat,
                  })
                }
              >
                {date.example}
              </Choice>
            )}
          </For>
        </Dropdown.Group>
        <Dropdown.Group>
          <Choice
            disabled={props.readonly}
            onSelect={() => props.onCommand('custom-date-format')}
          >
            {t('spreadsheetEditor.customDateTime')}
          </Choice>
        </Dropdown.Group>
      </Dropdown.SubContent>
    </Dropdown.Sub>
  );
}

export function NumberFormatMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.numberFormat')}
      disabled={props.readonly}
      trigger={<span class="text-[13px]">123</span>}
    >
      <For each={SPREADSHEET_NUMBER_FORMATS}>
        {(format) => (
          <>
            <Choice
              disabled={props.readonly}
              selected={(props.cell?.format ?? 'general') === format.value}
              description={format.example}
              onSelect={() => props.onStyle({ format: format.value })}
            >
              {t(`spreadsheetEditor.format-${format.value}`)}
            </Choice>
            <Show when={format.value === 'date'}>
              <DateFormatsMenu {...props} />
            </Show>
          </>
        )}
      </For>
    </ToolbarMenu>
  );
}

const FONT_FAMILIES = [
  { value: 'sans', font: 'var(--font-sans)' },
  { value: 'serif', font: 'Georgia, serif' },
  { value: 'mono', font: 'var(--font-mono)' },
] as const;

export function FontFamilyMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.fontFamily')}
      disabled={props.readonly}
      trigger={
        <span class="w-20 text-left">
          {t(`spreadsheetEditor.font-${props.cell?.fontFamily || 'sans'}`)}
        </span>
      }
    >
      <For each={FONT_FAMILIES}>
        {(font) => (
          <Choice
            disabled={props.readonly}
            selected={(props.cell?.fontFamily ?? 'sans') === font.value}
            onSelect={() => props.onStyle({ fontFamily: font.value })}
          >
            <span style={{ 'font-family': font.font }}>
              {t(`spreadsheetEditor.font-${font.value}`)}
            </span>
          </Choice>
        )}
      </For>
    </ToolbarMenu>
  );
}

// These are document colors, rather than application theme colors.
const CELL_COLORS = [
  { value: '#000000', name: 'Black' },
  { value: '#434343', name: 'Charcoal' },
  { value: '#666666', name: 'Gray' },
  { value: '#b7b7b7', name: 'Light gray' },
  { value: '#d9d9d9', name: 'Silver' },
  { value: '#ffffff', name: 'White' },
  { value: '#ea4335', name: 'Red' },
  { value: '#ff9900', name: 'Orange' },
  { value: '#fbbc04', name: 'Yellow' },
  { value: '#34a853', name: 'Green' },
  { value: '#4285f4', name: 'Blue' },
  { value: '#a142f4', name: 'Purple' },
  { value: '#f4cccc', name: 'Light red' },
  { value: '#fce5cd', name: 'Light orange' },
  { value: '#fff2cc', name: 'Light yellow' },
  { value: '#d9ead3', name: 'Light green' },
  { value: '#cfe2f3', name: 'Light blue' },
  { value: '#d9d2e9', name: 'Light purple' },
] as const;

export function CellColorMenu(
  props: SpreadsheetToolbarProps & { kind: 'textColor' | 'fillColor' }
) {
  const label = () =>
    t(
      props.kind === 'textColor'
        ? 'spreadsheetEditor.textColor'
        : 'spreadsheetEditor.fillColor'
    );
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={label()}
      disabled={props.readonly}
      trigger={
        <span class="relative flex h-5 items-center pb-0.5">
          <Show
            when={props.kind === 'textColor'}
            fallback={<PaintBucket class="size-[18px]" />}
          >
            <TextColor class="size-[18px]" />
          </Show>
          <span
            class="absolute inset-x-0 bottom-0 h-0.5 rounded-sm"
            style={{
              'background-color':
                props.cell?.[props.kind] ||
                (props.kind === 'textColor'
                  ? 'var(--color-ink)'
                  : 'var(--color-edge)'),
            }}
          />
        </span>
      }
    >
      <Choice
        disabled={props.readonly}
        selected={!props.cell?.[props.kind]}
        onSelect={() => props.onStyle({ [props.kind]: '' })}
      >
        {t(
          props.kind === 'textColor'
            ? 'spreadsheetEditor.format-general'
            : 'spreadsheetEditor.noFill'
        )}
      </Choice>
      <div class="grid grid-cols-6 gap-1 p-2 touch:grid-cols-5">
        <For each={CELL_COLORS}>
          {(color) => (
            <Dropdown.Item
              disabled={props.readonly}
              closeOnSelect
              aria-label={`${label()}: ${t(`spreadsheetEditor.color-${color.name}`)}`}
              title={t(`spreadsheetEditor.color-${color.name}`)}
              textValue={t(`spreadsheetEditor.color-${color.name}`)}
              onSelect={() => props.onStyle({ [props.kind]: color.value })}
              class="size-6 touch:size-[44px] justify-center rounded-sm border border-edge-muted p-0 data-highlighted:ring-2 data-highlighted:ring-accent"
              style={{ 'background-color': color.value }}
            >
              <Show when={props.cell?.[props.kind] === color.value}>
                <Check class="size-3.5 rounded-sm bg-menu text-ink" />
              </Show>
            </Dropdown.Item>
          )}
        </For>
      </div>
    </ToolbarMenu>
  );
}

export function BorderMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.borders')}
      disabled={props.readonly}
      trigger={<Table class="size-[18px]" />}
    >
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onCommand('border-all')}
      >
        {t('spreadsheetEditor.allBorders')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onCommand('border-outer')}
      >
        {t('spreadsheetEditor.outerBorders')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onStyle({ borderBottom: true })}
      >
        {t('spreadsheetEditor.bottomBorder')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onStyle({ borderTop: true })}
      >
        {t('spreadsheetEditor.topBorder')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onStyle({ borderLeft: true })}
      >
        {t('spreadsheetEditor.leftBorder')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onStyle({ borderRight: true })}
      >
        {t('spreadsheetEditor.rightBorder')}
      </Choice>
      <Choice
        disabled={props.readonly}
        onSelect={() => props.onCommand('border-none')}
      >
        {t('spreadsheetEditor.clearBorders')}
      </Choice>
    </ToolbarMenu>
  );
}

export function AlignmentMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.horizontalAlignment')}
      disabled={props.readonly}
      trigger={
        <Switch fallback={<TextAlignLeft class="size-[18px]" />}>
          <Match when={props.cell?.horizontalAlign === 'center'}>
            <TextAlignCenter class="size-[18px]" />
          </Match>
          <Match when={props.cell?.horizontalAlign === 'right'}>
            <TextAlignRight class="size-[18px]" />
          </Match>
        </Switch>
      }
    >
      <For each={['auto', 'left', 'center', 'right'] as const}>
        {(align) => (
          <Choice
            disabled={props.readonly}
            selected={(props.cell?.horizontalAlign ?? 'auto') === align}
            onSelect={() => props.onStyle({ horizontalAlign: align })}
          >
            {t(
              align === 'auto'
                ? 'spreadsheetEditor.format-general'
                : `spreadsheetEditor.align-${align}`
            )}
          </Choice>
        )}
      </For>
    </ToolbarMenu>
  );
}

export function VerticalAlignmentMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.verticalAlignment')}
      disabled={props.readonly}
      trigger={<AlignMiddle class="size-[18px]" />}
    >
      <For each={['top', 'middle', 'bottom'] as const}>
        {(align) => (
          <Choice
            disabled={props.readonly}
            selected={(props.cell?.verticalAlign ?? 'middle') === align}
            onSelect={() => props.onStyle({ verticalAlign: align })}
          >
            {t(`spreadsheetEditor.align-${align}`)}
          </Choice>
        )}
      </For>
    </ToolbarMenu>
  );
}

export function FunctionMenu(props: SpreadsheetToolbarProps) {
  return (
    <ToolbarMenu
      onRestoreFocus={props.onRestoreFocus}
      label={t('spreadsheetEditor.functions')}
      disabled={props.readonly}
      trigger={<Sigma class="size-[18px]" />}
    >
      <For each={SPREADSHEET_FUNCTIONS}>
        {(item) => (
          <Choice
            disabled={props.readonly}
            description={t(`spreadsheetEditor.function-${item.name}`)}
            onSelect={() => props.onCommand(item.command)}
          >
            {item.name}
          </Choice>
        )}
      </For>
    </ToolbarMenu>
  );
}
