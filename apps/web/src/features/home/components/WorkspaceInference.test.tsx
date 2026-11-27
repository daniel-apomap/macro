import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query';
import { err, ok } from 'neverthrow';
import type { ComponentProps } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceInference } from './WorkspaceInference';

const fixture = vi.hoisted(() => ({
  account: { userId: 'fixture-user', session: 1 },
  dssFetch: vi.fn(),
}));
vi.mock('@queries/auth/use-query-account', () => ({
  useQueryAccount: () => () => fixture.account,
}));
vi.mock('@queries/auth/account-scope', () => ({
  assertQueryAccount: vi.fn(),
}));
vi.mock('@service-storage/client', () => ({ dssFetch: fixture.dssFetch }));

const client = new QueryClient();

beforeEach(() => {
  fixture.dssFetch
    .mockReset()
    .mockResolvedValue(ok({ content: 'Fixture answer' }));
});

afterEach(() => {
  cleanup();
  client.clear();
});

function typeQuestion(props: ComponentProps<typeof WorkspaceInference>) {
  render(() => (
    <QueryClientProvider client={client}>
      <WorkspaceInference {...props} />
    </QueryClientProvider>
  ));
  fireEvent.click(screen.getByText('Ask a model'));
  const question = screen.getByRole('textbox', { name: 'Question' });
  fireEvent.input(question, { target: { value: 'Synthetic question' } });
  const form = question.closest('form');
  if (!form) throw new Error('Question must be in the inference form');
  return form;
}

it('uses the local model for default submit and sends externally only on the disclosed action', async () => {
  const form = typeQuestion({
    local: true,
    externalHost: 'provider.example.test',
  });
  fireEvent.submit(form);
  await screen.findByText('Answer from the local model');
  expect(fixture.dssFetch).toHaveBeenCalledTimes(1);
  expect(fixture.dssFetch).toHaveBeenNthCalledWith(
    1,
    '/workspace/inference',
    expect.objectContaining({ body: '{"prompt":"Synthetic question"}' })
  );

  const external = screen.getByRole('button', { name: 'Send externally' });
  const disclosure = document.getElementById(
    external.getAttribute('aria-describedby') ?? ''
  );
  expect(disclosure?.textContent).toContain('provider.example.test');
  fireEvent.click(external);
  await screen.findByText('Answer from provider.example.test');
  expect(fixture.dssFetch).toHaveBeenCalledTimes(2);
  expect(fixture.dssFetch).toHaveBeenNthCalledWith(
    2,
    '/workspace/inference',
    expect.objectContaining({
      body: '{"prompt":"Synthetic question","destination":{"kind":"external","host":"provider.example.test"}}',
    })
  );
});

it('does not send on the default action in an external-only workspace', () => {
  const form = typeQuestion({
    local: false,
    externalHost: 'provider.example.test',
  });
  fireEvent.submit(form);
  expect(fixture.dssFetch).not.toHaveBeenCalled();
});

it('names the failed external destination without trying the local model', async () => {
  fixture.dssFetch.mockResolvedValue(
    err([{ code: 'SERVER_ERROR', message: 'Unavailable' }])
  );
  typeQuestion({ local: true, externalHost: 'provider.example.test' });
  fireEvent.click(screen.getByRole('button', { name: 'Send externally' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'provider.example.test'
  );
  expect(fixture.dssFetch).toHaveBeenCalledTimes(1);
});
