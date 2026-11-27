import {
  getLanguage,
  getName,
  getNames,
  getPictures,
  patchAiConsent,
  patchTutorial,
  putLanguage,
  putName,
} from './account.mjs';
import { RequestError } from './http.mjs';
import { getTeam, getUserTeams, patchTeam } from './team.mjs';

async function getPermissionCatalog({ reader }) {
  const { rows } = await reader.query(
    'SELECT id, description FROM "Permission" ORDER BY id LIMIT 501',
  );
  if (rows.length > 500)
    throw new RequestError(
      422,
      'Permission catalog exceeds the supported size',
    );
  return [200, rows];
}

const routes = new Map([
  ['GET /auth/user/name', getName],
  ['PUT /auth/user/name', putName],
  ['GET /auth/user/language', getLanguage],
  ['PUT /auth/user/language', putLanguage],
  ['PATCH /auth/user/tutorial', patchTutorial],
  ['PATCH /auth/user/ai_consent', patchAiConsent],
  ['POST /auth/user/get_names', getNames],
  ['POST /auth/user/get_names_with_email', getNames],
  ['POST /auth/user/profile_pictures', getPictures],
  ['GET /auth/permissions', getPermissionCatalog],
  ['GET /auth/permissions/me', ({ profile }) => [200, profile.permissions]],
  ['GET /auth/team', getTeam],
  ['GET /auth/team/user', getUserTeams],
  ['PATCH /auth/team', patchTeam],
]);

export function settingsRoute(method, pathname) {
  const run = routes.get(`${method} ${pathname}`);
  if (run) return { pattern: pathname, run };
}
