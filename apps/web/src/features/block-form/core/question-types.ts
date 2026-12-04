import { match } from 'ts-pattern';
import type { FormColumnKind, QuestionWidget } from './form-model';

/** A question type as the builder's type menu names it. */
export type QuestionTypeId =
  | 'short'
  | 'paragraph'
  | 'number'
  | 'choice'
  | 'checkboxes'
  | 'dropdown'
  | 'file'
  | 'datetime'
  | 'date'
  | 'date-range'
  | 'url'
  | 'checkbox'
  | 'person'
  | 'document'
  | 'relation'
  | 'number-dropdown'
  | 'tags'
  | 'entity';

/** Shared categories for the question palette and type menus. */
export const QUESTION_TYPE_GROUPS = [
  'text',
  'choices',
  'details',
  'linked',
] as const;

/** What a type is stored as: a column kind and how it is asked. */
export type QuestionTypeChoice = {
  id: QuestionTypeId;
  /** Stable English suffix used when naming a converted column. */
  label: string;
  group: (typeof QUESTION_TYPE_GROUPS)[number];
  /** A relation names its table when chosen, so it has no kind until then. */
  kind: FormColumnKind | 'pick-table';
  widget: QuestionWidget | null;
};

/** The available question types, grouped by the answer they collect. */
export const QUESTION_TYPE_CHOICES: readonly QuestionTypeChoice[] = [
  {
    id: 'short',
    label: 'Short answer',
    group: 'text',
    kind: { type: 'text' },
    widget: 'short',
  },
  {
    id: 'paragraph',
    label: 'Paragraph',
    group: 'text',
    kind: { type: 'text' },
    widget: 'paragraph',
  },
  {
    id: 'choice',
    label: 'Multiple choice',
    group: 'choices',
    kind: { type: 'select', multi: false },
    widget: 'choice',
  },
  {
    id: 'checkboxes',
    label: 'Checkboxes',
    group: 'choices',
    kind: { type: 'select', multi: true },
    widget: 'checkboxes',
  },
  {
    id: 'dropdown',
    label: 'Dropdown',
    group: 'choices',
    kind: { type: 'select', multi: false },
    widget: 'dropdown',
  },
  {
    id: 'file',
    label: 'File upload',
    group: 'text',
    kind: { type: 'link' },
    widget: 'file',
  },
  {
    id: 'number',
    label: 'Number',
    group: 'details',
    kind: { type: 'number' },
    widget: null,
  },
  {
    id: 'datetime',
    label: 'Date & time',
    group: 'details',
    kind: { type: 'date' },
    widget: 'datetime',
  },
  {
    id: 'date',
    label: 'Date',
    group: 'details',
    kind: { type: 'date' },
    widget: 'date',
  },
  {
    id: 'date-range',
    label: 'Time range',
    group: 'details',
    kind: { type: 'date_range' },
    widget: null,
  },
  {
    id: 'url',
    label: 'Link',
    group: 'text',
    kind: { type: 'link' },
    widget: 'url',
  },
  {
    id: 'checkbox',
    label: 'Checkbox',
    group: 'choices',
    kind: { type: 'boolean' },
    widget: null,
  },
  {
    id: 'person',
    label: 'Person',
    group: 'linked',
    kind: { type: 'entity', target: 'USER', multi: false },
    widget: null,
  },
  {
    id: 'document',
    label: 'Document',
    group: 'linked',
    kind: { type: 'entity', target: 'DOCUMENT', multi: false },
    widget: null,
  },
  {
    id: 'relation',
    label: 'Database row',
    group: 'linked',
    kind: 'pick-table',
    widget: null,
  },
];

/** The widgets a column kind can be asked with, its default first (RFC 01 §4). */
export function widgetsFor(kind: FormColumnKind): QuestionWidget[] {
  return match(kind)
    .returnType<QuestionWidget[]>()
    .with({ type: 'text' }, () => ['short', 'paragraph'])
    .with({ type: 'date' }, () => ['datetime', 'date'])
    .with({ type: 'link' }, () => ['url', 'file'])
    .with({ type: 'select', multi: false }, () => ['choice', 'dropdown'])
    .with({ type: 'select', multi: true }, () => ['checkboxes'])
    .with({ type: 'select_number' }, () => ['dropdown'])
    .with({ type: 'tag' }, () => ['checkboxes'])
    .with(
      { type: 'number' },
      { type: 'boolean' },
      { type: 'date_range' },
      { type: 'entity' },
      { type: 'relation' },
      () => []
    )
    .exhaustive(() => []);
}

/** The widget a question shows with: its own, or its kind's default. */
export function resolvedWidget(
  kind: FormColumnKind,
  widget: QuestionWidget | null
): QuestionWidget | null {
  const fits = widgetsFor(kind);
  if (widget && fits.includes(widget)) return widget;
  return fits[0] ?? null;
}

export function widgetFits(
  kind: FormColumnKind,
  widget: QuestionWidget | null
): boolean {
  return widget === null || widgetsFor(kind).includes(widget);
}

/** The type a column and widget read as in the builder. */
export function questionTypeOf(
  kind: FormColumnKind,
  widget: QuestionWidget | null
): QuestionTypeId {
  const shown = resolvedWidget(kind, widget);
  return match(kind)
    .returnType<QuestionTypeId>()
    .with({ type: 'text' }, () =>
      shown === 'paragraph' ? 'paragraph' : 'short'
    )
    .with({ type: 'number' }, () => 'number')
    .with({ type: 'boolean' }, () => 'checkbox')
    .with({ type: 'date' }, () => (shown === 'date' ? 'date' : 'datetime'))
    .with({ type: 'date_range' }, () => 'date-range')
    .with({ type: 'link' }, () => (shown === 'file' ? 'file' : 'url'))
    .with({ type: 'select', multi: false }, () =>
      shown === 'dropdown' ? 'dropdown' : 'choice'
    )
    .with({ type: 'select', multi: true }, () => 'checkboxes')
    .with({ type: 'select_number' }, () => 'number-dropdown')
    .with({ type: 'tag' }, () => 'tags')
    .with({ type: 'entity', target: 'USER', multi: false }, () => 'person')
    .with(
      { type: 'entity', target: 'DOCUMENT', multi: false },
      () => 'document'
    )
    .with({ type: 'entity' }, () => 'entity')
    .with({ type: 'relation' }, () => 'relation')
    .exhaustive(() => 'short');
}

/** Whether two kinds are the same column type, compared fact by fact. */
export function sameColumnKind(
  left: FormColumnKind,
  right: FormColumnKind
): boolean {
  return match(left)
    .with(
      { type: 'text' },
      { type: 'number' },
      { type: 'boolean' },
      { type: 'date' },
      { type: 'date_range' },
      { type: 'link' },
      { type: 'tag' },
      (one) => right.type === one.type
    )
    .with(
      { type: 'select' },
      (one) => right.type === 'select' && right.multi === one.multi
    )
    .with(
      { type: 'select_number' },
      (one) => right.type === 'select_number' && right.multi === one.multi
    )
    .with(
      { type: 'entity' },
      (one) =>
        right.type === 'entity' &&
        right.target === one.target &&
        right.multi === one.multi
    )
    .with(
      { type: 'relation' },
      (one) =>
        right.type === 'relation' &&
        right.database === one.database &&
        right.table === one.table
    )
    .exhaustive(() => false);
}

/** Whether a kind's answers are picked from options the column owns. */
export function hasOptions(kind: FormColumnKind): boolean {
  return (
    kind.type === 'select' ||
    kind.type === 'select_number' ||
    kind.type === 'tag'
  );
}
