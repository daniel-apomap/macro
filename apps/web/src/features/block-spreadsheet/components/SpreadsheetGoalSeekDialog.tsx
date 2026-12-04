import { formatLocale, t } from '@app/lib/i18n';
import X from '@icon/system/regular/x.svg';
import type { GoalSeekSolution } from '@macro-inc/spreadsheet/goal-seek';
import { Button } from '@ui/components/Button';
import { Show } from 'solid-js';
import { SpreadsheetDialog as Dialog } from './SpreadsheetDialog';

function formatGoalNumber(value: number) {
  return new Intl.NumberFormat(formatLocale(), {
    maximumSignificantDigits: 12,
  }).format(value);
}

export function SpreadsheetGoalSeekDialog(props: {
  open: boolean;
  onClose: () => void;
  onRestoreFocus?: () => void;
  setCell: string;
  onSetCell: (value: string) => void;
  goal: string;
  onGoal: (value: string) => void;
  changingCell: string;
  onChangingCell: (value: string) => void;
  seeking: boolean;
  solution: GoalSeekSolution | undefined;
  message: string;
  onSeek: () => void;
  onApply: () => void;
  onEdit: () => void;
}) {
  const locked = () => props.seeking || !!props.solution;
  return (
    <Dialog
      onRestoreFocus={props.onRestoreFocus}
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      position="center"
      class="w-108"
    >
      <form
        class="p-5 text-ink"
        onSubmit={(event) => {
          event.preventDefault();
          if (props.solution) props.onApply();
          else if (!props.seeking) props.onSeek();
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div class="mb-4 flex items-center justify-between">
          <Dialog.Title class="text-sm font-semibold">
            {t('spreadsheetEditor.goalSeek')}
          </Dialog.Title>
          <Button
            variant="ghost"
            aria-label={t('spreadsheetEditor.closeGoalSeek')}
            tooltip={t('spreadsheetEditor.closeGoalSeek')}
            type="button"
            size="icon-sm"
            class="order-last text-ink-muted"
            tabIndex={-1}
            onClick={props.onClose}
          >
            <X class="size-4" />
          </Button>
        </div>
        <Dialog.Description class="mb-4 text-xs text-ink-muted">
          {t('spreadsheetEditor.goalSeekDescription')}
        </Dialog.Description>
        <label class="mb-3 block text-xs">
          <span class="mb-1.5 block">{t('spreadsheetEditor.goalSetCell')}</span>
          <input
            aria-label={t('spreadsheetEditor.goalSetCell')}
            value={props.setCell}
            disabled={locked()}
            onInput={(event) => props.onSetCell(event.currentTarget.value)}
            class="h-9 w-full touch:h-[44px] touch:text-[max(16px,1rem)] rounded-md border border-edge-muted bg-input px-3 text-sm outline-none focus:border-accent disabled:opacity-40"
          />
        </label>
        <label class="mb-3 block text-xs">
          <span class="mb-1.5 block">{t('spreadsheetEditor.goalValue')}</span>
          <input
            aria-label={t('spreadsheetEditor.goalValue')}
            value={props.goal}
            disabled={locked()}
            onInput={(event) => props.onGoal(event.currentTarget.value)}
            class="h-9 w-full touch:h-[44px] touch:text-[max(16px,1rem)] rounded-md border border-edge-muted bg-input px-3 text-sm outline-none focus:border-accent disabled:opacity-40"
          />
        </label>
        <label class="mb-4 block text-xs">
          <span class="mb-1.5 block">
            {t('spreadsheetEditor.goalChangeCell')}
          </span>
          <input
            aria-label={t('spreadsheetEditor.goalChangeCell')}
            value={props.changingCell}
            disabled={locked()}
            onInput={(event) => props.onChangingCell(event.currentTarget.value)}
            class="h-9 w-full touch:h-[44px] touch:text-[max(16px,1rem)] rounded-md border border-edge-muted bg-input px-3 text-sm outline-none focus:border-accent disabled:opacity-40"
          />
        </label>
        <p role="status" class="min-h-10 py-3 text-xs text-ink-muted">
          <Show when={props.seeking}>
            {t('spreadsheetEditor.seekingSolution')}
          </Show>
          <Show when={props.solution} keyed>
            {(found) =>
              found.status === 'found'
                ? t('spreadsheetEditor.goalFound', {
                    changeCell: found.changeAddress,
                    setCell: found.setAddress,
                    value: formatGoalNumber(found.value),
                    result: formatGoalNumber(found.result),
                  })
                : t('spreadsheetEditor.goalClosest', {
                    changeCell: found.changeAddress,
                    value: formatGoalNumber(found.value),
                    result: formatGoalNumber(found.result),
                  })
            }
          </Show>
          <Show when={props.message}>
            {props.seeking || props.solution
              ? ` ${props.message}`
              : props.message}
          </Show>
        </p>
        <div class="flex flex-wrap justify-end gap-2 border-t border-edge-muted pt-3">
          <Show
            when={props.solution}
            fallback={
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={props.seeking}
              >
                {t(
                  props.seeking
                    ? 'spreadsheetEditor.seeking'
                    : 'spreadsheetEditor.ok'
                )}
              </Button>
            }
          >
            <Button
              variant="ghost"
              type="button"
              size="sm"
              onClick={props.onEdit}
            >
              {t('spreadsheetEditor.goalEditCells')}
            </Button>
            <Button type="submit" size="sm" variant="primary">
              {t(
                props.solution?.status === 'found'
                  ? 'spreadsheetEditor.ok'
                  : 'spreadsheetEditor.goalUseClosest'
              )}
            </Button>
          </Show>
        </div>
      </form>
    </Dialog>
  );
}
