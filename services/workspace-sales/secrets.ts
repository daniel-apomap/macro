import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const ivBytes = 12;
const tagBytes = 16;
const idBytes = 16;
const macBytes = 16;

export type Secrets = ReturnType<typeof createSecrets>;

/**
 * Seals credentials for the database and signs customer links. Both keys come
 * from one installation secret, so neither can be used for the other.
 */
export function createSecrets(installationKey: Buffer) {
  if (installationKey.length !== 32)
    throw new Error('The sales secret must be 32 bytes');
  const derive = (purpose: string) =>
    Buffer.from(
      hkdfSync('sha256', installationKey, '', `workspace-sales/${purpose}`, 32)
    );
  const sealKey = derive('seal');
  const linkKey = derive('link');

  const macOf = (id: Buffer, version: number) =>
    createHmac('sha256', linkKey)
      .update(id)
      .update(`:${version}`)
      .digest()
      .subarray(0, macBytes);

  return {
    /** `context` names the row, so a sealed value cannot be moved to another. */
    seal(plain: string, context: string): Buffer {
      const iv = randomBytes(ivBytes);
      const cipher = createCipheriv('aes-256-gcm', sealKey, iv);
      cipher.setAAD(Buffer.from(context));
      const sealed = Buffer.concat([
        cipher.update(plain, 'utf8'),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
    },

    open(sealed: Buffer, context: string): string {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        sealKey,
        sealed.subarray(0, ivBytes)
      );
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(sealed.subarray(ivBytes, ivBytes + tagBytes));
      return Buffer.concat([
        decipher.update(sealed.subarray(ivBytes + tagBytes)),
        decipher.final(),
      ]).toString('utf8');
    },

    /** The secret part of a customer's link. Nothing about it is stored. */
    linkToken(quoteId: string, version: number): string {
      const id = Buffer.from(quoteId.replaceAll('-', ''), 'hex');
      return Buffer.concat([id, macOf(id, version)]).toString('base64url');
    },

    /** The quote a link names, which `isLinkValid` still has to check. */
    quoteOfLink(token: string): string | undefined {
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length !== idBytes + macBytes) return undefined;
      const hex = bytes.subarray(0, idBytes).toString('hex');
      return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    },

    isLinkValid(token: string, version: number): boolean {
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length !== idBytes + macBytes) return false;
      return timingSafeEqual(
        bytes.subarray(idBytes),
        macOf(bytes.subarray(0, idBytes), version)
      );
    },
  };
}
