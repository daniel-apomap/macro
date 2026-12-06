import { t } from '@app/lib/i18n';
import { catchToResult } from '@core/util/result';
import { createSignal } from 'solid-js';

/** Keep failures in the picker so a rejected write can be retried. */
export function createSnoozeController<Item>(options: {
  items: readonly Item[];
  saveItems: (
    items: readonly Item[],
    until: string
  ) => Promise<readonly Item[]>;
  onSaved: (until: string, count: number) => void;
  now?: () => number;
}) {
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [remainingItems, setRemainingItems] = createSignal(options.items);
  const remainingCount = () => remainingItems().length;
  const submit = async (until: Date) => {
    if (pending() || !remainingCount()) return;
    if (
      !Number.isFinite(until.getTime()) ||
      until.getTime() <= (options.now?.() ?? Date.now())
    ) {
      setError(t('settingsNotifications.snoozePast'));
      return;
    }
    setPending(true);
    setError(undefined);
    const deadline = until.toISOString();
    const items = remainingItems();
    const result = await catchToResult(() =>
      options.saveItems(items, deadline)
    );
    if (result.isOk()) {
      setRemainingItems(result.value);
    }
    setPending(false);
    if (remainingCount()) {
      const saved = options.items.length - remainingCount();
      setError(
        saved
          ? t('settingsNotifications.snoozePartial', {
              saved,
              total: options.items.length,
              count: remainingCount(),
            })
          : t('settingsNotifications.snoozeFailed')
      );
      return;
    }
    options.onSaved(deadline, items.length);
  };
  return { pending, error, remainingCount, submit };
}
