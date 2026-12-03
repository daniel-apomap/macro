import { errors, jwtVerify, SignJWT } from 'jose';
import { isSameOriginFetch, reply } from './http.mjs';
import { boundProfile } from './profile.mjs';

export const sessionCheckPath = '/_workspace/session/check';
export const sessionReadCheckPath = '/_workspace/session/check-read';
export const sessionCheckHeader = 'x-workspace-session-token';

export function isSessionCheckPath(path) {
  return path === sessionCheckPath || path === sessionReadCheckPath;
}

const lifetimeSeconds = 300;
const keyId = 'workspace-session';
const sessionId = /^[a-zA-Z0-9_-]{1,128}$/;

const liveSession = `
  JOIN "user" u ON u.id = s."userId"
  WHERE s."userId" = $2 AND u.email = $3 AND u."emailVerified"
    AND s."expiresAt" > statement_timestamp()`;

// Probe the unique session key first, even for accounts with many sessions.
const issuedSessionQuery = `
  SELECT s.id, s."userId", s."expiresAt"
  FROM (SELECT id, "userId", "expiresAt" FROM "session" WHERE token = $1 OFFSET 0) s
  ${liveSession}`;
const checkedSessionQuery = `
  SELECT s."expiresAt"
  FROM (SELECT "userId", "expiresAt" FROM "session" WHERE id = $1 OFFSET 0) s
  ${liveSession}`;

export async function issuedSession(db, token, user) {
  // The OTP response identifies its own session by the opaque provider token.
  // Only the row ID is projected into the workspace JWT.
  const { rows } = await db.query(issuedSessionQuery, [
    token,
    user.id,
    user.email,
  ]);
  return rows[0];
}

function expiresAtSeconds(session) {
  return Math.floor(new Date(session.expiresAt).getTime() / 1000);
}

export function workspaceAccess({
  origin,
  audience,
  tenant,
  accessSecret,
  authDb,
  macroDb,
}) {
  const key = new TextEncoder().encode(accessSecret);

  function identityClaims(profile, sid) {
    return {
      sid,
      tid: tenant,
      email: profile.email,
      macro_user_id: profile.id,
      fusion_user_id: profile.subject,
      root_macro_id: profile.subject,
      macro_organization_id: profile.organizationId,
    };
  }

  async function sign(profile, session) {
    if (
      !session ||
      session.userId !== profile.subject ||
      typeof session.id !== 'string' ||
      !sessionId.test(session.id)
    )
      return;

    const iat = Math.floor(Date.now() / 1000);
    const exp = Math.min(iat + lifetimeSeconds, expiresAtSeconds(session));
    if (!Number.isSafeInteger(exp) || exp <= iat) return;

    const token = await new SignJWT(identityClaims(profile, session.id))
      .setProtectedHeader({ alg: 'HS256', kid: keyId })
      .setIssuer(origin)
      .setAudience(audience)
      .setSubject(profile.subject)
      .setIssuedAt(iat)
      .setExpirationTime(exp)
      .sign(key);
    return { token, age: exp - iat };
  }

  async function verifiedClaims(token) {
    if (!token) return;
    try {
      const { payload, protectedHeader } = await jwtVerify(token, key, {
        algorithms: ['HS256'],
        issuer: origin,
        audience,
        requiredClaims: ['exp'],
        // Requires an `iat` that is neither in the future nor older than this.
        maxTokenAge: lifetimeSeconds,
      });
      if (
        protectedHeader.kid !== keyId ||
        payload.exp - payload.iat > lifetimeSeconds
      )
        return;
      return payload;
    } catch (error) {
      if (error instanceof errors.JOSEError) return;
      throw error;
    }
  }

  async function check(req, path) {
    try {
      if (
        req.headers.get('origin') !== origin &&
        !(path === sessionReadCheckPath && isSameOriginFetch(req, origin))
      )
        return reply(401);
      const claims = await verifiedClaims(req.headers.get(sessionCheckHeader));
      if (!claims) return reply(401);

      const {
        rows: [session],
      } = await authDb.query(checkedSessionQuery, [
        claims.sid,
        claims.sub,
        claims.email,
      ]);
      if (!session) return reply(401);
      const expiresAt = expiresAtSeconds(session);
      if (!Number.isSafeInteger(expiresAt) || claims.exp > expiresAt)
        return reply(401);

      const {
        rows: [profile],
      } = await macroDb.query(
        `SELECT u.id, u.email, u."organizationId", m.id AS subject ${boundProfile}`,
        [`macro|${claims.email}`, claims.sub, claims.email],
      );
      if (!profile || claims.exp <= Math.floor(Date.now() / 1000))
        return reply(401);

      // The gateway forwards this exact JWT, so also reject alternate
      // claims downstream might interpret (for example agent attribution).
      const expected = {
        ...identityClaims(profile, claims.sid),
        sub: profile.subject,
        iss: origin,
        aud: audience,
        iat: claims.iat,
        exp: claims.exp,
      };
      if (
        Object.keys(claims).length !== Object.keys(expected).length ||
        Object.entries(expected).some(([name, value]) => claims[name] !== value)
      ) {
        return reply(401);
      }
      return reply(204);
    } catch {
      console.error('Workspace session check unavailable');
      return reply(503);
    }
  }

  return { sign, check };
}
