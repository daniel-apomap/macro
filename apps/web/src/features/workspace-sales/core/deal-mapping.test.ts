import { describe, expect, it } from 'vitest';
import { guessMapping, withStageField } from './deal-mapping';
import type { Pipeline } from './quote';

const field = (
  name: string,
  type: string,
  options: string[] = [],
  currencyField?: string
) => ({ name, type, options, currencyField });

const pipeline = (fields: Pipeline['fields']): Pipeline => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Sales',
  fields,
});

describe('guessMapping', () => {
  it('finds the stage, the amount and its currency by their usual names', () => {
    const mapping = guessMapping(
      pipeline([
        field('Priority', 'select', ['High', 'Low']),
        field('Stage', 'select', [
          'Lead',
          'Quote sent',
          'Trial',
          'Won',
          'Lost',
        ]),
        field('Units', 'number'),
        field('Amount', 'number', [], 'Amount currency'),
      ])
    );
    expect(mapping).toMatchObject({
      stageField: 'Stage',
      amountField: 'Amount',
      currencyField: 'Amount currency',
      stages: { sent: 'Quote sent', trial: 'Trial', won: 'Won', lost: 'Lost' },
    });
  });

  it('leaves out what a pipeline has no name for', () => {
    const mapping = guessMapping(
      pipeline([field('Phase', 'select', ['Angebot raus', 'Gewonnen'])])
    );
    expect(mapping).toMatchObject({
      stageField: 'Phase',
      amountField: '',
      currencyField: '',
      stages: { sent: 'Angebot raus', trial: '', won: 'Gewonnen', lost: '' },
    });
  });

  it('offers nothing for a pipeline without stages', () => {
    expect(guessMapping(pipeline([field('Name', 'text')]))).toBeUndefined();
  });

  it('guesses the stages again for another stage field', () => {
    const sales = pipeline([
      field('Stage', 'select', ['Won']),
      field('Result', 'select', ['Signed', 'Declined']),
    ]);
    const mapping = guessMapping(sales);
    if (!mapping) throw new Error('Expected a mapping');
    expect(withStageField(mapping, sales, 'Result').stages).toEqual({
      sent: '',
      trial: '',
      won: 'Signed',
      lost: 'Declined',
    });
  });
});
