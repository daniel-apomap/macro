/**
 * The Design, Slide Show, View, and Shape Format tabs.
 */

import { type TranslationKey, t } from '@app/lib/i18n';
import {
  NumberField,
  PopoverItem,
  PopoverLabel,
  PopoverRow,
  PopoverSeparator,
  RibbonButton,
  RibbonGroup,
  RibbonPopover,
  RibbonRow,
  RibbonStack,
  RibbonTextButton,
  SizeFields,
} from '@core/component/OfficeRibbon/controls';
import type { TransitionKind } from '@core/pptx-engine/types';
import { fireAndForget } from '@core/util/fireAndForget';
import ArrowDown from '@icon/system/regular/arrow-down.svg';
import ArrowUp from '@icon/system/regular/arrow-up.svg';
import ArrowsOut from '@icon/system/regular/arrows-out.svg';
import EyeSlash from '@icon/system/regular/eye-slash.svg';
import GearSix from '@icon/system/regular/gear-six.svg';
import GridFour from '@icon/system/regular/grid-four.svg';
import Layout from '@icon/system/regular/layout.svg';
import MagnifyingGlassMinus from '@icon/system/regular/magnifying-glass-minus.svg';
import MagnifyingGlassPlus from '@icon/system/regular/magnifying-glass-plus.svg';
import Notepad from '@icon/system/regular/notepad.svg';
import PaintBrushBroad from '@icon/system/regular/paint-brush-broad.svg';
import PaintBucket from '@icon/system/regular/paint-bucket.svg';
import Palette from '@icon/system/regular/palette.svg';
import PenNib from '@icon/system/regular/pen-nib.svg';
import Play from '@icon/system/regular/play.svg';
import Presentation from '@icon/system/regular/presentation.svg';
import ProjectorScreen from '@icon/system/regular/projector-screen.svg';
import Rectangle from '@icon/system/regular/rectangle.svg';
import Ruler from '@icon/system/regular/ruler.svg';
import ShapesIcon from '@icon/system/regular/shapes.svg';
import SquaresFour from '@icon/system/regular/squares-four.svg';
import Stack from '@icon/system/regular/stack.svg';
import { For, Show } from 'solid-js';
import { boxOf } from '../../core/geometry';
import { swatchCss } from '../../core/palette';
import { GRID_SPACINGS } from '../../core/rulers';
import { unionBounds } from '../../core/selection';
import { COLOR_SETS, type ColorSet, FONT_PAIRS } from '../../core/themes';
import { GuidesIcon } from '../guides';
import { ColorPicker } from './color-picker';
import { SlideSizeGroup } from './deck-setup-controls';
import { ShapeEffectsMenu, TextEffectsMenu } from './effects-menu';
import { ArrangeMenu, FillMenu, OutlineMenu } from './home-tab';
import { useRibbon } from './ribbon';
import { ShapeGallery } from './shape-gallery';
import { EditShapeMenu, MergeShapesMenu } from './shape-geometry-menus';

export function DesignTab() {
  const env = useRibbon();
  const ro = () => env.readonly();
  return (
    <>
      <RibbonGroup label={t('slidesEditor.variants')} icon={<Palette />}>
        <RibbonPopover
          large
          label={t('slidesEditor.themeColors')}
          text={t('slidesEditor.colors')}
          icon={
            <span class="flex gap-px">
              <For each={accentsOf(env)}>
                {(css) => (
                  <span
                    class="h-3 w-1 rounded-sm"
                    style={{ background: css }}
                  />
                )}
              </For>
            </span>
          }
          disabled={ro()}
          testId="pptx-theme-colors"
        >
          {(close) => (
            <div class="flex max-h-[60vh] min-w-64 flex-col overflow-y-auto">
              <For each={COLOR_SETS}>
                {(colorSet) => (
                  <PopoverRow
                    active={isCurrentSet(env, colorSet)}
                    testId={`pptx-theme-colors-${colorSet.name}`}
                    onClick={() => {
                      close();
                      fireAndForget(
                        env.commands.setThemeColors(
                          colorSet.colors,
                          colorSet.name
                        ),
                        'pptx-editor'
                      );
                    }}
                  >
                    <span class="flex gap-px">
                      <For
                        each={[
                          'dk2',
                          'lt2',
                          'accent1',
                          'accent2',
                          'accent3',
                          'accent4',
                          'accent5',
                          'accent6',
                        ]}
                      >
                        {(slot) => (
                          <span
                            class="size-3 border border-edge-muted"
                            style={{ background: `#${colorSet.colors[slot]}` }}
                          />
                        )}
                      </For>
                    </span>
                    {colorSet.name}
                  </PopoverRow>
                )}
              </For>
            </div>
          )}
        </RibbonPopover>
        <RibbonPopover
          large
          label={t('slidesEditor.themeFonts')}
          text={t('slidesEditor.fonts')}
          icon={<span class="font-serif text-sm leading-none">Aa</span>}
          disabled={ro()}
          testId="pptx-theme-fonts"
        >
          {(close) => (
            <div class="flex max-h-[60vh] min-w-64 flex-col overflow-y-auto">
              <For each={FONT_PAIRS}>
                {(pair) => (
                  <PopoverRow
                    active={
                      env.deck()?.themeFonts?.major === pair.major &&
                      env.deck()?.themeFonts?.minor === pair.minor
                    }
                    testId={`pptx-theme-fonts-${pair.name}`}
                    onClick={() => {
                      close();
                      fireAndForget(
                        env.commands.setThemeFonts(
                          pair.major,
                          pair.minor,
                          pair.name
                        ),
                        'pptx-editor'
                      );
                    }}
                  >
                    <span class="flex flex-col">
                      <span class="text-ink-muted text-xs">{pair.name}</span>
                      <span
                        class="text-base"
                        style={{ 'font-family': `"${pair.major}", serif` }}
                      >
                        {pair.major}
                      </span>
                      <span
                        class="text-xs"
                        style={{ 'font-family': `"${pair.minor}", sans-serif` }}
                      >
                        {pair.minor}
                      </span>
                    </span>
                  </PopoverRow>
                )}
              </For>
            </div>
          )}
        </RibbonPopover>
        <RibbonPopover
          large
          label={t('slidesEditor.backgroundColor')}
          text={t('slidesEditor.background')}
          icon={<PaintBucket />}
          disabled={ro()}
          testId="pptx-background"
        >
          {(close) => (
            <div class="flex flex-col gap-1">
              <ColorPicker
                themeGrid={env.themeGrid()}
                standard={env.standardColors}
                noneLabel={t('slidesEditor.resetLayoutBackground')}
                onPick={(v) => {
                  close();
                  fireAndForget(
                    env.commands.setBackground(
                      v ? { kind: 'solid', color: v } : null
                    ),
                    'pptx-editor'
                  );
                }}
              />
            </div>
          )}
        </RibbonPopover>
      </RibbonGroup>
      <SlideSizeGroup>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.formatBackground')}
          disabled={ro()}
          onClick={() => env.openFormatPane('background')}
        >
          <PaintBrushBroad />
          {t('slidesEditor.formatBackgroundMenu')}
        </RibbonTextButton>
      </SlideSizeGroup>
    </>
  );
}

/** Whether the deck's accents are exactly `colorSet`'s. */
function isCurrentSet(
  env: ReturnType<typeof useRibbon>,
  colorSet: ColorSet
): boolean {
  const accents = accentsOf(env);
  return (
    accents.length === 6 &&
    accents.every(
      (css, i) =>
        css.replace('#', '').toUpperCase() === colorSet.colors[`accent${i + 1}`]
    )
  );
}

/** The deck's accent colors, for small previews. */
function accentsOf(env: ReturnType<typeof useRibbon>): string[] {
  return (env.deck()?.themeColors ?? [])
    .filter(([slot]) => slot.startsWith('accent'))
    .map(([, css]) => css);
}

export function SlideShowTab() {
  const env = useRibbon();
  return (
    <>
      <RibbonGroup label={t('slidesEditor.startSlideShow')} icon={<Play />}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.fromBeginning')}
          tooltip={t('slidesEditor.shortcut', {
            label: t('slidesEditor.fromBeginning'),
            keys: 'F5',
          })}
          data-testid="pptx-present-start"
          onClick={() => env.present(false)}
        >
          <Play class="size-4" />
          {t('slidesEditor.fromBeginning')}
        </RibbonTextButton>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.fromCurrentSlide')}
          tooltip={t('slidesEditor.shortcut', {
            label: t('slidesEditor.fromCurrentSlide'),
            keys: '⇧F5',
          })}
          onClick={() => env.present(true)}
        >
          <ProjectorScreen class="size-4" />
          {t('slidesEditor.fromCurrentSlide')}
        </RibbonTextButton>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.presenterView')}
          tooltip={t('slidesEditor.presenterViewHelp')}
          data-testid="pptx-present-presenter"
          onClick={() => env.present(true, true)}
        >
          <Presentation class="size-4" />
          {t('slidesEditor.presenterView')}
        </RibbonTextButton>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.setUp')} icon={<EyeSlash />}>
        <RibbonTextButton
          large
          aria-label={t(
            env.slide()?.hidden
              ? 'slidesEditor.unhideSlide'
              : 'slidesEditor.hideSlide'
          )}
          disabled={env.readonly()}
          onClick={() => {
            const s = env.slide();
            if (s) fireAndForget(env.commands.toggleHidden(s), 'pptx-editor');
          }}
        >
          <EyeSlash class="size-4" />
          {t(
            env.slide()?.hidden
              ? 'slidesEditor.unhideSlide'
              : 'slidesEditor.hideSlide'
          )}
        </RibbonTextButton>
      </RibbonGroup>
    </>
  );
}

export function ViewTab() {
  const env = useRibbon();
  const view = () => env.view.options();
  // What the slide is drawn at, Fit included: the box shows it and the
  // zoom buttons step from it, as the status bar does.
  const percent = () => Math.round(env.zoomLevel() * 100) || undefined;
  return (
    <>
      <RibbonGroup
        label={t('slidesEditor.presentationViews')}
        icon={<Rectangle />}
      >
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.normal')}
          aria-pressed={!env.sorter()}
          onClick={() => env.setSorter(false)}
        >
          <Rectangle class="size-4" />
          {t('slidesEditor.normal')}
        </RibbonTextButton>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.slideSorter')}
          aria-pressed={env.sorter()}
          data-testid="pptx-tab-view-sorter"
          onClick={() => env.setSorter(true)}
        >
          <SquaresFour class="size-4" />
          {t('slidesEditor.slideSorter')}
        </RibbonTextButton>
      </RibbonGroup>
      <Show when={env.openSlideMaster}>
        {(open) => (
          <RibbonGroup label={t('slidesEditor.masterViews')} icon={<Layout />}>
            <RibbonTextButton
              large
              aria-label={t('slidesEditor.slideMaster')}
              tooltip={t('slidesEditor.slideMasterHelp')}
              data-testid="pptx-view-slide-master"
              onClick={() => open()()}
            >
              <Layout class="size-4" />
              {t('slidesEditor.slideMaster')}
            </RibbonTextButton>
          </RibbonGroup>
        )}
      </Show>
      <RibbonGroup
        label={t('slidesEditor.zoom')}
        icon={<MagnifyingGlassPlus />}
      >
        <RibbonStack>
          <RibbonRow>
            <RibbonButton
              aria-label={t('slidesEditor.zoomOut')}
              tooltip={t('slidesEditor.shortcut', {
                label: t('slidesEditor.zoomOut'),
                keys: '⌘−',
              })}
              onClick={() =>
                env.setZoom(Math.max(0.1, (env.zoomLevel() || 1) / 1.25))
              }
            >
              <MagnifyingGlassMinus />
            </RibbonButton>
            <NumberField
              label={t('slidesEditor.zoom')}
              testId="pptx-ribbon-zoom"
              unit="%"
              value={percent()}
              min={10}
              max={400}
              step={10}
              precision={0}
              commitUnchanged
              onCommit={(v) => env.setZoom(v / 100)}
            />
            <RibbonButton
              aria-label={t('slidesEditor.zoomIn')}
              tooltip={t('slidesEditor.shortcut', {
                label: t('slidesEditor.zoomIn'),
                keys: '⌘+',
              })}
              onClick={() =>
                env.setZoom(Math.min(4, (env.zoomLevel() || 1) * 1.25))
              }
            >
              <MagnifyingGlassPlus />
            </RibbonButton>
          </RibbonRow>
        </RibbonStack>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.fitSlide')}
          onClick={() => env.setZoom('fit')}
        >
          <ArrowsOut class="size-4" />
          {t('slidesEditor.fit')}
        </RibbonTextButton>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.show')} icon={<Ruler />}>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slidesEditor.ruler')}
            aria-pressed={view().ruler}
            data-testid="pptx-view-ruler"
            onClick={() => env.view.set({ ruler: !view().ruler })}
          >
            <Ruler class="size-4" />
            {t('slidesEditor.ruler')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slidesEditor.gridlines')}
            aria-pressed={view().gridlines}
            data-testid="pptx-view-gridlines"
            onClick={() => env.view.set({ gridlines: !view().gridlines })}
          >
            <GridFour class="size-4" />
            {t('slidesEditor.gridlines')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slidesEditor.guides')}
            tooltip={t('slidesEditor.shortcut', {
              label: t('slidesEditor.guides'),
              keys: '⌥F9',
            })}
            aria-pressed={view().drawingGuides}
            data-testid="pptx-view-guides"
            onClick={() =>
              env.view.set({ drawingGuides: !view().drawingGuides })
            }
          >
            <GuidesIcon class="size-4" />
            {t('slidesEditor.guides')}
          </RibbonTextButton>
        </RibbonStack>
        <RibbonStack>
          <RibbonPopover
            label={t('slidesEditor.gridSettings')}
            text="Grid Settings"
            icon={<GearSix class="size-4" />}
            testId="pptx-view-grid-settings"
          >
            {() => (
              <div class="flex min-w-60 flex-col text-ink text-xs">
                <PopoverLabel>{t('slidesEditor.snapTo')}</PopoverLabel>
                <PopoverItem
                  label={t('slidesEditor.snapObjects')}
                  checkbox
                  active={view().snapToGrid}
                  testId="pptx-view-snap-grid"
                  onClick={() =>
                    env.view.set({ snapToGrid: !view().snapToGrid })
                  }
                />
                <PopoverSeparator />
                <PopoverLabel>{t('slidesEditor.gridSettings')}</PopoverLabel>
                <label class="flex items-center justify-between gap-2 px-2 py-1">
                  {t('slidesEditor.spacing')}
                  <select
                    class="h-7 rounded-md border border-edge-muted bg-input px-1 text-ink text-xs"
                    data-testid="pptx-view-grid-spacing"
                    value={String(view().gridSpacing)}
                    onChange={(e) =>
                      env.view.set({
                        gridSpacing: Number(e.currentTarget.value),
                      })
                    }
                  >
                    <For each={GRID_SPACINGS}>
                      {(s) => (
                        <option value={String(s.value)}>{s.label}</option>
                      )}
                    </For>
                  </select>
                </label>
                <PopoverItem
                  label={t('slidesEditor.displayGrid')}
                  checkbox
                  active={view().gridlines}
                  onClick={() => env.view.set({ gridlines: !view().gridlines })}
                />
                <PopoverSeparator />
                <PopoverLabel>{t('slidesEditor.guideSettings')}</PopoverLabel>
                <PopoverItem
                  label={t('slidesEditor.displayGuides')}
                  checkbox
                  active={view().drawingGuides}
                  testId="pptx-view-drawing-guides"
                  onClick={() =>
                    env.view.set({ drawingGuides: !view().drawingGuides })
                  }
                />
                <PopoverItem
                  label={t('slidesEditor.displaySmartGuides')}
                  checkbox
                  active={view().guides}
                  testId="pptx-view-smart-guides"
                  onClick={() => env.view.set({ guides: !view().guides })}
                />
              </div>
            )}
          </RibbonPopover>
          <RibbonTextButton
            aria-label={t('slidesEditor.notes')}
            aria-pressed={env.notesVisible()}
            onClick={env.toggleNotes}
          >
            <Notepad class="size-4" />
            {t('slidesEditor.notes')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
}

/** Size of the selection: one shape's, or the bounds of several. */
function selectionSize(env: ReturnType<typeof useRibbon>) {
  const shapes = env.selection();
  if (shapes.length === 1) return { w: shapes[0].w, h: shapes[0].h };
  const b = unionBounds(shapes.map(boxOf));
  return b ? { w: b.w, h: b.h } : undefined;
}

export function ShapeFormatTab() {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  const one = () =>
    env.selection().length === 1 ? env.selection()[0] : undefined;
  const fillCss = () =>
    swatchCss(one()?.fill?.replace('#', ''), env.deck()?.themeColors ?? []);
  return (
    <>
      <RibbonGroup label={t('slidesEditor.insertShapes')} icon={<ShapesIcon />}>
        <RibbonPopover
          large
          label={t('slidesEditor.insertShape')}
          text={t('slidesEditor.shapes')}
          icon={<ShapesIcon />}
          disabled={ro()}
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
        <RibbonStack>
          <EditShapeMenu />
          <MergeShapesMenu />
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup
        label={t('slidesEditor.shapeStyles')}
        icon={<PaintBucket />}
        launcher={() => env.openFormatPane('shape')}
      >
        <ShapeStyles />
        <RibbonStack>
          <RibbonPopover
            label={t('slidesEditor.shapeFill')}
            text="Shape Fill"
            icon={
              <span class="flex flex-col items-center">
                <PaintBucket class="size-3.5" />
                <span
                  class="-mt-0.5 h-[3px] w-3.5 rounded-sm"
                  style={{ background: fillCss() ?? 'transparent' }}
                />
              </span>
            }
            disabled={ro()}
          >
            {(close) => <FillMenu close={close} />}
          </RibbonPopover>
          <RibbonPopover
            label={t('slidesEditor.shapeOutline')}
            text="Shape Outline"
            icon={<PenNib />}
            disabled={ro()}
          >
            {(close) => <OutlineMenu close={close} />}
          </RibbonPopover>
          <ShapeEffectsMenu
            label={t('slidesEditor.shapeEffects')}
            text="Shape Effects"
            testId="pptx-shape-effects"
          />
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup
        label={t('slidesEditor.wordArtStyles')}
        launcher={() => env.openFormatPane('text')}
      >
        <TextEffectsMenu />
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.arrange')} icon={<Stack />}>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slidesEditor.bringForward')}
            tooltip={t('slidesEditor.shortcut', {
              label: t('slidesEditor.bringForward'),
              keys: '⌘]',
            })}
            disabled={ro()}
            onClick={() => c.arrange('forward')}
          >
            <ArrowUp />
            {t('slidesEditor.bringForward')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slidesEditor.sendBackward')}
            tooltip={t('slidesEditor.shortcut', {
              label: t('slidesEditor.sendBackward'),
              keys: '⌘[',
            })}
            disabled={ro()}
            onClick={() => c.arrange('backward')}
          >
            <ArrowDown />
            {t('slidesEditor.sendBackward')}
          </RibbonTextButton>
          <RibbonPopover
            label={t('slidesEditor.arrange')}
            // Align and Rotate open beside the menu.
            class="overflow-visible"
            text={t('slidesEditor.arrange')}
            icon={<Stack />}
            disabled={ro()}
          >
            {(close) => <ArrangeMenu close={close} />}
          </RibbonPopover>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup
        label={t('slidesEditor.size')}
        launcher={() => env.openFormatPane('size')}
      >
        <SizeFields
          height={selectionSize(env)?.h}
          width={selectionSize(env)?.w}
          disabled={ro()}
          heightLabel={t('slidesEditor.shapeHeight')}
          widthLabel={t('slidesEditor.shapeWidth')}
          heightTestId="pptx-shape-height"
          widthTestId="pptx-shape-width"
          onHeight={(h) => c.resize({ h })}
          onWidth={(w) => c.resize({ w })}
        />
      </RibbonGroup>
    </>
  );
}

/**
 * Theme quick styles, as in PowerPoint's Shape Styles gallery: a filled
 * row per accent and an outlined row.
 */
function ShapeStyles() {
  const env = useRibbon();
  const c = env.commands;
  const accents = () =>
    (env.deck()?.themeColors ?? []).filter(([slot]) =>
      /^(dk1|accent\d)$/.test(slot)
    );
  const value = (slot: string) => (slot === 'dk1' ? 'tx1' : slot);
  return (
    <RibbonPopover
      large
      label={t('slidesEditor.shapeStyles')}
      text={t('slideRibbon.styles')}
      icon={<span class="size-3 rounded-sm bg-accent" />}
      disabled={env.readonly()}
    >
      {(close) => (
        <div class="flex flex-col gap-1.5">
          <div class="px-1 text-ink-muted text-xs">
            {t('slideRibbon.themeStyles')}
          </div>
          <For each={['solid', 'outline', 'light'] as const}>
            {(kind) => (
              <div class="flex gap-1 px-1">
                <For each={accents()}>
                  {([slot, css]) => (
                    <button
                      type="button"
                      title={t(SHAPE_STYLE_LABELS[kind], {
                        color:
                          slot === 'dk1'
                            ? t('slideRibbon.dark1')
                            : t('slideRibbon.accentColor', {
                                index: Number(slot.slice(6)),
                              }),
                      })}
                      class="flex h-6 w-9 items-center justify-center rounded-sm border-2 font-semibold text-[9px]"
                      style={{
                        background:
                          kind === 'solid'
                            ? css
                            : kind === 'light'
                              ? `color-mix(in srgb, ${css} 20%, white)`
                              : 'white',
                        'border-color': css,
                        color: kind === 'solid' ? 'white' : css,
                      }}
                      onClick={() => {
                        close();
                        const v = value(slot);
                        fireAndForget(c.styleShapes(kind, v), 'pptx-editor');
                      }}
                    >
                      Abc
                    </button>
                  )}
                </For>
              </div>
            )}
          </For>
        </div>
      )}
    </RibbonPopover>
  );
}

const SHAPE_STYLE_LABELS = {
  solid: 'slideRibbon.solidStyle',
  outline: 'slideRibbon.outlineStyle',
  light: 'slideRibbon.lightStyle',
} as const;

const TRANSITIONS = [
  { kind: 'none', key: 'slidesEditor.none' },
  { kind: 'morph', key: 'slideRibbon.morph' },
  { kind: 'fade', key: 'slideRibbon.fade' },
  { kind: 'push', key: 'slideRibbon.push' },
  { kind: 'wipe', key: 'slideRibbon.wipe' },
  { kind: 'split', key: 'slideRibbon.split' },
  { kind: 'reveal', key: 'slideRibbon.reveal' },
  { kind: 'cut', key: 'slideRibbon.cut' },
  { kind: 'randomBar', key: 'slideRibbon.randomBars' },
  { kind: 'shape', key: 'slideRibbon.shape' },
  { kind: 'uncover', key: 'slideRibbon.uncover' },
  { kind: 'cover', key: 'slideRibbon.cover' },
  { kind: 'zoom', key: 'slidesEditor.zoom' },
  { kind: 'flash', key: 'slideRibbon.flash' },
  { kind: 'dissolve', key: 'slideRibbon.dissolve' },
] as const;

export function localizedTransitionLabel(kind: string) {
  const transition = TRANSITIONS.find((entry) => entry.kind === kind);
  return transition ? t(transition.key) : kind;
}

/** Effect options per transition, as PowerPoint names them. */
const EFFECT_OPTIONS: Partial<
  Record<TransitionKind, [string, TranslationKey][]>
> = {
  fade: [
    ['smooth', 'slideRibbon.smoothly'],
    ['black', 'slideRibbon.throughBlack'],
  ],
  push: [
    ['u', 'slideRibbon.fromBottom'],
    ['l', 'slideRibbon.fromRight'],
    ['d', 'slideRibbon.fromTop'],
    ['r', 'slideRibbon.fromLeft'],
  ],
  wipe: [
    ['l', 'slideRibbon.fromRight'],
    ['u', 'slideRibbon.fromBottom'],
    ['r', 'slideRibbon.fromLeft'],
    ['d', 'slideRibbon.fromTop'],
  ],
  cover: [
    ['l', 'slideRibbon.fromRight'],
    ['u', 'slideRibbon.fromBottom'],
    ['r', 'slideRibbon.fromLeft'],
    ['d', 'slideRibbon.fromTop'],
    ['lu', 'slideRibbon.fromBottomRight'],
    ['ru', 'slideRibbon.fromBottomLeft'],
    ['ld', 'slideRibbon.fromTopRight'],
    ['rd', 'slideRibbon.fromTopLeft'],
  ],
  uncover: [
    ['l', 'slideRibbon.toLeft'],
    ['u', 'slideRibbon.toTop'],
    ['r', 'slideRibbon.toRight'],
    ['d', 'slideRibbon.toBottom'],
  ],
  split: [
    ['vertOut', 'slideRibbon.verticalOut'],
    ['vertIn', 'slideRibbon.verticalIn'],
    ['horzOut', 'slideRibbon.horizontalOut'],
    ['horzIn', 'slideRibbon.horizontalIn'],
  ],
  reveal: [
    ['l', 'slideRibbon.fromRight'],
    ['r', 'slideRibbon.fromLeft'],
  ],
  randomBar: [
    ['vert', 'slideRibbon.vertical'],
    ['horz', 'slidesEditor.horizontal'],
  ],
  shape: [
    ['circle', 'slideRibbon.circle'],
    ['diamond', 'slideRibbon.diamond'],
    ['plus', 'slideRibbon.plus'],
  ],
  zoom: [
    ['in', 'slideRibbon.zoomIn'],
    ['out', 'slideRibbon.zoomOut'],
  ],
  morph: [
    ['byObject', 'slideRibbon.objects'],
    ['byWord', 'slideRibbon.words'],
    ['byChar', 'slideRibbon.characters'],
  ],
};

/** A thumbnail of how a transition moves. */
function TransitionIcon(props: { kind: TransitionKind }) {
  const k = () => props.kind;
  return (
    <svg viewBox="0 0 24 16" class="h-4 w-6">
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="15"
        rx="1.5"
        class="fill-none stroke-current/40"
      />
      <Show when={k() === 'fade' || k() === 'dissolve' || k() === 'flash'}>
        <rect
          x="3"
          y="3"
          width="18"
          height="10"
          rx="1"
          class="fill-current/30"
        />
      </Show>
      <Show
        when={
          k() === 'push' ||
          k() === 'cover' ||
          k() === 'uncover' ||
          k() === 'reveal'
        }
      >
        <rect
          x="9"
          y="3"
          width="12"
          height="10"
          rx="1"
          class="fill-current/40"
        />
        <path
          d="M4 8h4M6 6l2 2-2 2"
          class="fill-none stroke-current"
          stroke-width="1.2"
        />
      </Show>
      <Show when={k() === 'wipe' || k() === 'randomBar'}>
        <rect x="3" y="3" width="9" height="10" class="fill-current/40" />
        <path d="M12 3v10" class="stroke-current" stroke-width="1.2" />
      </Show>
      <Show when={k() === 'split'}>
        <path
          d="M12 3v10M8 8H4M16 8h4"
          class="fill-none stroke-current"
          stroke-width="1.2"
        />
      </Show>
      <Show when={k() === 'shape' || k() === 'zoom'}>
        <circle
          cx="12"
          cy="8"
          r="4"
          class="fill-current/40 stroke-current"
          stroke-width="1"
        />
      </Show>
      <Show when={k() === 'morph'}>
        <path
          d="M5 11 Q12 1 19 11"
          class="fill-none stroke-current"
          stroke-width="1.2"
        />
      </Show>
      <Show when={k() === 'cut'}>
        <path d="M12 2v12" class="stroke-current" stroke-width="1.5" />
      </Show>
    </svg>
  );
}

export function TransitionsTab() {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  const current = () => env.slide()?.transition;
  const kind = () => (current()?.kind ?? 'none') as TransitionKind;
  const options = () => EFFECT_OPTIONS[kind()];
  return (
    <>
      <RibbonGroup label={t('slidesEditor.transitionToSlide')}>
        <div class="flex items-center gap-0.5" data-testid="pptx-transitions">
          <For each={TRANSITIONS}>
            {(transition) => (
              <button
                type="button"
                aria-pressed={kind() === transition.kind}
                data-testid={`pptx-transition-${transition.kind}`}
                disabled={ro()}
                class="flex h-14 w-14 flex-col items-center justify-start gap-1 rounded-md pt-2 text-[10px] leading-tight hover:bg-ink/5 disabled:opacity-50"
                classList={{
                  'bg-accent-bg text-accent': kind() === transition.kind,
                }}
                onClick={() =>
                  fireAndForget(
                    c.setTransition({ kind: transition.kind }),
                    'pptx-editor'
                  )
                }
              >
                {/* Icons line up whether a name takes one line or two. */}
                <TransitionIcon kind={transition.kind} />
                {t(transition.key)}
              </button>
            )}
          </For>
        </div>
        <Show when={options()}>
          {(list) => (
            <RibbonPopover
              large
              label={t('slidesEditor.effectOptions')}
              text={t('slidesEditor.effectOptions')}
              icon={
                <span class="sr-only">{t('slidesEditor.effectOptions')}</span>
              }
              disabled={ro()}
            >
              {(close) => (
                <div class="flex min-w-44 flex-col">
                  <For each={list()}>
                    {([direction, key]) => (
                      <PopoverItem
                        label={t(key)}
                        active={current()?.direction === direction}
                        onClick={() => {
                          close();
                          fireAndForget(
                            c.setTransition({ kind: kind(), direction }),
                            'pptx-editor'
                          );
                        }}
                      />
                    )}
                  </For>
                </div>
              )}
            </RibbonPopover>
          )}
        </Show>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.timing')}>
        <RibbonStack>
          <div class="flex items-center gap-1 text-ink-muted text-xs">
            <span class="w-14 px-1" aria-hidden="true">
              {t('slidesEditor.duration')}
            </span>
            <NumberField
              label={t('slidesEditor.durationSeconds')}
              unit="s"
              value={(current()?.durationMs ?? 0) / 1000 || undefined}
              min={0.01}
              max={59.99}
              step={0.25}
              precision={2}
              disabled={ro() || kind() === 'none'}
              testId="pptx-transition-duration"
              onCommit={(s) =>
                fireAndForget(
                  c.setTransition({
                    kind: kind(),
                    durationMs: Math.round(s * 1000),
                  }),
                  'pptx-editor'
                )
              }
            />
          </div>
          <RibbonTextButton
            aria-label={t('slidesEditor.applyAll')}
            disabled={ro()}
            data-testid="pptx-transition-all"
            onClick={() =>
              fireAndForget(
                c.setTransition({ kind: kind(), applyToAll: true }),
                'pptx-editor'
              )
            }
          >
            <Stack />
            {t('slidesEditor.applyAll')}
          </RibbonTextButton>
        </RibbonStack>
        <RibbonStack>
          <span class="px-1 text-ink-muted text-xs">Advance Slide</span>
          <label class="flex min-h-6 items-center gap-1 px-1 text-xs">
            <input
              type="checkbox"
              class="accent-accent"
              disabled={ro()}
              checked={current()?.advanceOnClick ?? true}
              onChange={(e) =>
                fireAndForget(
                  c.setTransition({
                    kind: kind(),
                    advanceOnClick: e.currentTarget.checked,
                  }),
                  'pptx-editor'
                )
              }
            />
            On Mouse Click
          </label>
          <div class="flex items-center gap-1">
            <label class="flex min-h-6 items-center gap-1 px-1 text-xs">
              <input
                type="checkbox"
                class="accent-accent"
                disabled={ro()}
                checked={current()?.advanceAfterMs !== undefined}
                onChange={(e) =>
                  fireAndForget(
                    c.setTransition({
                      kind: kind(),
                      advanceAfterMs: e.currentTarget.checked ? 5000 : 0,
                    }),
                    'pptx-editor'
                  )
                }
              />
              {t('slidesEditor.after')}
            </label>
            <NumberField
              label={t('slidesEditor.advanceAfterSeconds')}
              unit="s"
              value={
                current()?.advanceAfterMs !== undefined
                  ? current()!.advanceAfterMs! / 1000
                  : undefined
              }
              min={0}
              max={3600}
              precision={2}
              disabled={ro() || current()?.advanceAfterMs === undefined}
              onCommit={(s) =>
                fireAndForget(
                  c.setTransition({
                    kind: kind(),
                    advanceAfterMs: Math.round(s * 1000),
                  }),
                  'pptx-editor'
                )
              }
            />
          </div>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
}
