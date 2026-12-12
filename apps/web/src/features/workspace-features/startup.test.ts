import {
  enableEmailFocus,
  enableGantt,
  enableHistoryComponent,
  enableRecentView,
  enableTaskTemplates,
  type RemoteFlag,
} from '@core/constant/featureFlags';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_FEATURES } from './catalog';
import { applyWorkspaceFeatures } from './startup';

const flags: RemoteFlag[] = [
  enableGantt,
  enableRecentView,
  enableHistoryComponent,
  enableEmailFocus,
  enableTaskTemplates,
];
let built: (boolean | undefined)[] = [];
const fetchMock = vi.fn<typeof fetch>();

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

beforeEach(() => {
  built = flags.map((flag) => flag.override);
  enableEmailFocus.override = false;
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  flags.forEach((flag, index) => {
    flag.override = built[index];
  });
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('applyWorkspaceFeatures', () => {
  it('loads settings after sign-in and does not carry them to the next session', async () => {
    answer(401, {});
    await applyWorkspaceFeatures();
    const initial = enableRecentView.override;
    answer(200, { flags: { 'enable-recent-view': !initial } });
    await applyWorkspaceFeatures();
    expect(enableRecentView.override).toBe(!initial);

    answer(200, { flags: {} });
    await applyWorkspaceFeatures();
    expect(enableRecentView.override).toBe(initial);
  });

  it('only enables optional flags named by an installed profile', async () => {
    answer(200, {
      flags: { 'enable-task-templates': true },
    });
    await applyWorkspaceFeatures();
    expect(enableTaskTemplates.override).toBe(false);

    answer(200, {
      flags: { 'enable-task-templates': true },
      available: ['enable-task-templates'],
    });
    await applyWorkspaceFeatures();
    expect(enableTaskTemplates.override).toBe(true);
  });

  it('applies the workspace values to catalog flags only', async () => {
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
    expect(enableGantt.override).toBe(false);
    expect(enableRecentView.override).toBe(true);
    expect(enableHistoryComponent.override).toBe(
      WORKSPACE_FEATURES.find((entry) => entry.flag === enableHistoryComponent)
        ?.buildDefault
    );
    expect(enableEmailFocus.override).toBe(false);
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

      for (const feature of WORKSPACE_FEATURES) {
        expect(feature.flag.override).toBe(
          feature.profile ? false : feature.buildDefault
        );
      }
    }
  );

  it.each([
    ['offline', new TypeError('Failed to fetch')],
    ['too slow', new DOMException('Signal timed out', 'TimeoutError')],
  ])('keeps the build values when the request is %s', async (_, error) => {
    fetchMock.mockRejectedValue(error);

    await expect(applyWorkspaceFeatures()).resolves.toBeUndefined();

    for (const feature of WORKSPACE_FEATURES) {
      expect(feature.flag.override).toBe(
        feature.profile ? false : feature.buildDefault
      );
    }
  });
});
