// Describes what agents may call, for the SDK their programs use. After a
// change to such a route, write it again and regenerate the SDK:
//   npm run openapi && (cd ../../packages/sdk && bun run sync-specs && bun run generate)
import { z } from 'zod';
import {
  accessSchema,
  companySalesSchema,
  forecastMonthsSchema,
  priceAnswerSchema,
  priceRequestSchema,
  priceSchema,
  quoteDetailsSchema,
  quoteListSchema,
  quoteSummarySchema,
  settingsAnswerSchema,
  storedCatalogSchema,
} from './shared/api.ts';
import { catalogSchema, selectionSchema } from './shared/catalog.ts';
import { createQuoteSchema, saveQuoteSchema } from './shared/quote.ts';
import {
  deviceDetailsSchema,
  deviceSchema,
  orderDetailsSchema,
  orderSummarySchema,
  productSchema,
  stockSchema,
} from './shared/stock.ts';

type Operation = {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  name: string;
  summary: string;
  body?: [string, z.ZodType];
  answer: [string, z.ZodType];
};

const quoteDetails: Operation['answer'] = [
  'SalesQuoteDetails',
  quoteDetailsSchema,
];

export const agentOperations: Operation[] = [
  {
    method: 'GET',
    path: '/sales/access',
    name: 'getSalesAccess',
    summary: 'What the acting person may use.',
    answer: ['SalesAccess', accessSchema],
  },
  {
    method: 'GET',
    path: '/sales/catalog',
    name: 'getSalesCatalog',
    summary: 'Every plan, item, discount and promotion. Amounts are net cents.',
    answer: ['SalesCatalogAnswer', storedCatalogSchema],
  },
  {
    method: 'POST',
    path: '/sales/price',
    name: 'priceSalesSelection',
    summary: 'Calculates a selection with today\u2019s prices. Stores nothing.',
    body: ['SalesPriceRequest', priceRequestSchema],
    answer: ['SalesPriceAnswer', priceAnswerSchema],
  },
  {
    method: 'GET',
    path: '/sales/settings',
    name: 'getSalesSettings',
    summary: 'Company details, numbering and terms of the quotes.',
    answer: ['SalesSettingsAnswer', settingsAnswerSchema],
  },
  {
    method: 'GET',
    path: '/sales/quotes',
    name: 'listSalesQuotes',
    summary: 'The team\u2019s quotes, newest first.',
    answer: ['SalesQuoteList', quoteListSchema],
  },
  {
    method: 'POST',
    path: '/sales/quotes',
    name: 'createSalesQuote',
    summary: 'Drafts a quote for a company. Only a person can send it.',
    body: ['SalesQuoteCreate', createQuoteSchema],
    answer: quoteDetails,
  },
  {
    method: 'GET',
    path: '/sales/quotes/:id',
    name: 'getSalesQuote',
    summary: 'A quote with its selection, price and history.',
    answer: quoteDetails,
  },
  {
    method: 'PUT',
    path: '/sales/quotes/:id',
    name: 'saveSalesQuote',
    summary: 'Replaces the content of a draft.',
    body: ['SalesQuoteSave', saveQuoteSchema],
    answer: quoteDetails,
  },
  {
    method: 'GET',
    path: '/sales/companies/:id',
    name: 'getCompanySales',
    summary: 'A company\u2019s quotes, orders and devices.',
    answer: ['CompanySales', companySalesSchema],
  },
  {
    method: 'GET',
    path: '/sales/stock',
    name: 'getSalesStock',
    summary: 'Products, orders and devices.',
    answer: ['SalesStock', stockSchema],
  },
  {
    method: 'GET',
    path: '/sales/orders/:id',
    name: 'getSalesOrder',
    summary: 'An order with its address, parcel and serial numbers.',
    answer: ['SalesOrderDetails', orderDetailsSchema],
  },
  {
    method: 'GET',
    path: '/sales/devices/:id',
    name: 'getSalesDevice',
    summary: 'A device with where it has been.',
    answer: ['SalesDeviceDetails', deviceDetailsSchema],
  },
  {
    method: 'GET',
    path: '/sales/forecast/months',
    name: 'getSalesForecast',
    summary: 'Expected revenue for the next twelve months, in net cents.',
    answer: ['SalesForecast', forecastMonthsSchema],
  },
];

const reference = (name: string) => `#/components/schemas/${name}`;
const jsonContent = (name: string) => ({
  'application/json': { schema: { $ref: reference(name) } },
});

export function openApiDocument() {
  const answers = z
    .registry<{ id: string }>()
    .add(catalogSchema, { id: 'SalesCatalog' })
    .add(selectionSchema, { id: 'SalesSelection' })
    .add(priceSchema, { id: 'SalesPrice' })
    .add(quoteSummarySchema, { id: 'SalesQuote' })
    .add(productSchema, { id: 'SalesProduct' })
    .add(orderSummarySchema, { id: 'SalesOrder' })
    .add(deviceSchema, { id: 'SalesDevice' });
  const bodies = z.registry<{ id: string }>();
  const paths: Record<string, Record<string, object>> = {};
  for (const { method, path, name, summary, body, answer } of agentOperations) {
    if (!answers.has(answer[1])) answers.add(answer[1], { id: answer[0] });
    if (body) bodies.add(body[1], { id: body[0] });
    const template = path.replace(':id', '{id}');
    paths[template] = {
      ...paths[template],
      [method.toLowerCase()]: {
        operationId: name,
        summary,
        ...(path.includes(':id') && {
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
        }),
        ...(body && {
          requestBody: { required: true, content: jsonContent(body[0]) },
        }),
        responses: {
          200: { description: 'OK', content: jsonContent(answer[0]) },
          default: {
            description: 'Refused',
            content: jsonContent('SalesRefusal'),
          },
        },
      },
    };
  }
  answers.add(z.object({ code: z.string(), message: z.string() }), {
    id: 'SalesRefusal',
  });
  // A body may leave out what has a default; an answer always holds it.
  const schemas = {
    ...z.toJSONSchema(answers, { uri: reference, io: 'output' }).schemas,
    ...z.toJSONSchema(bodies, { uri: reference, io: 'input' }).schemas,
  };
  return {
    openapi: '3.1.0',
    info: { title: 'workspace_sales', version: '1.0.0' },
    paths,
    components: {
      schemas: Object.fromEntries(
        Object.entries(schemas).map(([name, { $schema, $id, ...schema }]) => [
          name,
          schema,
        ])
      ),
    },
  };
}

if (import.meta.main)
  process.stdout.write(`${JSON.stringify(openApiDocument(), null, 2)}\n`);
