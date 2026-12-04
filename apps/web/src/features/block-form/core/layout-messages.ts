import { match } from 'ts-pattern';
import type { LayoutRefusal } from './form-layout';
import type { FormLayout } from './form-model';

/** Names the builder shows for sections and columns. */
export type LayoutNames = {
  section: (sectionId: string) => string;
  column: (columnId: string) => string;
};

/**
 * A section's number as its card shows it: question sections and gates
 * count separately, from 1. 0 when the layout has no such section.
 */
export function sectionPosition(layout: FormLayout, sectionId: string): number {
  const section = layout.sections.find((item) => item.id === sectionId);
  if (!section) return 0;
  return (
    layout.sections
      .filter((item) => item.kind === section.kind)
      .findIndex((item) => item.id === sectionId) + 1
  );
}

/** A section's name as the outline shows it: its title, or its place. */
export function sectionName(layout: FormLayout, sectionId: string): string {
  const section = layout.sections.find((item) => item.id === sectionId);
  if (!section) return 'This section';
  if (section.title.trim()) return section.title.trim();
  const position = sectionPosition(layout, sectionId);
  return match(section.kind)
    .with('questions', () => `Section ${position}`)
    .with('gate', () => `Gate ${position}`)
    .with('booking', () => 'Booking')
    .exhaustive();
}

/** Why a layout edit was refused, in the builder's words. */
export function layoutRefusalMessage(
  refusal: LayoutRefusal,
  names: LayoutNames
): string {
  return match(refusal)
    .with(
      { kind: 'gate-before-question' },
      ({ gateSectionId, columnId }) =>
        `“${names.section(gateSectionId)}” checks “${names.column(columnId)}”, so that question has to come before it.`
    )
    .with(
      { kind: 'condition-before-question' },
      ({ sectionId, columnId }) =>
        `“${names.section(sectionId)}” is shown depending on “${names.column(columnId)}”, so that question has to come before it.`
    )
    .with(
      { kind: 'gate-section' },
      () => 'A gate holds rules, not questions. Drop it in a section.'
    )
    .with(
      { kind: 'booking-section' },
      () =>
        'The booking step shows a calendar, not questions. Drop it in a section.'
    )
    .with(
      { kind: 'booking-must-be-last' },
      ({ sectionId }) =>
        `The booking step comes last, after every question and gate. Move “${names.section(sectionId)}” to the end.`
    )
    .with(
      { kind: 'column-on-form' },
      ({ columnId }) => `“${names.column(columnId)}” is already on this form.`
    )
    .with(
      { kind: 'unknown-question' },
      () => 'That question is no longer on this form.'
    )
    .with(
      { kind: 'unknown-section' },
      () => 'That section is no longer on this form.'
    )
    .exhaustive();
}
