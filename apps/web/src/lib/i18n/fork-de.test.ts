import { describe, expect, it } from 'vitest';
import { completeGermanCatalog, germanSupplement } from './fork-de';
import { upstreamGerman } from './locales/de';

describe('German catalog supplement', () => {
  it('fills only missing messages, without mixing the plural forms of two translations', () => {
    const upstream = {
      common: { cancel: 'Abbrechen' },
      entityActions: {
        toastCopiedCount: { other: '{{count}} kopiert' },
      },
    };
    const supplement = {
      nav: { home: 'Startseite' },
      common: { cancel: 'Verwerfen', close: 'Schließen' },
      entityActions: {
        toastCopiedCount: {
          one: '{{count}} Element kopiert',
          other: '{{count}} Elemente kopiert',
        },
      },
    };
    expect(completeGermanCatalog(upstream, supplement)).toEqual({
      ...upstream,
      common: { cancel: 'Abbrechen', close: 'Schließen' },
      nav: supplement.nav,
    });
  });

  it('registers each fork fragment and leaves keys supplied by upstream to upstream', () => {
    const fragments = import.meta.glob('./fork-de/*.ts', { eager: true });
    const files = Object.keys(fragments)
      .filter((name) => !name.endsWith('/index.ts'))
      .map((name) => name.slice('./fork-de/'.length, -'.ts'.length))
      .sort();
    expect(Object.keys(germanSupplement).sort()).toEqual(files);

    const base = new Map(Object.entries(upstreamGerman));
    const redundant: string[] = [];
    for (const [name, messages] of Object.entries(germanSupplement)) {
      const original = base.get(name);
      if (!original) continue;
      for (const key of Object.keys(messages)) {
        if (Object.hasOwn(original, key)) redundant.push(`${name}.${key}`);
      }
    }
    expect(redundant).toEqual([]);
  });
});
