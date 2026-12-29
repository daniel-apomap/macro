// A quote from draft to signature. See workspace.ts for what this needs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import { quoteTasks } from '../quotes/handover.ts';
import { emptyCatalog } from '../shared/catalog.ts';
import { emptySelection } from '../shared/quote.ts';
import { defaultSettings } from '../shared/settings.ts';
import { runDueTasks } from '../tasks.ts';
import { origin, type Person, workspace } from './workspace.ts';

const item = {
  active: true,
  firstUnitPrice: null,
  planPrices: {},
  maxQuantity: null,
  extras: [],
  usage: null,
};
const catalog = {
  ...emptyCatalog,
  plans: [
    {
      id: 'basic',
      name: 'Basic',
      active: true,
      description: '',
      monthlyPrice: 6000,
      yearlyPrice: 5000,
      perSite: false,
      includedItemIds: [],
      usage: null,
    },
  ],
  items: [
    {
      ...item,
      id: 'reader',
      name: 'Reader',
      kind: 'device',
      price: 40000,
      billing: 'once',
      unit: 'device',
      ships: true,
    },
    {
      ...item,
      id: 'cover',
      name: 'Cover <b>',
      kind: 'accessory',
      price: 2000,
      billing: 'once',
      unit: 'piece',
      ships: true,
    },
  ],
  shippingPrice: 1000,
};
const settings = {
  ...defaultSettings,
  company: {
    ...defaultSettings.company,
    name: 'Example Ltd',
    street: 'Example Street 1',
    postalCode: '10115',
    city: 'Berlin',
    footer: 'Register 1234\nBank 5678',
    color: '#6d28d9',
  },
};
const recipient = {
  company: 'Işık & Söhne',
  contact: 'Kim Example',
  email: 'kim@customer.test',
  street: 'Customer Road 2',
  postalCode: '20095',
  city: 'Hamburg',
  country: 'DE',
};
const choice = (itemId: string, quantity = 1, optional = false) => ({
  itemId,
  quantity,
  optional,
  extraQuantities: {},
});
const draft = {
  recipient,
  selection: {
    ...emptySelection,
    planId: 'basic',
    items: [choice('reader', 2), choice('cover', 1, true)],
  },
  note: 'Thank you for the call.',
  discountReason: '',
};
const strokes = [[10, 200, 200, 40, 400, 300]];

/** A workspace with a catalogue, a company, a manager and a seller. */
async function salesTeam(t: TestContext) {
  const space = await workspace(t);
  const manager = await space.join('manager', 'owner');
  const seller = await space.join('seller', 'member');
  await space.owner.query(
    `INSERT INTO workspace_sales.access (user_id, team_id, quotes, stock, forecast, discounts, manage)
     VALUES ($1, $3, true, true, true, true, true), ($2, $3, true, false, false, false, false)`,
    [manager.id, seller.id, space.teamId]
  );
  const { browser } = space;
  const saved = await browser(manager, 'PUT', '/sales/catalog', {
    baseRevision: 0,
    catalog,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const save = async (next: object, baseRevision: number) => {
    const answer = await browser(manager, 'PUT', '/sales/settings', {
      baseRevision,
      settings: next,
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  await save(settings, 0);

  const companyId = randomUUID();
  const create = async (person: Person, more: object = {}) => {
    const answer = await browser(person, 'POST', '/sales/quotes', {
      companyId,
      draft: { ...draft, ...more },
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const act = (
    person: Person,
    quote: { id: string },
    action: string,
    body: object = {}
  ) => browser(person, 'POST', `/sales/quotes/${quote.id}/${action}`, body);
  const send = async (
    person: Person,
    quote: { id: string; version: number }
  ) => {
    const answer = await act(person, quote, 'send', {
      version: quote.version,
      via: 'link',
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const deliver = () => runDueTasks(space.pool, quoteTasks(space.app));
  return {
    ...space,
    manager,
    seller,
    companyId,
    save,
    create,
    act,
    send,
    deliver,
  };
}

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
    ['accepted', 'opened', 'sent', 'created']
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
  const [question, move, message, mail] = macro.requests;
  assert.match(
    JSON.stringify(question?.body),
    /hat eine Frage.*Does it \\\\\*work\\\\\* offline\?/
  );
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
  assert.match(JSON.stringify(mail?.body), /kim@customer\.test/);

  // Declining the next one closes its deal.
  macro.requests.length = 0;
  const other = await send(seller, await create(seller));
  await act(seller, other, 'decline', { reason: 'Too expensive' });
  await deliver();
  assert.match(JSON.stringify(macro.requests.at(-1)?.body), /"value":"Lost"/);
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
