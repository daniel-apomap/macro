// Private SDK listener. It accepts a signed run identity, never a browser
// cookie, a caller-supplied user id or a settings writer.
import { createPublicKey } from 'node:crypto';
import { jwtVerify } from 'jose';
import { getName, getNames, getPictures, teamDirectory } from './account.mjs';
import { queryFields, reply, RequestError, uuidPattern } from './http.mjs';
import { assertPrimary } from './macrodb.mjs';

function limitOf(raw, fallback, max) {
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max)
    throw new RequestError(400, 'Invalid limit');
  return Number(raw);
}

async function search({ reader, profile, url }) {
  const { query, limit } = queryFields(url, ['query', 'limit']);
  const term = query?.trim().toLowerCase();
  if (!term || Buffer.byteLength(term) > 512)
    throw new RequestError(400, 'Expected a name or email');
  const count = limitOf(limit, 20, 50);
  const rows = await teamDirectory(reader, profile);
  if ([...term].length < 2) return [200, { people: [] }];
  const matches = [];
  for (const row of rows) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
    const fields = [name.toLowerCase(), row.id.slice('macro|'.length).toLowerCase()];
    if (!fields.some((value) => value.includes(term))) continue;
    matches.push({
      prefix: fields.some((value) => value.startsWith(term)),
      person: {
        userId: row.id,
        name: name || null,
        isAgent: false,
        isTeammate: row.id !== profile.id,
        lists: row.id === profile.id ? [] : ['teammates'],
      },
    });
  }
  matches.sort((a, b) =>
    Number(b.prefix) - Number(a.prefix) || a.person.userId.localeCompare(b.person.userId)
  );
  return [200, { people: matches.slice(0, count).map(({ person }) => person) }];
}

async function teammates({ reader, profile, url }) {
  const { cursor, limit } = queryFields(url, ['cursor', 'limit']);
  // The SDK resolves each page in one get_names_with_email batch.
  const count = Math.min(limitOf(limit, 100, 500), 200);
  const offset = limitOf(cursor, 0, 500);
  const rows = await teamDirectory(reader, profile);
  const ids = rows.map(({ id }) => id).filter((id) => id !== profile.id).sort();
  const end = offset + count;
  return [200, {
    members: ids.slice(offset, end),
    nextCursor: end < ids.length ? String(end) : null,
  }];
}

const reads = new Map([
  ['GET /user/me', async ({ reader, profile }) => {
    await assertPrimary(reader, profile);
    return [200, { user_id: profile.id }];
  }],
  ['GET /user/name', getName],
  ['POST /user/get_names', getNames],
  ['POST /user/get_names_with_email', getNames],
  ['POST /user/profile_pictures', getPictures],
  ['GET /contacts/search', search],
  ['GET /contacts/lists/teammates/members', teammates],
]);

export function agentDirectory({ reader, origin, publicKey, issuer }) {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'rsa' || !issuer)
    throw new Error('Expected the agent signing public key and issuer');
  return async (req) => {
    const url = new URL(req.url);
    const read = reads.get(`${req.method} ${url.pathname}`);
    if (!read) return reply(404);
    const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization'));
    if (!bearer || req.headers.has('cookie')) return reply(401);
    let profile;
    try {
      const { payload, protectedHeader } = await jwtVerify(bearer[1], key, {
        issuer,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'macro_user_id', 'fusion_user_id'],
      });
      if (protectedHeader.kid !== 'macro') return reply(401);
      // SessionScope permits GET and the two name POST reads for routine
      // generation, no-send and dry runs. Never accept an artifact here.
      if (payload.artifact_id != null) return reply(403);
      if (payload.agent_scope != null &&
          (!['generation', 'no_send', 'dry_run'].includes(payload.agent_scope) ||
           url.pathname === '/user/profile_pictures')) return reply(403);
      const { macro_user_id: id, fusion_user_id: subject } = payload;
      if (typeof id !== 'string' || !id.startsWith('macro|') ||
          typeof subject !== 'string' || !uuidPattern.test(subject)) return reply(401);
      profile = { id, subject, email: id.slice('macro|'.length) };
    } catch {
      return reply(401);
    }
    try {
      const [status, body] = await read({ req, url, profile, reader, origin });
      return reply(status, body);
    } catch (error) {
      if (error instanceof RequestError) return reply(error.status);
      throw error;
    }
  };
}
