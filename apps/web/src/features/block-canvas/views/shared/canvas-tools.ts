import { type TranslationKey, t } from '@app/lib/i18n';
import ArrowUpRight from '@icon/system/regular/arrow-up-right.svg';
import Circle from '@icon/system/regular/circle.svg';
import Cursor from '@icon/system/regular/cursor.svg';
import Eraser from '@icon/system/regular/eraser.svg';
import Hand from '@icon/system/regular/hand.svg';
import LineSegment from '@icon/system/regular/line-segment.svg';
import Pencil from '@icon/system/regular/pencil-simple.svg';
import Rectangle from '@icon/system/regular/rectangle.svg';
import Text from '@icon/system/regular/text-t.svg';
import type { Component } from 'solid-js';
import { ElbowConnectorIcon } from '../../components/connector-style-icon';
import type { CanvasTool } from '../../primitives/create-canvas-state';

type CanvasToolDescription = {
  labelKey: TranslationKey;
  icon: Component<{ class?: string }>;
  /** The key that picks the tool, for the tools that have one. */
  key?: string;
};

/**
 * How each tool is named and drawn. A view lists the tools it offers, in its
 * own order; this only describes them.
 */
export const CANVAS_TOOLS = {
  select: { labelKey: 'workspaceEditors.canvasSelect', icon: Cursor, key: 'v' },
  pan: { labelKey: 'workspaceEditors.canvasHand', icon: Hand, key: 'h' },
  rectangle: {
    labelKey: 'workspaceEditors.canvasRectangle',
    icon: Rectangle,
    key: 'r',
  },
  ellipse: {
    labelKey: 'workspaceEditors.canvasEllipse',
    icon: Circle,
    key: 'o',
  },
  arrow: {
    labelKey: 'workspaceEditors.canvasArrow',
    icon: ArrowUpRight,
    key: 'a',
  },
  line: {
    labelKey: 'workspaceEditors.canvasLine',
    icon: LineSegment,
    key: 'l',
  },
  connector: {
    labelKey: 'workspaceEditors.canvasConnector',
    icon: ElbowConnectorIcon,
  },
  pencil: { labelKey: 'workspaceEditors.canvasPencil', icon: Pencil, key: 'p' },
  eraser: { labelKey: 'workspaceEditors.canvasEraser', icon: Eraser, key: 'e' },
  text: { labelKey: 'workspaceEditors.canvasText', icon: Text, key: 't' },
} satisfies Record<CanvasTool, CanvasToolDescription>;

export function canvasToolName(tool: CanvasTool): string {
  return t('workspaceEditors.canvasTool', {
    tool: t(CANVAS_TOOLS[tool].labelKey),
  });
}
