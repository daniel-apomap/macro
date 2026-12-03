export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function reply(status, body, cookies = []) {
  const init = { status, headers: { 'cache-control': 'no-store' } };
  const res =
    body === undefined ? new Response(null, init) : Response.json(body, init);
  for (const cookie of cookies) res.headers.append('set-cookie', cookie);
  return res;
}

// Same-origin browser GETs often omit Origin. Navigations and embeds also
// send Lax cookies, so require affirmative fetch metadata, not just its absence.
export function isSameOriginFetch(req, origin) {
  const sentOrigin = req.headers.get('origin');
  return (
    (sentOrigin === null || sentOrigin === origin) &&
    req.headers.get('sec-fetch-site') === 'same-origin' &&
    ['cors', 'same-origin'].includes(req.headers.get('sec-fetch-mode')) &&
    req.headers.get('sec-fetch-dest') === 'empty'
  );
}

export function onlyFields(value, fields) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  ) {
    throw new RequestError(400, 'Unexpected request fields');
  }
  return value;
}

export async function jsonObject(req, fields) {
  const mediaType = req.headers.get('content-type')?.split(';')[0];
  if (mediaType?.trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Expected JSON');
  }
  let value;
  try {
    value = await req.json();
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
  return onlyFields(value, fields);
}

export const uuidSource =
  '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
export const uuidPattern = new RegExp(`^${uuidSource}$`, 'i');

export function queryFields(url, fields) {
  const values = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (!fields.includes(key) || Object.hasOwn(values, key)) {
      throw new RequestError(400, 'Unexpected query parameters');
    }
    values[key] = value;
  }
  return values;
}

// Wire values are the BCP 47 tags in model_user::Language.
const languages = new Set([
  'en',
  'de',
  'fr',
  'es',
  'it',
  'nl',
  'pt-PT',
  'sv',
  'da',
  'nb',
  'fi',
  'pl',
  'ru',
  'ja',
  'ko',
  'zh-Hans',
  'zh-Hant',
  'hi',
  'id',
  'vi',
  'th',
]);

export function languageChoice(language) {
  if (language !== null && !languages.has(language)) {
    throw new RequestError(400, 'Unsupported interface language');
  }
  return language;
}
