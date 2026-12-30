/**
 * The Insert tab: slides, tables, pictures, shapes, charts, SmartArt, text
 * boxes, links.
 */

import { t } from '@app/lib/i18n';
import {
  PopoverItem,
  RibbonGroup,
  RibbonPopover,
  RibbonSplitButton,
  RibbonTextButton,
} from '@core/component/OfficeRibbon/controls';
import { fireAndForget } from '@core/util/fireAndForget';
import ChatText from '@icon/system/regular/chat-text.svg';
import FilmStrip from '@icon/system/regular/film-strip.svg';
import Graph from '@icon/system/regular/graph.svg';
import ImageIcon from '@icon/system/regular/image.svg';
import LinkIcon from '@icon/system/regular/link.svg';
import Pi from '@icon/system/regular/pi.svg';
import Plus from '@icon/system/regular/plus.svg';
import ShapesIcon from '@icon/system/regular/shapes.svg';
import SpeakerHigh from '@icon/system/regular/speaker-high.svg';
import TableIcon from '@icon/system/regular/table.svg';
import TextT from '@icon/system/regular/text-t.svg';
import { createSignal, For, Index, type JSX, Show } from 'solid-js';
import { ACCEPT } from '../../core/media';
import { HeaderFooterButtons } from './deck-setup-controls';
import { BuiltInEquations } from './equation-tab';
import { useRibbon } from './ribbon';
import { ShapeGallery } from './shape-gallery';

/** PowerPoint's insert-table grid: hover to size, click to insert. */
export function TableGridPicker(props: {
  onPick: (rows: number, cols: number) => void;
}) {
  const ROWS = 8;
  const COLS = 10;
  const [hover, setHover] = createSignal({ rows: 0, cols: 0 });
  return (
    <div class="flex flex-col gap-1.5" data-testid="pptx-table-grid">
      <div class="px-0.5 text-ink-muted text-xs">
        {hover().rows > 0
          ? `${hover().cols} × ${hover().rows} table`
          : 'Insert table'}
      </div>
      <div
        class="grid gap-0.5"
        style={{ 'grid-template-columns': `repeat(${COLS}, 1rem)` }}
        onMouseLeave={() => setHover({ rows: 0, cols: 0 })}
      >
        <Index each={Array.from({ length: ROWS * COLS })}>
          {(_, i) => {
            const row = Math.floor(i / COLS) + 1;
            const col = (i % COLS) + 1;
            const on = () => row <= hover().rows && col <= hover().cols;
            return (
              <button
                type="button"
                aria-label={t('slidesEditor.tableDimensions', {
                  columns: col,
                  rows: row,
                })}
                class="size-4 rounded-[3px] border"
                classList={{
                  'border-accent bg-accent/25': on(),
                  // Empty cells must read against the menu in dark mode too.
                  'border-ink/30 bg-ink/5': !on(),
                }}
                onMouseEnter={() => setHover({ rows: row, cols: col })}
                onClick={() => props.onPick(row, col)}
              />
            );
          }}
        </Index>
      </div>
    </div>
  );
}

export function InsertTab(props: {
  chartMenu?: (close: () => void) => JSX.Element;
  /** Opens Choose a SmartArt Graphic. */
  onSmartArt?: () => void;
}) {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  let fileInput!: HTMLInputElement;
  let videoInput!: HTMLInputElement;
  let audioInput!: HTMLInputElement;
  return (
    <>
      <RibbonGroup label={t('slidesEditor.slides')} icon={<Plus />}>
        <RibbonSplitButton
          label={t('slidesEditor.newSlide')}
          icon={<Plus />}
          disabled={ro()}
          onClick={() => fireAndForget(c.addSlide(), 'pptx-editor')}
          menuLabel={t('slidesEditor.newSlideWithLayout')}
        >
          {(close) => (
            <div class="flex max-h-[60vh] min-w-56 flex-col overflow-y-auto">
              <For each={env.deck()?.layouts ?? []}>
                {(layout) => (
                  <PopoverItem
                    label={layout.name}
                    onClick={() => {
                      close();
                      fireAndForget(c.addSlide(layout.name), 'pptx-editor');
                    }}
                  />
                )}
              </For>
            </div>
          )}
        </RibbonSplitButton>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.tables')} icon={<TableIcon />}>
        <RibbonPopover
          large
          label={t('slidesEditor.table')}
          text={t('slidesEditor.table')}
          icon={<TableIcon class="size-3.5" />}
          disabled={ro()}
          testId="pptx-insert-table"
        >
          {(close) => (
            <TableGridPicker
              onPick={(rows, cols) => {
                close();
                fireAndForget(c.insertTable(rows, cols), 'pptx-editor');
              }}
            />
          )}
        </RibbonPopover>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.images')} icon={<ImageIcon />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.pictures')}
          disabled={ro()}
          onClick={() => fileInput.click()}
        >
          <ImageIcon class="size-4" />
          {t('slidesEditor.pictures')}
        </RibbonTextButton>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/gif"
          class="hidden"
          data-testid="pptx-image-input"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file)
              fireAndForget(c.insertImage(file, file.name), 'pptx-editor');
          }}
        />
      </RibbonGroup>
      <RibbonGroup
        label={t('slidesEditor.illustrations')}
        icon={<ShapesIcon />}
      >
        <RibbonPopover
          large
          label={t('slidesEditor.shapes')}
          text={t('slidesEditor.shapes')}
          icon={<ShapesIcon />}
          disabled={ro()}
          testId="pptx-insert-shape"
        >
          {(close) => (
            <ShapeGallery
              load={env.presetPaths}
              onPick={(preset) => {
                close();
                fireAndForget(c.insertShape(preset), 'pptx-editor');
              }}
            />
          )}
        </RibbonPopover>
        {props.chartMenu ? (
          <RibbonPopover
            large
            label={t('slidesEditor.chart')}
            text={t('slidesEditor.chart')}
            icon={
              <svg viewBox="0 0 16 16" class="size-3.5">
                <path
                  d="M2 14h12M4 12V7M8 12V3M12 12V9"
                  class="fill-none stroke-current"
                  stroke-width="1.6"
                />
              </svg>
            }
            disabled={ro()}
            testId="pptx-insert-chart"
          >
            {(close) => props.chartMenu!(close)}
          </RibbonPopover>
        ) : null}
        {props.onSmartArt ? (
          <RibbonTextButton
            large
            aria-label="SmartArt"
            tooltip={t('slidesEditor.insertSmartArt')}
            disabled={ro()}
            data-testid="pptx-insert-smartart"
            onClick={() => props.onSmartArt?.()}
          >
            <Graph class="size-4" />
            SmartArt
          </RibbonTextButton>
        ) : null}
      </RibbonGroup>
      <RibbonGroup label="Links" icon={<LinkIcon />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.link')}
          tooltip={t('slidesEditor.shortcut', {
            label: t('slidesEditor.insertLink'),
            keys: '⌘K',
          })}
          data-testid="pptx-insert-link"
          disabled={ro() || (!c.textActive() && env.selection().length === 0)}
          onClick={() => env.openLink()}
        >
          <LinkIcon class="size-4" />
          {t('slidesEditor.link')}
        </RibbonTextButton>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.comments')} icon={<ChatText />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.comment')}
          tooltip={t('slidesEditor.newCommentShortcut')}
          disabled={ro() || !env.review}
          data-testid="pptx-insert-comment"
          onClick={() => env.review?.comments.newComment()}
        >
          <ChatText class="size-4" />
          {t('slidesEditor.comment')}
        </RibbonTextButton>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.text')} icon={<TextT />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.textBox')}
          aria-pressed={c.textBoxTool.armed()}
          disabled={ro()}
          data-testid="pptx-insert-textbox"
          onClick={() => c.textBoxTool.toggle()}
        >
          <TextT class="size-4" />
          {t('slidesEditor.textBox')}
        </RibbonTextButton>
        <HeaderFooterButtons />
      </RibbonGroup>
      <Show when={env.equation}>
        {(equation) => (
          <RibbonGroup label={t('slidesEditor.symbols')} icon={<Pi />}>
            <RibbonSplitButton
              label={t('slidesEditor.equation')}
              icon={<Pi />}
              tooltip={t('slidesEditor.insertEquationShortcut')}
              testId="pptx-insert-equation"
              disabled={ro()}
              onClick={() => equation().start()}
              menuLabel="Built-in equation"
              menuTestId="pptx-insert-equation-menu"
            >
              {(close) => (
                <BuiltInEquations
                  editor={equation().editor}
                  onPick={(picked) => {
                    close();
                    equation().insertBuiltIn(picked.latex);
                  }}
                />
              )}
            </RibbonSplitButton>
          </RibbonGroup>
        )}
      </Show>
      <RibbonGroup label={t('slidesEditor.media')} icon={<FilmStrip />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.video')}
          tooltip={t('slidesEditor.insertVideo')}
          disabled={ro()}
          data-testid="pptx-insert-video"
          onClick={() => videoInput.click()}
        >
          <FilmStrip class="size-4" />
          {t('slidesEditor.video')}
        </RibbonTextButton>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.audio')}
          tooltip={t('slidesEditor.insertAudio')}
          disabled={ro()}
          data-testid="pptx-insert-audio"
          onClick={() => audioInput.click()}
        >
          <SpeakerHigh class="size-4" />
          {t('slidesEditor.audio')}
        </RibbonTextButton>
        <input
          ref={videoInput}
          type="file"
          accept={ACCEPT.video}
          class="hidden"
          data-testid="pptx-video-input"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file)
              fireAndForget(c.insertMedia(file, 'video'), 'pptx-editor');
          }}
        />
        <input
          ref={audioInput}
          type="file"
          accept={ACCEPT.audio}
          class="hidden"
          data-testid="pptx-audio-input"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file)
              fireAndForget(c.insertMedia(file, 'audio'), 'pptx-editor');
          }}
        />
      </RibbonGroup>
    </>
  );
}
