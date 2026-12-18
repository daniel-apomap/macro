import {
  jsonObject,
  languageChoice,
  queryFields,
  RequestError,
  uuidSource,
} from './http.mjs';
import { assertPrimary, transaction } from './macrodb.mjs';
import { boundProfile, primaryProfile, profileKey } from './profile.mjs';
import { currentTeam } from './team.mjs';

export async function getName({ reader, profile }) {
  const {
    rows: [name],
  } = await reader.query(
    `SELECT actor.subject AS id, info.first_name, info.last_name, FALSE AS is_agent
     FROM (SELECT m.id AS subject ${boundProfile}) actor
     LEFT JOIN macro_user_info info ON info.macro_user_id = actor.subject`,
    profileKey(profile),
  );
  if (!name) throw new RequestError(401, 'No workspace session');
  return [200, name];
}

export async function putName({ writer, profile, url }) {
  const { first_name: first, last_name: last } = queryFields(url, [
    'first_name',
    'last_name',
  ]);
  if (first === undefined && last === undefined)
    throw new RequestError(400, 'Expected a name field');
  for (const value of [first, last]) {
    if (value !== undefined && (value.length > 100 || /\p{Cc}/u.test(value))) {
      throw new RequestError(400, 'Invalid name');
    }
  }
  const { rowCount } = await writer.query(
    `INSERT INTO macro_user_info (macro_user_id, first_name, last_name)
     SELECT m.id, $4, $5 ${boundProfile}
     ON CONFLICT (macro_user_id) DO UPDATE SET
       first_name = COALESCE(EXCLUDED.first_name, macro_user_info.first_name),
       last_name = COALESCE(EXCLUDED.last_name, macro_user_info.last_name)`,
    [...profileKey(profile), first ?? null, last ?? null],
  );
  if (rowCount !== 1) throw new RequestError(409, 'Name was not saved');
  return [200, {}];
}

const pictureFile = new RegExp(`^/static-file/file/(${uuidSource})$`);

export async function putPicture({ writer, profile, url, origin }) {
  const { url: value } = queryFields(url, ['url']);
  if (value === undefined) throw new RequestError(400, 'Expected a url');
  let fileId = null;
  if (value !== '') {
    const path = URL.parse(value)?.pathname;
    const id = pictureFile.exec(path)?.[1];
    if (!id || value !== `${origin}${path}`) {
      throw new RequestError(400, 'Expected a workspace file URL');
    }
    fileId = id;
  }
  // The upload purpose cannot be changed here. A private attachment cannot
  // become a workspace-visible picture, even when the caller uploaded it.
  const { rowCount } = await writer.query(
    `INSERT INTO macro_user_info (macro_user_id, profile_picture, profile_picture_hash)
     SELECT m.id, $4, '000' ${boundProfile}
       AND ($5::uuid IS NULL OR EXISTS (
         SELECT 1 FROM workspace_static_files.files f
         WHERE f.file_id = $5 AND f.owner_id = u.id
           AND f.purpose = 'profile_picture' AND f.profile_subject = m.id AND f.is_uploaded
       ))
     ON CONFLICT (macro_user_id) DO UPDATE SET
       profile_picture = EXCLUDED.profile_picture,
       profile_picture_hash = EXCLUDED.profile_picture_hash`,
    [...profileKey(profile), value, fileId],
  );
  if (rowCount !== 1) throw new RequestError(409, 'Picture was not saved');
  return [200, {}];
}

export async function getLanguage({ reader, profile }) {
  const {
    rows: [language],
  } = await reader.query(
    `SELECT u.language ${boundProfile}`,
    profileKey(profile),
  );
  if (!language) throw new RequestError(401, 'No workspace session');
  return [200, language];
}

function profileSetting(field, column, valueFor, status) {
  // The column comes from the fixed route declarations below, never the body.
  return async ({ writer, profile, req }) => {
    const body = await jsonObject(req, [field]);
    const { rowCount } = await writer.query(
      `UPDATE "User" target SET ${column} = $4
       WHERE target.id = $1 AND target.macro_user_id = $2 AND target.email = $3
         AND EXISTS (SELECT 1 ${boundProfile})`,
      [...profileKey(profile), valueFor(body[field])],
    );
    if (rowCount !== 1)
      throw new RequestError(409, 'Account setting was not saved');
    return status === 204 ? [204] : [200, {}];
  };
}

function checkbox(value) {
  if (typeof value !== 'boolean')
    throw new RequestError(400, 'Expected a boolean');
  return value;
}

export const putLanguage = profileSetting(
  'language',
  'language',
  (value) => languageChoice(value ?? null),
  204,
);
export const patchTutorial = profileSetting(
  'tutorialComplete',
  '"tutorialComplete"',
  checkbox,
  200,
);
export const patchAiConsent = profileSetting(
  'aiDataConsent',
  '"aiDataConsent"',
  checkbox,
  200,
);

// Both directories use the same visibility rule. A requested id never selects
// an alias, another team's profile, a blocked address or an agent.
const visibleProfiles = `
  WITH visible AS MATERIALIZED (
    SELECT u.id, m.id AS subject ${primaryProfile}
      AND u.id = ANY($1::text[])
      AND (
        u.id = $2 OR EXISTS (
          SELECT 1 FROM team_user member
          WHERE member.user_id = u.id AND member.team_id = $3
            AND (member.team_role = 'owner') = (u.id = $4)
            AND NOT EXISTS (
              SELECT 1 FROM team WHERE owner_id = u.id AND id <> $3
            )
        )
      )
  )`;

function directory(field, query, render) {
  return async ({ req, reader, profile, origin }) => {
    const { [field]: ids } = await jsonObject(req, [field]);
    if (
      !Array.isArray(ids) ||
      ids.length > 200 ||
      ids.some((id) => typeof id !== 'string' || id.length > 320)
    ) {
      throw new RequestError(400, 'Expected up to 200 profile ids');
    }
    return transaction(
      reader,
      async (db) => {
        await assertPrimary(db, profile);
        const current = await currentTeam(db, profile.id);
        const { rows } = await db.query(`${visibleProfiles} ${query}`, [
          [...new Set(ids)],
          profile.id,
          current?.team.id ?? null,
          current?.team.owner_id ?? null,
        ]);
        return [200, render(rows, origin)];
      },
      { readOnly: true },
    );
  };
}

const nameFields = `SELECT visible.id, NULLIF(info.first_name, 'N/A') AS first_name,
          NULLIF(info.last_name, 'N/A') AS last_name, FALSE AS is_agent
   FROM visible LEFT JOIN macro_user_info info ON info.macro_user_id = visible.subject`;

export const getNames = directory('user_ids', nameFields, (names) => ({ names }));

// Use the browser directory's visibility checks, including verified primary
// addresses and active membership. Never search the global user table.
export async function teamDirectory(reader, profile) {
  return transaction(
    reader,
    async (db) => {
      await assertPrimary(db, profile);
      const current = await currentTeam(db, profile.id);
      if (!current) throw new RequestError(403, 'Current team required');
      const { team } = current;
      const { rows } = await db.query(
        'SELECT user_id FROM team_user WHERE team_id = $1 LIMIT 501',
        [team.id],
      );
      if (rows.length > 500)
        throw new RequestError(422, 'Team roster exceeds the supported size');
      const result = await db.query(`${visibleProfiles} ${nameFields}`, [
        rows.map(({ user_id }) => user_id),
        profile.id,
        team.id,
        team.owner_id,
      ]);
      return result.rows;
    },
    { readOnly: true },
  );
}

export const getPictures = directory(
  'user_id_list',
  `SELECT visible.id, info.profile_picture AS url, info.profile_picture_hash AS checksum
   FROM visible JOIN macro_user_info info ON info.macro_user_id = visible.subject
   JOIN workspace_static_files.files f
     ON f.file_id = substring(info.profile_picture FROM '/static-file/file/(${uuidSource})$')::uuid
     AND f.owner_id = visible.id AND f.profile_subject = visible.subject
     AND f.purpose = 'profile_picture' AND f.is_uploaded`,
  (rows, origin) => {
    const pictures = [];
    for (const { id, url, checksum } of rows) {
      const picture = URL.parse(url);
      // Do not turn imported external picture URLs into tracking requests, or
      // return links to arbitrary same-origin APIs.
      if (
        picture?.origin === origin &&
        url === `${origin}${picture.pathname}` &&
        pictureFile.test(picture.pathname)
      ) {
        pictures.push({ id, url: picture.href, checksum });
      }
    }
    return { pictures };
  },
);
