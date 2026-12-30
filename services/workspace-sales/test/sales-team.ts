// A workspace that can sell: a catalogue, a company, a manager and a seller.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { quoteTasks } from '../quotes/handover.ts';
import { emptyCatalog } from '../shared/catalog.ts';
import { emptySelection } from '../shared/quote.ts';
import { defaultSettings } from '../shared/settings.ts';
import { orderTasks } from '../stock/handover.ts';
import { runDueTasks } from '../tasks.ts';
import { type Person, workspace } from './workspace.ts';

const item = {
  active: true,
  firstUnitPrice: null,
  planPrices: {},
  maxQuantity: null,
  extras: [],
  usage: null,
};
export const catalog = {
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
export const settings = {
  ...defaultSettings,
  mailbox: {
    id: '00000000-0000-4000-8000-000000000033',
    email: 'sales@example.test',
  },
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
export const recipient = {
  company: 'Işık & Söhne',
  contact: 'Kim Example',
  email: 'kim@customer.test',
  street: 'Customer Road 2',
  postalCode: '20095',
  city: 'Hamburg',
  country: 'DE',
};
export const choice = (itemId: string, quantity = 1, optional = false) => ({
  itemId,
  quantity,
  optional,
  extraQuantities: {},
});
export const draft = {
  recipient,
  selection: {
    ...emptySelection,
    planId: 'basic',
    items: [choice('reader', 2), choice('cover', 1, true)],
  },
  note: 'Thank you for the call.',
  discountReason: '',
};
export const strokes = [[10, 200, 200, 40, 400, 300]];

export async function salesTeam(t: TestContext) {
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
  space.macro.requests.length = 0;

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
  const deliver = () =>
    runDueTasks(space.pool, {
      ...quoteTasks(space.app),
      ...orderTasks(space.app),
    });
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
