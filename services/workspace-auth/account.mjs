import {
  jsonObject,
  languageChoice,
  queryFields,
  RequestError,
} from './http.mjs';
import { assertPrimary, requireWriter, transaction } from './macrodb.mjs';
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
  const { rowCount } = await requireWriter(writer).query(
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
    const { rowCount } = await requireWriter(writer).query(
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

export const getNames = directory(
  'user_ids',
  `SELECT visible.id, NULLIF(info.first_name, 'N/A') AS first_name,
          NULLIF(info.last_name, 'N/A') AS last_name, FALSE AS is_agent
   FROM visible LEFT JOIN macro_user_info info ON info.macro_user_id = visible.subject`,
  (names) => ({ names }),
);

export const getPictures = directory(
  'user_id_list',
  `SELECT visible.id, info.profile_picture AS url, info.profile_picture_hash AS checksum
   FROM visible JOIN macro_user_info info ON info.macro_user_id = visible.subject
   WHERE info.profile_picture IS NOT NULL`,
  (rows, origin) => {
    const pictures = [];
    for (const { id, url, checksum } of rows) {
      const picture = URL.parse(url, origin);
      // Do not turn imported external picture URLs into tracking requests, or
      // return links to arbitrary same-origin APIs.
      if (
        picture?.origin === origin &&
        url &&
        !picture.username &&
        !picture.password &&
        !picture.search &&
        !picture.hash &&
        /^\/static-file\/file\/[a-zA-Z0-9_-]{1,128}$/.test(picture.pathname)
      ) {
        pictures.push({ id, url: picture.href, checksum });
      }
    }
    return { pictures };
  },
);
