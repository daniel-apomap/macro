// Run on a disposable private installation with two enrolled employees.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { request, required, signIn } from './browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const mail = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
const peer = required('WORKSPACE_E2E_EDITOR_EMAIL');
assert.notEqual(owner, peer);

async function search(page, query) {
  const hits = [];
  const cursors = new Set();
  let cursor;
  do {
    const params = new URLSearchParams({ page_size: '1' });
    if (cursor) params.set('cursor', cursor);
    const result = await request(page, `/dss/search?${params}`, 'POST', {
      query,
      match_type: 'partial',
      search_on: 'name_content',
    });
    assert.equal(result.status, 200);
    assert.ok(result.data.results.length <= 1, 'One shared result budget');
    hits.push(...result.data.results);
    cursor = result.data.next_cursor;
    if (cursor) {
      assert.ok(!cursors.has(cursor), 'A continuation advances even if empty');
      cursors.add(cursor);
      assert.ok(cursors.size < 40, 'Expected a small disposable workspace');
    }
  } while (cursor);
  return hits;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const options = {
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  };
  const a = await browser.newPage(options);
  const b = await browser.newPage(options);
  await signIn(a, origin, mail, owner);
  await signIn(b, origin, mail, peer);

  const token = randomUUID();
  const folder = await request(a, '/dss/projects', 'POST', {
    name: `Folder ${token}`,
  });
  assert.equal(folder.status, 200);
  const folderId = folder.data.data.id;
  const note = await request(a, '/dss/documents/create_markdown', 'POST', {
    documentName: `Note ${token}`,
    projectId: folderId,
    markdown: '',
  });
  assert.equal(note.status, 200);

  const dm = await request(a, '/dss/channels/get_or_create_dm', 'POST', {
    recipient_id: `macro|${peer}`,
  });
  assert.equal(dm.status, 200);
  const messages = `/dss/messages/channel/${dm.data.channel_id}`;
  const posted = await request(a, messages, 'POST', { content: `Shared ${token}` });
  assert.equal(posted.status, 200);

  const group = await request(a, '/dss/channels/get_or_create_private', 'POST', {
    recipients: [`macro|${owner}`],
  });
  assert.equal(group.status, 200);
  const privateMessage = await request(
    a,
    `/dss/messages/channel/${group.data.channel_id}`,
    'POST',
    { content: `Unshared ${token}` },
  );
  assert.equal(privateMessage.status, 200);

  const initialHits = await search(b, token);
  assert.deepEqual(initialHits.map((hit) => hit.message_id), [posted.data.id]);
  assert.match(initialHits[0].highlight.content[0], /Shared/);

  const grant = `/dss/entities/project/${folderId}/direct-access/${encodeURIComponent(`macro|${peer}`)}`;
  assert.equal((await request(a, grant, 'PUT', { accessLevel: 'view' })).status, 200);
  const sharedHits = await search(b, token);
  assert.deepEqual(
    sharedHits.map((hit) => [hit.type, hit.message_id ?? hit.id]).sort(),
    [
      ['channelMessage', posted.data.id],
      ['document', note.data.documentId],
      ['project', folderId],
    ],
  );

  assert.equal((await request(a, grant, 'DELETE')).status, 200);
  const removed = await request(a, `${messages}/items/${posted.data.id}`, 'DELETE');
  assert.ok(removed.status === 200 || removed.status === 204);
  assert.deepEqual(await search(b, token), []);
  console.log('PASS: bounded mixed search, inherited grants, private messages and revocation');
} finally {
  await browser.close();
}
