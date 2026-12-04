import { type TranslationKey, t } from '@app/lib/i18n';
import type { SmartArtPosition } from '@core/pptx-engine/types';

export const ADD_SHAPE_CHOICES = [
  { position: 'after', label: 'slidePanels.addShapeAfter' },
  { position: 'before', label: 'slidePanels.addShapeBefore' },
  { position: 'above', label: 'slidePanels.addShapeAbove' },
  { position: 'below', label: 'slidePanels.addShapeBelow' },
  { position: 'assistant', label: 'slidePanels.addAssistant' },
] satisfies { position: SmartArtPosition; label: TranslationKey }[];

export function colorGroupLabel(category: string): string {
  if (category === 'mainScheme') return t('slidePanels.primaryThemeColors');
  if (category === 'colorful') return t('slidePanels.colorful');
  return t('slidePanels.accent', { number: category.replace('accent', '') });
}
