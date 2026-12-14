import nodemailer from 'nodemailer';

// Both transports verify the relay's certificate. With smtp:// the initial
// greeting is plaintext, but credentials and message data must wait for TLS.
// Do not pass the URL to Nodemailer: its query parameters configure TLS too.
export function workspaceRelay(value) {
  let options;
  try {
    const url = new URL(value);
    if (
      !['smtp:', 'smtps:'].includes(url.protocol) ||
      !url.hostname ||
      (url.pathname && url.pathname !== '/') ||
      url.search ||
      url.hash ||
      Boolean(url.username) !== Boolean(url.password)
    ) {
      throw new Error();
    }
    const secure = url.protocol === 'smtps:';
    options = {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || (secure ? 465 : 587)),
      secure,
      requireTLS: !secure,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
      ...(url.username && {
        auth: {
          user: decodeURIComponent(url.username),
          pass: decodeURIComponent(url.password),
        },
      }),
    };
  } catch {
    // URL parse errors can include the original credentials.
    throw new Error(
      'Invalid WORKSPACE_SMTP_URL: expected an SMTP relay URL without options',
    );
  }
  return nodemailer.createTransport(options);
}

// The relay must accept exactly this one recipient and reject none.
export async function deliverOne(relay, from, to, subject, text) {
  const result = await relay.sendMail({
    from,
    to: { address: to, name: '' },
    subject,
    text,
  });
  if (
    result.accepted.length !== 1 ||
    result.accepted[0] !== to ||
    result.rejected.length
  ) {
    throw new Error('Message not accepted by SMTP relay');
  }
}

export async function deliverWorkspaceInvite(relay, from, to, link) {
  await deliverOne(
    relay,
    from,
    to,
    'Workspace team invitation',
    `Sign in with this email address to accept or decline your team invitation:\n\n${link}\n\nIf you do not have access yet, contact your workspace operator. This invitation does not enable sign-in.`,
  );
}

// The invitation an employee receives for the account an admin created.
// Names and addresses are validated single-line values; Nodemailer encodes
// the subject, so none of them can add a header.
const employeeInvitations = {
  de: ({ firstName, inviter, team, signInUrl, email }) => ({
    subject: `Einladung zu ${team} bei Macro`,
    text: [
      firstName ? `Hallo ${firstName},` : 'Hallo,',
      '',
      `${inviter} lädt Sie in das Team „${team}“ bei Macro ein. Ihr Konto ist bereits eingerichtet.`,
      '',
      `Anmelden: ${signInUrl}`,
      `Ihre Anmeldeadresse: ${email}`,
      '',
      'Sie brauchen kein Passwort. Geben Sie auf der Anmeldeseite Ihre Adresse ein. Wir senden Ihnen dann einen einmaligen Anmeldecode per E-Mail, der fünf Minuten gültig ist.',
      '',
      `Falls Sie diese Einladung nicht erwartet haben, wenden Sie sich an ${inviter}.`,
    ].join('\n'),
  }),
  en: ({ firstName, inviter, team, signInUrl, email }) => ({
    subject: `You're invited to ${team} on Macro`,
    text: [
      firstName ? `Hello ${firstName},` : 'Hello,',
      '',
      `${inviter} invited you to the ${team} team on Macro. Your account is ready.`,
      '',
      `Sign in: ${signInUrl}`,
      `Your sign-in address: ${email}`,
      '',
      "You don't need a password. Enter your address on the sign-in page and we'll email you a one-time sign-in code that is valid for five minutes.",
      '',
      `If you weren't expecting this invitation, contact ${inviter}.`,
    ].join('\n'),
  }),
};

// German for a German team, or for a German-speaking inviter when the team
// has no language; English otherwise.
export function invitationLanguage(teamLanguage, inviterLanguage) {
  const language = teamLanguage ?? inviterLanguage;
  return typeof language === 'string' && /^de(-|$)/i.test(language)
    ? 'de'
    : 'en';
}

export function employeeInvitation({ language, ...fields }) {
  return employeeInvitations[language === 'de' ? 'de' : 'en'](fields);
}

export async function deliverEmployeeInvitation(relay, from, to, message) {
  await deliverOne(relay, from, to, message.subject, message.text);
}
