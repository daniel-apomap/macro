/**
 * @vitest-environment jsdom
 */

import { interfaceLanguageReady, setInterfaceLanguage } from '@app/lib/i18n';
import { queryClient } from '@queries/client';
import {
  getWorkspaceFeatures,
  putWorkspaceFeatures,
} from '@service-auth/workspace-features';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { QueryClientProvider } from '@tanstack/solid-query';
import { ok } from 'neverthrow';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceFeatures } from './workspace-features';

vi.mock('@service-auth/workspace-features', () => ({
  getWorkspaceFeatures: vi.fn(),
  putWorkspaceFeatures: vi.fn(),
}));

afterEach(() => {
  setInterfaceLanguage('en');
  vi.clearAllMocks();
  queryClient.clear();
});

it('resets the stored feature key from the German UI', async () => {
  const available = ['enable-gantt'];
  vi.mocked(getWorkspaceFeatures).mockResolvedValue(
    ok({ flags: { 'enable-gantt': true }, available })
  );
  vi.mocked(putWorkspaceFeatures).mockResolvedValue(
    ok({ flags: {}, available })
  );
  setInterfaceLanguage('de');
  await interfaceLanguageReady(5000);

  render(() => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceFeatures />
    </QueryClientProvider>
  ));

  fireEvent.click(
    await screen.findByRole('button', {
      name: '„Gantt-Zeitleiste“ auf die Standardeinstellung zurücksetzen',
    })
  );
  await waitFor(() =>
    expect(putWorkspaceFeatures).toHaveBeenCalledWith({ 'enable-gantt': null })
  );
});
