/**
 * @vitest-environment jsdom
 */

import { queryClient } from '@queries/client';
import {
  getWorkspaceAiModels,
  putWorkspaceAiModels,
} from '@service-auth/workspace-ai-models';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { QueryClientProvider } from '@tanstack/solid-query';
import { ok } from 'neverthrow';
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
