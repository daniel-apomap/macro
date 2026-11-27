import { AgendaDayHeader } from '@app/features/calendar/components/agenda/AgendaDayHeader';
import { AgendaEventRow } from '@app/features/calendar/components/agenda/AgendaEventRow';
import {
  type CalendarFileError,
  type CalendarFileEvent,
  MAX_CALENDAR_FILE_BYTES,
  MAX_CALENDAR_FILE_EVENTS,
} from '@app/features/calendar/core/calendar-file';
import type { CalendarTimeFormat } from '@app/features/calendar/types';
import { isSameLocalDate } from '@app/features/calendar/utils/calendar-date';
import {
  formatEventSchedule,
  parseCalendarDate,
} from '@app/features/calendar/utils/event-schedule';
import { useCalendarPreferences } from '@app/features/calendar/utils/preferences';
import { type TranslationKey, t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { Button } from '@ui';
import { For, Show } from 'solid-js';
import { createCalendarFilePreview } from '../primitives/create-calendar-file-preview';

const ERRORS: Record<CalendarFileError['kind'], TranslationKey> = {
  too_large: 'calendar.fileTooLarge',
  invalid_calendar: 'calendar.fileInvalid',
  unsupported_calendar: 'calendar.fileUnsupported',
  read_failed: 'calendar.fileReadFailed',
};

function fileScheduleLabel(
  event: CalendarFileEvent,
  timeFormat: CalendarTimeFormat
) {
  if (event.allDay) return;
  const start = parseCalendarDate(event.start);
  const end = parseCalendarDate(event.end);
  // The preview groups a file event only under its start day.
  if (!isSameLocalDate(start, end))
    return formatEventSchedule(event, timeFormat);
}

export function CalendarFileAgenda() {
  const preview = createCalendarFilePreview();
  const [preferences] = useCalendarPreferences();
  const snapshot = () => preview.state().snapshot;
  let picker: HTMLInputElement | undefined;

  return (
    <section class="rr-block ph-no-capture mx-auto flex min-w-0 max-w-2xl flex-col gap-5 py-6">
      <header class="flex flex-col gap-3 px-5">
        <h1 class="text-xl font-semibold text-ink">
          {t('calendar.fileTitle')}
        </h1>
        <p class="text-sm text-ink">{t('calendar.fileIntro')}</p>
        <p class="text-sm text-ink-muted">
          {t('calendar.fileLimits', {
            size: MAX_CALENDAR_FILE_BYTES / (1024 * 1024),
            max: MAX_CALENDAR_FILE_EVENTS,
          })}
        </p>
        <div class="flex flex-wrap gap-2">
          <input
            ref={picker}
            hidden
            type="file"
            accept=".ics,.ical,text/calendar"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) fireAndForget(preview.open(file), 'calendar-file-open');
            }}
          />
          <Button
            variant="secondary"
            disabled={preview.state().reading}
            onClick={() => picker?.click()}
          >
            {t('calendar.fileChoose')}
          </Button>
          <Show when={snapshot()?.events.length}>
            <Button
              variant="secondary"
              disabled={preview.state().reading}
              onClick={() =>
                fireAndForget(preview.download(), 'calendar-file-download')
              }
            >
              {t('calendar.fileDownload')}
            </Button>
          </Show>
          <Show when={snapshot() || preview.state().reading}>
            <Button variant="ghost" onClick={preview.clear}>
              {t('calendar.fileClear')}
            </Button>
          </Show>
        </div>
        <Show when={preview.state().error}>
          {(kind) => (
            <div role="alert" class="text-sm text-failure">
              <p>{t(ERRORS[kind()])}</p>
              <Show when={snapshot()}>
                <p>{t('calendar.filePreviousPreview')}</p>
              </Show>
            </div>
          )}
        </Show>
        <div
          aria-live="polite"
          class="flex flex-col gap-1 text-sm text-ink-muted"
        >
          <Show when={preview.state().reading}>
            <p>{t('calendar.fileReading')}</p>
          </Show>
          <Show when={snapshot()}>
            {(file) => (
              <>
                <p>
                  {t('calendar.fileEventCount', {
                    count: file().events.length,
                  })}
                </p>
                <Show when={file().skipped}>
                  <p>{t('calendar.fileSkipped', { count: file().skipped })}</p>
                </Show>
                <Show when={file().events.length}>
                  <p>{t('calendar.fileDownloadPrivacy')}</p>
                </Show>
              </>
            )}
          </Show>
        </div>
      </header>
      <For each={preview.days()}>
        {(day) => (
          <section>
            <AgendaDayHeader date={day.date} showYear />
            <For each={day.events}>
              {(event) => (
                <AgendaEventRow
                  event={event}
                  timeFormat={preferences.timeFormat}
                  scheduleLabel={fileScheduleLabel(
                    event,
                    preferences.timeFormat
                  )}
                />
              )}
            </For>
          </section>
        )}
      </For>
    </section>
  );
}
