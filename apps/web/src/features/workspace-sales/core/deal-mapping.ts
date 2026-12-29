import type { Pipeline, Settings } from './quote';

export type DealMapping = NonNullable<Settings['deal']>;
type Field = Pipeline['fields'][number];

/** The stages a quote can move its deal to, in the order they happen. */
export const dealSteps = ['sent', 'trial', 'won', 'lost'] as const;
export type DealStep = (typeof dealSteps)[number];

export const stageFields = (pipeline: Pipeline): Field[] =>
  pipeline.fields.filter((field) => field.type === 'select');

export const amountFields = (pipeline: Pipeline): Field[] =>
  pipeline.fields.filter((field) => field.type === 'number');

/** Words teams use for a step, most telling first. */
const usualNames: Record<DealStep, RegExp[]> = {
  sent: [/quote|angebot|proposal/i, /sent|gesendet/i],
  trial: [/trial|pilot|test/i],
  won: [/won|gewonnen/i, /customer|kunde|signed/i],
  lost: [/lost|verloren|declined|abgelehnt/i],
};

const findNamed = <T>(
  entries: T[],
  nameOf: (entry: T) => string,
  names: RegExp[]
): T | undefined => {
  for (const name of names) {
    const found = entries.find((entry) => name.test(nameOf(entry)));
    if (found) return found;
  }
  return undefined;
};

function guessStages(options: string[]): DealMapping['stages'] {
  const guess = (step: DealStep) =>
    findNamed(options, (option) => option, usualNames[step]) ?? '';
  return {
    sent: guess('sent'),
    trial: guess('trial'),
    won: guess('won'),
    lost: guess('lost'),
  };
}

/** A first mapping for a pipeline, from the names its team gave things. */
export function guessMapping(pipeline: Pipeline): DealMapping | undefined {
  const stages = stageFields(pipeline);
  const stage =
    findNamed(stages, (field) => field.name, [/stage|phase|status/i]) ??
    stages[0];
  if (!stage) return undefined;
  const numbers = amountFields(pipeline);
  const amount =
    numbers.find((field) => field.currencyField) ??
    findNamed(numbers, (field) => field.name, [/amount|value|betrag|wert/i]);
  return {
    pipelineId: pipeline.id,
    stageField: stage.name,
    amountField: amount?.name ?? '',
    currencyField: amount?.currencyField ?? '',
    stages: guessStages(stage.options),
  };
}

/** The mapping with another stage field, whose labels differ. */
export function withStageField(
  deal: DealMapping,
  pipeline: Pipeline,
  name: string
): DealMapping {
  const options =
    pipeline.fields.find((field) => field.name === name)?.options ?? [];
  return { ...deal, stageField: name, stages: guessStages(options) };
}
