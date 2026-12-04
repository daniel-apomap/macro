import { t } from '@app/lib/i18n';
import { Button } from '@ui/components/Button';
import { Result } from 'neverthrow';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { format as formatExcelNumber } from 'ssf';
import { dateFormatStyle } from '../core/cell-dates';
import type { SpreadsheetCellStyle } from '../core/spreadsheet-document';
import { SpreadsheetDialog } from './SpreadsheetDialog';

/** Thursday, 17 September 2026, 2:30 PM. */
const SAMPLE_DATE = 46_282 + 14.5 / 24;
const formatSample = Result.fromThrowable(
  (code: string, sample: number) => formatExcelNumber(code, sample),
  () => 'unsupported format' as const
);

const CODES = [
  ['d  dd', 'day'],
  ['ddd  dddd', 'weekday'],
  ['m  mm  mmm  mmmm', 'month'],
  ['yy  yyyy', 'year'],
  ['h  hh', 'hour'],
  ['mm  ss', 'minutesSeconds'],
  ['AM/PM', '12hour'],
  ['"text"', 'literal'],
] as const;

export type DateFormatDialogState = {
  /** The cells the format applies to, such as B2:B20. */
  range: string;
  /** The format code the dialog starts with. */
  numberFormat: string;
  /** The active cell's number, which the preview shows. */
  sample?: number;
};

/** Applies a custom Excel date or time format code to the selected cells. */
export function DateFormatDialog(props: {
  dialog: DateFormatDialogState | undefined;
  onSave: (style: SpreadsheetCellStyle) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  return (
    <SpreadsheetDialog
      open={!!props.dialog}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      onRestoreFocus={props.onRestoreFocus}
      position="center"
      class="w-96"
    >
      <Show when={props.dialog} keyed>
        {(dialog) => <DateFormatForm {...props} dialog={dialog} />}
      </Show>
    </SpreadsheetDialog>
  );
}

function DateFormatForm(props: {
  dialog: DateFormatDialogState;
  onSave: (style: SpreadsheetCellStyle) => void;
  onClose: () => void;
}) {
  const [code, setCode] = createSignal(props.dialog.numberFormat);
  const style = createMemo(() => dateFormatStyle(code().trim()));
  const preview = createMemo(() =>
    style()
      ? formatSample(
          code().trim(),
          props.dialog.sample ?? SAMPLE_DATE
        ).unwrapOr(undefined)
      : undefined
  );
  return (
    <form
      class="flex flex-col gap-3 p-5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const chosen = style();
        if (chosen && preview()) props.onSave(chosen);
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <SpreadsheetDialog.Title class="font-semibold">
        {t('spreadsheetEditor.customDateTimeTitle')}
      </SpreadsheetDialog.Title>
      <SpreadsheetDialog.Description class="text-ink-muted">
        {t('spreadsheetEditor.customDateTimeDescription', {
          range: props.dialog.range,
        })}
      </SpreadsheetDialog.Description>
      <input
        aria-label={t('spreadsheetEditor.formatCode')}
        required
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        value={code()}
        onInput={(event) => setCode(event.currentTarget.value)}
        class="w-full rounded border border-edge-muted bg-input px-3 py-2 font-mono text-ink outline-none focus:border-accent touch:text-[max(16px,1rem)]"
      />
      <p role="status" class="min-h-5 text-xs">
        <Show
          when={preview()}
          fallback={
            <span class="text-failure">
              {t('spreadsheetEditor.formatCodeHint', {
                date: 'mmm d, yyyy',
                time: 'h:mm AM/PM',
              })}
            </span>
          }
        >
          {(shown) => (
            <span class="text-ink-muted">
              {t('spreadsheetEditor.formatPreview', { preview: shown() })}
            </span>
          )}
        </Show>
      </p>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-ink-muted">
        <For each={CODES}>
          {([codes, meaning]) => (
            <>
              <dt class="whitespace-pre font-mono text-ink">{codes}</dt>
              <dd>{t(`spreadsheetEditor.dateCode-${meaning}`)}</dd>
            </>
          )}
        </For>
      </dl>
      <div class="mt-1 flex justify-end gap-2">
        <Button variant="ghost" type="button" onClick={props.onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={!preview()}>
          {t('spreadsheetEditor.apply')}
        </Button>
      </div>
    </form>
  );
}
