/** Length of newly issued email login codes. */
export const EMAIL_CODE_LENGTH = 8;

/** Seconds before the verify step offers to resend the code. */
export const RESEND_AFTER_SECONDS = 45;

/** Only the hosted generator has a transition period for shorter codes. */
export function isCompleteCode(
  code: string,
  selfhost = import.meta.env.MODE === 'selfhost'
) {
  if (selfhost)
    return code.length === EMAIL_CODE_LENGTH && /^[a-zA-Z0-9]+$/.test(code);
  return code.length >= 6 && code.length <= EMAIL_CODE_LENGTH;
}

/**
 * The session code the auth service appended to the return URL. A redirect
 * URL with duplicate `token` params yields an array; the last is the newest.
 */
export function sessionTokenParam(value: unknown): string | undefined {
  const token = Array.isArray(value) ? value[value.length - 1] : value;
  return typeof token === 'string' && token.length > 0 ? token : undefined;
}
