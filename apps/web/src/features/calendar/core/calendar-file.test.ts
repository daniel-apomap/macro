import { describe, expect, it } from 'vitest';
import {
  MAX_CALENDAR_FILE_BYTES,
  MAX_CALENDAR_FILE_EVENTS,
  parseCalendarFile,
  renderCalendarFile,
} from './calendar-file';

function calendar(body: string, properties = '') {
  return new TextEncoder().encode(
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Example//Calendar//EN\r\n${properties}${body}\r\nEND:VCALENDAR\r\n`
  );
}

describe('calendar file snapshots', () => {
  it('reads folded text, quoted parameters, exclusive dates, and timed points', () => {
    const bytes = calendar(
      [
        'BEGIN:VEVENT',
        'UID:local-holiday',
        'DTSTART;VALUE=DATE:20261127',
        'DTEND;VALUE=DATE:20261129',
        'SUMMARY;ALTREP="https://example.invalid/":Lunch\\, dessert\\;',
        '\t bring a fork',
        'END:VEVENT',
        'begin:vevent',
        'uid:another-event',
        'dtstart:20261130T113045Z',
        'summary:A point on the calendar',
        'end:vevent',
        'BEGIN:VEVENT',
        'UID:single-day',
        'DTSTART;VALUE=DATE:20261231',
        'END:VEVENT',
      ].join('\r\n'),
      'METHOD:PUBLISH\r\n'
    );

    expect(parseCalendarFile(bytes)._unsafeUnwrap()).toEqual({
      skipped: 0,
      events: [
        {
          allDay: true,
          title: 'Lunch, dessert; bring a fork',
          start: '2026-11-27',
          end: '2026-11-29',
        },
        {
          allDay: false,
          title: 'A point on the calendar',
          start: '2026-11-30T11:30:45.000Z',
          end: '2026-11-30T11:30:45.000Z',
        },
        {
          allDay: true,
          title: '',
          start: '2026-12-31',
          end: '2027-01-01',
        },
      ],
    });
  });

  it('unfolds bytes before validating UTF-8', () => {
    const before = new TextEncoder().encode(
      'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261129T120000Z\r\nSUMMARY:'
    );
    const after = new TextEncoder().encode(
      '\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
    );
    const bytes = new Uint8Array([...before, 0xc3, 13, 10, 32, 0xa9, ...after]);

    expect(parseCalendarFile(bytes)._unsafeUnwrap().events[0].title).toBe('é');
    expect(
      parseCalendarFile(
        new Uint8Array([...before, 0xc3, ...after])
      )._unsafeUnwrapErr()
    ).toEqual({
      kind: 'invalid_calendar',
    });
  });

  it('resolves recognized TZIDs, keeps floating times, and skips gaps and unknown zones', () => {
    const bytes = calendar(
      `BEGIN:VEVENT
UID:overlap
DTSTART;TZID="Europe/Berlin":20261025T023000
DTEND;TZID=Europe/Berlin:20261025T030000
END:VEVENT
BEGIN:VEVENT
UID:floating
DTSTART:20261127T123456
DTEND:20261127T140000
END:VEVENT
BEGIN:VEVENT
UID:gap
DTSTART;TZID=America/New_York:20260308T023000
END:VEVENT
BEGIN:VEVENT
UID:unknown
DTSTART;TZID=Custom/GMT+01:20261127T120000
END:VEVENT`
    );

    expect(parseCalendarFile(bytes)._unsafeUnwrap()).toEqual({
      events: [
        {
          allDay: false,
          title: '',
          start: '2026-10-25T00:30:00.000Z',
          end: '2026-10-25T02:00:00.000Z',
        },
        {
          allDay: false,
          title: '',
          start: '2026-11-27T12:34:56',
          end: '2026-11-27T14:00:00',
        },
      ],
      skipped: 2,
    });
  });

  it('skips series and ambiguous UIDs regardless of component order', () => {
    const bytes = calendar(
      `BEGIN:VEVENT
UID:series
RECURRENCE-ID:20261127T120000Z
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:series
DTSTART:20261127T120000Z
END:VEVENT
BEGIN:VEVENT
UID:rule
DTSTART:20261127T120000Z
RRULE:FREQ=SECONDLY
END:VEVENT
BEGIN:VEVENT
UID:invalid-date
DTSTART:20260230T120000Z
END:VEVENT
BEGIN:VEVENT
UID:invalid-range
DTSTART;VALUE=DATE:20261128
DTEND;VALUE=DATE:20261127
END:VEVENT
BEGIN:VEVENT
UID:duration
DTSTART:20261127T120000Z
DURATION:PT2H
END:VEVENT
BEGIN:VTODO
UID:task
END:VTODO
BEGIN:VEVENT
UID:standalone
SUMMARY:Remaining event
DTSTART:20261128T150000Z
END:VEVENT`
    );

    const file = parseCalendarFile(bytes)._unsafeUnwrap();
    expect(file.skipped).toBe(7);
    expect(file.events.map((event) => event.title)).toEqual([
      'Remaining event',
    ]);
  });

  it('rejects scheduling methods, broken envelopes, and files beyond bounds', () => {
    for (const method of ['REQUEST', 'REPLY', 'CANCEL']) {
      expect(
        parseCalendarFile(
          calendar('', `METHOD:${method}\r\n`)
        )._unsafeUnwrapErr()
      ).toEqual({
        kind: 'unsupported_calendar',
      });
    }
    expect(
      parseCalendarFile(calendar('BEGIN:VEVENT\nEND:VALARM'))._unsafeUnwrapErr()
    ).toEqual({
      kind: 'invalid_calendar',
    });
    expect(
      parseCalendarFile(
        new Uint8Array(MAX_CALENDAR_FILE_BYTES + 1)
      )._unsafeUnwrapErr()
    ).toEqual({
      kind: 'too_large',
    });
    expect(
      parseCalendarFile(
        calendar(
          'BEGIN:VEVENT\nEND:VEVENT\n'.repeat(MAX_CALENDAR_FILE_EVENTS + 1)
        )
      )._unsafeUnwrapErr()
    ).toEqual({ kind: 'too_large' });
    expect(
      parseCalendarFile(
        calendar('DESCRIPTION:' + 'x'.repeat(40_000))
      )._unsafeUnwrapErr()
    ).toEqual({
      kind: 'too_large',
    });
  });

  it('re-exports only the preview, escapes text, and folds UTF-8 by octets', () => {
    const title = `Préparation ${'🗓'.repeat(32)}`;
    const bytes = calendar(
      `BEGIN:VEVENT
UID:source-identifier
SUMMARY:${title}\\, agenda\\nURL:as text
DTSTART:20261127T120000Z
ORGANIZER:mailto:organizer@example.com
ATTENDEE:mailto:attendee@example.com
LOCATION:Private room
DESCRIPTION:<img src="https://example.invalid/pixel">
ATTACH:https://example.invalid/attachment
BEGIN:VALARM
TRIGGER:-PT5M
ACTION:DISPLAY
DESCRIPTION:Alarm
END:VALARM
END:VEVENT`
    );
    const file = parseCalendarFile(bytes)._unsafeUnwrap();
    const output = renderCalendarFile(
      file.events,
      'new-opaque-id',
      new Date('2026-11-27T00:00:00Z')
    );

    expect(output).toContain('UID:new-opaque-id-0\r\nDTSTAMP:20261127T000000Z');
    expect(output).not.toMatch(
      /source-identifier|example\.|METHOD:|ATTENDEE:|ORGANIZER:|VALARM|DESCRIPTION:|ATTACH:|LOCATION:|\r\nURL:/
    );
    expect(output).toContain('\\, agenda URL:as text');
    expect(output).toContain('\r\n ');
    for (const line of output.split('\r\n')) {
      expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(75);
    }
    expect(
      parseCalendarFile(new TextEncoder().encode(output))._unsafeUnwrap()
    ).toEqual(file);
  });
});
