/**
 * Right-click menus on the slide: what they offer depends on what was
 * clicked (empty slide, shapes, text being edited, a table, a chart, a
 * SmartArt graphic).
 */

import { t } from '@app/lib/i18n';
import { MenuItem, MenuSeparator } from '@core/component/ContextMenu';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import AlignBottom from '@icon/system/regular/align-bottom.svg';
import AlignCenterHorizontal from '@icon/system/regular/align-center-horizontal.svg';
import AlignCenterVertical from '@icon/system/regular/align-center-vertical.svg';
import AlignLeft from '@icon/system/regular/align-left.svg';
import AlignRight from '@icon/system/regular/align-right.svg';
import AlignTop from '@icon/system/regular/align-top.svg';
import ArrowClockwise from '@icon/system/regular/arrow-clockwise.svg';
import ArrowCounterClockwise from '@icon/system/regular/arrow-counter-clockwise.svg';
import ArrowLineDown from '@icon/system/regular/arrow-line-down.svg';
import ArrowLineUp from '@icon/system/regular/arrow-line-up.svg';
import ArrowSquareOut from '@icon/system/regular/arrow-square-out.svg';
import ArrowsInLineHorizontal from '@icon/system/regular/arrows-in-line-horizontal.svg';
import ArrowsOutLineHorizontal from '@icon/system/regular/arrows-out-line-horizontal.svg';
import ChartBar from '@icon/system/regular/chart-bar.svg';
import ChatText from '@icon/system/regular/chat-text.svg';
import CheckIcon from '@icon/system/regular/check.svg';
import ClipboardIcon from '@icon/system/regular/clipboard.svg';
import Columns from '@icon/system/regular/columns.svg';
import CopyIcon from '@icon/system/regular/copy.svg';
import CopySimple from '@icon/system/regular/copy-simple.svg';
import CropIcon from '@icon/system/regular/crop.svg';
import Eye from '@icon/system/regular/eye.svg';
import EyeSlash from '@icon/system/regular/eye-slash.svg';
import FlipHorizontal from '@icon/system/regular/flip-horizontal.svg';
import FlipVertical from '@icon/system/regular/flip-vertical.svg';
import GridFour from '@icon/system/regular/grid-four.svg';
import ImageIcon from '@icon/system/regular/image.svg';
import ImageSquare from '@icon/system/regular/image-square.svg';
import LayoutIcon from '@icon/system/regular/layout.svg';
import LinkIcon from '@icon/system/regular/link.svg';
import LinkBreak from '@icon/system/regular/link-break.svg';
import ListBullets from '@icon/system/regular/list-bullets.svg';
import ListNumbers from '@icon/system/regular/list-numbers.svg';
import PaintBucket from '@icon/system/regular/paint-bucket.svg';
import PencilSimple from '@icon/system/regular/pencil-simple.svg';
import Plus from '@icon/system/regular/plus.svg';
import Rows from '@icon/system/regular/rows.svg';
import Ruler from '@icon/system/regular/ruler.svg';
import Scissors from '@icon/system/regular/scissors.svg';
import SelectionAll from '@icon/system/regular/selection-all.svg';
import SlidersHorizontal from '@icon/system/regular/sliders-horizontal.svg';
import Square from '@icon/system/regular/square.svg';
import Stack from '@icon/system/regular/stack.svg';
import TableIcon from '@icon/system/regular/table.svg';
import TextAa from '@icon/system/regular/text-aa.svg';
import TextAlignLeft from '@icon/system/regular/text-align-left.svg';
import Trash from '@icon/system/regular/trash.svg';
import { ContextMenu } from '@kobalte/core/context-menu';
import { Telemetry } from '@macro-inc/observability';
import { copyFromMenu } from '@ui';
import { For, type JSX, Match, Show, Switch } from 'solid-js';
import type { Swatch } from '../core/palette';
import type { AlignMode } from '../core/selection';
import type { EditorCommands } from '../primitives/create-editor-commands';
import { MenuSub, NoIcon } from './menu';
import { type SpellingMenu, SpellingMenuItems } from './spelling-menu';

/** What a right-click landed on. */
export type MenuTarget =
  | { kind: 'canvas' }
  | { kind: 'shapes' }
  | { kind: 'text' }
  | { kind: 'table' }
  | { kind: 'chart' }
  /** A drawing guide (by index among the deck's guides). */
  | { kind: 'guide'; index: number }
  | { kind: 'smartArt' };

/** View ▸ Guides and grid choices, and editing the deck's guides. */
export interface GuideMenuActions {
  /** Whether drawing guides show. */
  shown: boolean;
  toggle: () => void;
  gridlines: boolean;
  toggleGridlines: () => void;
  smartGuides: boolean;
  toggleSmartGuides: () => void;
  add: (orient: 'vertical' | 'horizontal') => void;
  remove: (index: number) => void;
  recolor: (index: number, color: string) => void;
}

export interface StageMenuActions {
  commands: EditorCommands;
  readonly: boolean;
  copy: () => void;
  cut: () => void;
  paste: () => void;
  canPaste: boolean;
  editText?: () => void;
  openFormatPane: (
    section?: 'shape' | 'effects' | 'picture' | 'text' | 'size' | 'background'
  ) => void;
  replacePicture?: () => void;
  /** Enters crop mode for the selected picture. */
  crop?: () => void;
  /** Enters Edit Points for the selected shape, when its points can be edited. */
  editPoints?: () => void;
  editChartData?: () => void;
  changeChartType?: () => void;
  /** The SmartArt items (Add Shape, Change Layout, Convert…). */
  smartArt?: () => JSX.Element;
  selectRows?: () => void;
  selectColumns?: () => void;
  selectTable?: () => void;
  layouts: string[];
  currentLayout?: string;
  swatches: Swatch[];
  newSlide: () => void;
  hideSlide: () => void;
  slideHidden: boolean;
  isPicture: boolean;
  isGroup: boolean;
  selectionCount: number;
  textShape: boolean;
  /** Saves the one selected shape as a picture. */
  savePicture?: () => void;
  /** The link of the clicked text or shape, if it has one. */
  link?: string;
  /** Opens the Insert/Edit Link dialog. */
  editLink: () => void;
  /** Follows a link (opens a web address, goes to a slide). */
  openLink: (link: string) => void;
  removeLink: () => void;
  /** Review ▸ New Comment on what was right-clicked. */
  newComment?: () => void;
  /** Corrections for a misspelled word that was right-clicked. */
  spelling?: SpellingMenu;
  /** Grid and Guides (the empty slide's menu) and a guide's own menu. */
  guides?: GuideMenuActions;
}

/** PowerPoint's Grid and Guides submenu of the slide's menu. */
function GridAndGuides(props: {
  actions: GuideMenuActions;
  readonly: boolean;
}) {
  return (
    <MenuSub
      text={t('slidesEditor.gridAndGuides')}
      icon={<GridFour class="size-4" />}
    >
      <MenuItem
        text={t('slidesEditor.guides')}
        icon={props.actions.shown ? CheckIcon : NoIcon}
        shortcut="opt+f9"
        onClick={props.actions.toggle}
      />
      <MenuItem
        text={t('slidesEditor.gridlines')}
        icon={props.actions.gridlines ? CheckIcon : NoIcon}
        onClick={props.actions.toggleGridlines}
      />
      <MenuItem
        text={t('slidesEditor.smartGuides')}
        icon={props.actions.smartGuides ? CheckIcon : NoIcon}
        onClick={props.actions.toggleSmartGuides}
      />
      <MenuSeparator />
      <MenuItem
        text={t('slidesEditor.addVerticalGuide')}
        icon={NoIcon}
        disabled={props.readonly}
        onClick={() => props.actions.add('vertical')}
      />
      <MenuItem
        text={t('slidesEditor.addHorizontalGuide')}
        icon={NoIcon}
        disabled={props.readonly}
        onClick={() => props.actions.add('horizontal')}
      />
    </MenuSub>
  );
}

async function copyLink(link: string) {
  try {
    await navigator.clipboard.writeText(link.replace(/^mailto:/i, ''));
    return true;
  } catch (error) {
    Telemetry.error(error, { surface: 'pptx-editor' });
    toast.failure('Could not copy link');
    return false;
  }
}

/** Link…, or Edit/Open/Copy/Remove Link for something linked. */
function LinkItems(props: { a: StageMenuActions }) {
  const ro = () => props.a.readonly;
  return (
    <Show
      when={props.a.link}
      fallback={
        <MenuItem
          text={t('slidesEditor.linkMenu')}
          icon={LinkIcon}
          shortcut="cmd+k"
          disabled={ro()}
          onClick={() => props.a.editLink()}
        />
      }
    >
      {(link) => (
        <>
          <MenuItem
            text={t('slidesEditor.editLinkMenu')}
            icon={LinkIcon}
            shortcut="cmd+k"
            disabled={ro()}
            onClick={() => props.a.editLink()}
          />
          <MenuItem
            text={t('slidesEditor.openLink')}
            icon={ArrowSquareOut}
            onClick={() => props.a.openLink(link())}
          />
          <Show when={!link().startsWith('#')}>
            <MenuItem
              text={t('slidesEditor.copyLink')}
              icon={CopyIcon}
              onClick={() =>
                fireAndForget(
                  copyFromMenu(() => copyLink(link())),
                  'pptx-editor'
                )
              }
            />
          </Show>
          <MenuItem
            text={t('slidesEditor.removeLink')}
            icon={LinkBreak}
            disabled={ro()}
            onClick={() => props.a.removeLink()}
          />
        </>
      )}
    </Show>
  );
}

function ClipboardItems(props: { a: StageMenuActions; copyOnly?: boolean }) {
  return (
    <>
      <Show when={!props.copyOnly}>
        <MenuItem
          text={t('slidesEditor.cut')}
          icon={Scissors}
          shortcut="cmd+x"
          disabled={props.a.readonly}
          onClick={props.a.cut}
        />
      </Show>
      <MenuItem
        text={t('slidesEditor.copy')}
        icon={CopyIcon}
        shortcut="cmd+c"
        onClick={props.a.copy}
      />
      <MenuItem
        text={t('slidesEditor.paste')}
        icon={ClipboardIcon}
        shortcut="cmd+v"
        disabled={props.a.readonly || !props.a.canPaste}
        onClick={props.a.paste}
      />
    </>
  );
}

function ArrangeItems(props: { a: StageMenuActions }) {
  const c = () => props.a.commands;
  const align = (mode: AlignMode) => () => c().alignShapes(mode);
  return (
    <>
      <MenuSub
        text={t('slidesEditor.group')}
        icon={<Stack class="size-4" />}
        disabled={props.a.readonly}
      >
        <MenuItem
          text={t('slidesEditor.group')}
          shortcut="cmd+g"
          disabled={props.a.selectionCount < 2}
          onClick={() => fireAndForget(c().group(), 'pptx-editor')}
        />
        <MenuItem
          text={t('slidesEditor.ungroup')}
          shortcut="cmd+shift+g"
          disabled={!props.a.isGroup}
          onClick={() => fireAndForget(c().ungroup(), 'pptx-editor')}
        />
      </MenuSub>
      <MenuSub
        text={t('slidesEditor.bringToFront')}
        icon={<ArrowLineUp class="size-4" />}
        disabled={props.a.readonly}
      >
        <MenuItem
          text={t('slidesEditor.bringToFront')}
          shortcut="cmd+shift+]"
          onClick={() => c().arrange('front')}
        />
        <MenuItem
          text={t('slidesEditor.bringForward')}
          shortcut="cmd+]"
          onClick={() => c().arrange('forward')}
        />
      </MenuSub>
      <MenuSub
        text={t('slidesEditor.sendToBack')}
        icon={<ArrowLineDown class="size-4" />}
        disabled={props.a.readonly}
      >
        <MenuItem
          text={t('slidesEditor.sendToBack')}
          shortcut="cmd+shift+["
          onClick={() => c().arrange('back')}
        />
        <MenuItem
          text={t('slidesEditor.sendBackward')}
          shortcut="cmd+["
          onClick={() => c().arrange('backward')}
        />
      </MenuSub>
      <MenuSub
        text={t('slidesEditor.align')}
        icon={<AlignLeft class="size-4" />}
        disabled={props.a.readonly}
      >
        <MenuItem
          text={t('slidesEditor.alignLeft')}
          icon={AlignLeft}
          onClick={align('left')}
        />
        <MenuItem
          text={t('slidesEditor.alignCenter')}
          icon={AlignCenterHorizontal}
          onClick={align('center')}
        />
        <MenuItem
          text={t('slidesEditor.alignRight')}
          icon={AlignRight}
          onClick={align('right')}
        />
        <MenuSeparator />
        <MenuItem
          text={t('slidesEditor.alignTop')}
          icon={AlignTop}
          onClick={align('top')}
        />
        <MenuItem
          text={t('slidesEditor.alignMiddle')}
          icon={AlignCenterVertical}
          onClick={align('middle')}
        />
        <MenuItem
          text={t('slidesEditor.alignBottom')}
          icon={AlignBottom}
          onClick={align('bottom')}
        />
        <MenuSeparator />
        <MenuItem
          text={t('slidesEditor.distributeHorizontally')}
          disabled={props.a.selectionCount === 2}
          onClick={align('distributeH')}
        />
        <MenuItem
          text={t('slidesEditor.distributeVertically')}
          disabled={props.a.selectionCount === 2}
          onClick={align('distributeV')}
        />
      </MenuSub>
      <MenuSub
        text={t('slidesEditor.rotate')}
        icon={<ArrowClockwise class="size-4" />}
        disabled={props.a.readonly}
      >
        <MenuItem
          text={t('slidesEditor.rotateRight')}
          icon={ArrowClockwise}
          onClick={() => c().rotate('right90')}
        />
        <MenuItem
          text={t('slidesEditor.rotateLeft')}
          icon={ArrowCounterClockwise}
          onClick={() => c().rotate('left90')}
        />
        <MenuItem
          text="Flip vertical"
          icon={FlipVertical}
          onClick={() => c().rotate('flipV')}
        />
        <MenuItem
          text="Flip horizontal"
          icon={FlipHorizontal}
          onClick={() => c().rotate('flipH')}
        />
      </MenuSub>
    </>
  );
}

function ColorSub(props: {
  text: string;
  icon: JSX.Element;
  swatches: Swatch[];
  noneLabel?: string;
  disabled?: boolean;
  onPick: (value: string | null) => void;
}) {
  return (
    <MenuSub text={props.text} icon={props.icon} disabled={props.disabled}>
      <div class="grid grid-cols-8 gap-1 p-1.5">
        <For each={props.swatches}>
          {(s) => (
            <ContextMenu.Item
              class="size-5 rounded-sm border border-edge-muted outline-none data-[highlighted]:ring-2 data-[highlighted]:ring-accent"
              style={{ background: s.css }}
              aria-label={s.label}
              title={s.label}
              onSelect={() => props.onPick(s.value)}
            />
          )}
        </For>
      </div>
      <Show when={props.noneLabel}>
        <MenuItem text={props.noneLabel} onClick={() => props.onPick(null)} />
      </Show>
    </MenuSub>
  );
}

/** The menu for a target. */
export function StageMenuItems(props: {
  target: MenuTarget;
  a: StageMenuActions;
}) {
  const a = () => props.a;
  const c = () => props.a.commands;
  const ro = () => props.a.readonly;
  return (
    <>
      <Show when={a().spelling}>
        {(menu) => <SpellingMenuItems menu={menu()} />}
      </Show>
      <Switch>
        <Match when={props.target.kind === 'canvas'}>
          <ClipboardItems a={a()} copyOnly />
          <MenuSeparator />
          <MenuItem
            text={t('slidesEditor.selectAll')}
            icon={SelectionAll}
            shortcut="cmd+a"
            onClick={() => c().selectAll()}
          />
          <MenuSeparator />
          <MenuItem
            text={t('slidesEditor.newSlide')}
            icon={Plus}
            shortcut="cmd+m"
            disabled={ro()}
            onClick={a().newSlide}
          />
          <Show when={a().layouts.length > 0}>
            <MenuSub
              text={t('slidesEditor.layout')}
              icon={<LayoutIcon class="size-4" />}
              disabled={ro()}
            >
              <For each={a().layouts}>
                {(layout) => (
                  <MenuItem
                    text={layout}
                    icon={layout === a().currentLayout ? CheckIcon : NoIcon}
                    onClick={() =>
                      fireAndForget(c().setLayout(layout), 'pptx-editor')
                    }
                  />
                )}
              </For>
            </MenuSub>
          </Show>
          <MenuItem
            text={t(
              a().slideHidden
                ? 'slidesEditor.unhideSlide'
                : 'slidesEditor.hideSlide'
            )}
            icon={a().slideHidden ? Eye : EyeSlash}
            disabled={ro()}
            onClick={a().hideSlide}
          />
          <MenuSeparator />
          <Show when={a().guides}>
            {(actions) => <GridAndGuides actions={actions()} readonly={ro()} />}
          </Show>
          <MenuItem
            text={t('slidesEditor.formatBackgroundMenu')}
            icon={PaintBucket}
            disabled={ro()}
            onClick={() => a().openFormatPane('background')}
          />
        </Match>
        <Match
          when={
            props.target.kind === 'guide' && a().guides
              ? { actions: a().guides!, index: props.target.index }
              : undefined
          }
        >
          {(guide) => (
            <>
              <MenuItem
                text={t('slidesEditor.addVerticalGuide')}
                disabled={ro()}
                onClick={() => guide().actions.add('vertical')}
              />
              <MenuItem
                text={t('slidesEditor.addHorizontalGuide')}
                disabled={ro()}
                onClick={() => guide().actions.add('horizontal')}
              />
              <MenuSeparator />
              <ColorSub
                text={t('slidesEditor.color')}
                icon={<PaintBucket class="size-4" />}
                swatches={a().swatches}
                disabled={ro()}
                onPick={(v) => v && guide().actions.recolor(guide().index, v)}
              />
              <MenuItem
                text={t('common.delete')}
                icon={Trash}
                disabled={ro()}
                onClick={() => guide().actions.remove(guide().index)}
              />
            </>
          )}
        </Match>
        <Match when={props.target.kind === 'text'}>
          <ClipboardItems a={a()} />
          <MenuSeparator />
          <MenuItem
            text={t('slidesEditor.fontMenu')}
            icon={TextAa}
            disabled={ro()}
            onClick={() => a().openFormatPane('text')}
          />
          <MenuItem
            text={t('slidesEditor.paragraphMenu')}
            icon={ListBullets}
            disabled={ro()}
            onClick={() => a().openFormatPane('text')}
          />
          <MenuSub
            text={t('slidesEditor.bullets')}
            icon={<ListBullets class="size-4" />}
            disabled={ro()}
          >
            <MenuItem
              text={t('slidesEditor.none')}
              onClick={() =>
                fireAndForget(c().setBullets({ kind: 'none' }), 'pptx-editor')
              }
            />
            <For each={['•', '○', '▪', '➢', '✓', '–']}>
              {(char) => (
                <MenuItem
                  text={t('slidesEditor.bulletChoice', { char })}
                  onClick={() =>
                    fireAndForget(
                      c().setBullets({ kind: 'char', char }),
                      'pptx-editor'
                    )
                  }
                />
              )}
            </For>
          </MenuSub>
          <MenuSub
            text={t('slidesEditor.numbering')}
            icon={<ListNumbers class="size-4" />}
            disabled={ro()}
          >
            <MenuItem
              text={t('slidesEditor.none')}
              onClick={() =>
                fireAndForget(c().setBullets({ kind: 'none' }), 'pptx-editor')
              }
            />
            <For
              each={[
                ['arabicPeriod', '1. 2. 3.'],
                ['arabicParenR', '1) 2) 3)'],
                ['romanUcPeriod', 'I. II. III.'],
                ['alphaUcPeriod', 'A. B. C.'],
                ['alphaLcParenR', 'a) b) c)'],
              ]}
            >
              {([scheme, label]) => (
                <MenuItem
                  text={label}
                  onClick={() =>
                    fireAndForget(
                      c().setBullets({ kind: 'number', scheme, start: 1 }),
                      'pptx-editor'
                    )
                  }
                />
              )}
            </For>
          </MenuSub>
          <LinkItems a={a()} />
          <MenuSeparator />
          <MenuItem
            text={t('slidesEditor.selectAll')}
            icon={SelectionAll}
            shortcut="cmd+a"
            onClick={() => c().selectAll()}
          />
        </Match>
        <Match when={props.target.kind === 'table'}>
          <ClipboardItems a={a()} />
          <MenuSeparator />
          <MenuSub
            text={t('slidesEditor.insert')}
            icon={<Plus class="size-4" />}
            disabled={ro()}
          >
            <MenuItem
              text={t('slidesEditor.insertRowsAbove')}
              icon={Rows}
              onClick={() =>
                fireAndForget(c().insertRows('above'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.insertRowsBelow')}
              icon={Rows}
              onClick={() =>
                fireAndForget(c().insertRows('below'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.insertColumnsLeft')}
              icon={Columns}
              onClick={() =>
                fireAndForget(c().insertColumns('left'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.insertColumnsRight')}
              icon={Columns}
              onClick={() =>
                fireAndForget(c().insertColumns('right'), 'pptx-editor')
              }
            />
          </MenuSub>
          <MenuSub
            text="Delete"
            icon={<Trash class="size-4" />}
            disabled={ro()}
          >
            <MenuItem
              text={t('slidesEditor.deleteRows')}
              onClick={() => fireAndForget(c().deleteRows(), 'pptx-editor')}
            />
            <MenuItem
              text={t('slidesEditor.deleteColumns')}
              onClick={() => fireAndForget(c().deleteColumns(), 'pptx-editor')}
            />
            <MenuItem
              text={t('slidesEditor.deleteTable')}
              onClick={() => fireAndForget(c().deleteTable(), 'pptx-editor')}
            />
          </MenuSub>
          <MenuSub
            text={t('slideRibbon.select')}
            icon={<TableIcon class="size-4" />}
          >
            <MenuItem
              text={t('slidesEditor.selectRow')}
              onClick={() => a().selectRows?.()}
            />
            <MenuItem
              text={t('slidesEditor.selectRow')}
              onClick={() => a().selectRows?.()}
            />
            <MenuItem
              text={t('slidesEditor.selectColumn')}
              onClick={() => a().selectColumns?.()}
            />
            <MenuItem
              text={t('slidesEditor.selectTable')}
              onClick={() => a().selectTable?.()}
            />
          </MenuSub>
          <MenuItem
            text={t('slidesEditor.mergeCells')}
            icon={ArrowsInLineHorizontal}
            disabled={ro() || !c().canMerge()}
            onClick={() => fireAndForget(c().mergeCells(), 'pptx-editor')}
          />
          <MenuItem
            text={t('slidesEditor.splitCells')}
            icon={ArrowsOutLineHorizontal}
            disabled={ro() || !c().canSplit()}
            onClick={() => fireAndForget(c().splitCells(), 'pptx-editor')}
          />
          <MenuSeparator />
          <ColorSub
            text={t('slidesEditor.shading')}
            icon={<PaintBucket class="size-4" />}
            swatches={a().swatches}
            noneLabel={t('slidesEditor.noFill')}
            disabled={ro()}
            onPick={(v) => fireAndForget(c().fillCells(v), 'pptx-editor')}
          />
          <MenuSub
            text={t('slidesEditor.borders')}
            icon={<Square class="size-4" />}
            disabled={ro()}
          >
            <For
              each={
                [
                  ['all', 'All borders'],
                  ['outside', 'Outside borders'],
                  ['inside', 'Inside borders'],
                  ['top', 'Top border'],
                  ['bottom', 'Bottom border'],
                  ['left', 'Left border'],
                  ['right', 'Right border'],
                  ['insideHorizontal', 'Inside horizontal border'],
                  ['insideVertical', 'Inside vertical border'],
                ] as const
              }
            >
              {([edges, label]) => (
                <MenuItem
                  text={label}
                  onClick={() =>
                    fireAndForget(c().borderCells(edges), 'pptx-editor')
                  }
                />
              )}
            </For>
            <MenuSeparator />
            <MenuItem
              text={t('slidesEditor.noBorder')}
              onClick={() =>
                fireAndForget(c().borderCells('all', true), 'pptx-editor')
              }
            />
          </MenuSub>
          <MenuSub
            text={t('slidesEditor.alignText')}
            icon={<TextAlignLeft class="size-4" />}
            disabled={ro()}
          >
            <MenuItem
              text={t('slidesEditor.left')}
              icon={AlignLeft}
              onClick={() =>
                fireAndForget(c().alignCells('left'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.center')}
              icon={AlignCenterHorizontal}
              onClick={() =>
                fireAndForget(c().alignCells('center'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.right')}
              icon={AlignRight}
              onClick={() =>
                fireAndForget(c().alignCells('right'), 'pptx-editor')
              }
            />
            <MenuSeparator />
            <MenuItem
              text={t('slidesEditor.top')}
              icon={AlignTop}
              onClick={() =>
                fireAndForget(c().anchorCells('top'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.middle')}
              icon={AlignCenterVertical}
              onClick={() =>
                fireAndForget(c().anchorCells('middle'), 'pptx-editor')
              }
            />
            <MenuItem
              text={t('slidesEditor.bottom')}
              icon={AlignBottom}
              onClick={() =>
                fireAndForget(c().anchorCells('bottom'), 'pptx-editor')
              }
            />
          </MenuSub>
          <MenuItem
            text={t('slidesEditor.distributeRows')}
            icon={Rows}
            disabled={ro()}
            onClick={() => fireAndForget(c().distributeRows(), 'pptx-editor')}
          />
          <MenuItem
            text={t('slidesEditor.distributeColumns')}
            icon={Columns}
            disabled={ro()}
            onClick={() =>
              fireAndForget(c().distributeColumns(), 'pptx-editor')
            }
          />
          <MenuSeparator />
          <ArrangeItems a={a()} />
          <MenuItem
            text={t('slidesEditor.formatShapeMenu')}
            icon={SlidersHorizontal}
            disabled={ro()}
            onClick={() => a().openFormatPane('shape')}
          />
        </Match>
        <Match when={props.target.kind === 'chart'}>
          <ClipboardItems a={a()} />
          <MenuSeparator />
          <Show when={a().editChartData}>
            <MenuItem
              text={t('slidesEditor.editDataMenu')}
              icon={TableIcon}
              disabled={ro()}
              onClick={() => a().editChartData?.()}
            />
          </Show>
          <Show when={a().changeChartType}>
            <MenuItem
              text={t('slidesEditor.changeChartTypeMenu')}
              icon={ChartBar}
              disabled={ro()}
              onClick={() => a().changeChartType?.()}
            />
          </Show>
          <MenuSeparator />
          <ArrangeItems a={a()} />
          <MenuItem
            text={t('slidesEditor.formatChartAreaMenu')}
            icon={SlidersHorizontal}
            disabled={ro()}
            onClick={() => a().openFormatPane('shape')}
          />
          <MenuSeparator />
          <MenuItem
            text={t('common.delete')}
            icon={Trash}
            shortcut="delete"
            disabled={ro()}
            onClick={() =>
              fireAndForget(a().commands.deleteSelection(), 'pptx-editor')
            }
          />
        </Match>
        <Match when={props.target.kind === 'smartArt'}>
          <ClipboardItems a={a()} />
          <MenuSeparator />
          {a().smartArt?.()}
          <MenuSeparator />
          <ArrangeItems a={a()} />
          <MenuItem
            text={t('slidesEditor.sizeAndPosition')}
            icon={Ruler}
            disabled={ro()}
            onClick={() => a().openFormatPane('size')}
          />
          <MenuSeparator />
          <MenuItem
            text={t('common.delete')}
            icon={Trash}
            shortcut="delete"
            disabled={ro()}
            onClick={() =>
              fireAndForget(a().commands.deleteSelection(), 'pptx-editor')
            }
          />
        </Match>
        <Match when={props.target.kind === 'shapes'}>
          <ClipboardItems a={a()} />
          <MenuItem
            text={t('slidesEditor.duplicate')}
            icon={CopySimple}
            shortcut="cmd+d"
            disabled={ro()}
            onClick={() =>
              fireAndForget(c().duplicateSelection(), 'pptx-editor')
            }
          />
          <MenuSeparator />
          <Show
            when={a().editText && a().textShape && a().selectionCount === 1}
          >
            <MenuItem
              text={t('slidesEditor.editText')}
              icon={PencilSimple}
              shortcut="enter"
              disabled={ro()}
              onClick={() => a().editText?.()}
            />
          </Show>
          <Show when={a().editPoints && a().selectionCount === 1}>
            <MenuItem
              text={t('slidesEditor.editPoints')}
              icon={PencilSimple}
              disabled={ro()}
              onClick={() => a().editPoints?.()}
            />
          </Show>
          <Show when={a().isPicture && a().replacePicture}>
            <MenuItem
              text={t('slidesEditor.changePictureMenu')}
              icon={ImageIcon}
              disabled={ro()}
              onClick={() => a().replacePicture?.()}
            />
          </Show>
          <Show when={a().isPicture && a().crop}>
            <MenuItem
              text={t('slidesEditor.crop')}
              icon={CropIcon}
              disabled={ro()}
              onClick={() => a().crop?.()}
            />
          </Show>
          <ArrangeItems a={a()} />
          <Show when={a().selectionCount > 0}>
            <MenuSeparator />
            <LinkItems a={a()} />
          </Show>
          <MenuSeparator />
          <ColorSub
            text={t('slidesEditor.fill')}
            icon={<PaintBucket class="size-4" />}
            swatches={a().swatches}
            noneLabel={t('slidesEditor.noFill')}
            disabled={ro()}
            onPick={(v) => fireAndForget(c().fillColor(v), 'pptx-editor')}
          />
          <ColorSub
            text={t('slidesEditor.outline')}
            icon={<PencilSimple class="size-4" />}
            swatches={a().swatches}
            noneLabel="No outline"
            disabled={ro()}
            onPick={(v) =>
              fireAndForget(
                c().setLine(v ? { color: v } : { none: true }),
                'pptx-editor'
              )
            }
          />
          <MenuItem
            text={t('slidesEditor.sizeAndPosition')}
            icon={Ruler}
            disabled={ro()}
            onClick={() => a().openFormatPane('size')}
          />
          <Show when={a().savePicture && a().selectionCount === 1}>
            <MenuItem
              text={t('slidesEditor.saveAsPicture')}
              icon={ImageSquare}
              onClick={() => a().savePicture?.()}
            />
          </Show>
          <MenuItem
            text={t(
              a().isPicture
                ? 'slidesEditor.formatPictureMenu'
                : 'slidesEditor.formatShapeMenu'
            )}
            icon={SlidersHorizontal}
            disabled={ro()}
            onClick={() =>
              a().openFormatPane(a().isPicture ? 'picture' : 'shape')
            }
          />
          <MenuSeparator />
          <MenuItem
            text={t('common.delete')}
            icon={Trash}
            shortcut="delete"
            disabled={ro()}
            onClick={() => fireAndForget(c().deleteSelection(), 'pptx-editor')}
          />
        </Match>
      </Switch>
      <Show when={a().newComment}>
        {(newComment) => (
          <>
            <MenuSeparator />
            <MenuItem
              text={t('slidesEditor.newComment')}
              icon={ChatText}
              disabled={ro()}
              onClick={() => newComment()()}
            />
          </>
        )}
      </Show>
    </>
  );
}
