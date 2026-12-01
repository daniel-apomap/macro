import assert from 'node:assert/strict';
import test from 'node:test';
import { origin, workspace } from './provisioned-workspace.mjs';

const fileId = '0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b';
const file = `${origin}/static-file/file/${fileId}`;

async function pictures(client) {
  const res = await client.request('/auth/user/profile_pictures', 'POST', {
    user_id_list: [client.id],
  });
  assert.equal(res.status, 200);
  return (await res.json()).pictures;
}

function put(client, url, headers) {
  return client.request(
    `/auth/user/profile_picture?url=${encodeURIComponent(url)}`,
    'PUT',
    undefined,
    headers,
  );
}

test('a picture must be an uploaded profile reservation owned by the caller', async (t) => {
  const { db, enrollPerson } = await workspace(t);
  const person = await enrollPerson('picture@example.test');
  const other = await enrollPerson('other-picture@example.test');

  const attachmentId = '0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6c';
  const attachment = `${origin}/static-file/file/${attachmentId}`;
  await db.query(
    `INSERT INTO workspace_static_files.files (
        file_id, owner_id, content_type, file_name, s3_key, purpose,
        source_kind, source_id, is_uploaded, sha256
     ) VALUES ($1, $2, 'image/png', 'attachment.png', 'file/' || $1::uuid, 'private',
               'message', '0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6d', true, decode(repeat('00', 32), 'hex'))`,
    [attachmentId, person.id],
  );
  assert.equal((await put(person, attachment)).status, 409);
  assert.equal((await put(other, attachment)).status, 409);
  assert.deepEqual(await pictures(other), []);

  assert.equal((await put(person, file)).status, 409);
  await db.query(
    `INSERT INTO workspace_static_files.files
        (file_id, owner_id, content_type, file_name, s3_key, purpose, profile_subject)
     VALUES ($1, $2, 'image/png', 'avatar.png', 'file/' || $1::uuid, 'profile_picture', $3)`,
    [fileId, person.id, person.subject],
  );
  assert.equal((await put(person, file)).status, 409);
  await db.query(
    `UPDATE workspace_static_files.files SET is_uploaded = true,
         sha256 = decode(repeat('00', 32), 'hex'), purpose = 'private', profile_subject = NULL
     WHERE file_id = $1`,
    [fileId],
  );
  assert.equal((await put(person, file)).status, 409);
  await db.query(
    `UPDATE workspace_static_files.files SET purpose = 'profile_picture', profile_subject = $2
     WHERE file_id = $1`,
    [fileId, other.subject],
  );
  assert.equal((await put(person, file)).status, 409);
  await db.query(
    `UPDATE workspace_static_files.files SET profile_subject = $2 WHERE file_id = $1`,
    [fileId, person.subject],
  );
  assert.equal((await put(other, file)).status, 409);
  assert.deepEqual(await pictures(other), []);

  assert.equal((await put(person, file)).status, 200);
  assert.deepEqual(await pictures(person), [
    { id: person.id, url: file, checksum: '000' },
  ]);

  for (const url of [
    'https://tracker.example.test/static-file/file/0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b',
    `${origin}/static-file/file/not-a-file-id`,
    `${file}?size=320`,
    `${origin}/dss/documents`,
    'javascript:alert(1)',
  ]) {
    assert.equal((await put(person, url)).status, 400, url);
  }
  assert.equal(
    (await person.request('/auth/user/profile_picture', 'PUT')).status,
    400,
  );
  assert.equal(
    (await put(person, file, { origin: 'https://other.example.test' })).status,
    403,
  );
  assert.deepEqual(await pictures(person), [
    { id: person.id, url: file, checksum: '000' },
  ]);

  assert.equal((await put(person, '')).status, 200);
  assert.deepEqual(await pictures(person), []);
});
