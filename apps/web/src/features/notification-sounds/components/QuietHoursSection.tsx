import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '@app/features/settings/primitives';
import { formatLocale, t } from '@app/lib/i18n';
import { Button, ToggleSwitch } from '@ui';
import { createMemo, For, Show } from 'solid-js';
import {
  deviceTimeZone,
  type QuietHours,
  WEEKDAYS,
  type Weekday,
} from '../core/quiet-hours';

function weekdayName(day: Weekday, weekday: 'long' | 'short'): string {
  // 3 January 2000 was a Monday. The schedule always starts on Monday.
  const date = new Date(Date.UTC(2000, 0, 3 + WEEKDAYS.indexOf(day)));
  return new Intl.DateTimeFormat(formatLocale(), {
    weekday,
    timeZone: 'UTC',
  }).format(date);
}

function formatClock(minutes: number): string {
  return new Intl.DateTimeFormat(formatLocale(), {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60));
}

function scheduleSummary(quiet: QuietHours): string {
  if (quiet.days.length === 0) return t('settingsNotifications.quietNoDays');
  if (quiet.startMinutes === quiet.endMinutes) {
    return t('settingsNotifications.quietSameTime');
  }
  const start = formatClock(quiet.startMinutes);
  const end = formatClock(quiet.endMinutes);
  if (quiet.startMinutes > quiet.endMinutes) {
    return t('settingsNotifications.quietOvernight', { start, end });
  }
  return t('settingsNotifications.quietSchedule', { start, end });
}

/** Quarter hours, plus a saved time that is not on that grid. */
function timeChoices(selected: number): { id: string; name: string }[] {
  const minutes = Array.from({ length: 96 }, (_, index) => index * 15);
  if (!minutes.includes(selected)) minutes.push(selected);
  minutes.sort((left, right) => left - right);
  return minutes.map((value) => ({
    id: String(value),
    name: formatClock(value),
  }));
}

function timeZoneChoices(selected: string): { id: string; name: string }[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [deviceTimeZone()];
  }
  if (selected && !zones.includes(selected)) zones = [selected, ...zones];
  return zones.map((id) => ({ id, name: id.replaceAll('_', ' ') }));
}

/** Weekly schedule that silences sounds and desktop notifications. */
export function QuietHoursSection(props: {
  quietHours: QuietHours;
  onChange: (change: Partial<QuietHours>) => void;
}) {
  const zones = createMemo(() => timeZoneChoices(props.quietHours.timeZone));
  const startTimes = createMemo(() =>
    timeChoices(props.quietHours.startMinutes)
  );
  const endTimes = createMemo(() => timeChoices(props.quietHours.endMinutes));
  const summary = () =>
    props.quietHours.enabled
      ? scheduleSummary(props.quietHours)
      : t('settingsNotifications.quietOff');

  const setEnabled = (enabled: boolean) => {
    if (enabled && !props.quietHours.timeZone) {
      props.onChange({ enabled, timeZone: deviceTimeZone() });
      return;
    }
    props.onChange({ enabled });
  };

  const toggleDay = (day: Weekday) => {
    const selected = props.quietHours.days.includes(day)
      ? props.quietHours.days.filter((current) => current !== day)
      : [...props.quietHours.days, day];
    props.onChange({
      days: WEEKDAYS.filter((weekday) => selected.includes(weekday)),
    });
  };

  return (
    <SettingsSection
      title={t('settingsNotifications.quietHours')}
      target="Quiet hours"
      description={t('settingsNotifications.quietHoursDescription')}
    >
      <SettingsCard>
        <SettingsRow
          label={t('settingsNotifications.quietHours')}
          description={summary()}
        >
          <ToggleSwitch
            size="md"
            label={t('settingsNotifications.quietHours')}
            labelClass="sr-only"
            checked={props.quietHours.enabled}
            onChange={setEnabled}
          />
        </SettingsRow>
        <Show when={props.quietHours.enabled}>
          <SettingsRow
            stackOnNarrow
            label={t('settingsNotifications.quietDays')}
            align="start"
          >
            <div
              role="group"
              aria-label={t('settingsNotifications.quietDays')}
              class="flex max-w-full flex-wrap gap-1.5 @[460px]:justify-end"
            >
              <For each={WEEKDAYS}>
                {(day) => (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={weekdayName(day, 'long')}
                    aria-pressed={props.quietHours.days.includes(day)}
                    onClick={() => toggleDay(day)}
                  >
                    {weekdayName(day, 'short')}
                  </Button>
                )}
              </For>
            </div>
          </SettingsRow>
          <SettingsRow
            stackOnNarrow
            label={t('settingsNotifications.quietFrom')}
          >
            <select
              aria-label={t('settingsNotifications.quietStart')}
              class="settings-input w-36"
              value={String(props.quietHours.startMinutes)}
              onChange={(event) => {
                const minutes = Number(event.currentTarget.value);
                if (!Number.isInteger(minutes)) return;
                props.onChange({ startMinutes: minutes });
              }}
            >
              <For each={startTimes()}>
                {(option) => <option value={option.id}>{option.name}</option>}
              </For>
            </select>
          </SettingsRow>
          <SettingsRow
            stackOnNarrow
            label={t('settingsNotifications.quietUntil')}
          >
            <select
              aria-label={t('settingsNotifications.quietEnd')}
              class="settings-input w-36"
              value={String(props.quietHours.endMinutes)}
              onChange={(event) => {
                const minutes = Number(event.currentTarget.value);
                if (!Number.isInteger(minutes)) return;
                props.onChange({ endMinutes: minutes });
              }}
            >
              <For each={endTimes()}>
                {(option) => <option value={option.id}>{option.name}</option>}
              </For>
            </select>
          </SettingsRow>
          <SettingsRow stackOnNarrow label={t('common.timezone')}>
            {/* Native menu: the zone list is hundreds of rows. */}
            <select
              aria-label={t('common.timezone')}
              class="settings-input min-w-0 w-full @[460px]:w-72"
              value={props.quietHours.timeZone || deviceTimeZone()}
              onChange={(event) =>
                props.onChange({ timeZone: event.currentTarget.value })
              }
            >
              <For each={zones()}>
                {(zone) => <option value={zone.id}>{zone.name}</option>}
              </For>
            </select>
          </SettingsRow>
        </Show>
      </SettingsCard>
    </SettingsSection>
  );
}
