import { describe, expect, it } from 'vitest';
import catalog from '../../../../../services/workspace-auth/feature-flags.json';
import { WORKSPACE_FEATURES } from './catalog';

describe('workspace feature catalog', () => {
  // An upstream merge that renames or retires a flag drops it from the page
  // silently; fail here so the catalog is edited with it.
  it('names a remote flag for every key workspace-auth accepts', () => {
    expect(WORKSPACE_FEATURES.map((feature) => feature.flag.key)).toEqual(
      catalog.map((entry) => entry.key)
    );
  });

  it('lists each key once', () => {
    const keys = catalog.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
