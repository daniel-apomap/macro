import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { workspaceRelay } from '../smtp.mjs';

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
