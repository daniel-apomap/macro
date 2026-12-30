import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { agentOperations, openApiDocument } from '../openapi.ts';
import { routes } from '../routes.ts';

test('the SDK describes exactly the routes agents may call', () => {
  const listed = (entries: { method: string; path: string }[]) =>
    entries.map(({ method, path }) => `${method} ${path}`).sort();
  assert.deepEqual(
    listed(agentOperations),
    listed(routes.filter(({ by }) => by === 'person, script or agent'))
  );
});

test('the description the SDK is generated from is up to date', () => {
  const file = new URL(
    '../../../apps/web/src/lib/service-clients/service-sales/openapi.json',
    import.meta.url
  );
  assert.deepEqual(
    JSON.parse(readFileSync(file, 'utf8')),
    JSON.parse(JSON.stringify(openApiDocument())),
    'Run `npm run openapi` and regenerate the SDK'
  );
});
