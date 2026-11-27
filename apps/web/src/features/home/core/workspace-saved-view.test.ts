import { describe, expect, it } from 'vitest';
import { workspaceSavedViewConfig } from './workspace-saved-view';

describe('private Home saved filter', () => {
  it('restores both the folder scope and the applied text condition', () => {
    const filter = workspaceSavedViewConfig.parse({
      kind: 'workspace-home',
      version: 1,
      filters: {
        folderId: '00000000-0000-7000-8000-000000000001',
        text: ' invoices ',
      },
    });
    expect(filter.filters).toEqual({
      folderId: '00000000-0000-7000-8000-000000000001',
      text: 'invoices',
    });
  });

  it.each([
    { kind: 'tasks', version: 1, filters: { text: 'invoices' } },
    { kind: 'workspace-home', version: 2, filters: { text: 'invoices' } },
    {
      kind: 'workspace-home',
      version: 1,
      filters: { text: 'invoices', folderId: 'invalid' },
    },
    {
      kind: 'workspace-home',
      version: 1,
      filters: { text: 'invoices', owner: 'me' },
    },
    { kind: 'workspace-home', version: 1, filters: { text: ' ' } },
    { kind: 'workspace-home', version: 1, filters: { text: 'é'.repeat(257) } },
  ])('does not open an unsupported or empty filter: %o', (config) => {
    expect(workspaceSavedViewConfig.safeParse(config).success).toBe(false);
  });
});
