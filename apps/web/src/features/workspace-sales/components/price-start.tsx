import { t } from '@app/lib/i18n';
import { DatePicker, Tabs } from '@ui';
import { Show } from 'solid-js';
import { FieldGroup } from './fields';

/** Whether an edited price starts now (null) or on a later day. */
export function PriceStart(props: {
  date: string | null;
  earliest: string;
  onChange: (date: string | null) => void;
}) {
  return (
    <FieldGroup label={t('workspaceSales.priceStart')}>
      <div class="flex flex-wrap items-center gap-2">
        <Tabs
          aria-label={t('workspaceSales.priceStart')}
          size="sm"
          options={[
            { value: 'now', label: t('workspaceSales.priceStartNow') },
            { value: 'later', label: t('workspaceSales.priceStartLater') },
          ]}
          value={props.date === null ? 'now' : 'later'}
          onChange={(start) =>
            props.onChange(start === 'now' ? null : props.earliest)
          }
        />
        <Show when={props.date}>
          {(date) => (
            <DatePicker
              aria-label={t('workspaceSales.priceStartDate')}
              value={date()}
              min={props.earliest}
              required
              onChange={(next) => next && props.onChange(next)}
            />
          )}
        </Show>
      </div>
    </FieldGroup>
  );
}
