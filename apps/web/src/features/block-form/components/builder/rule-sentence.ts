import { percentagePointsText } from '@app/features/database/core/column-inference';
import { formatLocale, t } from '@app/lib/i18n';
import { match } from 'ts-pattern';
import type {
  FormColumn,
  GateNode,
  GateRules,
  GateTest,
} from '../../core/form-model';

/** A date as rules read it: "Sep 1, 2026", in UTC like the stored value. */
function ruleDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(formatLocale(), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function joinOptions(labels: string[], conjunction: 'or' | 'and') {
  return new Intl.ListFormat(formatLocale(), {
    type: conjunction === 'and' ? 'conjunction' : 'disjunction',
  }).format(labels);
}

function testPhrase(test: GateTest, column: FormColumn | undefined): string {
  const optionLabel = (id: string) =>
    column?.options.find((option) => option.id === id)?.label ??
    t('formEditor.ruleRemovedOption');
  return match(test)
    .with({ kind: 'presence' }, ({ operator }) =>
      t(`formEditor.rulePresence_${operator}`)
    )
    .with({ kind: 'text' }, ({ operator, value }) =>
      t(`formEditor.ruleText_${operator}`, { value })
    )
    .with({ kind: 'number' }, ({ operator, value }) => {
      const locale = formatLocale();
      const displayed = column?.percentage
        ? Number(percentagePointsText(value)).toLocaleString(locale, {
            maximumSignificantDigits: 12,
          })
        : value.toLocaleString(locale, { maximumSignificantDigits: 21 });
      return t(`formEditor.ruleNumber_${operator}`, {
        value: column?.percentage
          ? t('formEditor.rulePercentage', { value: displayed })
          : displayed,
      });
    })
    .with({ kind: 'date' }, ({ operator, value }) =>
      t(`formEditor.ruleDate_${operator}`, { value: ruleDate(value) })
    )
    .with({ kind: 'dateRange' }, ({ operator, value }) =>
      t(`formEditor.ruleDateRange_${operator}`, { value: ruleDate(value) })
    )
    .with({ kind: 'checkbox' }, ({ checked }) =>
      checked ? t('formEditor.ruleChecked') : t('formEditor.ruleUnchecked')
    )
    .with({ kind: 'options' }, ({ operator, options }) =>
      t(`formEditor.ruleOptions_${operator}`, {
        value: joinOptions(
          options.map(optionLabel),
          operator === 'hasAll' ? 'and' : 'or'
        ),
      })
    )
    .with({ kind: 'entities' }, ({ operator, entities }) =>
      match(operator)
        .with('isAnyOf', 'hasAny', () =>
          t('formEditor.ruleEntitiesAny', { count: entities.length })
        )
        .with('isNoneOf', 'hasNone', () =>
          t('formEditor.ruleEntitiesNone', { count: entities.length })
        )
        .with('hasAll', () =>
          t('formEditor.ruleEntitiesAll', { count: entities.length })
        )
        .exhaustive()
    )
    .exhaustive();
}

function nodeSentence(
  node: GateNode,
  columns: ReadonlyMap<string, FormColumn>
): string {
  if (node.kind === 'group') return `(${groupSentence(node, columns)})`;
  const column = columns.get(node.column);
  return t('formEditor.ruleCondition', {
    question: column?.name ?? t('formEditor.ruleRemovedQuestion'),
    condition: testPhrase(node.test, column),
  });
}

function groupSentence(
  rules: GateRules,
  columns: ReadonlyMap<string, FormColumn>
): string {
  return rules.conditions
    .map((node) => nodeSentence(node, columns))
    .join(
      rules.conjunction === 'and'
        ? t('formEditor.ruleAnd')
        : t('formEditor.ruleOr')
    );
}

/** A gate's rules as one line: "IF Team is not Contractor AND Start date is before Sep 1, 2026". */
export function rulesSentence(
  rules: GateRules | null,
  columns: ReadonlyMap<string, FormColumn>
): string | undefined {
  if (!rules || rules.conditions.length === 0) return undefined;
  return t('formEditor.ruleIf', { conditions: groupSentence(rules, columns) });
}
