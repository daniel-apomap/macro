import { afterEach, expect, it, vi } from 'vitest';
import { storageServiceClient } from './client';

afterEach(() => vi.unstubAllGlobals());

it('returns an opaque Soup page cursor unchanged to the server query decoder', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(async () =>
      Response.json({ items: [], next_cursor: null })
    );
  vi.stubGlobal('fetch', transport);
  const cursor = '+/8=';
  const args = { params: { cursor }, body: {} };
  await storageServiceClient.getSoupItems(args);
  await storageServiceClient.getSoupAstItems(args);
  expect(transport).toHaveBeenCalledTimes(2);
  for (const [url] of transport.mock.calls) {
    expect(
      new URL(String(url), 'https://workspace.test').searchParams.get('cursor')
    ).toBe(cursor);
  }
});
