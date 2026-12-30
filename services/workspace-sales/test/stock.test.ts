// From a signed quote to a parcel and back. See workspace.ts for what this needs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { Product, Stock } from '../shared/stock.ts';
import {
  choice,
  draft,
  recipient,
  salesTeam,
  settings,
  strokes,
} from './sales-team.ts';

const product = (name: string, more: object = {}) => ({
  name,
  supplier: 'Wholesale',
  purchasePrice: 1000,
  minimum: 2,
  hasSerials: false,
  isActive: true,
  items: [],
  ...more,
});

/** The sales team with readers (serial numbers) and covers on the shelf. */
async function warehouse(t: TestContext) {
  const team = await salesTeam(t);
  const { manager, browser } = team;
  const stock = async (): Promise<Stock> => {
    const answer = await browser(manager, 'GET', '/sales/stock');
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const post = (path: string, body: object = {}) =>
    browser(manager, 'POST', `/sales/${path}`, body);
  const ok = async (path: string, body: object = {}) => {
    const answer = await post(path, body);
    assert.equal(answer.status, 200, `${path}: ${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  await ok(
    'products',
    product('Reader', {
      hasSerials: true,
      items: [{ itemId: 'reader', quantity: 1 }],
    })
  );
  await ok(
    'products',
    product('Cover', {
      supplier: 'Textiles',
      items: [{ itemId: 'cover', quantity: 2 }],
    })
  );
  const named = async (name: string): Promise<Product> => {
    const found = (await stock()).products.find((entry) => entry.name === name);
    assert.ok(found);
    return found;
  };
  const reader = await named('Reader');
  const cover = await named('Cover');
  await ok(`products/${reader.id}/count`, { counted: 3, note: 'First count' });
  await ok(`products/${cover.id}/count`, { counted: 10, note: 'First count' });

  /** A signed quote for these items, and the order it led to. */
  const sell = async (items: ReturnType<typeof choice>[]) => {
    const quote = await team.send(
      manager,
      await team.create(manager, { selection: { ...draft.selection, items } })
    );
    const signed = await team.visit(`${quote.link}/accept`, {
      name: 'Kim Example',
      strokes,
      options: [],
      net: quote.total.firstYear,
    });
    assert.equal(signed.status, 200, signed.text);
    const [order] = (await stock()).orders;
    assert.ok(order);
    return order;
  };
  const ship = (orderId: string, request: object) =>
    post(`orders/${orderId}/ship`, {
      lines: [],
      serials: [],
      recipient,
      carrier: { kind: 'dhl', size: 's' },
      ...request,
    });
  return { ...team, stock, post, ok, named, reader, cover, sell, ship };
}

test('a signed quote reserves its goods, and parcels take them off the shelf', async (t) => {
  const {
    sell,
    stock,
    named,
    ok,
    ship,
    reader,
    cover,
    browser,
    manager,
    deliver,
    macro,
  } = await warehouse(t);
  const order = await sell([choice('reader', 2), choice('cover', 3)]);
  assert.equal(order.number, 'B-0001');
  assert.equal(order.status, 'new');
  // One cover item ships two covers.
  assert.deepEqual(
    order.lines.map(({ name, quantity }) => [name, quantity]),
    [
      ['Cover', 6],
      ['Reader', 2],
    ]
  );
  assert.deepEqual(
    [(await named('Reader')).reserved, (await named('Cover')).reserved],
    [2, 6]
  );

  await ok(`orders/${order.id}/release`);
  const lines = [
    { productId: reader.id, quantity: 1 },
    { productId: cover.id, quantity: 6 },
  ];
  const unscanned = await ship(order.id, { lines });
  assert.equal(unscanned.body.code, 'serials_missing');
  const shipped = await ship(order.id, {
    lines,
    serials: [{ productId: reader.id, serial: ' v3-001 ' }],
  });
  assert.equal(shipped.status, 200, JSON.stringify(shipped.body));
  assert.equal(shipped.body.status, 'shipped');
  assert.equal(shipped.body.isSample, true);
  assert.deepEqual(shipped.body.serials, [
    { productId: reader.id, serial: 'V3-001' },
  ]);

  // The second reader follows in an order of its own.
  assert.equal(shipped.body.rest.number, 'B-0002');
  const { orders, devices } = await stock();
  assert.deepEqual(
    orders[0]?.lines.map(({ name, quantity }) => [name, quantity]),
    [['Reader', 1]]
  );
  assert.deepEqual(
    [(await named('Reader')).onHand, (await named('Cover')).onHand],
    [2, 4]
  );
  assert.deepEqual(
    devices.map(({ serial, status, companyName }) => [
      serial,
      status,
      companyName,
    ]),
    [['V3-001', 'in_use', recipient.company]]
  );

  const label = await browser(
    manager,
    'GET',
    `/sales/orders/${order.id}/label`
  );
  assert.equal(label.status, 200);
  // A sample label sends nothing, so the customer hears nothing of it.
  await deliver();
  const mails = macro.requests.filter(({ path }) => path === '/email/messages');
  assert.equal(mails.length, 1);
  assert.match(JSON.stringify(mails), /unterschriebenes Angebot/);
  await ok(`orders/${order.id}/pay`);
  assert.equal((await ship(order.id, { lines })).body.code, 'order_changed');
});

test('a serial number never moves to another customer by itself', async (t) => {
  const { sell, ship, reader, stock, ok, post, named } = await warehouse(t);
  const lines = [{ productId: reader.id, quantity: 1 }];
  const serials = [{ productId: reader.id, serial: 'V3-001' }];
  const first = await sell([choice('reader')]);
  assert.equal((await ship(first.id, { lines, serials })).status, 200);
  const second = await sell([choice('reader')]);
  assert.equal(
    (await ship(second.id, { lines, serials })).body.code,
    'serial_taken'
  );

  const [device] = (await stock()).devices;
  assert.ok(device);
  const move = (status: string) =>
    post(`devices/${device.id}/status`, { status, note: '' });
  assert.equal((await move('in_stock')).body.code, 'device_changed');
  for (const status of ['return_requested', 'returning', 'in_stock'])
    assert.equal((await move(status)).status, 200);
  assert.equal((await named('Reader')).onHand, 3);
  assert.equal((await ship(second.id, { lines, serials })).status, 200);

  const { events } = (
    await post(`devices/${device.id}/status`, {
      status: 'broken',
      note: 'Dropped',
    })
  ).body;
  assert.deepEqual(
    events.map((event: { status: string; orderNumber: string | null }) => [
      event.status,
      event.orderNumber,
    ]),
    [
      ['broken', null],
      ['in_use', 'B-0002'],
      ['in_stock', null],
      ['returning', null],
      ['return_requested', null],
      ['in_use', 'B-0001'],
    ]
  );
  await ok('devices', {
    productId: reader.id,
    serial: 'old-7',
    company: { id: randomUUID(), name: 'Old customer' },
  });
  assert.equal(
    (
      await post('devices', {
        productId: reader.id,
        serial: 'OLD-7',
        company: null,
      })
    ).body.code,
    'serial_taken'
  );
});

test('a DHL label is ordered once, and taken back when booking fails', async (t) => {
  const {
    sell,
    ship,
    reader,
    cover,
    ok,
    post,
    dhl,
    save,
    browser,
    manager,
    macro,
    deliver,
    owner,
  } = await warehouse(t);
  const live = {
    ...settings,
    dhl: {
      mode: 'live',
      labelFormat: '910-300-400',
      billingNumber: '33333333330101',
    },
  };
  await save(live, 1);
  const order = await sell([choice('cover', 1)]);
  const lines = [{ productId: cover.id, quantity: 2 }];
  assert.equal((await ship(order.id, { lines })).body.code, 'dhl_missing');
  await browser(manager, 'PUT', '/sales/connections/dhl', {
    apiKey: 'key',
    apiSecret: 'secret',
    user: 'user',
    password: 'pass',
  });
  await ok('connections/dhl/check');
  assert.equal(dhl.requests.at(-1)?.url.searchParams.get('validate'), 'true');

  dhl.refuseWith = 'Der Ort ist unbekannt.';
  const refused = await ship(order.id, { lines });
  assert.deepEqual(
    [refused.status, refused.body.code, refused.body.message],
    [502, 'dhl_refused', 'Der Ort ist unbekannt.']
  );
  dhl.refuseWith = undefined;

  // The shelf empties while DHL makes the label.
  dhl.onLabel = async () => {
    await owner.query(
      'UPDATE workspace_sales.products SET on_hand = 1 WHERE id = $1',
      [cover.id]
    );
  };
  assert.equal((await ship(order.id, { lines })).body.code, 'not_in_stock');
  const cancelled = dhl.requests.at(-1);
  assert.equal(cancelled?.method, 'DELETE');
  assert.equal(
    cancelled?.url.searchParams.get('shipment'),
    '00340434161094000001'
  );

  dhl.onLabel = async () => {};
  dhl.requests.length = 0;
  await ok(`products/${cover.id}/count`, { counted: 5, note: 'Found more' });
  const shipped = await ship(order.id, {
    lines,
    carrier: { kind: 'dhl', size: 'm', weight: 2500 },
  });
  assert.equal(shipped.status, 200, JSON.stringify(shipped.body));
  assert.equal(shipped.body.trackingNumber, '00340434161094000001');
  const [signIn, request] = dhl.requests;
  assert.equal(
    signIn?.url.href,
    'https://api-eu.dhl.com/parcel/de/account/auth/ropc/v1/token'
  );
  assert.deepEqual(signIn?.body, {
    grant_type: 'password',
    username: 'user',
    password: 'pass',
    client_id: 'key',
    client_secret: 'secret',
  });
  assert.equal(request?.url.pathname, '/parcel/de/shipping/v2/orders');
  assert.ok(request);
  const { shipments } = request.body as {
    shipments: Record<string, unknown>[];
  };
  assert.deepEqual(shipments[0], {
    product: 'V01PAK',
    billingNumber: '33333333330101',
    refNo: shipments[0]?.refNo,
    shipper: {
      name1: 'Example Ltd',
      addressStreet: 'Example Street 1',
      postalCode: '10115',
      city: 'Berlin',
      country: 'DEU',
    },
    consignee: {
      name1: 'Işık & Söhne',
      name2: 'Kim Example',
      addressStreet: 'Customer Road 2',
      postalCode: '20095',
      city: 'Hamburg',
      country: 'DEU',
    },
    details: {
      dim: { uom: 'cm', length: 38, width: 30, height: 14 },
      weight: { uom: 'g', value: 2500 },
    },
  });
  assert.match(String(shipments[0]?.refNo), /^B-0001-\d{8}$/);

  macro.requests.length = 0;
  await deliver();
  const mail = macro.requests.findLast(
    ({ path }) => path === '/email/messages'
  );
  assert.match(JSON.stringify(mail?.body), /00340434161094000001/);
  assert.equal(mail?.inbox, settings.mailbox.id);

  // Two people press the button at once: one label.
  const both = await sell([choice('reader')]);
  dhl.requests.length = 0;
  const parcel = {
    lines: [{ productId: reader.id, quantity: 1 }],
    serials: [{ productId: reader.id, serial: 'V3-9' }],
  };
  const answers = await Promise.all([
    ship(both.id, parcel),
    ship(both.id, parcel),
  ]);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(
    dhl.requests.filter(({ url }) => url.pathname.endsWith('/orders')).length,
    1
  );
  assert.equal(
    (await post(`orders/${both.id}/cancel`)).body.code,
    'order_changed'
  );
});

test('restocking goes to each supplier and is counted in as it arrives', async (t) => {
  const { ok, stock, reader, cover, named, post, create, send, manager } =
    await warehouse(t);
  // Open quotes are a hint for the buyer, not a reservation.
  await send(manager, await create(manager));
  assert.deepEqual(
    [(await named('Reader')).wanted, (await named('Reader')).reserved],
    [2, 0]
  );

  await ok('orders/supply', {
    lines: [
      { productId: reader.id, quantity: 5 },
      { productId: cover.id, quantity: 20 },
    ],
  });
  const { orders } = await stock();
  assert.deepEqual(
    orders.map(({ name, number, status }) => [name, number, status]).sort(),
    [
      ['Textiles', 'N-0002', 'ordered'],
      ['Wholesale', 'N-0001', 'ordered'],
    ]
  );
  assert.equal((await named('Reader')).incoming, 5);
  const supply = orders.find(({ name }) => name === 'Wholesale');
  assert.ok(supply);
  const receive = (quantity: number) =>
    post(`orders/${supply.id}/receive`, {
      lines: [{ productId: reader.id, quantity }],
    });
  assert.equal((await receive(3)).body.status, 'ordered');
  assert.deepEqual(
    [(await named('Reader')).onHand, (await named('Reader')).incoming],
    [6, 2]
  );
  assert.equal((await receive(3)).body.code, 'order_changed');
  assert.equal((await receive(2)).body.status, 'received');
  assert.equal((await named('Reader')).onHand, 8);
});

test('stock needs its own permission, and items without a product stay visible', async (t) => {
  const { seller, manager, browser, agent, sell, ok, named, companyId } =
    await warehouse(t);
  assert.equal(
    (await browser(seller, 'GET', '/sales/stock')).body.code,
    'no_permission'
  );
  assert.equal((await agent(manager, 'GET', '/sales/stock')).status, 200);
  const { id } = await named('Cover');
  assert.equal(
    (
      await agent(manager, 'POST', `/sales/products/${id}/count`, {
        counted: 1,
        note: 'x',
      })
    ).body.code,
    'needs_person'
  );

  await browser(manager, 'PUT', `/sales/products/${id}`, product('Cover'));
  const order = await sell([choice('cover', 3)]);
  assert.deepEqual(order.lines, []);
  const { body } = await browser(manager, 'GET', `/sales/orders/${order.id}`);
  assert.equal(body.note, '3 × Cover <b>');
  await ok(`orders/${order.id}/release`);

  // A seller sees the company's quotes and devices, not its orders.
  const { body: company } = await browser(
    seller,
    'GET',
    `/sales/companies/${companyId}`
  );
  assert.deepEqual([company.quotes.length, company.orders.length], [1, 0]);
});

test('the forecast follows quotes until their contract is billed', async (t) => {
  const {
    manager,
    seller,
    create,
    send,
    browser,
    agent,
    sell,
    billing,
    clock,
  } = await warehouse(t);
  clock.today = new Date().toISOString().slice(0, 10);
  const catalogOf = await browser(manager, 'GET', '/sales/catalog');
  assert.equal(catalogOf.status, 200);
  await send(manager, await create(manager));
  await sell([choice('cover', 1)]);
  const read = async () =>
    (await browser(manager, 'GET', '/sales/forecast')).body;
  const before = await read();
  assert.equal(before.billing, null);
  assert.deepEqual([before.open.length, before.won.length], [1, 1]);
  assert.deepEqual(
    [before.open[0].monthly, before.open[0].once],
    [5000, 81_000]
  );
  assert.equal(
    (await browser(seller, 'GET', '/sales/forecast')).body.code,
    'no_permission'
  );

  await browser(manager, 'PUT', '/sales/connections/stripe', {
    key: 'rk_test',
  });
  assert.equal(
    (await browser(manager, 'POST', '/sales/forecast/refresh', {})).body.code,
    'billing_unreachable'
  );
  billing.answer = async (url) =>
    Response.json({
      has_more: false,
      data: url.pathname.endsWith('/subscriptions')
        ? [
            {
              id: 'sub_1',
              status: 'active',
              start_date: Date.now() / 1000 + 86_400,
              customer: { email: 'KIM@customer.test' },
              items: {
                data: [
                  {
                    quantity: 1,
                    price: {
                      unit_amount_decimal: '5000',
                      recurring: {
                        interval: 'month',
                        interval_count: 1,
                        usage_type: 'licensed',
                      },
                    },
                  },
                ],
              },
            },
          ]
        : [],
    });
  assert.equal(
    (await browser(manager, 'POST', '/sales/forecast/refresh', {})).status,
    200
  );
  const after = await read();
  assert.equal(after.provider, 'stripe');
  assert.deepEqual([after.billing.contracts.length, after.won.length], [1, 0]);

  // An agent gets the result, without the customers behind it.
  const months = await agent(manager, 'GET', '/sales/forecast/months');
  assert.equal(months.status, 200);
  assert.equal(months.body.months.length, 12);
  assert.ok(months.body.expected > months.body.safe);
  assert.doesNotMatch(JSON.stringify(months.body), /customer\.test/i);
  assert.equal(
    (await agent(manager, 'GET', '/sales/forecast')).body.code,
    'needs_person'
  );
  await browser(manager, 'DELETE', '/sales/connections/stripe');
  await browser(manager, 'POST', '/sales/forecast/refresh', {});
  assert.equal((await read()).billing, null);
});
