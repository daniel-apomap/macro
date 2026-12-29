import { createPublicKey } from 'node:crypto';
import { errors, type JWTPayload, jwtVerify } from 'jose';
import { RequestError } from './errors.ts';

export type Identity = {
  userId: string;
  /** The person's root account, checked against MacroDB with `userId`. */
  subject: string;
  /** A browser session, or an API token such as an agent's. */
  via: 'browser' | 'token';
  /** The token was issued for reading, such as to a routine's dry run. */
  isReadOnly: boolean;
};

export type IdentitySettings = {
  origin: string;
  audience: string;
  sessionSecret: string;
  tokenIssuer: string;
  tokenPublicKey: string;
};

const sessionSeconds = 300;
const signedOut = () =>
  new RequestError(401, 'signed_out', 'No valid credential');

function identityFrom(payload: JWTPayload, via: Identity['via']): Identity {
  const { macro_user_id: userId, fusion_user_id: subject } = payload;
  if (typeof userId !== 'string' || typeof subject !== 'string')
    throw signedOut();
  // The harness signs a scope into tokens for runs that may do less than the
  // person: background suggestions, dry runs and artifact pages.
  const isReadOnly =
    payload.agent_scope !== undefined || payload.artifact_id !== undefined;
  return { userId, subject, via, isReadOnly };
}

/**
 * Reads who is calling. The gateway sends only the session cookie it just
 * checked with workspace-auth; agents call privately with the API token the
 * harness signs for the person they act for.
 */
export function createIdentityReader(settings: IdentitySettings) {
  const sessionKey = new TextEncoder().encode(settings.sessionSecret);
  const tokenKey = createPublicKey(settings.tokenPublicKey);
  if (tokenKey.asymmetricKeyType !== 'rsa')
    throw new Error('Expected an RSA token key');

  async function fromSession(token: string): Promise<Identity> {
    const { payload, protectedHeader } = await jwtVerify(token, sessionKey, {
      algorithms: ['HS256'],
      issuer: settings.origin,
      audience: settings.audience,
      requiredClaims: ['exp'],
      maxTokenAge: sessionSeconds,
    });
    if (protectedHeader.kid !== 'workspace-session') throw signedOut();
    return identityFrom(payload, 'browser');
  }

  async function fromToken(token: string): Promise<Identity> {
    const { payload, protectedHeader } = await jwtVerify(token, tokenKey, {
      algorithms: ['RS256'],
      issuer: settings.tokenIssuer,
      requiredClaims: ['exp'],
    });
    if (protectedHeader.kid !== 'macro') throw signedOut();
    return identityFrom(payload, 'token');
  }

  return async function readIdentity(request: Request): Promise<Identity> {
    const cookie = /^macro-access-token=([\w.-]+)$/.exec(
      request.headers.get('cookie') ?? ''
    );
    const bearer = /^Bearer ([\w.-]+)$/.exec(
      request.headers.get('authorization') ?? ''
    );
    // Two credentials could name two people.
    if (cookie && bearer) throw signedOut();

    try {
      if (cookie?.[1]) return await fromSession(cookie[1]);
      if (bearer?.[1]) return await fromToken(bearer[1]);
    } catch (error) {
      if (error instanceof errors.JOSEError) throw signedOut();
      throw error;
    }
    throw signedOut();
  };
}
