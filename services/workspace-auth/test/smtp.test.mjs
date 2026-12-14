import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import test from 'node:test';
import pg from 'pg';
import { digestSubjects, sendDigests } from '../notification-digests.mjs';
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

test('digests require explicit opt-in and accept only distinct root UUIDs', () => {
  const subject = randomUUID();
  const env = {
    WORKSPACE_DIGEST_SUBJECTS: `${subject}, ${subject.toUpperCase()}`,
  };
  assert.deepEqual(digestSubjects({}), []);
  assert.deepEqual(digestSubjects(env), []);
  assert.deepEqual(
    digestSubjects({ ...env, WORKSPACE_NOTIFICATION_DIGESTS: '1' }),
    [],
  );
  env.WORKSPACE_NOTIFICATION_DIGESTS = 'true';
  assert.deepEqual(digestSubjects(env), [subject]);
  for (const invalid of ['', '*', 'user@example.test', `${subject},bad`])
    assert.throws(() =>
      digestSubjects({ ...env, WORKSPACE_DIGEST_SUBJECTS: invalid }),
    );
});

test('one failed lookup cannot send to an unbound address or stall another digest', async () => {
  const messages = [];
  const result = await sendDigests({
    subjects: [randomUUID(), randomUUID(), randomUUID()],
    authDb: {
      async query() {
        return { rows: [{ email: 'reader@example.test' }] };
      },
    },
    macroDb: {
      calls: 0,
      async query() {
        this.calls++;
        if (this.calls === 1) throw new Error('unavailable');
        return { rows: this.calls === 2 ? [] : [{ unread: 2 }] };
      },
    },
    relay: {
      async sendMail(message) {
        messages.push(message);
        return { accepted: ['other@example.test'], rejected: [] };
      },
    },
    from: 'sender@example.test',
    origin: 'https://workspace.example.test',
  });
  assert.deepEqual(result, { accepted: 0, skipped: 1, failed: 2 });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to.address, 'reader@example.test');
});

test(
  'digest claims only live recipients once, including after an ambiguous relay failure',
  {
    skip: !process.env.TEST_DATABASE_URL && 'needs disposable local PostgreSQL',
  },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL);
    assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname));
    const schema = `digest_${randomUUID().replaceAll('-', '')}`;
    const db = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema} -c timezone=UTC`,
    });
    await db.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await db.query(`DROP SCHEMA ${schema} CASCADE`);
      await db.end();
    });
    await db.query(
      readFileSync(new URL('./fixtures.sql', import.meta.url), 'utf8'),
    );
    await db.query(`
    CREATE TABLE "user" (id text PRIMARY KEY, email text, "emailVerified" boolean);
    CREATE TABLE channel_label (id uuid PRIMARY KEY);
  `);
    const migrations = new URL(
      '../../../crates/macro_db/macro_db_client/migrations/',
      import.meta.url,
    );
    for (const file of [
      '20260126170641_create_notification_tables.sql',
      '20260225154836_notification_filter_indexes.sql',
      '20260325181013_user_notification_type_preference.sql',
      '20260909141557_user_notification_state.up.sql',
      '20260926043014_entity_notification_snooze.sql',
      '20261005232413_add_notification_withdrawals.sql',
      '20261015202940_track_notification_publication.sql',
      '20261116230902_item_notification_mentions_only.sql',
      '20261118154344_channel_notification_settings.sql',
      '20261118160742_channel_section_notification_settings.sql',
    ])
      await db.query(readFileSync(new URL(file, migrations), 'utf8'));

    const subject = randomUUID();
    const email = 'reader@example.test';
    const id = `macro|${email}`;
    const channel = randomUUID();
    await db.query(`INSERT INTO "user" VALUES ($1, $2, true)`, [
      subject,
      email,
    ]);
    await db.query(`INSERT INTO macro_user (id, email) VALUES ($1, $2)`, [
      subject,
      email,
    ]);
    await db.query(
      `INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)`,
      [id, email, subject],
    );
    await db.query(
      `INSERT INTO macro_user_email_verification VALUES ($1, $2, true)`,
      [subject, email],
    );
    await db.query(
      `INSERT INTO team (id, owner_id, name, slug) VALUES (gen_random_uuid(), $1, 'Test', 'TEST')`,
      [id],
    );
    await db.query(
      `INSERT INTO team_user (user_id, team_id, team_role) SELECT owner_id, id, 'owner' FROM team`,
    );
    await db.query(
      `INSERT INTO comms_channels (id, team_id) SELECT $1, id FROM team`,
      [channel],
    );
    await db.query(
      `INSERT INTO comms_channel_participants (channel_id, user_id, role, joined_at)
    VALUES ($1, $2, 'owner', now() - interval '3 days')`,
      [channel, id],
    );
    await db.query(
      `
    WITH events AS (
      INSERT INTO notification (id, event_item_type, event_item_id, notification_event_type,
                                service_sender, metadata)
      SELECT gen_random_uuid(), 'channel', $1, kind, 'test', '{"private":"never disclose"}'
      FROM unnest(ARRAY['channel_mention','channel_message_send','new_email','unknown']) kind
      RETURNING id
    )
    INSERT INTO user_notification (user_id, notification_id, created_at)
    SELECT $2, id, current_date - interval '12 hours' FROM events`,
      [channel, id],
    );
    const messages = [];
    const job = {
      subjects: [subject],
      authDb: db,
      macroDb: db,
      origin: 'https://workspace.example.test',
      from: 'sender@example.test',
      relay: {
        async sendMail(message) {
          messages.push(message);
          return { accepted: [email], rejected: [] };
        },
      },
    };

    // Each change alone must suppress this digest, without consuming its claim.
    for (const change of [
      `UPDATE "user" SET "emailVerified" = false`,
      `UPDATE "user" SET id = gen_random_uuid()`,
      `UPDATE "User" SET "deactivatedAt" = now()`,
      `UPDATE "User" SET "isAgent" = true`,
      `UPDATE macro_user_email_verification SET is_verified = false`,
      `INSERT INTO "BlockedEmail" SELECT email FROM "User"`,
      `DELETE FROM team_user`,
      `UPDATE comms_channel_participants SET left_at = now()`,
      `UPDATE comms_channel_participants SET joined_at = now()`,
      `UPDATE user_notification SET state = 'seen'`,
      `UPDATE user_notification SET state = 'done'`,
      `UPDATE user_notification SET deleted_at = now()`,
      `UPDATE user_notification SET created_at = current_date`,
      `UPDATE user_notification SET created_at = current_date - 2`,
      `UPDATE user_notification SET user_id = 'macro|other@example.test'`,
      `UPDATE notification SET publication_complete = false`,
      `INSERT INTO notification_withdrawal SELECT id FROM notification`,
      `INSERT INTO user_mute_notification SELECT id FROM "User"`,
      `INSERT INTO notification_email_unsubscribe SELECT email FROM "User"`,
      `INSERT INTO user_notification_type_preference SELECT id, 'email-digest-notification' FROM "User"`,
      `INSERT INTO user_notification_item_unsubscribe (user_id, item_id, item_type, snoozed_until)
       SELECT user_id, channel_id::text, 'channel', now() + interval '1 hour' FROM comms_channel_participants`,
      `INSERT INTO user_channel_notification_setting (user_id, channel_id, disabled_event_types)
       SELECT user_id, channel_id, ARRAY['channel_mention','channel_message_send'] FROM comms_channel_participants`,
      `INSERT INTO user_channel_section_notification_setting (user_id, built_in_section, muted)
       SELECT id, 'team_channels', true FROM "User"`,
    ]) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query(change);
        const result = await sendDigests({
          ...job,
          authDb: client,
          macroDb: client,
        });
        assert.deepEqual(
          result,
          { accepted: 0, skipped: 1, failed: 0 },
          change,
        );
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }
    assert.equal(messages.length, 0);
    await db.query(
      `INSERT INTO user_notification_type_preference SELECT id, 'channel_message_send' FROM "User"`,
    );
    const runs = await Promise.all([sendDigests(job), sendDigests(job)]);
    assert.deepEqual(runs.map((r) => r.accepted).sort(), [0, 1]);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].to.address, email);
    assert.match(messages[0].text, /UTC\): 1\n/);
    assert.doesNotMatch(JSON.stringify(messages), /never disclose/);
    assert.equal((await sendDigests(job)).skipped, 1);

    await db.query(
      `UPDATE notification_email_sent SET sent_at = current_date - 1`,
    );
    const uncertain = {
      async sendMail() {
        throw new Error('lost acknowledgement');
      },
    };
    assert.equal((await sendDigests({ ...job, relay: uncertain })).failed, 1);
    assert.equal((await sendDigests(job)).skipped, 1);
    assert.equal(messages.length, 1);
  },
);
