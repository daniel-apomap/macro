import { formatLocale, t } from '@app/lib/i18n';
import type { QuestionPlacement } from '../../core/form-layout';
import type {
  FormColumnKind,
  FormLayout,
  QuestionWidget,
} from '../../core/form-model';
import type { FormAvailability } from '../../core/form-status';
import { sectionPosition } from '../../core/layout-messages';
import { type QuestionTypeId, questionTypeOf } from '../../core/question-types';

/** Display names only. The builder still uses the original column names and defaults. */
export function questionTypeName(type: QuestionTypeId): string {
  return t(`formEditor.type_${type}`);
}

export function builderTypeLabel(
  kind: FormColumnKind,
  widget: QuestionWidget | null
): string {
  const type = questionTypeOf(kind, widget);
  if (type === 'entity' && kind.type === 'entity') {
    return kind.multi
      ? t(`formEditor.entity_${kind.target}_multi`)
      : t(`formEditor.entity_${kind.target}`);
  }
  return questionTypeName(type);
}

export function builderSectionName(
  layout: FormLayout,
  sectionId: string
): string {
  const section = layout.sections.find((item) => item.id === sectionId);
  if (!section) return t('formEditor.thisSection');
  const title = section.title.trim();
  if (title) return title;
  if (section.kind === 'booking') return t('formEditor.booking');
  const number = sectionPosition(layout, sectionId);
  return section.kind === 'gate'
    ? t('formEditor.numberedGate', { number })
    : t('formEditor.numberedSection', { number });
}

export function builderAvailability(availability: FormAvailability, now: Date) {
  if (availability.kind === 'table-gone') return t('formEditor.tableDeleted');
  if (availability.kind === 'closed') return t('formEditor.closed');
  const date = availability.closesAt;
  if (!date) return t('formEditor.acceptingResponses');
  return t('formEditor.acceptingUntil', {
    date: date.toLocaleDateString(formatLocale(), {
      month: 'short',
      day: 'numeric',
      ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
    }),
  });
}

/** The drop position read aloud by the builder. */
export function builderPlacementDescription(
  layout: FormLayout,
  questionId: string,
  placement: QuestionPlacement
): string {
  const section = layout.sections.find(
    (item) => item.id === placement.sectionId && item.kind === 'questions'
  );
  if (!section) return '';
  const title = section.title.trim();
  const named = title
    ? t('formEditor.namedSection', {
        number: sectionPosition(layout, section.id),
        title,
      })
    : builderSectionName(layout, section.id);
  return t('formEditor.dragSectionPosition', {
    section: named,
    position: placement.index + 1,
    total:
      section.questions.filter((question) => question.id !== questionId)
        .length + 1,
  });
}

/** What the editor's routing footer shows after a question section. */
export function routingLine(layout: FormLayout, sectionId: string): string {
  const index = layout.sections.findIndex((item) => item.id === sectionId);
  const later = layout.sections.slice(index + 1);
  const nextAt = later.findIndex((item) => item.kind === 'questions');
  const gates = (nextAt < 0 ? later : later.slice(0, nextAt)).filter(
    (item) => item.kind === 'gate'
  ).length;
  if (nextAt < 0) {
    const booking = later.some((item) => item.kind === 'booking');
    if (gates > 0) {
      return booking
        ? t('formEditor.routeCheckThenBook', { count: gates })
        : t('formEditor.routeCheckThenSubmit', { count: gates });
    }
    return booking
      ? t('formEditor.routeSubmitThenBook')
      : t('formEditor.routeSubmit');
  }
  const next = later[nextAt];
  const number = sectionPosition(layout, next.id);
  const route =
    gates > 0
      ? t('formEditor.routeCheckThenContinue', { count: gates, number })
      : t('formEditor.routeContinue', { number });
  if (!next.showWhen) return route;
  return t('formEditor.routeOrSkip', {
    route,
    skip: skipLine(layout, later.slice(nextAt + 1)),
  });
}

function skipLine(layout: FormLayout, later: FormLayout['sections']): string {
  const nextAt = later.findIndex((item) => item.kind === 'questions');
  const between = nextAt < 0 ? later : later.slice(0, nextAt);
  if (between.some((item) => item.kind === 'gate'))
    return t('formEditor.routeSkipAhead');
  if (nextAt < 0)
    return between.some((item) => item.kind === 'booking')
      ? t('formEditor.routeSkipToBooking')
      : t('formEditor.routeSkipToSubmit');
  const next = later[nextAt];
  return next.showWhen
    ? t('formEditor.routeSkipAhead')
    : t('formEditor.routeSkipToSection', {
        number: sectionPosition(layout, next.id),
      });
}
