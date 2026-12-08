import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import {
  deliverEmployeeInvitation,
  employeeInvitation,
  invitationLanguage,
  workspaceRelay,
} from '../smtp.mjs';

test('SMTP submission refuses to authenticate or send without STARTTLS', async () => {
  const commands = [];
  const server = createServer((socket) => {
    socket.setEncoding('utf8');
    socket.write('220 localhost ESMTP ready\r\n');
    socket.on('data', (data) => {
      commands.push(data);
      if (data.startsWith('EHLO')) {
        socket.write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n');
      } else {
        socket.end('502 TLS unavailable\r\n');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const relay = workspaceRelay(
    `smtp://test:test@127.0.0.1:${server.address().port}`,
  );
  try {
    await assert.rejects(
      relay.sendMail({
        from: 'sender@example.test',
        to: 'recipient@example.test',
        subject: 'Delivery check',
        text: 'Not for plaintext delivery',
      }),
    );
    assert.ok(commands.some((line) => line.startsWith('STARTTLS')));
    assert.doesNotMatch(commands.join(''), /^(AUTH|MAIL FROM|RCPT TO|DATA)/im);
  } finally {
    relay.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('relay URL cannot override TLS or log supplied credentials', () => {
  for (const url of [
    'smtp://test:not-for-logs@localhost?ignoreTLS=true',
    'smtps://test:not-for-logs@localhost?tls.rejectUnauthorized=false',
    'malformed-not-for-logs',
  ]) {
    assert.throws(
      () => workspaceRelay(url),
      (err) =>
        err.message.includes('WORKSPACE_SMTP_URL') &&
        !err.message.includes('not-for-logs'),
    );
  }
});

test('employee invitations name the team, inviter, sign-in page, address and one-time code', () => {
  const fields = {
    firstName: 'Erika',
    inviter: 'Test Owner',
    team: 'Test team',
    signInUrl: 'https://workspace.example.test/app/login',
    email: 'employee@example.test',
  };
  const german = employeeInvitation({ language: 'de', ...fields });
  assert.equal(german.subject, 'Einladung zu Test team bei Macro');
  for (const line of [
    'Hallo Erika,',
    'Test Owner lädt Sie in das Team „Test team“ bei Macro ein.',
    'Anmelden: https://workspace.example.test/app/login',
    'Ihre Anmeldeadresse: employee@example.test',
    'Sie brauchen kein Passwort.',
    'einmaligen Anmeldecode per E-Mail',
  ])
    assert.ok(german.text.includes(line), line);

  const english = employeeInvitation({ language: 'en', ...fields });
  assert.equal(english.subject, "You're invited to Test team on Macro");
  for (const line of [
    'Hello Erika,',
    'Test Owner invited you to the Test team team on Macro.',
    'Sign in: https://workspace.example.test/app/login',
    'Your sign-in address: employee@example.test',
    "You don't need a password.",
    'one-time sign-in code',
  ])
    assert.ok(english.text.includes(line), line);

  // Without a first name the greeting stays generic; an unknown language
  // reads as English.
  const unnamed = employeeInvitation({
    language: 'fr',
    ...fields,
    firstName: undefined,
  });
  assert.match(unnamed.text, /^Hello,\n/);
});

test('the invitation follows the team language, then the inviter, then English', () => {
  assert.equal(invitationLanguage('de', 'en'), 'de');
  assert.equal(invitationLanguage('en', 'de'), 'en');
  assert.equal(invitationLanguage(null, 'de'), 'de');
  assert.equal(invitationLanguage(null, 'de-AT'), 'de');
  assert.equal(invitationLanguage('fr', 'de'), 'en');
  assert.equal(invitationLanguage(null, null), 'en');
  assert.equal(invitationLanguage(undefined, 'dev'), 'en');
});

test('an employee invitation succeeds only when the relay accepts exactly its recipient', async () => {
  const messages = [];
  const relay = (accepted, rejected = []) => ({
    sendMail: async (message) => {
      messages.push(message);
      return { accepted, rejected };
    },
  });
  const to = 'employee@example.test';
  const message = { subject: 'Subject', text: 'Body' };
  await deliverEmployeeInvitation(
    relay([to]),
    'workspace@example.test',
    to,
    message,
  );
  assert.deepEqual(messages, [
    {
      from: 'workspace@example.test',
      to: { address: to, name: '' },
      subject: 'Subject',
      text: 'Body',
    },
  ]);
  for (const [accepted, rejected] of [
    [[], []],
    [['other@example.test'], []],
    [[to, 'other@example.test'], []],
    [[to], ['other@example.test']],
  ]) {
    await assert.rejects(
      deliverEmployeeInvitation(
        relay(accepted, rejected),
        'workspace@example.test',
        to,
        message,
      ),
    );
  }
});
