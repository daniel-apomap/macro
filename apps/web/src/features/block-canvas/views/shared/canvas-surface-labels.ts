import { t } from '@app/lib/i18n';
import type { GraphicsSurfaceLabels } from '@macro-inc/graphics/solid';

const RESIZE_LABEL_KEYS = {
  nw: 'workspaceEditors.canvasResizeNorthwest',
  ne: 'workspaceEditors.canvasResizeNortheast',
  se: 'workspaceEditors.canvasResizeSoutheast',
  sw: 'workspaceEditors.canvasResizeSouthwest',
  n: 'workspaceEditors.canvasResizeNorth',
  e: 'workspaceEditors.canvasResizeEast',
  s: 'workspaceEditors.canvasResizeSouth',
  w: 'workspaceEditors.canvasResizeWest',
} as const;

const RADIUS_LABEL_KEYS = {
  'radius-nw': 'workspaceEditors.canvasRadiusNorthwest',
  'radius-ne': 'workspaceEditors.canvasRadiusNortheast',
  'radius-se': 'workspaceEditors.canvasRadiusSoutheast',
  'radius-sw': 'workspaceEditors.canvasRadiusSouthwest',
} as const;

export const canvasSurfaceLabels = {
  get surface() {
    return t('workspaceEditors.canvasGraphics');
  },
  get selectionOverlay() {
    return t('workspaceEditors.canvasSelectionOverlay');
  },
  get rotateSelection() {
    return t('workspaceEditors.canvasRotateSelection');
  },
  resizeHandle: (handle) => t(RESIZE_LABEL_KEYS[handle]),
  connectorEnd: (end) =>
    end === 'start'
      ? t('workspaceEditors.canvasConnectorStart')
      : t('workspaceEditors.canvasConnectorEnd'),
  radiusHandle: (handle) => t(RADIUS_LABEL_KEYS[handle]),
  radiusHint: (radius) => t('workspaceEditors.canvasRadiusHint', { radius }),
} satisfies GraphicsSurfaceLabels;
