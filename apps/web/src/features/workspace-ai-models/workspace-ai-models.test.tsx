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

// The default model menu reports its value whenever its options are rebuilt;
// storing that unchanged choice used to rebuild them again, so the first
// checkbox click looped until the call stack overflowed.
it('takes a checkbox edit once and saves it', async () => {
  vi.mocked(getWorkspaceAiModels).mockResolvedValue(
    ok({ allowed: [LARGE], default: LARGE })
  );
  vi.mocked(putWorkspaceAiModels).mockResolvedValue(
    ok({ allowed: [LARGE, FLASH], default: LARGE })
  );
  render(() => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceAiModels />
    </QueryClientProvider>
  ));

  const flash = await screen.findByRole<HTMLInputElement>('checkbox', {
    name: /DeepSeek/,
  });
  fireEvent.click(flash);
  expect(flash.checked).toBe(true);

  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);

  await screen.findByText('Saved. Employees see the change within a minute.');
  expect(putWorkspaceAiModels).toHaveBeenCalledTimes(1);
  expect(putWorkspaceAiModels).toHaveBeenCalledWith({
    allowed: [LARGE, FLASH],
    default: LARGE,
  });
});

it('localizes a server refusal and retains the model selection for a retry', async () => {
  setInterfaceLanguage('en');
  vi.mocked(getWorkspaceAiModels).mockResolvedValue(
    ok({ allowed: [LARGE], default: LARGE })
  );
  vi.mocked(putWorkspaceAiModels)
    .mockResolvedValueOnce(
      err([{ code: SERVER_MESSAGE, message: 'Unknown AI model' }])
    )
    .mockResolvedValueOnce(ok({ allowed: [LARGE, FLASH], default: LARGE }));
  render(() => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceAiModels />
    </QueryClientProvider>
  ));

  const flash = await screen.findByRole<HTMLInputElement>('checkbox', {
    name: 'Employees can use DeepSeek V4.1 Flash',
  });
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
  expect(vi.mocked(putWorkspaceAiModels).mock.calls).toEqual([
    [{ allowed: [LARGE, FLASH], default: LARGE }],
    [{ allowed: [LARGE, FLASH], default: LARGE }],
  ]);
});
