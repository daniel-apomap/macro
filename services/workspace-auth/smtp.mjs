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

export async function deliverWorkspaceInvite(relay, from, to, link) {
  const result = await relay.sendMail({
    from,
    to: { address: to, name: '' },
    subject: 'Workspace team invitation',
    text: `Sign in with this email address to accept or decline your team invitation:\n\n${link}\n\nIf you do not have access yet, contact your workspace operator. This invitation does not enable sign-in.`,
  });
  if (
    result.accepted.length !== 1 ||
    result.accepted[0] !== to ||
    result.rejected.length
  ) {
    throw new Error('Invitation not accepted by SMTP relay');
  }
}
