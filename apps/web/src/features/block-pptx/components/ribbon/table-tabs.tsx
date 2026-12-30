/**
 * Contextual tabs for tables: Table Design (styles, shading, borders) and
 * Layout (rows, columns, merging, sizes, alignment).
 */

import { t } from '@app/lib/i18n';
import {
  PopoverItem,
  PopoverLabel,
  RibbonButton,
  RibbonGroup,
  RibbonPopover,
  RibbonRow,
  RibbonStack,
  RibbonTextButton,
  SizeFields,
} from '@core/component/OfficeRibbon/controls';
import type { ShapeOutline, TableStyleInfo } from '@core/pptx-engine/types';
import { fireAndForget } from '@core/util/fireAndForget';
import AlignBottom from '@icon/system/regular/align-bottom.svg';
import AlignCenterVertical from '@icon/system/regular/align-center-vertical.svg';
import AlignTop from '@icon/system/regular/align-top.svg';
import PaintBucket from '@icon/system/regular/paint-bucket.svg';
import TextAlignCenter from '@icon/system/regular/text-align-center.svg';
import TextAlignLeft from '@icon/system/regular/text-align-left.svg';
import TextAlignRight from '@icon/system/regular/text-align-right.svg';
import Trash from '@icon/system/regular/trash.svg';
import { For, Show } from 'solid-js';
import { ColorPicker } from './color-picker';
import { useRibbon } from './ribbon';
import { TextDirectionMenu } from './text-direction';

const BORDER_EDGES = [
  ['all', 'slideRibbon.allBorders'],
  ['outside', 'slideRibbon.outsideBorders'],
  ['inside', 'slideRibbon.insideBorders'],
  ['top', 'slideRibbon.topBorder'],
  ['bottom', 'slideRibbon.bottomBorder'],
  ['left', 'slideRibbon.leftBorder'],
  ['right', 'slideRibbon.rightBorder'],
  ['insideHorizontal', 'slideRibbon.insideHorizontal'],
  ['insideVertical', 'slideRibbon.insideVertical'],
] as const;

/** A small picture of which edges a border choice draws. */
function BorderIcon(props: { edges: string }) {
  const e = () => props.edges;
  const on = (edge: string) =>
    e() === 'all' ||
    e() === edge ||
    (e() === 'outside' && ['top', 'bottom', 'left', 'right'].includes(edge)) ||
    (e() === 'inside' && ['insideHorizontal', 'insideVertical'].includes(edge));
  const line = (edge: string, d: string) => (
    <path
      d={d}
      class={on(edge) ? 'stroke-ink' : 'stroke-ink/25'}
      stroke-width={on(edge) ? 1.6 : 0.8}
      stroke-dasharray={on(edge) ? undefined : '1 1'}
    />
  );
  return (
    <svg viewBox="0 0 16 16" class="size-4 fill-none">
      {line('top', 'M2 2H14')}
      {line('bottom', 'M2 14H14')}
      {line('left', 'M2 2V14')}
      {line('right', 'M14 2V14')}
      {line('insideHorizontal', 'M2 8H14')}
      {line('insideVertical', 'M8 2V14')}
    </svg>
  );
}

export interface TableTabProps {
  table: ShapeOutline;
  styles: TableStyleInfo[];
  selectRows: () => void;
  selectColumns: () => void;
  selectTable: () => void;
}

export function TableDesignTab(props: TableTabProps) {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  const style = () => props.table.table?.style;
  const option = (
    key:
      | 'firstRow'
      | 'lastRow'
      | 'bandRow'
      | 'firstCol'
      | 'lastCol'
      | 'bandCol',
    label: () => string
  ) => (
    <label class="flex items-center gap-1 px-1 text-xs">
      <input
        type="checkbox"
        class="accent-accent"
        disabled={ro() || !c.setTableStyle}
        checked={style()?.[key] ?? false}
        onChange={(e) =>
          fireAndForget(
            c.setTableStyle({ [key]: e.currentTarget.checked }),
            'pptx-editor'
          )
        }
      />
      {label()}
    </label>
  );
  return (
    <>
      <RibbonGroup label={t('slideRibbon.tableStyleOptions')}>
        <div class="grid grid-flow-col grid-rows-2 gap-x-1">
          {option('firstRow', () => t('slideRibbon.headerRow'))}
          {option('lastRow', () => t('slideRibbon.totalRow'))}
          {option('bandRow', () => t('slideRibbon.bandedRows'))}
          {option('firstCol', () => t('slideRibbon.firstColumn'))}
          {option('lastCol', () => t('slideRibbon.lastColumn'))}
          {option('bandCol', () => t('slideRibbon.bandedColumns'))}
        </div>
      </RibbonGroup>
      <Show when={props.styles.length > 0}>
        <RibbonGroup label={t('slideRibbon.tableStyles')}>
          <RibbonPopover
            large
            label={t('slideRibbon.tableStyles')}
            text={style()?.name ?? t('slideRibbon.styles')}
            icon={<span class="sr-only">{t('slideRibbon.tableStyles')}</span>}
            disabled={ro()}
            testId="pptx-table-styles"
          >
            {(close) => (
              <div class="flex max-h-[60vh] min-w-72 flex-col overflow-y-auto">
                <For each={props.styles}>
                  {(s) => (
                    <PopoverItem
                      label={s.name}
                      active={s.id === style()?.id}
                      icon={<TableStyleSwatch name={s.name} />}
                      onClick={() => {
                        close();
                        fireAndForget(
                          c.setTableStyle({ style: s.id }),
                          'pptx-editor'
                        );
                      }}
                    />
                  )}
                </For>
              </div>
            )}
          </RibbonPopover>
        </RibbonGroup>
      </Show>
      <RibbonGroup label={t('slideRibbon.cells')}>
        <RibbonPopover
          label={t('slideRibbon.shading')}
          icon={<PaintBucket class="size-3.5" />}
          disabled={ro()}
          testId="pptx-cell-shading"
        >
          {(close) => (
            <ColorPicker
              themeGrid={env.themeGrid()}
              standard={env.standardColors}
              noneLabel={t('slidesEditor.noFill')}
              onPick={(v) => {
                close();
                fireAndForget(c.fillCells(v), 'pptx-editor');
              }}
            />
          )}
        </RibbonPopover>
        <RibbonPopover
          label={t('slideRibbon.borders')}
          icon={<BorderIcon edges="all" />}
          disabled={ro()}
          testId="pptx-cell-borders"
        >
          {(close) => (
            <div class="flex min-w-56 flex-col">
              <For each={BORDER_EDGES}>
                {([edges, key]) => (
                  <PopoverItem
                    label={t(key)}
                    icon={<BorderIcon edges={edges} />}
                    onClick={() => {
                      close();
                      fireAndForget(c.borderCells(edges), 'pptx-editor');
                    }}
                  />
                )}
              </For>
              <PopoverItem
                label={t('slideRibbon.noBorder')}
                icon={<BorderIcon edges="none" />}
                onClick={() => {
                  close();
                  fireAndForget(c.borderCells('all', true), 'pptx-editor');
                }}
              />
              <PopoverLabel>{t('slideRibbon.pen')}</PopoverLabel>
              <ColorPicker
                themeGrid={env.themeGrid()}
                standard={env.standardColors}
                onPick={(v) => {
                  if (v) c.setBorderPen({ color: v });
                }}
              />
              <div class="flex flex-wrap gap-1 px-1 pt-1">
                <For each={[0.5, 1, 1.5, 2.25, 3, 4.5]}>
                  {(w) => (
                    <button
                      type="button"
                      class="rounded-md border border-edge-muted px-1.5 py-0.5 text-xs hover:bg-ink/5"
                      onClick={() => c.setBorderPen({ width: w })}
                    >
                      {t('slideRibbon.points', { size: w })}
                    </button>
                  )}
                </For>
              </div>
            </div>
          )}
        </RibbonPopover>
      </RibbonGroup>
    </>
  );
}

/** A tiny preview of a built-in style from its name (accent color, kind). */
function TableStyleSwatch(props: { name: string }) {
  const env = useRibbon();
  const accent = () => {
    const m = /Accent (\d)/.exec(props.name);
    const slot = m ? `accent${m[1]}` : 'dk1';
    return env.deck()?.themeColors.find(([s]) => s === slot)?.[1] ?? '#444444';
  };
  const kind = () =>
    /Medium|Dark/.test(props.name)
      ? 'solid'
      : /Light/.test(props.name)
        ? 'light'
        : 'grid';
  return (
    <svg viewBox="0 0 16 12" class="h-3 w-4">
      <rect
        x="0"
        y="0"
        width="16"
        height="3"
        fill={kind() === 'grid' ? 'none' : accent()}
        stroke={accent()}
        stroke-width="0.6"
      />
      <For each={[3, 6, 9]}>
        {(y, i) => (
          <rect
            x="0"
            y={y}
            width="16"
            height="3"
            fill={
              kind() === 'solid' && i() % 2 === 0
                ? `color-mix(in srgb, ${accent()} 30%, white)`
                : 'white'
            }
            stroke={kind() === 'light' ? 'none' : accent()}
            stroke-width="0.4"
          />
        )}
      </For>
    </svg>
  );
}

export function TableLayoutTab(props: TableTabProps) {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  return (
    <>
      <RibbonGroup label={t('slidesEditor.table')}>
        <RibbonPopover
          large
          label={t('slideRibbon.select')}
          text={t('slideRibbon.select')}
          icon={<span class="sr-only">{t('slideRibbon.select')}</span>}
        >
          {(close) => (
            <div class="flex min-w-40 flex-col">
              <PopoverItem
                label={t('slidesEditor.selectRow')}
                onClick={() => {
                  close();
                  props.selectRows();
                }}
              />
              <PopoverItem
                label={t('slidesEditor.selectColumn')}
                onClick={() => {
                  close();
                  props.selectColumns();
                }}
              />
              <PopoverItem
                label={t('slidesEditor.selectTable')}
                onClick={() => {
                  close();
                  props.selectTable();
                }}
              />
            </div>
          )}
        </RibbonPopover>
      </RibbonGroup>
      <RibbonGroup label={t('slideRibbon.rowsAndColumns')}>
        <RibbonPopover
          large
          label={t('slideRibbon.delete')}
          text={t('slideRibbon.delete')}
          icon={<Trash class="size-3.5" />}
          disabled={ro()}
          testId="pptx-table-delete"
        >
          {(close) => (
            <div class="flex min-w-40 flex-col">
              <PopoverItem
                label={t('slidesEditor.deleteColumns')}
                onClick={() => {
                  close();
                  fireAndForget(c.deleteColumns(), 'pptx-editor');
                }}
              />
              <PopoverItem
                label={t('slidesEditor.deleteRows')}
                onClick={() => {
                  close();
                  fireAndForget(c.deleteRows(), 'pptx-editor');
                }}
              />
              <PopoverItem
                label={t('slidesEditor.deleteTable')}
                onClick={() => {
                  close();
                  fireAndForget(c.deleteTable(), 'pptx-editor');
                }}
              />
            </div>
          )}
        </RibbonPopover>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slideRibbon.insertAbove')}
            disabled={ro()}
            data-testid="pptx-insert-row-above"
            onClick={() => fireAndForget(c.insertRows('above'), 'pptx-editor')}
          >
            {t('slideRibbon.insertAbove')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slideRibbon.insertBelow')}
            disabled={ro()}
            data-testid="pptx-insert-row-below"
            onClick={() => fireAndForget(c.insertRows('below'), 'pptx-editor')}
          >
            {t('slideRibbon.insertBelow')}
          </RibbonTextButton>
        </RibbonStack>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slideRibbon.insertLeft')}
            disabled={ro()}
            onClick={() =>
              fireAndForget(c.insertColumns('left'), 'pptx-editor')
            }
          >
            {t('slideRibbon.insertLeft')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slideRibbon.insertRight')}
            disabled={ro()}
            data-testid="pptx-insert-col-right"
            onClick={() =>
              fireAndForget(c.insertColumns('right'), 'pptx-editor')
            }
          >
            {t('slideRibbon.insertRight')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label={t('slideRibbon.merge')}>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slideRibbon.mergeCells')}
            disabled={ro() || !c.canMerge()}
            data-testid="pptx-merge-cells"
            onClick={() => fireAndForget(c.mergeCells(), 'pptx-editor')}
          >
            {t('slideRibbon.mergeCells')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slideRibbon.splitCells')}
            disabled={ro() || !c.canSplit()}
            onClick={() => fireAndForget(c.splitCells(), 'pptx-editor')}
          >
            {t('slideRibbon.splitCells')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label={t('slideRibbon.cellSize')}>
        <SizeFields
          height={c.cellSize()?.h}
          width={c.cellSize()?.w}
          disabled={ro()}
          heightLabel={t('slideRibbon.rowHeight')}
          widthLabel={t('slideRibbon.columnWidth')}
          onHeight={(h) => fireAndForget(c.setCellSize({ h }), 'pptx-editor')}
          onWidth={(w) => fireAndForget(c.setCellSize({ w }), 'pptx-editor')}
        />
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slideRibbon.distributeRows')}
            disabled={ro()}
            onClick={() => fireAndForget(c.distributeRows(), 'pptx-editor')}
          >
            {t('slideRibbon.distributeRows')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slideRibbon.distributeColumns')}
            disabled={ro()}
            onClick={() => fireAndForget(c.distributeColumns(), 'pptx-editor')}
          >
            {t('slideRibbon.distributeColumns')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.alignment')}>
        <RibbonStack>
          <RibbonRow>
            <RibbonButton
              aria-label={t('slidesEditor.alignLeft')}
              tooltip={t('slidesEditor.alignLeft')}
              disabled={ro()}
              onClick={() => fireAndForget(c.alignCells('left'), 'pptx-editor')}
            >
              <TextAlignLeft />
            </RibbonButton>
            <RibbonButton
              aria-label={t('slidesEditor.center')}
              tooltip={t('slidesEditor.center')}
              disabled={ro()}
              onClick={() =>
                fireAndForget(c.alignCells('center'), 'pptx-editor')
              }
            >
              <TextAlignCenter />
            </RibbonButton>
            <RibbonButton
              aria-label={t('slidesEditor.alignRight')}
              tooltip={t('slidesEditor.alignRight')}
              disabled={ro()}
              onClick={() =>
                fireAndForget(c.alignCells('right'), 'pptx-editor')
              }
            >
              <TextAlignRight />
            </RibbonButton>
          </RibbonRow>
          <RibbonRow>
            <RibbonButton
              aria-label={t('slidesEditor.alignTop')}
              tooltip={t('slidesEditor.alignTop')}
              disabled={ro()}
              onClick={() => fireAndForget(c.anchorCells('top'), 'pptx-editor')}
            >
              <AlignTop />
            </RibbonButton>
            <RibbonButton
              aria-label={t('slideRibbon.centerVertically')}
              tooltip={t('slideRibbon.centerVertically')}
              disabled={ro()}
              onClick={() =>
                fireAndForget(c.anchorCells('middle'), 'pptx-editor')
              }
            >
              <AlignCenterVertical />
            </RibbonButton>
            <RibbonButton
              aria-label={t('slidesEditor.alignBottom')}
              tooltip={t('slidesEditor.alignBottom')}
              disabled={ro()}
              onClick={() =>
                fireAndForget(c.anchorCells('bottom'), 'pptx-editor')
              }
            >
              <AlignBottom />
            </RibbonButton>
            <TextDirectionMenu
              current={c.textDirection()}
              disabled={ro()}
              testId="pptx-cell-text-direction"
              onPick={(direction) =>
                fireAndForget(c.setTextDirection(direction), 'pptx-editor')
              }
              onMore={() => env.openFormatPane('text')}
            />
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
}
