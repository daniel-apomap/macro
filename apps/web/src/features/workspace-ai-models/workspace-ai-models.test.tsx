/**
 * @vitest-environment jsdom
 */

import { interfaceLanguageReady, setInterfaceLanguage } from '@app/lib/i18n';
import { queryClient } from '@queries/client';
import {
  getWorkspaceAiModels,
  putWorkspaceAiModels,
  SERVER_MESSAGE,
} from '@service-auth/workspace-ai-models';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { QueryClientProvider } from '@tanstack/solid-query';
import { err, ok } from 'neverthrow';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceAiModels } from './workspace-ai-models';

vi.mock('@service-auth/workspace-ai-models', () => ({
  SERVER_MESSAGE: 'SERVER_MESSAGE',
  getWorkspaceAiModels: vi.fn(),
  putWorkspaceAiModels: vi.fn(),
}));

const LARGE = 'mistral/mistral-large-4-0';
const FLASH = 'mistral/deepseek-v4-1-flash-1017';

afterEach(() => {
  setInterfaceLanguage('en');
  vi.clearAllMocks();
  queryClient.clear();
});

it('localizes a server refusal and retains the model selection for a retry', async () => {
  setInterfaceLanguage('en');
  // Stored efforts are kept through edits and sent with the save.
  vi.mocked(getWorkspaceAiModels).mockResolvedValue(
    ok({
      allowed: [LARGE],
      default: LARGE,
      defaultEfforts: { [LARGE]: 'low' },
      routineEfforts: { [LARGE]: 'medium' },
    })
  );
  vi.mocked(putWorkspaceAiModels)
    .mockResolvedValueOnce(
      err([{ code: SERVER_MESSAGE, message: 'Unknown AI model' }])
    )
    .mockResolvedValueOnce(
      ok({
        allowed: [LARGE, FLASH],
        default: LARGE,
        defaultEfforts: { [LARGE]: 'low' },
        routineEfforts: { [LARGE]: 'medium' },
      })
    );
  render(() => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceAiModels />
    </QueryClientProvider>
  ));

  const flash = await screen.findByRole<HTMLInputElement>('checkbox', {
    name: 'Employees can use DeepSeek V4.1 Flash',
  });
  // The first click used to loop: rebuilding the default menu reported its
  // unchanged value, which rebuilt the menu again.
  fireEvent.click(flash);

  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);
  await screen.findByText('Unknown AI model');

  setInterfaceLanguage('de');
  await interfaceLanguageReady(5000);
  await screen.findByText('Unbekanntes KI-Modell');
  expect(
    screen.getByRole('checkbox', {
      name: 'DeepSeek V4.1 Flash für Beschäftigte freigeben',
    })
  ).toBe(flash);
  expect(flash.checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  await screen.findByText(
    'Gespeichert. Die Änderung gilt innerhalb einer Minute für alle Beschäftigten.'
  );
  const change = {
    allowed: [LARGE, FLASH],
    default: LARGE,
    defaultEfforts: { [LARGE]: 'low' },
    routineEfforts: { [LARGE]: 'medium' },
  };
  expect(vi.mocked(putWorkspaceAiModels).mock.calls).toEqual([
    [change],
    [change],
  ]);
});
