/**
 * Editing a view's typed filter tree and sort keys. A node is addressed by its
 * path of indexes from the root group; `[]` is the root.
 */

import { moveBeside } from '@app/components/list/columns/move-beside';
import { type TranslationKey, t } from '@app/lib/i18n';
import { match } from 'ts-pattern';
import type {
  Conjunction,
  DateOperator,
  DateRangeOperator,
  FilterCondition,
  FilterGroup,
  FilterNode,
  FilterTest,
  NumberOperator,
  PresenceOperator,
  SetOperator,
  SortDirection,
  SortKey,
  TextOperator,
  ValueKind,
} from '../../../lib/core/database-sql/generated/types';
import type { DatabaseViewColumn } from './database-view';

export type FilterPath = readonly number[];

type Condition = Extract<FilterNode, { kind: 'condition' }>;

/** A test without its value: what an operator menu chooses between. */
type FilterOperator =
  | { kind: 'presence'; operator: PresenceOperator }
  | { kind: 'text'; operator: TextOperator }
  | { kind: 'number'; operator: NumberOperator }
  | { kind: 'date'; operator: DateOperator }
  | { kind: 'dateRange'; operator: DateRangeOperator }
  | { kind: 'checkbox'; checked: boolean }
  | { kind: 'options'; operator: SetOperator };

type FilterOperatorChoice = {
  /** Stable across renders, for a select control. */
  id: string;
  label: string;
  operator: FilterOperator;
};

/** What a column holds, as filter tests tell values apart. */
function columnValueKind(column: DatabaseViewColumn): ValueKind {
  if (column.relation) return 'entities';
  return match(column.dataType)
    .returnType<ValueKind>()
    .with('STRING', 'LINK', () => 'text')
    .with('NUMBER', () => 'number')
    .with('DATE', () => 'date')
    .with('DATE_RANGE', () => 'dateRange')
    .with('BOOLEAN', () => 'checkbox')
    .with('SELECT_STRING', 'SELECT_NUMBER', 'TAG', () => 'options')
    .with('ENTITY', () => 'entities')
    .exhaustive(() => 'text');
}

function operatorId(test: FilterOperator | FilterTest): string {
  return 'checked' in test
    ? `checkbox:${test.checked}`
    : `${test.kind}:${test.operator}`;
}

function choice(
  labelKey: Extract<TranslationKey, `databaseEditor.filter${string}`>,
  operator: FilterOperator
): FilterOperatorChoice {
  return {
    id: operatorId(operator),
    get label() {
      return t(labelKey);
    },
    operator,
  };
}

const PRESENCE = [
  choice('databaseEditor.filterIsEmpty', {
    kind: 'presence',
    operator: 'isEmpty',
  }),
  choice('databaseEditor.filterIsNotEmpty', {
    kind: 'presence',
    operator: 'isNotEmpty',
  }),
];

/**
 * The tests a column offers. References only test whether they are empty:
 * their values are ids, which no menu here picks.
 */
export function filterOperators(
  column: DatabaseViewColumn
): FilterOperatorChoice[] {
  return match(columnValueKind(column))
    .returnType<FilterOperatorChoice[]>()
    .with('text', () => [
      choice('databaseEditor.filterContains', {
        kind: 'text',
        operator: 'contains',
      }),
      choice('databaseEditor.filterDoesNotContain', {
        kind: 'text',
        operator: 'doesNotContain',
      }),
      choice('databaseEditor.filterIs', { kind: 'text', operator: 'is' }),
      choice('databaseEditor.filterIsNot', { kind: 'text', operator: 'isNot' }),
      choice('databaseEditor.filterStartsWith', {
        kind: 'text',
        operator: 'startsWith',
      }),
      choice('databaseEditor.filterEndsWith', {
        kind: 'text',
        operator: 'endsWith',
      }),
      ...PRESENCE,
    ])
    .with('number', () => [
      choice('databaseEditor.filterIs', { kind: 'number', operator: 'is' }),
      choice('databaseEditor.filterIsNot', {
        kind: 'number',
        operator: 'isNot',
      }),
      choice('databaseEditor.filterGreaterThan', {
        kind: 'number',
        operator: 'greaterThan',
      }),
      choice('databaseEditor.filterAtLeast', {
        kind: 'number',
        operator: 'greaterThanOrEqual',
      }),
      choice('databaseEditor.filterLessThan', {
        kind: 'number',
        operator: 'lessThan',
      }),
      choice('databaseEditor.filterAtMost', {
        kind: 'number',
        operator: 'lessThanOrEqual',
      }),
      ...PRESENCE,
    ])
    .with('date', () => [
      choice('databaseEditor.filterBefore', {
        kind: 'date',
        operator: 'before',
      }),
      choice('databaseEditor.filterAfter', { kind: 'date', operator: 'after' }),
      choice('databaseEditor.filterOnOrBefore', {
        kind: 'date',
        operator: 'onOrBefore',
      }),
      choice('databaseEditor.filterOnOrAfter', {
        kind: 'date',
        operator: 'onOrAfter',
      }),
      ...PRESENCE,
    ])
    .with('dateRange', () => [
      choice('databaseEditor.filterContains', {
        kind: 'dateRange',
        operator: 'contains',
      }),
      choice('databaseEditor.filterDoesNotContain', {
        kind: 'dateRange',
        operator: 'doesNotContain',
      }),
      choice('databaseEditor.filterStartsAfter', {
        kind: 'dateRange',
        operator: 'startsAfter',
      }),
      choice('databaseEditor.filterStartsOnOrBefore', {
        kind: 'dateRange',
        operator: 'startsOnOrBefore',
      }),
      choice('databaseEditor.filterEndsBefore', {
        kind: 'dateRange',
        operator: 'endsBefore',
      }),
      choice('databaseEditor.filterEndsOnOrAfter', {
        kind: 'dateRange',
        operator: 'endsOnOrAfter',
      }),
      ...PRESENCE,
    ])
    .with('checkbox', () => [
      choice('databaseEditor.filterChecked', {
        kind: 'checkbox',
        checked: true,
      }),
      choice('databaseEditor.filterUnchecked', {
        kind: 'checkbox',
        checked: false,
      }),
    ])
    .with('options', () =>
      column.isMultiSelect
        ? [
            choice('databaseEditor.filterHasAny', {
              kind: 'options',
              operator: 'hasAny',
            }),
            choice('databaseEditor.filterHasAll', {
              kind: 'options',
              operator: 'hasAll',
            }),
            choice('databaseEditor.filterHasNone', {
              kind: 'options',
              operator: 'hasNone',
            }),
            ...PRESENCE,
          ]
        : [
            choice('databaseEditor.filterIsAnyOf', {
              kind: 'options',
              operator: 'isAnyOf',
            }),
            choice('databaseEditor.filterIsNoneOf', {
              kind: 'options',
              operator: 'isNoneOf',
            }),
            ...PRESENCE,
          ]
    )
    .with('entities', () => PRESENCE)
    .exhaustive();
}

/** The choice a test was made from, to show in its operator menu. */
export function operatorChoiceOf(
  column: DatabaseViewColumn,
  test: FilterTest
): FilterOperatorChoice | undefined {
  const id = operatorId(test);
  return filterOperators(column).find((option) => option.id === id);
}

/**
 * A test for `operator`, keeping the value `previous` held when it tests the
 * same kind of value. A number not yet entered is `NaN`, a date `''`.
 */
export function withOperator(
  previous: FilterTest,
  operator: FilterOperator
): FilterTest {
  return match(operator)
    .returnType<FilterTest>()
    .with({ kind: 'presence' }, (next) => next)
    .with({ kind: 'checkbox' }, (next) => next)
    .with({ kind: 'text' }, (next) => ({
      ...next,
      value: previous.kind === 'text' ? previous.value : '',
    }))
    .with({ kind: 'number' }, (next) => ({
      ...next,
      value: previous.kind === 'number' ? previous.value : Number.NaN,
    }))
    .with({ kind: 'date' }, { kind: 'dateRange' }, (next) => ({
      ...next,
      value:
        previous.kind === 'date' || previous.kind === 'dateRange'
          ? previous.value
          : '',
    }))
    .with({ kind: 'options' }, (next) => ({
      ...next,
      options: previous.kind === 'options' ? previous.options : [],
    }))
    .exhaustive();
}

/** A new condition on `column`, with the first test the column offers. */
export function defaultCondition(column: DatabaseViewColumn): Condition {
  const [first] = filterOperators(column);
  return {
    kind: 'condition',
    column: column.id,
    test: withOperator(
      { kind: 'presence', operator: 'isEmpty' },
      first.operator
    ),
  };
}

/**
 * Whether a top-level condition tests `columnId`: the conditions a column's
 * own Filter panel lists. Groups belong to the whole filter.
 */
export function filtersColumn(
  group: FilterGroup | null | undefined,
  columnId: string
): boolean {
  return (group?.conditions ?? []).some(
    (node) => node.kind === 'condition' && node.column === columnId
  );
}

/**
 * Adds a top-level condition on `column`. It joins an And filter, or an Or
 * filter that already tests the column; any other Or filter of several
 * conditions moves into a group beside it, so the new condition narrows it.
 */
export function addColumnCondition(
  group: FilterGroup,
  column: DatabaseViewColumn
): FilterGroup {
  const condition = defaultCondition(column);
  if (group.conjunction === 'and' || group.conditions.length < 2)
    return { conjunction: 'and', conditions: [...group.conditions, condition] };
  if (filtersColumn(group, column.id))
    return { ...group, conditions: [...group.conditions, condition] };
  return {
    conjunction: 'and',
    conditions: [{ kind: 'group', ...group }, condition],
  };
}

/** A filter whose only node is a group, as that group. */
export function unwrapLoneGroup(group: FilterGroup): FilterGroup {
  const [only] = group.conditions;
  if (group.conditions.length !== 1 || only?.kind !== 'group') return group;
  return { conjunction: only.conjunction, conditions: only.conditions };
}

/** Whether a test has everything it compares against. */
export function isComplete(test: FilterTest): boolean {
  return match(test)
    .with({ kind: 'presence' }, { kind: 'checkbox' }, () => true)
    .with({ kind: 'text' }, ({ value }) => value.trim() !== '')
    .with({ kind: 'number' }, ({ value }) => Number.isFinite(value))
    .with({ kind: 'date' }, { kind: 'dateRange' }, ({ value }) => value !== '')
    .with({ kind: 'options' }, ({ options }) => options.length > 0)
    .with({ kind: 'entities' }, ({ entities }) => entities.length > 0)
    .exhaustive();
}

function completeNode(node: FilterNode): FilterNode | undefined {
  if (node.kind === 'condition')
    return isComplete(node.test) ? node : undefined;
  const group = completeFilter(node);
  return group ? { kind: 'group', ...group } : undefined;
}

/**
 * The filter a view saves: the conditions still being filled in left out,
 * and the groups that leaves empty; `null` when nothing is left.
 */
export function completeFilter(group: FilterGroup): FilterGroup | null {
  const conditions = group.conditions.flatMap((node) => {
    const complete = completeNode(node);
    return complete ? [complete] : [];
  });
  return conditions.length
    ? { conjunction: group.conjunction, conditions }
    : null;
}

/** The group at `path` changed by `change`; nodes off the path stay as they are. */
function changeGroup(
  group: FilterGroup,
  path: FilterPath,
  change: (group: FilterGroup) => FilterGroup
): FilterGroup {
  const [index, ...rest] = path;
  if (index === undefined) return change(group);
  return {
    ...group,
    conditions: group.conditions.map((node, position) =>
      position === index && node.kind === 'group'
        ? { kind: 'group', ...changeGroup(node, rest, change) }
        : node
    ),
  };
}

export function addCondition(
  group: FilterGroup,
  path: FilterPath,
  column: DatabaseViewColumn
): FilterGroup {
  return changeGroup(group, path, (target) => ({
    ...target,
    conditions: [...target.conditions, defaultCondition(column)],
  }));
}

/** A nested group joined the other way from its parent, starting with one condition. */
export function addGroup(
  group: FilterGroup,
  path: FilterPath,
  column: DatabaseViewColumn
): FilterGroup {
  return changeGroup(group, path, (target) => ({
    ...target,
    conditions: [
      ...target.conditions,
      {
        kind: 'group',
        conjunction: target.conjunction === 'and' ? 'or' : 'and',
        conditions: [defaultCondition(column)],
      },
    ],
  }));
}

export function setConjunction(
  group: FilterGroup,
  path: FilterPath,
  conjunction: Conjunction
): FilterGroup {
  return changeGroup(group, path, (target) => ({ ...target, conjunction }));
}

export function updateCondition(
  group: FilterGroup,
  path: FilterPath,
  change: (condition: FilterCondition) => FilterCondition
): FilterGroup {
  const parent = path.slice(0, -1);
  const index = path[path.length - 1];
  return changeGroup(group, parent, (target) => ({
    ...target,
    conditions: target.conditions.map((node, position) =>
      position === index && node.kind === 'condition'
        ? { kind: 'condition', ...change(node) }
        : node
    ),
  }));
}

/** Without the node at `path`; a nested group it leaves empty goes too. */
export function removeNode(group: FilterGroup, path: FilterPath): FilterGroup {
  const [index, ...rest] = path;
  return {
    ...group,
    conditions: group.conditions.flatMap((node, position) => {
      if (position !== index) return [node];
      if (!rest.length || node.kind === 'condition') return [];
      const remaining = removeNode(node, rest);
      return remaining.conditions.length
        ? [{ kind: 'group' as const, ...remaining }]
        : [];
    }),
  };
}

/** What a search keeps: the rows a filter matches, or none at all. */
export type DatabaseSearch =
  | { kind: 'matching'; filter: FilterNode }
  /** No column can hold the term. */
  | { kind: 'nothing' };

/**
 * Rows holding `term`: a text cell containing it, or an option whose label
 * does. A blank term searches nothing and keeps every row.
 */
export function searchFilter(
  term: string,
  columns: readonly DatabaseViewColumn[]
): DatabaseSearch | undefined {
  const text = term.trim();
  if (!text) return undefined;
  const lower = text.toLocaleLowerCase();
  const conditions = columns.flatMap((column): FilterNode[] =>
    match(columnValueKind(column))
      .returnType<FilterNode[]>()
      .with('text', () => [
        {
          kind: 'condition',
          column: column.id,
          test: { kind: 'text', operator: 'contains', value: text },
        },
      ])
      .with('options', () => {
        const options = column.options
          .filter((option) => option.label.toLocaleLowerCase().includes(lower))
          .map((option) => option.id);
        return options.length
          ? [
              {
                kind: 'condition',
                column: column.id,
                test: {
                  kind: 'options',
                  operator: column.isMultiSelect ? 'hasAny' : 'isAnyOf',
                  options,
                },
              },
            ]
          : [];
      })
      .with('number', 'date', 'dateRange', 'checkbox', 'entities', () => [])
      .exhaustive()
  );
  return conditions.length
    ? {
        kind: 'matching',
        filter: { kind: 'group', conjunction: 'or', conditions },
      }
    : { kind: 'nothing' };
}

/** Sorted by `column` first, or no longer by it when `direction` is null. */
export function withSort(
  sort: readonly SortKey[],
  column: string,
  direction: SortDirection | null
): SortKey[] {
  const others = sort.filter((key) => key.column !== column);
  return direction ? [{ column, direction }, ...others] : others;
}

/** The sort with `column`'s key moved just before or after `target`'s, changing which sorts first. */
export function withSortMoved(
  sort: readonly SortKey[],
  column: string,
  target: string,
  edge: 'before' | 'after'
): SortKey[] | undefined {
  const keys = new Map(sort.map((key) => [key.column, key]));
  return moveBeside(
    sort.map((key) => key.column),
    column,
    target,
    edge
  )?.flatMap((id) => {
    const key = keys.get(id);
    return key ? [key] : [];
  });
}
