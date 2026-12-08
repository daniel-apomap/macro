import { describe, expect, it } from 'vitest';
import {
  changesContent,
  collapseFromCurrent,
  collapseUntilFits,
} from './create-label-collapse';

describe('collapseUntilFits', () => {
  const fitAt = (needed: number) => {
    let current = 0;
    const applied: number[] = [];
    const count = collapseUntilFits(
      3,
      (next) => {
        current = next;
        applied.push(next);
      },
      () => current >= needed
    );
    return { count, applied, current };
  };

  it('keeps every label when the row already fits', () => {
    expect(fitAt(0)).toEqual({ count: 0, applied: [0], current: 0 });
  });

  it('collapses one label at a time until the row fits', () => {
    expect(fitAt(2)).toEqual({ count: 2, applied: [0, 1, 2], current: 2 });
  });

  it('collapses every label when even that does not fit', () => {
    expect(fitAt(9)).toEqual({ count: 3, applied: [0, 1, 2, 3], current: 3 });
  });
});

describe('collapseFromCurrent', () => {
  const resize = (start: number, needed: number, total = 5) => {
    let current = start;
    let measurements = 0;
    const count = collapseFromCurrent(
      total,
      start,
      (next) => {
        current = next;
      },
      () => {
        measurements++;
        return current >= needed;
      }
    );
    return { count, current, measurements };
  };

  it('finds the same count as collapsing from none, from any start', () => {
    for (let start = 0; start <= 5; start++)
      for (let needed = 0; needed <= 7; needed++) {
        const { count, current } = resize(start, needed);
        expect({ start, needed, count, current }).toEqual({
          start,
          needed,
          count: Math.min(needed, 5),
          current: Math.min(needed, 5),
        });
      }
  });

  it('measures twice when a resize keeps the count', () => {
    expect(resize(2, 2).measurements).toBe(2);
  });

  it('measures a step more than the labels it collapses or restores', () => {
    expect(resize(2, 3).measurements).toBe(2);
    expect(resize(3, 2).measurements).toBe(3);
  });
});

describe('changesContent', () => {
  const changes = (change: (row: HTMLElement) => void) => {
    const row = document.createElement('div');
    row.append(document.createElement('button'), document.createTextNode(''));
    const observer = new MutationObserver(() => {});
    observer.observe(row, { childList: true, subtree: true });
    change(row);
    const records = observer.takeRecords();
    observer.disconnect();
    return records.some(changesContent);
  };

  it('ignores the empty text node a portal leaves as it opens and closes', () => {
    expect(changes((row) => row.append(document.createTextNode('')))).toBe(
      false
    );
    expect(changes((row) => row.lastChild?.remove())).toBe(false);
    expect(changes((row) => row.append(document.createComment('')))).toBe(
      false
    );
  });

  it('reports controls and text that come and go', () => {
    expect(changes((row) => row.append(document.createElement('span')))).toBe(
      true
    );
    expect(changes((row) => row.firstChild?.remove())).toBe(true);
    expect(changes((row) => row.append(document.createTextNode('New')))).toBe(
      true
    );
  });
});
