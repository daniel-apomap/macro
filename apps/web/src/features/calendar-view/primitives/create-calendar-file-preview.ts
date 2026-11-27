import {
  type CalendarFile,
  type CalendarFileError,
  type CalendarFileEvent,
  MAX_CALENDAR_FILE_BYTES,
  parseCalendarFile,
  renderCalendarFile,
} from '@app/features/calendar/core/calendar-file';
import { parseCalendarDate } from '@app/features/calendar/utils/event-schedule';
import { formatLocalDate } from '@core/util/local-date';
import { downloadFile } from '@filesystem/download';
import { Telemetry } from '@macro-inc/observability';
import { errAsync, ResultAsync } from 'neverthrow';
import { createMemo, createSignal, onCleanup } from 'solid-js';

type Snapshot = CalendarFile & { id: string; openedAt: Date };
type PreviewState = {
  snapshot?: Snapshot;
  reading?: boolean;
  error?: CalendarFileError['kind'];
};
type PreviewDay = { date: Date; events: CalendarFileEvent[] };

function readFile(file: File): ResultAsync<ArrayBuffer, CalendarFileError> {
  if (file.size > MAX_CALENDAR_FILE_BYTES)
    return errAsync({ kind: 'too_large' });
  return ResultAsync.fromThrowable(
    () => file.arrayBuffer(),
    (): CalendarFileError => ({ kind: 'read_failed' })
  )();
}

/** Owns one pane's snapshot. Only the person who chose the file sees its rows. */
export function createCalendarFilePreview() {
  const [state, setState] = createSignal<PreviewState>({});
  let revision = 0;

  function clear() {
    revision++;
    setState({});
  }

  window.addEventListener('pagehide', clear);
  onCleanup(() => {
    revision++;
    window.removeEventListener('pagehide', clear);
  });

  async function open(file: File) {
    const current = ++revision;
    setState(({ snapshot }) => ({ snapshot, reading: true }));
    const trace = Telemetry.anonymousSpan('calendar.file.open');
    try {
      const bytes = await trace.span('calendar.file.read', async () =>
        readFile(file)
      );
      if (current !== revision) {
        trace.setAttr('calendar.file.outcome', 'discarded');
        return;
      }
      if (bytes.isErr()) {
        trace.error(bytes.error.kind);
        setState(({ snapshot }) => ({ snapshot, error: bytes.error.kind }));
        return;
      }

      const parse = trace.span('calendar.file.parse');
      const result = parse.run(() => {
        try {
          return parseCalendarFile(new Uint8Array(bytes.value));
        } finally {
          parse.end();
        }
      });
      if (result.isErr()) {
        trace.error(result.error.kind);
        setState(({ snapshot }) => ({ snapshot, error: result.error.kind }));
        return;
      }

      setState({
        snapshot: {
          ...result.value,
          id: crypto.randomUUID(),
          openedAt: new Date(),
        },
      });
      trace.setAttr('calendar.file.outcome', 'previewed');
    } catch {
      // Browser failures can contain filenames or paths. Keep failures content-free.
      trace.error('read_failed');
      if (current === revision) {
        setState(({ snapshot }) => ({ snapshot, error: 'read_failed' }));
      }
    } finally {
      trace.end();
    }
  }

  async function download() {
    const { snapshot, reading } = state();
    if (!snapshot?.events.length || reading) return;
    await Telemetry.anonymousSpan('calendar.file.download', async (span) => {
      const file = renderCalendarFile(
        snapshot.events,
        snapshot.id,
        snapshot.openedAt
      );
      const { saved } = await downloadFile(
        new Blob([file], { type: 'text/calendar;charset=utf-8' }),
        'calendar-snapshot.ics'
      );
      span.setAttr('calendar.file.outcome', saved ? 'handed_off' : 'not_saved');
    });
  }

  const events = createMemo(() => state().snapshot?.events);
  const days = createMemo(() => {
    const ordered = (events() ?? [])
      .map((event) => ({ event, date: parseCalendarDate(event.start) }))
      .sort(
        (a, b) =>
          +a.date - +b.date || Number(b.event.allDay) - Number(a.event.allDay)
      );

    const days = new Map<string, PreviewDay>();
    for (const { event, date } of ordered) {
      const key = formatLocalDate(date);
      const day = days.get(key);
      if (day) day.events.push(event);
      else days.set(key, { date, events: [event] });
    }
    return [...days.values()];
  });

  return { state, days, clear, open, download };
}
