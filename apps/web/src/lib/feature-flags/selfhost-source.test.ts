import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSelfhostFlagSource,
  setSelfhostWorkspaceValues,
} from './selfhost-source';
import { configuredFlagSourceKind } from './source';

afterEach(() => {
  setSelfhostWorkspaceValues(new Map());
  vi.unstubAllEnvs();
});

describe('self-hosted feature flags', () => {
  it('reads the installation choices, and a flag without one is off', () => {
    vi.stubEnv('VITE_ENABLE_GANTT', 'true');
    vi.stubEnv('VITE_ENABLE_RECENT_VIEW', 'false');
    const flags = createSelfhostFlagSource();
    expect(flags.read('enable-gantt')).toBe(true);
    expect(flags.read('enable-recent-view')).toBe(false);
    expect(flags.read('enable-agent-permissions')).toBe(false);
    expect(flags.loaded()).toBe(true);
  });

  it('lets the workspace switch a flag either way', () => {
    vi.stubEnv('VITE_ENABLE_GANTT', 'true');
    const flags = createSelfhostFlagSource();
    setSelfhostWorkspaceValues(
      new Map([
        ['enable-gantt', false],
        ['enable-recent-view', true],
      ] as const)
    );
    expect(flags.read('enable-gantt')).toBe(false);
    expect(flags.read('enable-recent-view')).toBe(true);
  });

  it('is the source of a self-hosted build whatever else is configured', () => {
    vi.stubEnv('MODE', 'selfhost');
    vi.stubEnv('VITE_FEATURE_FLAGS_SOURCE', 'flagpig');
    expect(configuredFlagSourceKind()).toBe('selfhost');
  });
});
