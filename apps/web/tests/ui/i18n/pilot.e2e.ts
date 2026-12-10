import { expect, type Locator, type Page, test } from '@playwright/test';
import type { PatchTeamRequest } from '@service-auth/generated/schemas/patchTeamRequest';
import type { TeamWithMembers } from '@service-auth/generated/schemas/teamWithMembers';
import type { UserLanguage } from '@service-auth/generated/schemas/userLanguage';
import {
  formatMessage,
  lookupMessage,
  type TranslationKey,
  type TranslationParams,
} from '../../../src/lib/i18n/dictionary';
import { nativeLanguageName } from '../../../src/lib/i18n/languages';
import de from '../../../src/lib/i18n/locales/de';
import en from '../../../src/lib/i18n/locales/en';

const FIXTURE = '/tests/ui/i18n/pilot.html';
const OWNER_EMAIL = 'owner@example.com';
const OWNER = `macro|${OWNER_EMAIL}`;
const TEAM = 'fixture-team';
type Locale = 'de' | 'en';

function message(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams
) {
  const template = lookupMessage(locale === 'de' ? de : en, key);
  if (typeof template !== 'string') {
    throw new Error(`Missing message ${key} in ${locale}`);
  }
  return formatMessage(template, params);
}

/** A synthetic service that retains language choices across page reloads. */
async function serve(page: Page, baseURL: string) {
  let personal: UserLanguage = { language: null };
  const team: TeamWithMembers = {
    team: {
      id: TEAM,
      name: 'Example Workspace',
      slug: 'EXAMPLE',
      owner_id: OWNER,
      language: null,
      allow_non_admin_invites: false,
      crm_enabled: false,
      enterprise: false,
      prevent_completing_blocked_tasks: false,
    },
    members: [
      { user_id: OWNER, team_id: TEAM, role: 'owner', plan: 'premium' },
    ],
    crm_member_access: {},
  };
  const writes: { path: string; body: unknown }[] = [];
  const origin = new URL(baseURL).origin;

  // Vite is the only destination. No hosted endpoints, dev proxies or API
  // calls pass through. The auth client receives a noncredential placeholder.
  await page.routeWebSocket('**/*', (socket) => {
    const url = new URL(socket.url());
    if (
      url.protocol === 'ws:' &&
      url.host === new URL(origin).host &&
      (url.pathname === '/' || url.pathname === '/app/')
    ) {
      socket.connectToServer();
    } else return socket.close();
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const verb = request.method();
    switch (`${verb} ${url.pathname}`) {
      case 'GET /auth/jwt/macro_api_token':
        return route.fulfill({ json: { macro_api_token: 'fixture-only' } });
      case 'GET /auth/user/legacy_user_permissions':
        return route.fulfill({
          json: { userId: OWNER, email: OWNER_EMAIL, permissions: [] },
        });
      case 'GET /auth/user/language':
        return route.fulfill({ json: personal });
      case 'PUT /auth/user/language': {
        const body: UserLanguage = request.postDataJSON();
        writes.push({ path: url.pathname, body });
        personal = body;
        return route.fulfill({ status: 204 });
      }
      case 'GET /auth/team':
        return route.fulfill({ json: team });
      case 'PATCH /auth/team': {
        const body: PatchTeamRequest = request.postDataJSON();
        writes.push({ path: url.pathname, body });
        team.team.language = body.language;
        return route.fulfill({ status: 204 });
      }
      case 'GET /dss/items/soup/graphql':
      case 'POST /dss/items/soup/graphql':
        return route.fulfill({
          json: { data: { user: { id: OWNER, tagSets: [] } } },
        });
    }
    if (
      verb === 'GET' &&
      request.resourceType() !== 'fetch' &&
      request.resourceType() !== 'xhr' &&
      !url.pathname.startsWith('/__macro_dev/')
    ) {
      return route.continue();
    }
    return route.abort();
  });
  return writes;
}

async function press(target: Locator, touch: boolean) {
  if (touch) await target.tap();
  else await target.click();
}

async function choose(
  field: Locator,
  name: string | RegExp,
  touch: boolean,
  kind: 'team' | 'personal'
) {
  const page = field.page();
  await press(field, touch);
  const path = kind === 'team' ? '/auth/team' : '/auth/user/language';
  const settled = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === 'GET'
  );
  await press(page.getByRole('option', { name, exact: true }), touch);
  expect((await settled).ok()).toBe(true);
}

test('applies browser, team and personal language inside Settings and Drive', async ({
  page,
  baseURL,
  hasTouch,
}) => {
  if (!baseURL) throw new Error('Pilot test requires a base URL');
  const writes = await serve(page, baseURL);
  await page.goto(FIXTURE, { waitUntil: 'commit' });
  const field = (locale: Locale, scope: 'team' | 'personal') => {
    const label = message(
      locale,
      scope === 'team'
        ? 'settingsLanguage.teamLanguage'
        : 'settingsLanguage.yourLanguage'
    );
    // Kobalte includes the selected value in the trigger's accessible name.
    return page
      .getByRole('button')
      .and(
        page.locator(
          `[aria-haspopup="listbox"][aria-label=${JSON.stringify(label)}]`
        )
      );
  };
  const folder = (locale: Locale) =>
    page.getByRole('textbox', {
      name: message(locale, 'workspaceDrive.folderName'),
      exact: true,
    });
  const assertLanguage = async (locale: Locale) => {
    await expect(page.locator('html')).toHaveAttribute('lang', locale, {
      timeout: 90_000,
    });
    await expect(field(locale, 'personal')).toBeEnabled({ timeout: 90_000 });
    await expect(folder(locale)).toBeVisible();
  };

  await assertLanguage('de');
  await expect(field('de', 'personal')).toHaveText(
    message('de', 'settingsLanguage.automatic', {
      language: nativeLanguageName('de'),
    })
  );
  const folderName = 'Planung – März';
  await folder('de').fill(folderName);

  await choose(field('de', 'team'), /^English(?: · .*)?$/, hasTouch, 'team');
  await assertLanguage('en');
  await expect(folder('en')).toHaveValue(folderName);
  await choose(
    field('en', 'personal'),
    /^Deutsch(?: · .*)?$/,
    hasTouch,
    'personal'
  );
  await assertLanguage('de');
  await expect(field('de', 'personal')).toHaveText(nativeLanguageName('de'));
  await expect(folder('de')).toHaveValue(folderName);

  await choose(
    field('de', 'personal'),
    message('de', 'settingsLanguage.useTeamLanguage', {
      language: nativeLanguageName('en'),
    }),
    hasTouch,
    'personal'
  );
  await assertLanguage('en');
  await choose(
    field('en', 'team'),
    message('en', 'settingsLanguage.teamAutomatic'),
    hasTouch,
    'team'
  );
  await assertLanguage('de');
  expect(writes).toEqual([
    { path: '/auth/team', body: { language: 'en' } },
    { path: '/auth/user/language', body: { language: 'de' } },
    { path: '/auth/user/language', body: { language: null } },
    { path: '/auth/team', body: { language: null } },
  ]);

  await press(
    page.getByRole('button', {
      name: message('de', 'create.folderDescription'),
      exact: true,
    }),
    hasTouch
  );
  await expect(page.getByTestId('created-folder')).toHaveText(folderName);
  await expect(folder('de')).toHaveCount(0);
});
