import type { TranslationKey } from '@app/lib/i18n';
import type { CanvasSnapMode } from '../../core/snapping';

export const CANVAS_SNAP_OPTIONS = [
  { mode: 'none', labelKey: 'workspaceEditors.canvasNoGridSnap' },
  { mode: 'pixel', labelKey: 'workspaceEditors.canvasPixelSnap' },
  { mode: 'auto', labelKey: 'workspaceEditors.canvasAutoSnap' },
] as const satisfies readonly {
  mode: CanvasSnapMode;
  labelKey: TranslationKey;
}[];
