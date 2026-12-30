import type { FlagKey } from '@app/lib/feature-flags/declared';
import {
  createSelfhostFlagSource,
  selfhostBuildValue,
  setSelfhostWorkspaceValues,
} from '@app/lib/feature-flags/selfhost-source';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_FEATURES } from './catalog';
import { applyWorkspaceFeatures } from './startup';

const fetchMock = vi.fn<typeof fetch>();
const flags = createSelfhostFlagSource();
const read = (key: FlagKey) => flags.read(key);

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

function expectBuildValues() {
  for (const feature of WORKSPACE_FEATURES) {
    expect(read(feature.key)).toBe(
      feature.profile ? false : feature.buildDefault
    );
  }
}

beforeEach(() => vi.stubGlobal('fetch', fetchMock));

afterEach(() => {
  setSelfhostWorkspaceValues(new Map());
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('applyWorkspaceFeatures', () => {
  it('loads settings after sign-in and does not carry them to the next session', async () => {
    answer(401, {});
    await applyWorkspaceFeatures();
    const initial = read('enable-recent-view');
    answer(200, { flags: { 'enable-recent-view': !initial } });
    await applyWorkspaceFeatures();
    expect(read('enable-recent-view')).toBe(!initial);

    answer(200, { flags: {} });
    await applyWorkspaceFeatures();
    expect(read('enable-recent-view')).toBe(initial);
  });

  it('only enables optional flags named by an installed profile', async () => {
    answer(200, { flags: { 'enable-task-templates': true } });
    await applyWorkspaceFeatures();
    expect(read('enable-task-templates')).toBe(false);

    answer(200, {
      flags: { 'enable-task-templates': true },
      available: ['enable-task-templates'],
    });
    await applyWorkspaceFeatures();
    expect(read('enable-task-templates')).toBe(true);
  });

  it('applies the workspace values to catalog flags only', async () => {
    vi.stubEnv('VITE_ENABLE_GANTT', 'true');
    answer(200, {
      flags: {
        'enable-gantt': false,
        'enable-recent-view': true,
        'enable-email-focus': true,
      },
    });

    await applyWorkspaceFeatures();

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /\/auth\/workspace\/features$/
    );
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('include');
    expect(read('enable-gantt')).toBe(false);
    expect(read('enable-recent-view')).toBe(true);
    expect(read('enable-history-component')).toBe(
      WORKSPACE_FEATURES.find(
        (entry) => entry.key === 'enable-history-component'
      )?.buildDefault
    );
    expect(read('enable-email-focus')).toBe(
      selfhostBuildValue('enable-email-focus')
    );
  });

  it.each([
    ['signed out', 401, { message: 'No workspace session' }],
    ['unavailable', 503, { message: 'Workspace settings unavailable' }],
    ['malformed', 200, { flags: { 'enable-gantt': 'off' } }],
  ])(
    'keeps the build values when the answer is %s',
    async (_, status, body) => {
      answer(status, body);
      await applyWorkspaceFeatures();
      expectBuildValues();
    }
  );

  it.each([
    ['offline', new TypeError('Failed to fetch')],
    ['too slow', new DOMException('Signal timed out', 'TimeoutError')],
  ])('keeps the build values when the request is %s', async (_, error) => {
    fetchMock.mockRejectedValue(error);
    await expect(applyWorkspaceFeatures()).resolves.toBeUndefined();
    expectBuildValues();
  });
});
