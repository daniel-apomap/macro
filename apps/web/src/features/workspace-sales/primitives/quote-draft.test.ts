import { createRoot } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptySelection,
  type QuoteDetails,
  type QuoteDraft,
} from '../core/quote';
import { createQuoteDraft } from './quote-draft';

const quote = {
  version: 3,
  recipient: {
    company: 'Example Shop',
    contact: '',
    email: '',
    street: '',
    postalCode: '',
    city: '',
    country: 'DE',
  },
  selection: emptySelection,
  note: '',
  discountReason: '',
  validUntil: '2027-01-29',
} as QuoteDetails;

type Change = { version: number; draft: QuoteDraft };

describe('createQuoteDraft', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function edit(save: (change: Change) => Promise<QuoteDetails>) {
    const onError = vi.fn();
    return createRoot((dispose) => ({
      ...createQuoteDraft(quote, { save, onError }),
      onError,
      dispose,
    }));
  }

  it('saves once after typing stops, with the version it knows', async () => {
    const save = vi.fn(async ({ version }: Change) => ({
      ...quote,
      version: version + 1,
    }));
    const editor = edit(save);
    editor.change({ note: 'H' });
    editor.change({ note: 'Hello' });
    expect(editor.state()).toBe('saving');
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      version: 3,
      draft: { note: 'Hello' },
    });
    expect(editor.state()).toBe('saved');

    editor.change({ note: 'Hello again' });
    expect(await editor.flush()).toBe(true);
    expect(save.mock.calls[1]?.[0].version).toBe(4);
    editor.dispose();
  });

  it('keeps an edit made during a save and saves it next', async () => {
    let finish: () => void = () => {};
    const save = vi.fn(
      ({ version }: Change) =>
        new Promise<QuoteDetails>((resolve) => {
          finish = () => resolve({ ...quote, version: version + 1 });
        })
    );
    const editor = edit(save);
    editor.change({ note: 'one' });
    const saved = editor.flush();
    editor.change({ note: 'two' });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0]).toMatchObject({
      version: 4,
      draft: { note: 'two' },
    });
    finish();
    expect(await saved).toBe(true);
    editor.dispose();
  });

  it('keeps the text when a save fails and tries again on request', async () => {
    const save = vi
      .fn<(change: Change) => Promise<QuoteDetails>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...quote, version: 4 });
    const editor = edit(save);
    editor.change({ note: 'kept' });
    expect(await editor.flush()).toBe(false);
    expect(editor.onError).toHaveBeenCalledTimes(1);
    expect(editor.draft.note).toBe('kept');
    expect(await editor.flush()).toBe(true);
    editor.dispose();
  });
});
