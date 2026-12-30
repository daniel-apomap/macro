// A quote from draft to signature. See workspace.ts for what this needs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { catalog, draft, salesTeam, settings, strokes } from './sales-team.ts';
import { origin } from './workspace.ts';

test('only an authorized connected mailbox can be chosen, never a fallback', async (t) => {
  const { manager, seller, agent, browser, macro, act, create, owner } =
    await salesTeam(t);
  const { mailbox } = settings;
  assert.equal((await agent(manager, 'GET', '/sales/mailboxes')).status, 403);
  assert.equal((await browser(seller, 'GET', '/sales/mailboxes')).status, 403);
  assert.deepEqual((await browser(manager, 'GET', '/sales/mailboxes')).body, {
    mailboxes: [mailbox],
  });
  const forged = await browser(manager, 'PUT', '/sales/settings', {
    baseRevision: 1,
    settings: {
      ...settings,
      mailbox: { ...mailbox, email: 'other@example.test' },
    },
  });
  assert.equal(forged.body.code, 'mailbox_unavailable');
  await owner.query(`UPDATE workspace_sales.settings SET settings =
    jsonb_set(settings, '{company,sourceUrl}', '"https://old.example.test"')`);
  assert.deepEqual(
    (await browser(manager, 'GET', '/sales/settings')).body.settings,
    settings
  );
  const [link] = macro.links;
  assert.ok(link);
  link.needs_reauth = true;
  assert.deepEqual((await browser(manager, 'GET', '/sales/mailboxes')).body, {
    mailboxes: [],
  });
  const quote = await create(seller);
  const refused = await act(seller, quote, 'send', {
    version: quote.version,
    via: 'mail',
    mailbox,
    date: quote.today,
    catalogRevision: 1,
    settingsRevision: 1,
    mail: { subject: 'Quote', beforeLink: 'Hello', afterLink: '' },
    attachment: {
      draftId: randomUUID(),
      generation: 0,
      attachmentId: randomUUID(),
    },
  });
  assert.equal(refused.body.code, 'mailbox_unavailable');
  assert.equal(macro.submissions, 0);
});

test('email activates the offer, CRM and reminders only after provider confirmation', async (t) => {
  const { seller, create, act, deliver, macro, browser, owner, visit } =
    await salesTeam(t);
  const quote = await create(seller);
  const read = async () =>
    (await browser(seller, 'GET', `/sales/quotes/${quote.id}`)).body;
  const { mailbox } = settings;
  const mail = { subject: 'Offer', beforeLink: 'Here', afterLink: 'Thanks' };
  const attachment = {
    draftId: randomUUID(),
    generation: 0,
    attachmentId: randomUUID(),
  };
  const send = (version: number) =>
    act(seller, quote, 'send', {
      via: 'mail',
      version,
      mailbox,
      mail,
      attachment,
      date: quote.today,
      catalogRevision: 1,
      settingsRevision: 1,
    });
  const checkDelivery = async (result: string) => {
    macro.delivery = result;
    await owner.query(
      "UPDATE workspace_sales.tasks SET run_after = now() WHERE kind = 'quoteMail'"
    );
    await deliver();
  };
  assert.equal(
    (await act(seller, quote, 'send', { via: 'mail', version: quote.version }))
      .status,
    400
  );
  const queued = await send(quote.version);
  assert.equal(queued.body.mailPending, true);
  assert.equal(queued.body.link, null);
  assert.equal(queued.body.sentAt, null);
  assert.equal((await send(quote.version)).status, 409);
  await deliver();
  const submission = JSON.stringify(macro.requests.at(-1)?.body);
  assert.ok(submission.includes(attachment.attachmentId));
  assert.ok(submission.includes(mailbox.email));
  assert.ok(submission.includes(mailbox.id));
  const link = submission.match(
    /https:\/\/workspace.example.test\/offer\/[\w-]+/
  )?.[0];
  assert.ok(link);
  assert.equal((await visit(link)).status, 404);
  await checkDelivery('DELIVERY_UNCONFIRMED');
  assert.equal((await read()).status, 'draft');
  assert.equal(
    (
      await owner.query(
        "SELECT kind FROM workspace_sales.tasks WHERE kind IN ('deal', 'reminder')"
      )
    ).rowCount,
    0
  );
  await checkDelivery('CANCELLED');
  const cancelled = await read();
  assert.equal(cancelled.mailPending, false);
  assert.equal(cancelled.price, null);
  assert.equal(cancelled.sentAt, null);
  assert.equal(macro.submissions, 1);
  macro.delivery = null;
  await send(cancelled.version);
  await deliver();
  await checkDelivery('SENT');
  const sent = await read();
  assert.equal(sent.status, 'sent');
  assert.equal(sent.mailPending, false);
  assert.equal((await visit(sent.link)).status, 200);
  assert.equal((await visit(link)).status, 404);
  assert.equal(
    (
      await owner.query(
        "SELECT kind FROM workspace_sales.tasks WHERE kind IN ('deal', 'reminder')"
      )
    ).rowCount,
    2
  );
  assert.equal(macro.submissions, 2);
  macro.delivery = null;
  const followUp = await act(seller, quote, 'follow-up', {
    version: sent.version,
    mail,
    mailbox,
  });
  assert.equal(followUp.body.mailPending, true);
  await deliver();
  await checkDelivery('FAILED');
  assert.equal((await read()).events[0].kind, 'mail_failed');
  assert.equal((await read()).status, 'sent');
});

test('a quote is numbered, priced, sent and signed with an added option', async (t) => {
  const { seller, create, send, visit, browser, owner } = await salesTeam(t);

  const first = await create(seller);
  const second = await create(seller);
  assert.deepEqual([first.number, second.number], ['A-0001', 'A-0002']);
  assert.equal(first.validUntil, '2027-01-29');
  assert.equal(first.link, null);
  // 12 × 50 + 2 × 400 + 10 shipping; the cover is only an option.
  assert.equal(first.total.firstYear, 141_000);

  const sent = await send(seller, first);
  assert.match(
    sent.link,
    /^https:\/\/workspace\.example\.test\/offer\/[\w-]{43}$/
  );

  const page = await visit(sent.link);
  assert.equal(page.status, 200);
  assert.match(
    page.headers.get('content-security-policy') ?? '',
    /default-src 'none'/
  );
  assert.match(page.text, /Işık &amp; Söhne/);
  assert.match(page.text, /Cover &lt;b&gt;/);
  assert.match(page.text, /1\.410,00\s€/);
  assert.doesNotMatch(page.text, /Cover <b>/);

  await visit(`${sent.link}/seen`, {});
  await visit(`${sent.link}/seen`, {});
  assert.equal(
    (await browser(seller, 'GET', `/sales/quotes/${first.id}`)).body.views,
    1
  );

  const priced = await visit(`${sent.link}/price`, {
    options: ['cover', 'unknown'],
  });
  const { net: shown, netCents: net } = JSON.parse(priced.text);
  assert.match(shown, /^1\.430,00\s€$/);
  assert.equal(net, 143_000);

  // The total they saw must be the one they accept.
  const wrong = await visit(`${sent.link}/accept`, {
    name: 'Kim Example',
    strokes,
    options: [],
    net,
  });
  assert.equal(wrong.status, 409);
  const accepted = await visit(`${sent.link}/accept`, {
    name: 'Kim Example',
    strokes,
    options: ['cover'],
    net,
  });
  assert.equal(accepted.status, 200, accepted.text);
  const again = await visit(`${sent.link}/accept`, {
    name: 'Kim Example',
    strokes,
    options: ['cover'],
    net,
  });
  assert.equal(again.status, 409);

  const { body: signed } = await browser(
    seller,
    'GET',
    `/sales/quotes/${first.id}`
  );
  assert.equal(signed.status, 'accepted');
  assert.equal(signed.signerName, 'Kim Example');
  assert.equal(signed.total.firstYear, 143_000);
  assert.deepEqual(
    signed.events.map((event: { kind: string }) => event.kind),
    ['ordered', 'accepted', 'opened', 'sent', 'created']
  );
  assert.match((await visit(sent.link)).text, /Vielen Dank, Kim Example\./);

  const document = await visit(`${sent.link}/document`);
  assert.equal(document.headers.get('content-type'), 'application/pdf');
  assert.match(document.text, /^%PDF-/);
  const { rows } = await owner.query(
    'SELECT kind FROM workspace_sales.quote_documents ORDER BY kind'
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['offer', 'signed']
  );
});

test('a quote keeps its prices, and recalling it ends the link', async (t) => {
  const { manager, seller, create, send, act, visit, browser, clock } =
    await salesTeam(t);
  const quote = await create(seller);
  const sent = await send(seller, quote);

  const dearer = structuredClone(catalog);
  dearer.items[0]!.price = 99_900;
  await browser(manager, 'PUT', '/sales/catalog', {
    baseRevision: 1,
    catalog: dearer,
  });
  assert.match((await visit(sent.link)).text, /1\.410,00\s€/);

  // A sent quote cannot be edited behind the customer's back.
  const edit = await browser(seller, 'PUT', `/sales/quotes/${quote.id}`, {
    version: sent.version,
    draft: { ...draft, validUntil: '2027-01-20' },
  });
  assert.equal(edit.status, 409);

  const { body: recalled } = await act(seller, quote, 'recall');
  assert.equal(recalled.status, 'draft');
  assert.equal(recalled.total.firstYear, 60_000 + 2 * 99_900 + 1000);
  assert.equal((await visit(sent.link)).status, 404);

  const resent = await send(seller, recalled);
  assert.notEqual(resent.link, sent.link);
  assert.equal((await visit(sent.link)).status, 404);
  assert.equal((await visit(resent.link)).status, 200);

  // It can no longer be signed after its last day, until someone extends it.
  clock.today = '2027-01-30';
  const net = 260_800;
  const late = await visit(`${resent.link}/accept`, {
    name: 'Kim Example',
    strokes: null,
    options: [],
    net,
  });
  assert.equal(late.status, 409);
  assert.match((await visit(resent.link)).text, /abgelaufen/);
  const { body: extended } = await act(seller, quote, 'extend', {
    validUntil: '2027-02-10',
  });
  assert.equal(extended.validUntil, '2027-02-10');
  const signed = await visit(`${resent.link}/accept`, {
    name: 'Kim Example',
    strokes: null,
    options: [],
    net,
  });
  assert.equal(signed.status, 200, signed.text);
});

test('a signature moves the deal, tells the channel and mails the customer', async (t) => {
  const { manager, seller, save, create, send, act, visit, deliver, macro } =
    await salesTeam(t);
  const channel = { id: randomUUID(), name: 'sales' };
  const pipelineId = randomUUID();
  const stages = { sent: 'Offer', trial: 'Trial', won: 'Won', lost: 'Lost' };
  const deal = {
    pipelineId,
    stageField: 'Stage',
    amountField: 'Amount',
    currencyField: 'Amount currency',
    stages,
  };
  await save({ ...settings, channel, deal }, 1);
  assert.deepEqual(
    macro.requests.map(({ path, as }) => ({ path, as })),
    [{ path: `/dss/channels/${channel.id}/bots/scoped`, as: manager.id }]
  );
  macro.requests.length = 0;

  // A won deal of the same company is left alone.
  macro.deals = [
    {
      pipeline: { id: pipelineId },
      entries: [
        {
          entryId: randomUUID(),
          fields: { Stage: { type: 'labels', value: ['Won'] } },
        },
      ],
    },
  ];
  const quote = await create(seller);
  const sent = await send(seller, quote);
  await deliver();
  assert.deepEqual(macro.requests.at(-1), {
    method: 'POST',
    path: `/dss/crm/pipelines/${pipelineId}/entries`,
    as: seller.id,
    body: {
      allowDuplicates: true,
      entries: [
        {
          recordId: quote.companyId,
          set: [
            { field: 'Stage', value: 'Offer' },
            { field: 'Amount', value: '1410.00' },
            { field: 'Amount currency', value: 'EUR' },
          ],
        },
      ],
    },
  });

  macro.requests.length = 0;
  await visit(`${sent.link}/question`, { text: 'Does it *work* offline?' });
  await visit(`${sent.link}/accept`, {
    name: 'Kim Example',
    strokes,
    options: [],
    net: 141_000,
  });
  await deliver();
  const posted = (id: string, words: RegExp) =>
    macro.requests.filter(
      ({ path, body }) =>
        path === `/dss/channels/${id}/webhook` &&
        words.test(JSON.stringify(body))
    );
  const move = macro.requests.find(({ method }) => method === 'PATCH');
  const mail = macro.requests.find(({ path }) => path === '/email/messages');
  const question = /hat eine Frage.*Does it \\\\\*work\\\\\* offline\?/;
  assert.equal(posted(channel.id, question).length, 1);
  assert.equal(posted(macro.personalChannelId, question).length, 1);
  const [message] = posted(channel.id, /wurde unterschrieben/);
  assert.equal(posted(macro.personalChannelId, /unterschrieben/).length, 0);
  assert.deepEqual(move?.body, {
    updates: [
      {
        entryId: macro.dealId,
        set: [
          { field: 'Stage', value: 'Trial' },
          { field: 'Amount', value: '1410.00' },
          { field: 'Amount currency', value: 'EUR' },
        ],
      },
    ],
  });
  assert.equal(message?.as, null);
  // The channel has more readers than the quote, so it never names a price.
  assert.match(
    JSON.stringify(message?.body),
    /A\\\\-0001.*wurde unterschrieben/
  );
  assert.doesNotMatch(JSON.stringify(message?.body), /1\.?410/);
  assert.equal(mail?.as, seller.id);
  assert.equal(mail?.inbox, settings.mailbox.id);
  assert.match(JSON.stringify(mail?.body), /kim@customer\.test/);

  // Declining the next one closes its deal.
  macro.requests.length = 0;
  const other = await send(seller, await create(seller));
  await act(seller, other, 'decline', { reason: 'Too expensive' });
  await deliver();
  assert.match(JSON.stringify(macro.requests.at(-1)?.body), /"value":"Lost"/);
});

test('without a team channel the owner hears of questions and signatures', async (t) => {
  const { seller, create, send, visit, macro, deliver } = await salesTeam(t);
  const sent = await send(seller, await create(seller));
  macro.failWith = 503;
  await visit(`${sent.link}/question`, { text: 'Is it blue?' });
  await deliver();
  macro.failWith = undefined;
  macro.requests.length = 0;
  await visit(`${sent.link}/question`, { text: 'Or red?' });
  await deliver();
  await visit(`${sent.link}/accept`, {
    name: 'Kim Example',
    strokes,
    options: [],
    net: 141_000,
  });
  await deliver();

  const own = `/dss/channels/${macro.personalChannelId}`;
  const asked = macro.requests.filter(({ path }) =>
    path.startsWith('/dss/channels')
  );
  assert.deepEqual(
    asked.map(({ path, as }) => ({ path, as })),
    [
      { path: '/dss/channels', as: seller.id },
      { path: `${own}/bots/scoped`, as: seller.id },
      { path: `${own}/webhook`, as: null },
      { path: `${own}/webhook`, as: null },
    ]
  );
  assert.deepEqual(asked[0]?.body, {
    channel_type: 'private',
    name: 'Meine Angebote',
    participants: [],
  });
  assert.match(JSON.stringify(asked[2]?.body), /Or red\?/);
  assert.match(JSON.stringify(asked[3]?.body), /wurde unterschrieben/);
});

test('a quote started from a deal moves that deal, also in a free-form pipeline', async (t) => {
  const { seller, companyId, save, browser, send, macro, deliver } =
    await salesTeam(t);
  const pipelineId = randomUUID();
  const stages = { sent: 'Offer', trial: '', won: 'Won', lost: 'Lost' };
  await save(
    {
      ...settings,
      deal: {
        pipelineId,
        stageField: 'Stage',
        amountField: '',
        currencyField: '',
        stages,
      },
    },
    1
  );
  const start = (entryId: string) =>
    browser(seller, 'POST', '/sales/quotes', {
      companyId,
      draft,
      deal: { pipelineId, entryId },
    });
  assert.equal((await start(randomUUID())).body.code, 'unknown_deal');
  await send(seller, (await start(macro.dealId)).body);
  await deliver();
  assert.deepEqual(macro.requests.at(-1)?.body, {
    updates: [
      {
        entryId: macro.dealId,
        set: [{ field: 'Stage', value: 'Offer' }],
      },
    ],
  });

  // Without a deal, the new row is named after the company.
  macro.pipelines = [
    {
      id: pipelineId,
      name: 'Deals',
      recordType: null,
      fields: [{ name: 'Name', type: 'text', options: [] }],
    },
  ];
  const { body: other } = await browser(seller, 'POST', '/sales/quotes', {
    companyId,
    draft,
  });
  await send(seller, other);
  await deliver();
  assert.deepEqual(macro.requests.at(-1)?.body, {
    allowDuplicates: true,
    entries: [
      {
        set: [
          { field: 'Name', value: draft.recipient.company },
          { field: 'Stage', value: 'Offer' },
        ],
      },
    ],
  });
});

test('a hand-over is tried again, given up visibly and can be repeated', async (t) => {
  const { seller, save, create, send, act, macro, deliver, owner } =
    await salesTeam(t);
  const stages = { sent: 'Offer', trial: '', won: 'Won', lost: 'Lost' };
  await save(
    {
      ...settings,
      deal: {
        pipelineId: randomUUID(),
        stageField: 'Stage',
        amountField: '',
        currencyField: '',
        stages,
      },
    },
    1
  );
  const quote = await send(seller, await create(seller));

  macro.failWith = 503;
  await deliver();
  const waiting = await owner.query(
    "SELECT status, attempts, last_error, run_after > now() AS later FROM workspace_sales.tasks WHERE kind = 'deal'"
  );
  assert.deepEqual(waiting.rows, [
    { status: 'waiting', attempts: 1, last_error: 'http_503', later: true },
  ]);
  assert.equal(await deliver(), 0);

  await owner.query(
    "UPDATE workspace_sales.tasks SET attempts = 7, run_after = now() WHERE kind = 'deal'"
  );
  await deliver();
  macro.failWith = undefined;
  const { body } = await act(seller, quote, 'retry');
  assert.deepEqual(body.failedTasks, []);
  await deliver();
  const done = await owner.query(
    "SELECT status FROM workspace_sales.tasks WHERE kind = 'deal'"
  );
  assert.deepEqual(done.rows, [{ status: 'done' }]);
});

test('discounts need their permission, and an agent only drafts', async (t) => {
  const { manager, seller, companyId, create, act, browser, agent } =
    await salesTeam(t);
  const discounted = {
    ...draft,
    selection: {
      ...draft.selection,
      onceDiscount: { kind: 'percent', percent: 10 },
    },
  };
  const refused = await browser(seller, 'POST', '/sales/quotes', {
    companyId,
    draft: discounted,
  });
  assert.equal(refused.body.code, 'no_permission');
  const quote = await create(manager, discounted);

  // The seller may go on with a discount someone else gave, not change it.
  const kept = await browser(seller, 'PUT', `/sales/quotes/${quote.id}`, {
    version: quote.version,
    draft: { ...discounted, note: 'Hello', validUntil: '2027-01-20' },
  });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));

  const drafted = await agent(manager, 'POST', '/sales/quotes', {
    companyId,
    draft,
  });
  assert.equal(drafted.status, 200);
  assert.equal(drafted.body.events[0].byAgent, true);
  const agentDiscount = await agent(manager, 'POST', '/sales/quotes', {
    companyId,
    draft: discounted,
  });
  assert.equal(agentDiscount.body.code, 'needs_person');
  const sent = await agent(
    manager,
    'POST',
    `/sales/quotes/${drafted.body.id}/send`,
    { version: 1, via: 'link' }
  );
  assert.equal(sent.body.code, 'needs_person');

  const stale = await act(seller, quote, 'send', {
    version: quote.version,
    via: 'link',
  });
  assert.equal(stale.body.code, 'quote_changed');
});

test('an agent never gets the link to sign, and a limited run only reads', async (t) => {
  const { seller, companyId, create, act, agent } = await salesTeam(t);
  const quote = await create(seller, draft);
  const { body: sent } = await act(seller, quote, 'send', {
    version: quote.version,
    via: 'link',
  });
  assert.match(sent.link, /\/offer\//);
  const path = `/sales/quotes/${quote.id}`;
  const seen = await agent(seller, 'GET', path);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.link, null);
  const token = sent.link.split('/').at(-1);
  assert.ok(!JSON.stringify(seen.body).includes(token));

  for (const limits of [{ agent_scope: 'dry_run' }, { artifact_id: 'page' }]) {
    const read = await agent(seller, 'GET', '/sales/quotes', undefined, limits);
    assert.equal(read.status, 200);
    const { selection } = draft;
    const priced = await agent(
      seller,
      'POST',
      '/sales/price',
      { selection },
      limits
    );
    assert.equal(priced.status, 200, JSON.stringify(priced.body));
    const drafted = await agent(
      seller,
      'POST',
      '/sales/quotes',
      { companyId, draft },
      limits
    );
    assert.equal(drafted.body.code, 'read_only');
  }
});

test('a wrong link opens nothing, and nothing is stored that could rebuild one', async (t) => {
  const { seller, manager, create, send, visit, browser, owner } =
    await salesTeam(t);
  const sent = await send(seller, await create(seller));
  const token = sent.link.split('/').at(-1);
  const other = `${token.slice(0, -4)}${token.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;
  assert.equal((await visit(`${origin}/offer/${other}`)).status, 404);
  assert.equal((await visit(`${origin}/offer/x`)).status, 404);
  assert.equal((await visit(`${origin}/offer/${other}/document`)).status, 404);

  await browser(manager, 'PUT', '/sales/connections/stripe', {
    key: 'rk_test_secret',
  });
  const { body } = await browser(manager, 'GET', '/sales/settings');
  assert.deepEqual(body.connections, ['stripe']);
  assert.doesNotMatch(JSON.stringify(body), /rk_test/);
  const dump = await owner.query(
    `SELECT encode(sealed, 'escape') AS text FROM workspace_sales.connections
     UNION ALL SELECT to_jsonb(quote)::text FROM workspace_sales.quotes quote`
  );
  assert.doesNotMatch(JSON.stringify(dump.rows), /rk_test/);
  assert.ok(!JSON.stringify(dump.rows).includes(token));
});
