import {
  getLanguage,
  getName,
  getNames,
  getPictures,
  patchAiConsent,
  patchTutorial,
  putLanguage,
  putName,
  putPicture,
} from './account.mjs';
import { getAiModels, putAiModels } from './ai-models.mjs';
import { getFeatures, putFeatures } from './features.mjs';
import {
  createEmployee,
  employeeSettings,
  offboardEmployee,
  resendInvitation,
  retryLogin,
  updateConnection,
} from './employees.mjs';
import { RequestError, uuidPattern } from './http.mjs';
import {
  acceptInvite,
  cancelInvite,
  declineInvite,
  getTeamInvites,
  getUserInvites,
  inviteToTeam,
} from './invitations.mjs';
import { createFirstTeam } from './team-bootstrap.mjs';
import { getTeam, getUserTeams, patchTeam, removeTeamMember } from './team.mjs';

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
  ['PUT /auth/user/profile_picture', putPicture],
  ['GET /auth/permissions', getPermissionCatalog],
  ['GET /auth/permissions/me', ({ profile }) => [200, profile.permissions]],
  ['GET /auth/team', getTeam],
  ['POST /auth/team', createFirstTeam],
  ['GET /auth/team/user', getUserTeams],
  ['PATCH /auth/team', patchTeam],
  ['GET /auth/team/user/invites', getUserInvites],
  ['GET /auth/team/invites', getTeamInvites],
  ['POST /auth/team/invite', inviteToTeam],
  ['POST /auth/workspace/employees', createEmployee],
  ['POST /auth/workspace/employees/offboard', offboardEmployee],
  ['POST /auth/workspace/employees/settings', employeeSettings],
  ['PUT /auth/workspace/employees/connection', updateConnection],
  ['POST /auth/workspace/employees/retry-login', retryLogin],
  ['POST /auth/workspace/employees/invitation', resendInvitation],
  ['GET /auth/workspace/features', getFeatures],
  ['PUT /auth/workspace/features', putFeatures],
  ['GET /auth/workspace/ai-models', getAiModels],
  ['PUT /auth/workspace/ai-models', putAiModels],
]);
const inviteRoutes = new Map([
  ['DELETE invite', cancelInvite],
  ['GET join', acceptInvite],
  ['DELETE join', declineInvite],
]);

export function settingsRoute(method, pathname) {
  const run = routes.get(`${method} ${pathname}`);
  if (run) return { pattern: pathname, run };

  if (method === 'DELETE') {
    const removal = /^\/auth\/team\/remove\/([^/]+)$/.exec(pathname);
    if (removal) {
      return {
        pattern: '/auth/team/remove/{user_id}',
        run: (ctx) => removeTeamMember({ ...ctx, targetId: removal[1] }),
      };
    }
  }

  const match = /^\/auth\/team\/(invite|join)\/([^/]+)$/.exec(pathname);
  if (!match) return;
  const [, action, id] = match;
  const invitation = inviteRoutes.get(`${method} ${action}`);
  if (!invitation) return;
  return {
    pattern: `/auth/team/${action}/{invite_id}`,
    run: (ctx) => {
      if (!uuidPattern.test(id))
        throw new RequestError(400, 'Invalid invitation id');
      return invitation({ ...ctx, inviteId: id });
    },
  };
}
