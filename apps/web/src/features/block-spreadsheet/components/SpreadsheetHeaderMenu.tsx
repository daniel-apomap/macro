import { t } from '@app/lib/i18n';
import { ContextMenuContent, MenuItem } from '@core/component/ContextMenu';
import { ContextMenu } from '@kobalte/core/context-menu';
import type { JSX } from 'solid-js';
import { Show } from 'solid-js';
import { menuOffers } from '../core/menu-actions';

export type HeaderAction =
  | 'cut'
  | 'copy'
  | 'paste'
  | 'paste-values'
  | 'clear-values'
  | 'insert-before'
  | 'insert-after'
  | 'delete'
  | 'hide'
  | 'unhide'
  | 'resize'
  | 'autofit'
  | 'sort-asc'
  | 'sort-desc';
export function SpreadsheetHeaderMenu(props: {
  axis: 'row' | 'column';
  count: number;
  readonly: boolean;
  canChangeStructure?: boolean;
  /** Actions this host doesn't support; the menu leaves them out. */
  hiddenActions?: readonly HeaderAction[];
  children: JSX.Element;
  onOpen: () => void;
  onAction: (action: HeaderAction) => void;
  onRestoreFocus: () => void;
}) {
  let pending: HeaderAction | undefined;
  const row = () => props.axis === 'row';
  const count = () => ({ count: props.count });
  const item = (text: string, action: HeaderAction, writable = true) => (
    <Show when={menuOffers(action, props.hiddenActions)}>
      <MenuItem
        text={text}
        disabled={
          (writable && props.readonly) ||
          ((action.startsWith('insert-') || action === 'delete') &&
            !props.canChangeStructure)
        }
        closeOnSelect
        onClick={() => {
          pending = action;
        }}
      />
    </Show>
  );
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) props.onOpen();
      }}
    >
      <ContextMenu.Trigger
        as="div"
        class="contents"
        onKeyDown={(event: KeyboardEvent) => {
          if (
            event.key === 'ContextMenu' ||
            (event.shiftKey && event.key === 'F10')
          )
            event.stopPropagation();
        }}
      >
        {props.children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenuContent
          class="min-w-56"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const action = pending;
            pending = undefined;
            queueMicrotask(() => {
              props.onRestoreFocus();
              if (action) props.onAction(action);
            });
          }}
        >
          {item(t('spreadsheetEditor.cut'), 'cut')}
          {item(t('spreadsheetEditor.copy'), 'copy', false)}
          {item(t('spreadsheetEditor.paste'), 'paste')}
          {item(t('spreadsheetEditor.pasteValues'), 'paste-values')}
          <ContextMenu.Separator class="my-1 border-t border-edge-muted" />
          {item(
            t(
              row()
                ? 'spreadsheetEditor.insertRowsAbove'
                : 'spreadsheetEditor.insertColumnsLeft',
              count()
            ),
            'insert-before'
          )}
          {item(
            t(
              row()
                ? 'spreadsheetEditor.insertRowsBelow'
                : 'spreadsheetEditor.insertColumnsRight',
              count()
            ),
            'insert-after'
          )}
          <Show when={!props.canChangeStructure && !props.readonly}>
            <div class="max-w-64 px-3 py-1 text-xs text-ink-muted">
              {t('spreadsheetEditor.reconnectStructure')}
            </div>
          </Show>
          {item(
            t(
              row()
                ? 'spreadsheetEditor.deleteRows'
                : 'spreadsheetEditor.deleteColumns',
              count()
            ),
            'delete'
          )}
          {item(
            t(
              row()
                ? 'spreadsheetEditor.clearRows'
                : 'spreadsheetEditor.clearColumns',
              count()
            ),
            'clear-values'
          )}
          {item(
            t(
              row()
                ? 'spreadsheetEditor.hideRows'
                : 'spreadsheetEditor.hideColumns',
              count()
            ),
            'hide'
          )}
          {item(
            t(
              row()
                ? 'spreadsheetEditor.unhideRows'
                : 'spreadsheetEditor.unhideColumns'
            ),
            'unhide'
          )}
          {item(
            t(
              row()
                ? 'spreadsheetEditor.resizeRows'
                : 'spreadsheetEditor.resizeColumns',
              count()
            ),
            'resize'
          )}
          {item(t('spreadsheetEditor.fitToData'), 'autofit')}
          <Show
            when={
              props.axis === 'column' &&
              menuOffers('sort-asc', props.hiddenActions)
            }
          >
            <ContextMenu.Separator class="my-1 border-t border-edge-muted" />
            {item(t('spreadsheetEditor.sortSheetAsc'), 'sort-asc')}
            {item(t('spreadsheetEditor.sortSheetDesc'), 'sort-desc')}
          </Show>
        </ContextMenuContent>
      </ContextMenu.Portal>
    </ContextMenu>
  );
}
