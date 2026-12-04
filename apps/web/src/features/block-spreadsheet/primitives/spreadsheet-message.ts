import { createSignal } from 'solid-js';

/** App messages are evaluated when displayed; workbook and engine text is verbatim. */
export type SpreadsheetMessage = string | (() => string);

export function createSpreadsheetMessage() {
  const [message, setMessage] = createSignal<SpreadsheetMessage>('');
  return [
    () => {
      const current = message();
      return typeof current === 'function' ? current() : current;
    },
    (next: SpreadsheetMessage) => setMessage(() => next),
  ] as const;
}
