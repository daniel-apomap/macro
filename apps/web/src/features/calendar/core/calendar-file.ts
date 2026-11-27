import { parseLocalDate } from '@core/util/local-date';
import { tzOffset } from '@date-fns/tz';
import { addDays, format } from 'date-fns';
import { err, ok, type Result } from 'neverthrow';

export const MAX_CALENDAR_FILE_BYTES = 1024 * 1024;
export const MAX_CALENDAR_FILE_EVENTS = 1000;
const MAX_LINES = 40_000;
const MAX_LINE_LENGTH = 32_768;
const MAX_COMPONENT_DEPTH = 8;
const DAY_MS = 86_400_000;
const WALL_CLOCK_FORMAT = "yyyy-MM-dd'T'HH:mm:ss";
const CALENDAR_PROPERTIES = new Set(['VERSION', 'METHOD', 'CALSCALE']);
const UNSUPPORTED_EVENT_PROPERTIES = [
  'RRULE',
  'EXRULE',
  'RDATE',
  'EXDATE',
  'RECURRENCE-ID',
  'DURATION',
];
const EVENT_PROPERTIES = new Set([
  'UID',
  'SUMMARY',
  'DTSTART',
  'DTEND',
  'STATUS',
  ...UNSUPPORTED_EVENT_PROPERTIES,
]);

export interface CalendarFileEvent {
  title: string;
  /** Local date, floating wall time, or UTC instant in ISO format. */
  start: string;
  end: string;
  allDay: boolean;
}

export interface CalendarFile {
  events: CalendarFileEvent[];
  skipped: number;
}

export type CalendarFileError = {
  kind:
    | 'too_large'
    | 'invalid_calendar'
    | 'unsupported_calendar'
    | 'read_failed';
};

type ContentLine = { name: string; parameters: string; value: string };
type EventFields = { fields: Map<string, ContentLine>; duplicate: boolean };
type FileTime = { kind: 'date' | 'floating' | 'instant'; value: string };

/** A colon in a quoted parameter (e.g. SUMMARY's ALTREP) is not the delimiter. */
function contentLine(line: string): ContentLine | undefined {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (line[i] !== ':' || quoted) continue;

    const header = line.slice(0, i);
    const parameterStart = header.indexOf(';');
    const name = parameterStart < 0 ? header : header.slice(0, parameterStart);
    if (!/^[a-z0-9-]+$/i.test(name)) return undefined;
    return {
      name: name.toUpperCase(),
      parameters: parameterStart < 0 ? '' : header.slice(parameterStart),
      value: line.slice(i + 1),
    };
  }
}

function decodeText(value: string) {
  return value.replace(/\\([\\;,nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  );
}

function zonedInstant(wallTime: number, timeZone: string): string | undefined {
  // Check the browser's IANA data before calling tzOffset, which also accepts
  // numeric offsets. Embedded VTIMEZONE rules are not evaluated.
  if (!/^[a-z_]+(?:\/[a-z0-9_+-]+)*$/i.test(timeZone)) return undefined;
  let zone: string;
  try {
    zone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions()
      .timeZone;
  } catch {
    return undefined;
  }

  // Test offsets on both sides of a possible transition. Pick the first instant
  // in an overlap (RFC 5545), but never shift an event out of a DST gap.
  const offsets = [
    tzOffset(zone, new Date(wallTime - DAY_MS)),
    tzOffset(zone, new Date(wallTime + DAY_MS)),
  ];
  const instants = offsets
    .map((offset) => new Date(wallTime - offset * 60_000))
    .filter((date) => +date + tzOffset(zone, date) * 60_000 === wallTime);
  const first = Math.min(...instants.map(Number));
  if (!Number.isFinite(first)) return undefined;
  const iso = new Date(first).toISOString();
  if (iso.length === 24) return iso;
}

function eventTime(line: ContentLine): FileTime | undefined {
  let valueType: string | undefined;
  let timeZone: string | undefined;
  const parameters = line.parameters ? line.parameters.slice(1).split(';') : [];
  for (const parameter of parameters) {
    const parts = /^([a-z0-9-]+)=(?:"([^"]+)"|([^";:]+))$/i.exec(parameter);
    if (!parts) return undefined;
    const name = parts[1].toUpperCase();
    const value = parts[2] ?? parts[3];
    if (name === 'VALUE') {
      if (valueType !== undefined) return undefined;
      valueType = value.toUpperCase();
    } else if (name === 'TZID') {
      if (timeZone !== undefined) return undefined;
      timeZone = value;
    }
  }

  const parts = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i.exec(
    line.value
  );
  if (!parts) return undefined;
  const [, year, month, day, hour, minute, second, utc] = parts;
  const date = `${year}-${month}-${day}`;
  if (hour === undefined) {
    if (valueType !== 'DATE' || timeZone || !parseLocalDate(date))
      return undefined;
    return { kind: 'date', value: date };
  }
  if (valueType && valueType !== 'DATE-TIME') return undefined;

  const wall = `${date}T${hour}:${minute}:${second}`;
  const instant = new Date(`${wall}Z`);
  if (
    !Number.isFinite(+instant) ||
    instant.toISOString().slice(0, 19) !== wall
  ) {
    return undefined;
  }
  if (utc) {
    if (timeZone) return undefined;
    return { kind: 'instant', value: instant.toISOString() };
  }
  if (timeZone) {
    const value = zonedInstant(+instant, timeZone);
    if (value) return { kind: 'instant', value };
    return undefined;
  }

  const local = new Date(wall);
  if (format(local, WALL_CLOCK_FORMAT) === wall) {
    return { kind: 'floating', value: wall };
  }
}

function snapshotEvent({
  fields,
  duplicate,
}: EventFields): CalendarFileEvent | undefined {
  if (
    duplicate ||
    fields.get('STATUS')?.value.toUpperCase() === 'CANCELLED' ||
    UNSUPPORTED_EVENT_PROPERTIES.some((name) => fields.has(name))
  ) {
    return undefined;
  }
  const startLine = fields.get('DTSTART');
  const start = startLine && eventTime(startLine);
  if (!start) return undefined;

  const allDay = start.kind === 'date';
  const endLine = fields.get('DTEND');
  let end = start.value;
  if (endLine) {
    const parsed = eventTime(endLine);
    if (!parsed || parsed.kind !== start.kind || parsed.value <= start.value) {
      return undefined;
    }
    end = parsed.value;
  } else if (allDay) {
    const date = parseLocalDate(start.value);
    if (!date) return undefined;
    end = format(addDays(date, 1), 'yyyy-MM-dd');
    if (end.length !== 10) return undefined;
  }
  const title = decodeText(fields.get('SUMMARY')?.value ?? '')
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')
    .trim();
  return { title, start: start.value, end, allDay };
}

function unfoldCalendarFile(
  bytes: Uint8Array
): Result<string, CalendarFileError> {
  if (bytes.byteLength > MAX_CALENDAR_FILE_BYTES)
    return err({ kind: 'too_large' });

  // Unfold bytes before UTF-8 decoding. A producer can fold mid-code-point.
  const unfolded = new Uint8Array(bytes.byteLength);
  let length = 0;
  let lines = 1;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 10) {
      if (++lines > MAX_LINES) return err({ kind: 'too_large' });
      if (bytes[i + 1] === 32 || bytes[i + 1] === 9) {
        if (bytes[i - 1] === 13) length--;
        i++;
        continue;
      }
    }
    unfolded[length++] = bytes[i];
  }
  try {
    return ok(
      new TextDecoder('utf-8', { fatal: true }).decode(
        unfolded.subarray(0, length)
      )
    );
  } catch {
    return err({ kind: 'invalid_calendar' });
  }
}

/**
 * Project one RFC 5545 calendar onto standalone events. Never retain provider
 * UIDs or active content in the view model, expand a series, or guess a date.
 */
export function parseCalendarFile(
  bytes: Uint8Array
): Result<CalendarFile, CalendarFileError> {
  const text = unfoldCalendarFile(bytes);
  if (text.isErr()) return err(text.error);

  const stack: string[] = [];
  const calendar = new Map<string, string>();
  const events: EventFields[] = [];
  let sawCalendar = false;
  let skipped = 0;

  for (const line of text.value.split(/\r?\n/)) {
    if (!line) continue;
    if (line.length > MAX_LINE_LENGTH) return err({ kind: 'too_large' });
    if (line.includes('\r') || line.includes('\0'))
      return err({ kind: 'invalid_calendar' });
    const property = contentLine(line);
    if (!property) return err({ kind: 'invalid_calendar' });

    const { name, parameters, value } = property;
    if (name === 'BEGIN' || name === 'END') {
      const component = value.toUpperCase();
      if (parameters || !/^[A-Z0-9-]+$/.test(component))
        return err({ kind: 'invalid_calendar' });
      if (name === 'END') {
        if (stack.pop() !== component) return err({ kind: 'invalid_calendar' });
        continue;
      }
      if (stack.length === 0) {
        if (sawCalendar || component !== 'VCALENDAR')
          return err({ kind: 'invalid_calendar' });
        sawCalendar = true;
      } else if (
        component === 'VCALENDAR' ||
        (stack.length > 1 && component === 'VEVENT')
      ) {
        return err({ kind: 'invalid_calendar' });
      } else if (stack.length === 1) {
        if (component === 'VEVENT') {
          if (events.length === MAX_CALENDAR_FILE_EVENTS)
            return err({ kind: 'too_large' });
          events.push({ fields: new Map(), duplicate: false });
        } else if (component !== 'VTIMEZONE') {
          skipped++;
        }
      }
      if (stack.length === MAX_COMPONENT_DEPTH)
        return err({ kind: 'too_large' });
      stack.push(component);
      continue;
    }

    if (stack.length === 0) return err({ kind: 'invalid_calendar' });
    if (stack.length === 1 && CALENDAR_PROPERTIES.has(name)) {
      if (calendar.has(name)) return err({ kind: 'invalid_calendar' });
      calendar.set(name, value.toUpperCase());
    }
    if (
      stack.length === 2 &&
      stack[1] === 'VEVENT' &&
      EVENT_PROPERTIES.has(name)
    ) {
      const event = events[events.length - 1];
      if (event.fields.has(name)) event.duplicate = true;
      else event.fields.set(name, property);
    }
  }

  if (!sawCalendar || stack.length !== 0)
    return err({ kind: 'invalid_calendar' });
  if (
    calendar.get('VERSION') !== '2.0' ||
    (calendar.get('METHOD') ?? 'PUBLISH') !== 'PUBLISH' ||
    (calendar.get('CALSCALE') ?? 'GREGORIAN') !== 'GREGORIAN'
  ) {
    return err({ kind: 'unsupported_calendar' });
  }

  // An override can precede its series master. Skip all rows for an ambiguous
  // UID instead of resurrecting a cancelled occurrence or collapsing revisions.
  const uids = events.map(({ fields }) =>
    decodeText(fields.get('UID')?.value ?? '').trim()
  );
  const counts = new Map<string, number>();
  for (const uid of uids) counts.set(uid, (counts.get(uid) ?? 0) + 1);

  const snapshot: CalendarFileEvent[] = [];
  for (const [index, event] of events.entries()) {
    const uid = uids[index];
    const normalized =
      uid && counts.get(uid) === 1 ? snapshotEvent(event) : undefined;
    if (normalized) snapshot.push(normalized);
    else skipped++;
  }
  return ok({ events: snapshot, skipped });
}

function encodeText(value: string) {
  return value.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
}

function compactDateTime(iso: string) {
  return iso.replace(/[-:]|\.\d{3}/g, '');
}

/** Fold at 75 UTF-8 octets without splitting a code point (RFC 5545 §3.1). */
function foldLine(line: string) {
  let result = '';
  let width = 0;
  for (const char of line) {
    const code = char.codePointAt(0) ?? 0;
    let bytes = 1;
    if (code > 0xffff) bytes = 4;
    else if (code > 0x7ff) bytes = 3;
    else if (code > 0x7f) bytes = 2;

    if (width + bytes > 75) {
      result += '\r\n ';
      width = 1;
    }
    width += bytes;
    result += char;
  }
  return result;
}

/** Export only dates and titles with new, opaque IDs. Never echo source lines. */
export function renderCalendarFile(
  events: readonly CalendarFileEvent[],
  snapshotId: string,
  importedAt: Date
) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Macro//Calendar File//EN',
  ];
  const stamp = compactDateTime(importedAt.toISOString());
  for (const [index, event] of events.entries()) {
    const dateParameter = event.allDay ? ';VALUE=DATE' : '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:${encodeText(snapshotId)}-${index}`,
      `DTSTAMP:${stamp}`,
      `DTSTART${dateParameter}:${compactDateTime(event.start)}`,
    );
    if (event.end !== event.start) {
      lines.push(`DTEND${dateParameter}:${compactDateTime(event.end)}`);
    }
    if (event.title) lines.push(`SUMMARY:${encodeText(event.title)}`);
    lines.push('CLASS:PRIVATE', 'END:VEVENT');
  }
  return `${lines.map(foldLine).join('\r\n')}\r\nEND:VCALENDAR\r\n`;
}
