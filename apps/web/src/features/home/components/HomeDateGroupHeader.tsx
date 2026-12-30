import type { SoupGroupHeaderRow } from '@app/features/soup';
import { type TranslationKey, t } from '@app/lib/i18n';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import { SOUP_ROW_CLASS } from '@entity/composed/list-entity/row-geometry';
import { cn } from '@ui';

const DATE_LABELS: Partial<Record<string, TranslationKey>> = {
  'last-few-minutes': 'notificationsInbox.dateLastFewMinutes',
  'last-hour': 'notificationsInbox.dateLastHour',
  'this-evening': 'notificationsInbox.dateThisEvening',
  'this-afternoon': 'notificationsInbox.dateThisAfternoon',
  'this-morning': 'notificationsInbox.dateThisMorning',
  'earlier-today': 'notificationsInbox.dateEarlierToday',
  yesterday: 'notificationsInbox.dateYesterday',
  'last-7-days': 'notificationsInbox.dateLast7Days',
  'earlier-this-month': 'notificationsInbox.dateEarlierThisMonth',
  'last-month': 'notificationsInbox.dateLastMonth',
  older: 'notificationsInbox.dateOlder',
};

export function HomeDateGroupHeader(props: {
  /** The row's element id, for `aria-activedescendant`. */
  id: string;
  row: SoupGroupHeaderRow;
  isFirst: boolean;
}) {
  const label = () => {
    const key = DATE_LABELS[props.row.groupId];
    return key ? t(key) : props.row.label;
  };
  return (
    <div id={props.id} role="row">
      <div role="gridcell">
        <div
          class={cn(
            SOUP_ROW_CLASS.card,
            'group/header relative flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs font-semibold tracking-tight',
            'border-none my-0 text-ink-extra-muted/80',
            // Touch takes the legacy card-row gutters so the label starts
            // where HomeListEntity content does; desktop keeps the Home form.
            isTouchDevice()
              ? 'mx-(--soup-row-gutter) w-[calc(100%-2*var(--soup-row-gutter))] pl-[calc(var(--soup-row-content-inset)-var(--soup-row-gutter))]'
              : 'mx-0 w-full px-4',
            !props.isFirst && 'pt-5'
          )}
        >
          <span class="truncate">{label()}</span>
        </div>
      </div>
    </div>
  );
}
