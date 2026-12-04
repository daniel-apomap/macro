import {
  formatLocale,
  type PluralKey,
  type TranslationKey,
  t,
} from '@app/lib/i18n';
import ArrowClockwise from '@icon/system/regular/arrow-clockwise.svg';
import ArrowCounterClockwise from '@icon/system/regular/arrow-counter-clockwise.svg';
import ArrowsDownUp from '@icon/system/regular/arrows-down-up.svg';
import AsteriskSimple from '@icon/system/regular/asterisk-simple.svg';
import ChatCircleText from '@icon/system/regular/chat-circle-text.svg';
import Check from '@icon/system/regular/check.svg';
import Checks from '@icon/system/regular/checks.svg';
import Eye from '@icon/system/regular/eye.svg';
import EyeSlash from '@icon/system/regular/eye-slash.svg';
import GitDiff from '@icon/system/regular/git-diff.svg';
import Highlighter from '@icon/system/regular/highlighter.svg';
import ListBullets from '@icon/system/regular/list-bullets.svg';
import ListNumbers from '@icon/system/regular/list-numbers.svg';
import MagnifyingGlass from '@icon/system/regular/magnifying-glass.svg';
import RowsPlusBottom from '@icon/system/regular/rows-plus-bottom.svg';
import Table from '@icon/system/regular/table.svg';
import TextAUnderline from '@icon/system/regular/text-a-underline.svg';
import TextAlignCenter from '@icon/system/regular/text-align-center.svg';
import TextAlignJustify from '@icon/system/regular/text-align-justify.svg';
import TextAlignLeft from '@icon/system/regular/text-align-left.svg';
import TextAlignRight from '@icon/system/regular/text-align-right.svg';
import TextB from '@icon/system/regular/text-b.svg';
import TextIndent from '@icon/system/regular/text-indent.svg';
import TextItalic from '@icon/system/regular/text-italic.svg';
import TextOutdent from '@icon/system/regular/text-outdent.svg';
import TextStrikethrough from '@icon/system/regular/text-strikethrough.svg';
import TextSubscript from '@icon/system/regular/text-subscript.svg';
import TextSuperscript from '@icon/system/regular/text-superscript.svg';
import TextTSlash from '@icon/system/regular/text-t-slash.svg';
import TextUnderline from '@icon/system/regular/text-underline.svg';
import X from '@icon/system/regular/x.svg';
import XCircle from '@icon/system/regular/x-circle.svg';
import { Dropdown } from '@ui/components/Dropdown';
import { Toolbar } from '@ui/components/Toolbar';
import { For, type JSX, Show } from 'solid-js';

export type DocxInlineFormat =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'superscript'
  | 'subscript';
/** Table row and column commands. */
export type DocxTableOp =
  | 'rowAbove'
  | 'rowBelow'
  | 'columnLeft'
  | 'columnRight'
  | 'deleteRow'
  | 'deleteColumn'
  | 'deleteTable';
export type DocxAlignment = 'left' | 'center' | 'right' | 'justify';
export type DocxParagraphStyle = { id: string; name: string };

type ToolbarLabelKey = Exclude<
  Extract<TranslationKey, `docxEditor.${string}`>,
  PluralKey
>;

/** Font sizes offered in the size picker (points). */
const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

/** Font families offered in the font picker. */
const FONT_FAMILIES = [
  'Arial',
  'Calibri',
  'Cambria',
  'Courier New',
  'Garamond',
  'Georgia',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Verdana',
];

/** Word's standard text colors (`RRGGBB`). */
const TEXT_COLORS: Array<{ labelKey: ToolbarLabelKey; hex: string }> = [
  { labelKey: 'docxEditor.black', hex: '000000' },
  { labelKey: 'docxEditor.darkRed', hex: 'C00000' },
  { labelKey: 'docxEditor.red', hex: 'FF0000' },
  { labelKey: 'docxEditor.orange', hex: 'FFC000' },
  { labelKey: 'docxEditor.yellow', hex: 'FFFF00' },
  { labelKey: 'docxEditor.lightGreen', hex: '92D050' },
  { labelKey: 'docxEditor.green', hex: '00B050' },
  { labelKey: 'docxEditor.lightBlue', hex: '00B0F0' },
  { labelKey: 'docxEditor.blue', hex: '0070C0' },
  { labelKey: 'docxEditor.darkBlue', hex: '002060' },
  { labelKey: 'docxEditor.purple', hex: '7030A0' },
];

/** Word's highlight colors: name in the file, label, swatch. */
const HIGHLIGHTS: Array<{
  value: string;
  labelKey: ToolbarLabelKey;
  hex: string;
}> = [
  { value: 'yellow', labelKey: 'docxEditor.yellow', hex: 'FFFF00' },
  { value: 'green', labelKey: 'docxEditor.brightGreen', hex: '00FF00' },
  { value: 'cyan', labelKey: 'docxEditor.turquoise', hex: '00FFFF' },
  { value: 'magenta', labelKey: 'docxEditor.pink', hex: 'FF00FF' },
  { value: 'blue', labelKey: 'docxEditor.blue', hex: '0000FF' },
  { value: 'red', labelKey: 'docxEditor.red', hex: 'FF0000' },
  { value: 'darkBlue', labelKey: 'docxEditor.darkBlue', hex: '000080' },
  { value: 'darkCyan', labelKey: 'docxEditor.teal', hex: '008080' },
  { value: 'darkGreen', labelKey: 'docxEditor.green', hex: '008000' },
  { value: 'darkMagenta', labelKey: 'docxEditor.violet', hex: '800080' },
  { value: 'darkRed', labelKey: 'docxEditor.darkRed', hex: '800000' },
  { value: 'darkYellow', labelKey: 'docxEditor.darkYellow', hex: '808000' },
  { value: 'darkGray', labelKey: 'docxEditor.gray50', hex: '808080' },
  { value: 'lightGray', labelKey: 'docxEditor.gray25', hex: 'C0C0C0' },
];

/** Line spacing multiples offered. */
const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];

const TABLE_OPS: Array<{ op: DocxTableOp; labelKey: ToolbarLabelKey }> = [
  { op: 'rowAbove', labelKey: 'docxEditor.insertRowAbove' },
  { op: 'rowBelow', labelKey: 'docxEditor.insertRowBelow' },
  { op: 'columnLeft', labelKey: 'docxEditor.insertColumnLeft' },
  { op: 'columnRight', labelKey: 'docxEditor.insertColumnRight' },
  { op: 'deleteRow', labelKey: 'docxEditor.deleteRow' },
  { op: 'deleteColumn', labelKey: 'docxEditor.deleteColumn' },
  { op: 'deleteTable', labelKey: 'docxEditor.deleteTable' },
];

export type DocxToolbarProps = {
  canEdit: boolean;
  canComment: boolean;
  format: Partial<Record<DocxInlineFormat, boolean>>;
  /** Font size at the selection (points). */
  fontSize: number | null;
  /** Font family at the selection. */
  fontFamily: string | null;
  /** Text color at the selection (`RRGGBB`, null for automatic). */
  color: string | null;
  /** Highlight at the selection (a Word highlight name). */
  highlight: string | null;
  /** Line spacing of the paragraph as a multiple, when it is one. */
  lineSpacing: number | null;
  /** The caret is in a table. */
  inTable: boolean;
  paragraphStyle: string | null;
  paragraphStyles: DocxParagraphStyle[];
  /** Tracked changes shown inline (else the document as if accepted). */
  showMarkup: boolean;
  /** The document records everyone's edits as tracked changes. */
  tracking: boolean;
  /** The selection (or the caret) is on a tracked change. */
  onRevision: boolean;
  onFormat: (format: DocxInlineFormat) => void;
  onFontSize: (size: number) => void;
  onFontFamily: (family: string) => void;
  /** Set the text color (`RRGGBB`), or null for automatic. */
  onColor: (color: string | null) => void;
  /** Set the highlight (a Word highlight name), or null to remove it. */
  onHighlight: (highlight: string | null) => void;
  onClearFormat: () => void;
  /** Indent (or outdent) the paragraphs. */
  onIndent: (forward: boolean) => void;
  onLineSpacing: (multiple: number) => void;
  onTable: (op: DocxTableOp) => void;
  /** Put focus back in the document (after a menu closes). */
  onRefocus?: () => void;
  onParagraphStyle: (styleId: string) => void;
  onList: (kind: 'bullet' | 'number') => void;
  onAlign: (alignment: DocxAlignment) => void;
  onUndo: () => void;
  onRedo: () => void;
  onInsertTable: () => void;
  /** Insert a footnote (or endnote) at the caret. */
  onInsertNote: (endnote: boolean) => void;
  /** The selection is in the body (notes are inserted from there). */
  inBody: boolean;
  onToggleMarkup: () => void;
  onToggleTracking: () => void;
  /** Accept the change at the selection, or every change. */
  onAccept: (all: boolean) => void;
  /** Reject the change at the selection, or every change. */
  onReject: (all: boolean) => void;
  onComment: () => void;
  /** Open find (and replace). */
  onFind: () => void;
};

const INLINE: Array<{
  format: DocxInlineFormat;
  labelKey: ToolbarLabelKey;
  icon: () => JSX.Element;
  shortcut?: string;
}> = [
  {
    format: 'bold',
    labelKey: 'docxEditor.bold',
    icon: () => <TextB class="size-4.5" />,
    shortcut: 'Mod+B',
  },
  {
    format: 'italic',
    labelKey: 'docxEditor.italic',
    icon: () => <TextItalic class="size-4.5" />,
    shortcut: 'Mod+I',
  },
  {
    format: 'underline',
    labelKey: 'docxEditor.underline',
    icon: () => <TextUnderline class="size-4.5" />,
    shortcut: 'Mod+U',
  },
  {
    format: 'strike',
    labelKey: 'docxEditor.strikethrough',
    icon: () => <TextStrikethrough class="size-4.5" />,
  },
  {
    format: 'superscript',
    labelKey: 'docxEditor.superscript',
    icon: () => <TextSuperscript class="size-4.5" />,
    shortcut: 'Mod+Shift+=',
  },
  {
    format: 'subscript',
    labelKey: 'docxEditor.subscript',
    icon: () => <TextSubscript class="size-4.5" />,
    shortcut: 'Mod+=',
  },
];

/** A square of a document color. */
function Swatch(props: { hex: string | null }) {
  return (
    <span
      class="inline-block size-3.5 shrink-0 rounded-[3px] border border-edge-muted"
      style={{ background: props.hex ? `#${props.hex}` : 'transparent' }}
    />
  );
}

/** A toolbar button opening a menu; closing it hands focus back to the
 * document through `onClose`. */
function ToolbarMenu(props: {
  label: string;
  icon: JSX.Element;
  children: JSX.Element;
  testId?: string;
  onClose?: () => void;
}) {
  return (
    <Dropdown placement="bottom-start" modal={false}>
      <Dropdown.Trigger
        aria-label={props.label}
        tooltip={props.label}
        variant="ghost"
        size="icon-sm"
        data-docx-menu={props.testId}
      >
        {props.icon}
      </Dropdown.Trigger>
      <Dropdown.Content
        class="min-w-44"
        onCloseAutoFocus={(event: Event) => {
          if (!props.onClose) return;
          event.preventDefault();
          props.onClose();
        }}
      >
        {props.children}
      </Dropdown.Content>
    </Dropdown>
  );
}

const ALIGNMENTS: Array<{
  alignment: DocxAlignment;
  labelKey: ToolbarLabelKey;
  icon: () => JSX.Element;
}> = [
  {
    alignment: 'left',
    labelKey: 'docxEditor.alignLeft',
    icon: () => <TextAlignLeft class="size-4.5" />,
  },
  {
    alignment: 'center',
    labelKey: 'docxEditor.alignCenter',
    icon: () => <TextAlignCenter class="size-4.5" />,
  },
  {
    alignment: 'right',
    labelKey: 'docxEditor.alignRight',
    icon: () => <TextAlignRight class="size-4.5" />,
  },
  {
    alignment: 'justify',
    labelKey: 'docxEditor.justify',
    icon: () => <TextAlignJustify class="size-4.5" />,
  },
];

/**
 * Keep the editor's selection: controls act on the caret the user left in
 * the document, so pressing one must not move focus out of it.
 */
const keepEditorFocus = (event: PointerEvent | MouseEvent) => {
  if (!(event.target as HTMLElement).closest('select')) event.preventDefault();
};

/** Formatting and document actions for the DOCX editor. */
export function DocxToolbar(props: DocxToolbarProps) {
  const trackingLabel = () =>
    props.tracking
      ? t('docxEditor.stopTrackingChanges')
      : t('docxEditor.trackChanges');
  const markupLabel = () =>
    props.showMarkup
      ? t('docxEditor.hideTrackedChanges')
      : t('docxEditor.showTrackedChanges');

  return (
    <div
      class="shrink-0 border-b border-edge-muted"
      onPointerDown={keepEditorFocus}
      onMouseDown={keepEditorFocus}
    >
      {/* Docked under the header like the spreadsheet toolbar, not floating. */}
      <Toolbar
        size="icon-sm"
        aria-label={t('docxEditor.formatting')}
        class="flex h-10 w-full min-w-0 gap-0.5 overflow-x-auto overscroll-x-contain rounded-none border-0 bg-transparent px-3 py-0 touch:h-[48px] touch:touch-pan-x touch:px-1 [&_[data-button]]:size-7 [&_select]:h-7"
      >
        <Show when={props.canEdit}>
          <Toolbar.Group>
            <Toolbar.Button
              aria-label={t('docxEditor.undo')}
              tooltip={{ content: t('docxEditor.undo'), shortcut: 'Mod+Z' }}
              onClick={() => props.onUndo()}
            >
              <ArrowCounterClockwise class="size-4.5" />
            </Toolbar.Button>
            <Toolbar.Button
              aria-label={t('docxEditor.redo')}
              tooltip={{
                content: t('docxEditor.redo'),
                shortcut: 'Mod+Shift+Z',
              }}
              onClick={() => props.onRedo()}
            >
              <ArrowClockwise class="size-4.5" />
            </Toolbar.Button>
          </Toolbar.Group>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <select
            aria-label={t('docxEditor.paragraphStyle')}
            class="h-6 max-w-36 rounded-md border border-edge-muted bg-input px-1.5 text-xs text-ink"
            value={props.paragraphStyle ?? ''}
            onChange={(event) =>
              props.onParagraphStyle(event.currentTarget.value)
            }
          >
            <Show
              when={
                !props.paragraphStyles.some(
                  (style) => style.id === props.paragraphStyle
                )
              }
            >
              <option value="">
                {props.paragraphStyle
                  ? t('docxEditor.customStyle')
                  : t('docxEditor.style')}
              </option>
            </Show>
            <For each={props.paragraphStyles}>
              {(style) => (
                <option
                  value={style.id}
                  selected={style.id === props.paragraphStyle}
                >
                  {style.name}
                </option>
              )}
            </For>
          </select>
          <select
            aria-label={t('docxEditor.font')}
            class="h-6 max-w-32 rounded-md border border-edge-muted bg-input px-1.5 text-xs text-ink"
            value={props.fontFamily ?? ''}
            onChange={(event) => props.onFontFamily(event.currentTarget.value)}
          >
            <Show
              when={
                props.fontFamily !== null &&
                !FONT_FAMILIES.includes(props.fontFamily)
              }
            >
              <option value={props.fontFamily ?? ''}>{props.fontFamily}</option>
            </Show>
            <For each={FONT_FAMILIES}>
              {(family) => (
                <option value={family} selected={family === props.fontFamily}>
                  {family}
                </option>
              )}
            </For>
          </select>
          <select
            aria-label={t('docxEditor.fontSize')}
            class="h-6 w-14 rounded-md border border-edge-muted bg-input px-1 text-xs text-ink"
            value={props.fontSize ?? ''}
            onChange={(event) =>
              props.onFontSize(Number(event.currentTarget.value))
            }
          >
            <Show
              when={
                props.fontSize !== null && !FONT_SIZES.includes(props.fontSize)
              }
            >
              <option value={props.fontSize ?? ''}>
                {props.fontSize?.toLocaleString(formatLocale(), {
                  maximumFractionDigits: 20,
                })}
              </option>
            </Show>
            <For each={FONT_SIZES}>
              {(size) => (
                <option value={size} selected={size === props.fontSize}>
                  {size.toLocaleString(formatLocale())}
                </option>
              )}
            </For>
          </select>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <Toolbar.Group>
            <For each={INLINE}>
              {(item) => (
                <Toolbar.Button
                  aria-label={t(item.labelKey)}
                  tooltip={{
                    content: t(item.labelKey),
                    shortcut: item.shortcut,
                  }}
                  aria-pressed={!!props.format[item.format]}
                  onClick={() => props.onFormat(item.format)}
                >
                  {item.icon()}
                </Toolbar.Button>
              )}
            </For>
            <ToolbarMenu
              label={t('docxEditor.textColor')}
              icon={<TextAUnderline class="size-4.5" />}
              testId="color"
              onClose={props.onRefocus}
            >
              <Dropdown.Item onSelect={() => props.onColor(null)}>
                <Swatch hex={null} />
                <span>{t('docxEditor.automatic')}</span>
              </Dropdown.Item>
              <For each={TEXT_COLORS}>
                {(c) => (
                  <Dropdown.Item onSelect={() => props.onColor(c.hex)}>
                    <Swatch hex={c.hex} />
                    <span>{t(c.labelKey)}</span>
                    <Show when={props.color === c.hex}>
                      <Check class="ml-auto size-3.5" />
                    </Show>
                  </Dropdown.Item>
                )}
              </For>
            </ToolbarMenu>
            <ToolbarMenu
              label={t('docxEditor.highlight')}
              icon={<Highlighter class="size-4.5" />}
              testId="highlight"
              onClose={props.onRefocus}
            >
              <Dropdown.Item onSelect={() => props.onHighlight(null)}>
                <Swatch hex={null} />
                <span>{t('docxEditor.noHighlight')}</span>
              </Dropdown.Item>
              <For each={HIGHLIGHTS}>
                {(h) => (
                  <Dropdown.Item onSelect={() => props.onHighlight(h.value)}>
                    <Swatch hex={h.hex} />
                    <span>{t(h.labelKey)}</span>
                    <Show when={props.highlight === h.value}>
                      <Check class="ml-auto size-3.5" />
                    </Show>
                  </Dropdown.Item>
                )}
              </For>
            </ToolbarMenu>
            <Toolbar.Button
              aria-label={t('docxEditor.clearFormatting')}
              tooltip={t('docxEditor.clearFormatting')}
              onClick={() => props.onClearFormat()}
            >
              <TextTSlash class="size-4.5" />
            </Toolbar.Button>
          </Toolbar.Group>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <Toolbar.Group>
            <Toolbar.Button
              aria-label={t('docxEditor.bulletedList')}
              tooltip={t('docxEditor.bulletedList')}
              onClick={() => props.onList('bullet')}
            >
              <ListBullets class="size-4.5" />
            </Toolbar.Button>
            <Toolbar.Button
              aria-label={t('docxEditor.numberedList')}
              tooltip={t('docxEditor.numberedList')}
              onClick={() => props.onList('number')}
            >
              <ListNumbers class="size-4.5" />
            </Toolbar.Button>
          </Toolbar.Group>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <Toolbar.Group>
            <For each={ALIGNMENTS}>
              {(item) => (
                <Toolbar.Button
                  aria-label={t(item.labelKey)}
                  tooltip={t(item.labelKey)}
                  onClick={() => props.onAlign(item.alignment)}
                >
                  {item.icon()}
                </Toolbar.Button>
              )}
            </For>
            <Toolbar.Button
              aria-label={t('docxEditor.decreaseIndent')}
              tooltip={{
                content: t('docxEditor.decreaseIndent'),
                shortcut: 'Shift+Tab',
              }}
              onClick={() => props.onIndent(false)}
            >
              <TextOutdent class="size-4.5" />
            </Toolbar.Button>
            <Toolbar.Button
              aria-label={t('docxEditor.increaseIndent')}
              tooltip={t('docxEditor.increaseIndent')}
              onClick={() => props.onIndent(true)}
            >
              <TextIndent class="size-4.5" />
            </Toolbar.Button>
            <ToolbarMenu
              label={t('docxEditor.lineSpacing')}
              icon={<ArrowsDownUp class="size-4.5" />}
              testId="line-spacing"
              onClose={props.onRefocus}
            >
              <For each={LINE_SPACINGS}>
                {(m) => (
                  <Dropdown.Item onSelect={() => props.onLineSpacing(m)}>
                    <span>
                      {m.toLocaleString(formatLocale(), {
                        minimumFractionDigits: 1,
                      })}
                    </span>
                    <Show
                      when={
                        props.lineSpacing !== null &&
                        Math.abs(props.lineSpacing - m) < 0.01
                      }
                    >
                      <Check class="ml-auto size-3.5" />
                    </Show>
                  </Dropdown.Item>
                )}
              </For>
            </ToolbarMenu>
          </Toolbar.Group>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <Toolbar.Button
            aria-label={t('docxEditor.insertTable')}
            tooltip={t('docxEditor.insertTable')}
            onClick={() => props.onInsertTable()}
          >
            <Table class="size-4.5" />
          </Toolbar.Button>
          <Show when={props.inBody}>
            <ToolbarMenu
              label={t('docxEditor.insertNote')}
              icon={<AsteriskSimple class="size-4.5" />}
              testId="notes"
              onClose={props.onRefocus}
            >
              <Dropdown.Item onSelect={() => props.onInsertNote(false)}>
                <span>{t('docxEditor.footnote')}</span>
              </Dropdown.Item>
              <Dropdown.Item onSelect={() => props.onInsertNote(true)}>
                <span>{t('docxEditor.endnote')}</span>
              </Dropdown.Item>
            </ToolbarMenu>
          </Show>
          <Show when={props.inTable}>
            <ToolbarMenu
              label={t('docxEditor.tableRowsAndColumns')}
              icon={<RowsPlusBottom class="size-4.5" />}
              testId="table"
              onClose={props.onRefocus}
            >
              <For each={TABLE_OPS}>
                {(item) => (
                  <Dropdown.Item onSelect={() => props.onTable(item.op)}>
                    <span>{t(item.labelKey)}</span>
                  </Dropdown.Item>
                )}
              </For>
            </ToolbarMenu>
          </Show>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
          <Toolbar.Group>
            <Toolbar.Button
              aria-label={trackingLabel()}
              tooltip={trackingLabel()}
              aria-pressed={props.tracking}
              data-docx-track-changes
              onClick={() => props.onToggleTracking()}
            >
              <GitDiff class="size-4.5" />
            </Toolbar.Button>
            <Toolbar.Button
              aria-label={markupLabel()}
              tooltip={markupLabel()}
              aria-pressed={props.showMarkup}
              onClick={() => props.onToggleMarkup()}
            >
              <Show
                when={props.showMarkup}
                fallback={<EyeSlash class="size-4.5" />}
              >
                <Eye class="size-4.5" />
              </Show>
            </Toolbar.Button>
            <Show when={props.tracking || props.onRevision}>
              <Toolbar.Button
                aria-label={t('docxEditor.acceptChange')}
                tooltip={t('docxEditor.acceptChange')}
                disabled={!props.onRevision}
                onClick={() => props.onAccept(false)}
              >
                <Check class="size-4.5" />
              </Toolbar.Button>
              <Toolbar.Button
                aria-label={t('docxEditor.rejectChange')}
                tooltip={t('docxEditor.rejectChange')}
                disabled={!props.onRevision}
                onClick={() => props.onReject(false)}
              >
                <X class="size-4.5" />
              </Toolbar.Button>
              <Toolbar.Button
                aria-label={t('docxEditor.acceptAllChanges')}
                tooltip={t('docxEditor.acceptAllChanges')}
                onClick={() => props.onAccept(true)}
              >
                <Checks class="size-4.5" />
              </Toolbar.Button>
              <Toolbar.Button
                aria-label={t('docxEditor.rejectAllChanges')}
                tooltip={t('docxEditor.rejectAllChanges')}
                onClick={() => props.onReject(true)}
              >
                <XCircle class="size-4.5" />
              </Toolbar.Button>
            </Show>
          </Toolbar.Group>
          <Toolbar.Divider class="mx-1.5 my-2.5" />
        </Show>
        <Show when={props.canComment}>
          <Toolbar.Button
            aria-label={t('docxEditor.commentOnSelection')}
            tooltip={{
              content: t('docxEditor.commentOnSelection'),
              shortcut: 'Mod+Alt+M',
            }}
            onClick={() => props.onComment()}
          >
            <ChatCircleText class="size-4.5" />
          </Toolbar.Button>
        </Show>
        <Toolbar.Button
          aria-label={t('docxEditor.findAndReplace')}
          tooltip={{
            content: t('docxEditor.findAndReplace'),
            shortcut: 'Mod+F',
          }}
          onClick={() => props.onFind()}
        >
          <MagnifyingGlass class="size-4.5" />
        </Toolbar.Button>
      </Toolbar>
    </div>
  );
}
