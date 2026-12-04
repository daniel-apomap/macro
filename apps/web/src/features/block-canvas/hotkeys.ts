import { t } from '@app/lib/i18n';
import { createHotkeyGroup, registerHotkey } from '@core/hotkey/hotkeys';
import { TOKENS } from '@core/hotkey/tokens';
import type { HotkeyRegistrationOptions } from '@core/hotkey/types';
import { fireAndForget } from '@core/util/fireAndForget';
import { nudgeCommand, selectAllCommand } from '@macro-inc/graphics';
import { onCleanup } from 'solid-js';
import type { CanvasClipboard } from './clipboard';
import type { CanvasState } from './primitives/create-canvas-state';
import { canvasToolName } from './views/shared/canvas-tools';

export function registerCanvasNextHotkeys(
  scopeId: string,
  state: CanvasState,
  clipboard: CanvasClipboard,
  canEdit: () => boolean = () => true,
  onInsert?: () => void
) {
  const group = createHotkeyGroup(),
    editor = state.editor;
  const register = (
    hotkey: HotkeyRegistrationOptions['hotkey'],
    description: () => string,
    action: () => void,
    token?: HotkeyRegistrationOptions['hotkeyToken'],
    proxiedHotkey = false
  ) => {
    group.add(
      registerHotkey({
        scopeId,
        hotkey,
        hotkeyToken: token,
        description,
        proxiedHotkey,
        keyDownHandler: () => {
          if (!canEdit() || state.text.draft() || state.embeds.active())
            return false;
          action();
          return true;
        },
      })
    );
  };
  register(
    'v',
    () => t('workspaceEditors.canvasSelectionTool'),
    () => state.chooseTool('select'),
    TOKENS.canvas.selectTool
  );
  register(
    'r',
    () => canvasToolName('rectangle'),
    () => state.chooseTool('rectangle'),
    TOKENS.canvas.shapeTool
  );
  register(
    'a',
    () => canvasToolName('arrow'),
    () => state.chooseTool('arrow')
  );
  register(
    'l',
    () => canvasToolName('line'),
    () => state.chooseTool('line')
  );
  register(
    'e',
    () => canvasToolName('eraser'),
    () => state.chooseTool('eraser')
  );
  register(
    't',
    () => canvasToolName('text'),
    () => state.chooseTool('text')
  );
  if (onInsert)
    register('i', () => t('workspaceEditors.canvasInsert'), onInsert);
  register(
    'enter',
    () => t('workspaceEditors.canvasEditSelectedText'),
    () => {
      const id = editor.getSession().selectedId;
      if (id) state.text.edit(id);
    }
  );
  register(
    'o',
    () => canvasToolName('ellipse'),
    () => state.chooseTool('ellipse')
  );
  register(
    'p',
    () => canvasToolName('pencil'),
    () => state.chooseTool('pencil'),
    TOKENS.canvas.pencilTool
  );
  register(
    'h',
    () => canvasToolName('pan'),
    () => state.chooseTool('pan'),
    TOKENS.canvas.handTool
  );
  register(
    'cmd+a',
    () => t('workspaceEditors.canvasSelectAll'),
    () => {
      state.chooseTool('select');
      editor.execute(selectAllCommand, undefined);
    },
    TOKENS.canvas.selectAll
  );
  register(
    'cmd+d',
    () => t('workspaceEditors.canvasDuplicateSelection'),
    state.duplicate
  );
  register(
    'cmd+c',
    () => t('workspaceEditors.canvasCopySelection'),
    () => {
      fireAndForget(clipboard.copy(), 'canvas-clipboard');
    },
    TOKENS.canvas.copy,
    true
  );
  register(
    'cmd+x',
    () => t('workspaceEditors.canvasCutSelection'),
    () => {
      fireAndForget(clipboard.cut(), 'canvas-clipboard');
    },
    TOKENS.canvas.cut,
    true
  );
  register(
    'cmd+v',
    () => t('workspaceEditors.canvasPasteShapes'),
    () => {
      fireAndForget(clipboard.paste(), 'canvas-clipboard');
    },
    TOKENS.canvas.paste,
    true
  );
  register(
    'cmd+z',
    () => t('workspaceEditors.canvasUndo'),
    editor.undo,
    TOKENS.canvas.undo
  );
  register(
    'shift+cmd+v',
    () => t('workspaceEditors.canvasPasteInPlace'),
    () => {
      fireAndForget(clipboard.paste(true), 'canvas-clipboard');
    },
    undefined,
    true
  );
  register(
    ['shift+cmd+z', 'cmd+y'],
    () => t('workspaceEditors.canvasRedo'),
    editor.redo,
    TOKENS.canvas.redo
  );
  register(
    ['delete', 'backspace'],
    () => t('workspaceEditors.canvasDeleteSelection'),
    editor.deleteSelection,
    TOKENS.canvas.delete
  );
  register(
    'cmd+g',
    () => t('workspaceEditors.canvasGroupSelection'),
    state.group,
    TOKENS.canvas.group
  );
  register(
    'shift+cmd+g',
    () => t('workspaceEditors.canvasUngroupSelection'),
    state.ungroup,
    TOKENS.canvas.ungroup
  );
  register(
    ']',
    () => t('workspaceEditors.canvasBringToFront'),
    () => editor.reorderSelection('front'),
    TOKENS.canvas.bringToFront
  );
  register(
    '[',
    () => t('workspaceEditors.canvasSendToBack'),
    () => editor.reorderSelection('back'),
    TOKENS.canvas.sendToBack
  );
  register(
    'opt+]',
    () => t('workspaceEditors.canvasBringForward'),
    () => editor.reorderSelection('forward'),
    TOKENS.canvas.bringForward
  );
  register(
    'opt+[',
    () => t('workspaceEditors.canvasSendBackward'),
    () => editor.reorderSelection('backward'),
    TOKENS.canvas.sendBackward
  );
  for (const [key, x, y, labelKey] of [
    ['arrowleft', -1, 0, 'workspaceEditors.canvasNudgeLeft'],
    ['arrowright', 1, 0, 'workspaceEditors.canvasNudgeRight'],
    ['arrowup', 0, -1, 'workspaceEditors.canvasNudgeUp'],
    ['arrowdown', 0, 1, 'workspaceEditors.canvasNudgeDown'],
  ] as const) {
    register(
      key,
      () => t(labelKey),
      () =>
        editor.execute(nudgeCommand, {
          x: x * (editor.getSnapUnit() ?? 1),
          y: y * (editor.getSnapUnit() ?? 1),
        })
    );
    register(
      `shift+${key}`,
      () => t('workspaceEditors.canvasNudgeByTen', { action: t(labelKey) }),
      () =>
        editor.execute(nudgeCommand, {
          x: x * 10 * (editor.getSnapUnit() ?? 1),
          y: y * 10 * (editor.getSnapUnit() ?? 1),
        })
    );
  }
  register(
    'escape',
    () => t('workspaceEditors.canvasCancelSelection'),
    () => {
      state.chooseTool('select');
      editor.select();
    },
    TOKENS.canvas.cancel
  );
  // Surface also handles Escape and space-pan to release pointer capture.
  onCleanup(() => group.dispose());
}

export function registerCanvasZoomHotkeys(
  scopeId: string,
  state: CanvasState,
  zoom: (factor: number) => void,
  fit: () => void
) {
  const group = createHotkeyGroup();
  for (const [hotkey, labelKey, factor, token] of [
    [
      'cmd+=',
      'workspaceEditors.canvasZoomInCommand',
      1.2,
      TOKENS.canvas.zoomIn,
    ],
    [
      'cmd+-',
      'workspaceEditors.canvasZoomOutCommand',
      1 / 1.2,
      TOKENS.canvas.zoomOut,
    ],
  ] as const) {
    group.add(
      registerHotkey({
        scopeId,
        hotkey,
        description: () => t(labelKey),
        hotkeyToken: token,
        keyDownHandler: () => {
          if (state.text.draft() || state.embeds.active()) return false;
          zoom(factor);
          return true;
        },
      })
    );
  }
  group.add(
    registerHotkey({
      scopeId,
      hotkey: '.',
      description: () => t('workspaceEditors.canvasZoomToFit'),
      hotkeyToken: TOKENS.canvas.zoomFit,
      keyDownHandler: () => {
        if (state.text.draft() || state.embeds.active()) return false;
        fit();
        return true;
      },
    })
  );
  onCleanup(() => group.dispose());
}
