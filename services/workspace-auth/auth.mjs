import { randomInt } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { constants, createTranslator } from 'short-uuid';
import {
  isSessionCheckPath,
  issuedSession,
  workspaceAccess,
} from './access-session.mjs';
import { workspaceFeatureKeys } from './features.mjs';
import { verifyEmployeeConnection } from './employee-connections.mjs';
import { invitationLimiter } from './employees.mjs';
import { jsonObject, reply, RequestError } from './http.mjs';
import { workspaceProfile } from './profile.mjs';
import { settingsRoute } from './settings.mjs';

const accessCookie = 'macro-access-token';
const shortId = createTranslator(constants.flickrBase58, {
  consistentLength: false,
});
const sessionSeconds = 8 * 60 * 60;

// Upstream's login code: eight case-sensitive letters and digits.
const loginCodeAlphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const loginCodeLength = 8;
export const loginCodePattern = /^[A-Za-z0-9]{8}$/;

/** A login code from the operating system's CSPRNG, without modulo bias. */
export function loginCode() {
  let code = '';
  for (let i = 0; i < loginCodeLength; i++)
    code += loginCodeAlphabet[randomInt(loginCodeAlphabet.length)];
  return code;
}

export function authOptions({ origin, sessionSecret, authDb, deliver }) {
  return {
    baseURL: origin,
    basePath: '/auth/provider',
    secret: sessionSecret,
    database: authDb,
    telemetry: { enabled: false },
    // Provider errors can include an address, code, session or SQL details.
    logger: { disabled: true },
    trustedOrigins: [origin],
    advanced: {
      useSecureCookies: true,
      // This header is supplied by our handler, not by the HTTP client.
      ipAddress: { ipAddressHeaders: ['x-workspace-peer'] },
      defaultCookieAttributes: {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/auth',
      },
    },
    session: { expiresIn: sessionSeconds, cookieCache: { enabled: false } },
    rateLimit: { enabled: true, storage: 'database' },
    plugins: [
      emailOTP({
        disableSignUp: true,
        storeOTP: 'hashed',
        otpLength: loginCodeLength,
        generateOTP: () => loginCode(),
        allowedAttempts: 3,
        expiresIn: 300,
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in')
            throw new Error('Unsupported verification request');
          await deliver(email, otp);
        },
      }),
    ],
  };
}

function accessHeader(value, age) {
  return `${accessCookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
}

// Better Auth owns OTPs, sessions and revocation. Only the Macro access token
// crosses into the other APIs; no refresh credential is returned to browser JS.
export function workspaceAuth(config) {
  const features = workspaceFeatureKeys(config.featureProfiles);
  const auth = betterAuth(authOptions(config));
  const access = workspaceAccess(config);
  const invitations = invitationLimiter({ now: config.invitationClock });

  function postToProvider(path, req, peer, body) {
    const headers = new Headers({
      origin: config.origin,
      'x-workspace-peer': peer,
      cookie: req.headers.get('cookie') ?? '',
      'content-type': 'application/json',
    });
    return auth.handler(
      new Request(`${config.origin}/auth/provider/${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    );
  }

  async function identity(user) {
    if (!user?.emailVerified) return null;
    return workspaceProfile(config.macroDb, user.id, user.email);
  }

  async function issue(profile, cookies, session) {
    const signed = await access.sign(profile, session);
    if (!signed) return reply(401, { error: 'Session unavailable' });
    return reply(200, { authenticated: true }, [
      ...cookies,
      accessHeader(signed.token, signed.age),
    ]);
  }

  async function currentSession(req, disableRefresh) {
    return auth.api.getSession({
      headers: new Headers({ cookie: req.headers.get('cookie') ?? '' }),
      query: { disableCookieCache: true, disableRefresh },
      asResponse: true,
    });
  }

  return async function handle(req, peer) {
    const url = new URL(req.url);
    const { pathname } = url;
    if (isSessionCheckPath(pathname)) {
      if (req.method !== 'GET' || url.search) return reply(404);
      return access.check(req, pathname);
    }
    if (pathname === '/health' && req.method === 'GET')
      return reply(200, { ok: true });
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      req.headers.get('origin') !== config.origin
    ) {
      return reply(403, { error: 'Invalid origin' });
    }
    // Never pass arbitrary paths or user-supplied identity fields to Better Auth.
    // Its public API also contains account mutation endpoints this app does not use.
    if (
      req.method === 'POST' &&
      ['/auth/login/passwordless', '/auth/login/verify-code'].includes(pathname)
    ) {
      if (
        req.headers.has('x-macro-code-execution') ||
        req.headers.has('authorization')
      ) {
        return reply(403, { error: 'Browser sign-in only' });
      }
      let body;
      try {
        // The hosted client also sends its redirect, referral and agent fields.
        body = await jsonObject(req, [
          'email',
          'code',
          'redirect_uri',
          'referral_code',
          'is_agent',
        ]);
      } catch (error) {
        return reply(error.status, { error: error.message });
      }
      if (typeof body.email !== 'string')
        return reply(400, { error: 'Expected email' });
      const email = body.email.trim().toLowerCase();
      if (pathname.endsWith('/passwordless')) {
        const res = await postToProvider(
          'email-otp/send-verification-otp',
          req,
          peer,
          { email, type: 'sign-in' },
        );
        return reply(
          res.status,
          res.ok ? { sent: true } : { error: 'Could not send code' },
        );
      }
      if (typeof body.code !== 'string' || !loginCodePattern.test(body.code))
        return reply(400, { error: 'Invalid code' });
      const res = await postToProvider('sign-in/email-otp', req, peer, {
        email,
        otp: body.code,
      });
      if (!res.ok)
        return reply(res.status === 400 ? 401 : res.status, {
          error: 'Code not accepted',
        });
      const { token, user } = await res.json();
      const profile = await identity(user);
      if (!profile)
        return reply(403, { error: 'Workspace membership required' });
      if (typeof token !== 'string' || !token || user.email !== email)
        return reply(503, { error: 'Session unavailable' });
      const session = await issuedSession(config.authDb, token, user);
      return issue(profile, res.headers.getSetCookie(), session);
    }
    if (pathname === '/auth/logout' && req.method === 'POST') {
      const res = await postToProvider('sign-out', req, peer, {});
      // Better Auth clears its cookie even if a database deletion fails.
      // Confirm with the *original* cookie before telling the browser to
      // discard it. A transient failure must leave a way to retry revocation.
      if (!res.ok) return reply(res.status, { signedOut: false });
      const remaining = await currentSession(req, true);
      if (!remaining.ok || (await remaining.json()))
        return reply(503, { signedOut: false });
      return reply(res.status, { signedOut: res.ok }, [
        ...res.headers.getSetCookie(),
        accessHeader('', 0),
      ]);
    }
    const route = settingsRoute(req.method, pathname);
    if (route) {
      try {
        if (
          req.headers.has('x-macro-code-execution') ||
          req.headers.has('authorization')
        ) {
          throw new RequestError(403, 'Browser session only');
        }
        const res = await currentSession(req, true);
        if (!res.ok) {
          const status = res.status >= 500 ? 503 : res.status;
          return reply(status, { message: 'Session unavailable' });
        }
        const session = await res.json();
        const profile = await identity(session?.user);
        if (!profile) {
          return reply(401, { message: 'No workspace session' }, [
            ...res.headers.getSetCookie(),
            accessHeader('', 0),
          ]);
        }

        const [status, body] = await route.run({
          req,
          url,
          profile,
          origin: config.origin,
          reader: config.macroDb,
          writer: config.settingsDb,
          authDb: config.authDb,
          credentialKey: config.credentialKey,
          verifyConnection: config.verifyConnection ?? verifyEmployeeConnection,
          connectMail: config.connectMail,
          calendar: config.calendar,
          disconnectMail: config.disconnectMail,
          features,
          deliverInvite: config.deliverInvite,
          deliverEmployeeInvitation: config.deliverEmployeeInvitation,
          invitations,
        });
        return reply(status, body, res.headers.getSetCookie());
      } catch (error) {
        if (error instanceof RequestError)
          return reply(error.status, { message: error.message });
        console.error('Workspace settings request failed', route.pattern);
        return reply(503, { message: 'Workspace settings unavailable' });
      }
    }

    const refresh = pathname === '/auth/jwt/refresh' && req.method === 'POST';
    if (
      !refresh &&
      !(
        req.method === 'GET' &&
        ['/auth/user/me', '/auth/user/legacy_user_permissions'].includes(
          pathname,
        )
      )
    ) {
      return reply(404, { error: 'Not found' });
    }
    const res = await currentSession(req, false);
    if (!res.ok) return reply(res.status, { error: 'Session unavailable' });
    const session = await res.json();
    const profile = await identity(session?.user);
    if (!profile)
      return reply(401, { error: 'No workspace session' }, [
        accessHeader('', 0),
      ]);
    const cookies = res.headers.getSetCookie();
    if (refresh) return issue(profile, cookies, session.session);
    if (pathname === '/auth/user/me')
      return reply(
        200,
        {
          user_id: profile.id,
          organization_id: profile.organizationId,
          permissions: profile.permissions,
        },
        cookies,
      );
    return reply(
      200,
      {
        userId: profile.id,
        email: profile.email,
        permissions: profile.permissions,
        name: profile.name,
        licenseStatus: profile.permissions.includes(
          'read:professional_features',
        )
          ? 'active'
          : 'inactive',
        tutorialComplete: profile.tutorialComplete,
        isAgent: false,
        group: profile.group?.toUpperCase() ?? null,
        hasChromeExt: profile.hasChromeExt,
        hasTrialed: profile.hasTrialed,
        aiDataConsent: profile.aiDataConsent,
        referralCode: shortId.fromUUID(profile.subject),
        createdAt: profile.createdAt ?? undefined,
      },
      cookies,
    );
  };
}
