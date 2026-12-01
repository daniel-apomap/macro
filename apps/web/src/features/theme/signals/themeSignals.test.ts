// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('uses the workspace themes on a fresh self-hosted profile', async () => {
  vi.stubEnv('MODE', 'selfhost');
  const { lightModeTheme, darkModeTheme, themes } = await import(
    './themeSignals'
  );
  expect(lightModeTheme()).toBe('workspace-light');
  expect(darkModeTheme()).toBe('workspace-dark');
  expect(themes().find(({ id }) => id === lightModeTheme())?.mode).toBe(
    'light'
  );
  expect(themes().find(({ id }) => id === darkModeTheme())?.mode).toBe('dark');
});

it('leaves the hosted defaults and picker unchanged', async () => {
  vi.stubEnv('MODE', 'production');
  const { lightModeTheme, darkModeTheme, themes } = await import(
    './themeSignals'
  );
  expect(lightModeTheme()).toBe('Macro Light');
  expect(darkModeTheme()).toBe('Macro Dark');
  expect(themes().map(({ id }) => id)).not.toContain('workspace-light');
  expect(themes().map(({ id }) => id)).not.toContain('workspace-dark');
});
