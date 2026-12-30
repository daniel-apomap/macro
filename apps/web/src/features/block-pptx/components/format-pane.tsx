/**
 * The format pane, docked right of the slide as in PowerPoint: fill and
 * line, effects, size and position, picture, and text box and paragraph
 * settings. Every control shows the effective
 * value, inherited from the layout, master or theme or not, as PowerPoint
 * does.
 */

import { type TranslationKey, t } from '@app/lib/i18n';
import { PaneShell } from '@core/component/OfficeSidePane/frame';
import { PaneGroup } from '@core/component/OfficeSidePane/group';
import type {
  BodyOutline,
  ParagraphFormatOutline,
  ShapeOutline,
  TextDirection,
} from '@core/pptx-engine/types';
import { fireAndForget } from '@core/util/fireAndForget';
import FrameCorners from '@icon/system/regular/frame-corners.svg';
import ImageIcon from '@icon/system/regular/image.svg';
import PaintBucket from '@icon/system/regular/paint-bucket.svg';
import Sparkle from '@icon/system/regular/sparkle.svg';
import TextAa from '@icon/system/regular/text-aa.svg';
import { Tabs } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { mergeFill, transparencyOf } from '../core/fill';
import { boxOf } from '../core/geometry';
import type { PaneSection } from '../core/panes';
import { unionBounds } from '../core/selection';
import { directionChoices, knownDirection } from '../core/text-direction';
import { ApplyBackgroundToAll, BackgroundFields } from './background-dialog';
import { EffectsPaneSections, PicturePaneSections } from './effects-pane';
import { FillControls } from './fill-controls';
import {
  ARROW_OPTIONS,
  ArrowPreview,
  DASH_OPTIONS,
  DashPreview,
} from './line-previews';
import {
  PaneCheckbox,
  PaneChoice,
  PaneColor,
  type PaneColors,
  PaneNumber,
  PaneSelect,
} from './pane-controls';
import type { RibbonEnv } from './ribbon/ribbon';

export type { PaneSection };

type ParagraphAlign = ParagraphFormatOutline['align'];

const ALIGN_OPTIONS: { value: ParagraphAlign; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Centered' },
  { value: 'right', label: 'Right' },
  { value: 'justify', label: 'Justified' },
  { value: 'distributed', label: 'Distributed' },
];

/** The value every selected shape shares, else `undefined`. */
function shared<T>(shapes: ShapeOutline[], read: (s: ShapeOutline) => T) {
  const first = shapes[0];
  if (!first) return undefined;
  const value = read(first);
  return shapes.every((s) => read(s) === value) ? value : undefined;
}

/** The format pane's tabs, as PowerPoint's icons. */
function FormatTabs(props: {
  section: PaneSection;
  pictures: boolean;
  onSection: (section: PaneSection) => void;
}) {
  const options = createMemo(() => [
    { value: 'shape' as const, label: 'Fill & line', icon: PaintBucket },
    {
      value: 'effects' as const,
      label: t('slideRibbon.effects'),
      icon: Sparkle,
    },
    { value: 'size' as const, label: 'Size & position', icon: FrameCorners },
    ...(props.pictures
      ? [{ value: 'picture' as const, label: 'Picture', icon: ImageIcon }]
      : []),
    { value: 'text' as const, label: t('slidesEditor.textBox'), icon: TextAa },
  ]);
  return (
    <Tabs<PaneSection>
      aria-label="Format"
      size="md"
      iconOnly
      fullWidth
      options={options()}
      value={props.section}
      onChange={props.onSection}
    />
  );
}

export function FormatPane(props: {
  section: PaneSection;
  onSection: (section: PaneSection) => void;
  onClose: () => void;
  env: RibbonEnv;
}) {
  const env = props.env;
  const c = env.commands;
  const ro = () => env.readonly();
  const shapes = () => env.selection();
  const one = () => (shapes().length === 1 ? shapes()[0] : undefined);
  const bounds = () => unionBounds(shapes().map(boxOf));
  const [lockAspect, setLockAspect] = createSignal(false);
  const colors = (): PaneColors => ({
    themeColors: env.deck()?.themeColors ?? [],
    themeGrid: env.themeGrid(),
    standard: env.standardColors,
  });
  const pictures = () =>
    shapes().length > 0 && shapes().every((s) => s.kind === 'picture');
  // A memo, so the tabs rebuild only when a Picture tab comes or goes.
  const anyPicture = createMemo(() =>
    shapes().some((s) => s.kind === 'picture')
  );
  const lineValue = <K extends 'color' | 'width' | 'dash' | 'head' | 'tail'>(
    key: K
  ) => shared(shapes(), (s) => s.line?.[key]);
  const lineKind = () => {
    const none = shared(shapes(), (s) => s.line?.none);
    if (none === undefined) return undefined;
    return none ? 'none' : 'solid';
  };
  const body = <K extends keyof BodyOutline>(key: K) =>
    shared(shapes(), (s) => s.body?.[key]);
  const inset = (index: number) =>
    shared(shapes(), (s) => s.body?.insets[index]);
  /**
   * A paragraph setting every paragraph of the selection shares, else
   * `undefined` (PowerPoint leaves a mixed value blank too). While text is
   * edited, only the paragraphs the caret or selection covers count.
   */
  const paragraph = <K extends keyof ParagraphFormatOutline>(key: K) => {
    const edited = c.editedParagraphs();
    const values = shapes().flatMap((s) =>
      (s.paragraphs ?? [])
        .filter((_, i) => !edited || (i >= edited[0] && i <= edited[1]))
        .map((p) => p.format?.[key])
    );
    const first = values[0];
    return values.every((v) => v === first) ? first : undefined;
  };
  /** Sets one margin, keeping each shape's other three. */
  const setInset = (index: number, value: number) =>
    c.bodyEach((shape) => {
      if (!shape.body) return undefined;
      const insets = [...shape.body.insets] as [number, number, number, number];
      insets[index] = value;
      return { insets };
    });
  /** The selected shapes' ids, to start the Effects sections afresh per selection. */
  const selectionKey = () =>
    shapes().length > 0
      ? shapes()
          .map((x) => x.id)
          .join(',')
      : undefined;
  // A new array makes the Select re-assert its value; rebuild only when the
  // direction (and with it the offered choices) changes.
  const directionOptions = createMemo(() =>
    directionChoices(c.textDirection()).map((d) => ({
      value: d.value,
      label: d.label,
    }))
  );
  const title = () =>
    shapes().length === 0
      ? t('slidesEditor.formatBackground')
      : props.section === 'text'
        ? t('slidesEditor.formatText')
        : pictures()
          ? t('slidesEditor.formatPicture')
          : t('slidesEditor.formatShape');
  return (
    <PaneShell
      title={title()}
      testId="pptx-format-pane"
      onClose={props.onClose}
      tabs={
        <Show when={shapes().length > 0}>
          <FormatTabs
            section={props.section}
            pictures={anyPicture()}
            onSection={props.onSection}
          />
        </Show>
      }
    >
      {/* Nothing selected: the slide's background, as in PowerPoint. */}
      <Show when={shapes().length === 0}>
        <PaneGroup title={t('slidesEditor.fill')} testId="pptx-pane-background">
          <BackgroundFields env={env} />
          <div class="flex justify-end pt-1">
            <ApplyBackgroundToAll env={env} />
          </div>
        </PaneGroup>
      </Show>
      <Show
        when={
          props.section === 'shape' && shapes().length > 0
            ? shapes()
                .map((x) => x.id)
                .join(',')
            : undefined
        }
        keyed
      >
        <PaneGroup title={t('slidesEditor.fill')} testId="pptx-pane-fill">
          <FillControls
            colors={colors()}
            kind={shared(shapes(), (s) => s.fillKind)}
            color={shared(shapes(), (s) => s.fill)}
            transparency={shared(shapes(), (s) => transparencyOf(s.fillAlpha))}
            gradient={{
              linear: shapes().every(
                (s) => s.fillGradient?.angle !== undefined
              ),
              start: shared(shapes(), (s) => s.fillGradient?.colors[0]),
              end: shared(shapes(), (s) => s.fillGradient?.colors.at(-1)),
              angle: shared(shapes(), (s) => s.fillGradient?.angle),
            }}
            disabled={ro()}
            registerPending={c.registerPending}
            apply={(patch, group) =>
              patch
                ? c.setFillEach(
                    (s) =>
                      mergeFill(patch, {
                        kind: s.fillKind,
                        color: s.fill ?? s.fillGradient?.colors[0],
                        alpha: s.fillAlpha,
                        gradient: s.fillGradient,
                      }),
                    group
                  )
                : null
            }
          />
        </PaneGroup>
        <PaneGroup title={t('slidesEditor.line')} testId="pptx-pane-line">
          <PaneChoice<'none' | 'solid'>
            label={t('slidesEditor.line')}
            value={lineKind()}
            disabled={ro()}
            options={[
              { value: 'none', label: t('slidesEditor.noLine') },
              { value: 'solid', label: t('slidesEditor.solidLine') },
            ]}
            onChange={(k) =>
              fireAndForget(
                k === 'none'
                  ? c.setLine({ none: true })
                  : // Each shape keeps a color it has; one without gets tx1.
                    c.setLineEach((s) => ({
                      color:
                        (!s.line?.none && s.line?.color?.replace('#', '')) ||
                        'tx1',
                      width: s.line?.width ?? 0.75,
                    })),
                'pptx-editor'
              )
            }
          />
          <Show when={lineKind() !== 'none'}>
            <PaneColor
              label={t('slidesEditor.color')}
              value={lineValue('color')}
              colors={colors()}
              disabled={ro()}
              testId="pptx-pane-line-color"
              onPick={(color) =>
                fireAndForget(c.setLine({ color }), 'pptx-editor')
              }
            />
            <PaneNumber
              label={t('slidesEditor.width')}
              unit="pt"
              value={lineValue('width')}
              min={0}
              max={100}
              step={0.25}
              precision={2}
              disabled={ro()}
              testId="pptx-pane-line-width"
              onCommit={(width) =>
                fireAndForget(c.setLine({ width }), 'pptx-editor')
              }
            />
            <PaneSelect
              label={t('slidesEditor.dashType')}
              value={lineValue('dash')}
              options={DASH_OPTIONS}
              preview={(dash) => <DashPreview dash={dash} />}
              disabled={ro()}
              testId="pptx-pane-line-dash"
              onChange={(dash) =>
                fireAndForget(c.setLine({ dash }), 'pptx-editor')
              }
            />
            <PaneSelect
              label={t('slidesEditor.beginArrow')}
              value={lineValue('head')}
              options={ARROW_OPTIONS}
              preview={(head) => <ArrowPreview head={head} at="start" />}
              disabled={ro()}
              testId="pptx-pane-line-head"
              onChange={(head) =>
                fireAndForget(c.setLine({ head }), 'pptx-editor')
              }
            />
            <PaneSelect
              label={t('slidesEditor.endArrow')}
              value={lineValue('tail')}
              options={ARROW_OPTIONS}
              preview={(tail) => <ArrowPreview head={tail} at="end" />}
              disabled={ro()}
              testId="pptx-pane-line-tail"
              onChange={(tail) =>
                fireAndForget(c.setLine({ tail }), 'pptx-editor')
              }
            />
          </Show>
        </PaneGroup>
      </Show>
      <Show when={props.section === 'effects' && selectionKey()} keyed>
        <EffectsPaneSections env={env} />
      </Show>
      <Show when={props.section === 'picture' && shapes().length > 0}>
        <PicturePaneSections env={env} />
      </Show>
      <Show when={props.section === 'size' && shapes().length > 0}>
        <PaneGroup title={t('slidesEditor.size')}>
          <PaneNumber
            label={t('slidesEditor.height')}
            unit="pt"
            value={bounds()?.h}
            min={1}
            max={10000}
            disabled={ro()}
            testId="pptx-pane-height"
            onCommit={(h) => {
              const b = bounds();
              c.resize(
                lockAspect() && b && b.h > 0 ? { h, w: (b.w * h) / b.h } : { h }
              );
            }}
          />
          <PaneNumber
            label={t('slidesEditor.width')}
            unit="pt"
            value={bounds()?.w}
            min={1}
            max={10000}
            disabled={ro()}
            testId="pptx-pane-width"
            onCommit={(w) => {
              const b = bounds();
              c.resize(
                lockAspect() && b && b.w > 0 ? { w, h: (b.h * w) / b.w } : { w }
              );
            }}
          />
          <PaneNumber
            label={t('slidesEditor.rotation')}
            unit="°"
            value={one()?.rotation}
            min={-360}
            max={360}
            disabled={ro() || !one()}
            onCommit={(r) => fireAndForget(c.setRotation(r), 'pptx-editor')}
          />
          <PaneCheckbox
            label={t('slidesEditor.lockAspectRatio')}
            checked={lockAspect()}
            onChange={setLockAspect}
          />
        </PaneGroup>
        <PaneGroup title={t('slidesEditor.position')}>
          <PaneNumber
            label={t('slidesEditor.horizontal')}
            unit="pt"
            value={one()?.x}
            min={-10000}
            max={10000}
            disabled={ro() || !one()}
            onCommit={(x) => fireAndForget(c.move({ x }), 'pptx-editor')}
          />
          <PaneNumber
            label={t('slidesEditor.vertical')}
            unit="pt"
            value={one()?.y}
            min={-10000}
            max={10000}
            disabled={ro() || !one()}
            onCommit={(y) => fireAndForget(c.move({ y }), 'pptx-editor')}
          />
        </PaneGroup>
        <Show when={one()}>
          {(shape) => (
            <PaneGroup title={t('slidesEditor.altText')}>
              <textarea
                aria-label={t('slidesEditor.altText')}
                data-testid="pptx-alt-text"
                placeholder={t('slidesEditor.altTextPlaceholder')}
                class="h-20 resize-none rounded-md border border-edge-muted bg-input p-2 text-ink text-xs outline-none focus:border-accent"
                disabled={ro()}
                value={shape().altText ?? ''}
                onKeyDown={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  const text = e.currentTarget.value;
                  if (text !== (shape().altText ?? ''))
                    fireAndForget(c.setAltText(text), 'pptx-editor');
                }}
              />
            </PaneGroup>
          )}
        </Show>
      </Show>
      <Show when={props.section === 'text' && shapes().length > 0}>
        <PaneGroup title={t('slidesEditor.textBox')}>
          <PaneSelect
            label={t('slidesEditor.verticalAlignment')}
            value={body('anchor')}
            options={[
              { value: 'top', label: t('slidesEditor.top') },
              { value: 'middle', label: t('slidesEditor.middle') },
              { value: 'bottom', label: t('slidesEditor.bottom') },
            ]}
            disabled={ro()}
            testId="pptx-pane-anchor"
            onChange={(anchor) =>
              fireAndForget(c.body({ anchor }), 'pptx-editor')
            }
          />
          <PaneSelect<TextDirection>
            label={t('slidesEditor.textDirection')}
            value={knownDirection(c.textDirection())}
            disabled={ro()}
            testId="pptx-pane-text-direction"
            options={directionOptions()}
            onChange={(d) =>
              fireAndForget(c.setTextDirection(d), 'pptx-editor')
            }
          />
          <PaneSelect
            label="Autofit"
            value={body('autofit')}
            options={[
              { value: 'none', label: t('settingsIntegrations.off') },
              { value: 'shrink', label: 'Shrink text' },
              { value: 'resize', label: 'Resize shape' },
            ]}
            disabled={ro()}
            testId="pptx-pane-autofit"
            onChange={(autofit) =>
              fireAndForget(c.body({ autofit }), 'pptx-editor')
            }
          />
          <For
            each={
              [
                ['slidesEditor.leftMargin', 0],
                ['slidesEditor.rightMargin', 2],
                ['slidesEditor.topMargin', 1],
                ['slidesEditor.bottomMargin', 3],
              ] satisfies [TranslationKey, number][]
            }
          >
            {([label, index]) => (
              <PaneNumber
                label={t(label)}
                unit="pt"
                value={inset(index)}
                min={0}
                max={500}
                disabled={ro() || !shapes().some((s) => s.body)}
                onCommit={(v) =>
                  fireAndForget(setInset(index, v), 'pptx-editor')
                }
              />
            )}
          </For>
          <PaneNumber
            label={t('slidesEditor.columns')}
            value={body('columns')}
            min={1}
            max={16}
            precision={0}
            disabled={ro()}
            onCommit={(columns) =>
              fireAndForget(c.body({ columns }), 'pptx-editor')
            }
          />
          <PaneCheckbox
            label={t('slidesEditor.wrapText')}
            checked={body('wrap') ?? true}
            disabled={ro()}
            onChange={(wrap) => fireAndForget(c.body({ wrap }), 'pptx-editor')}
          />
        </PaneGroup>
        <PaneGroup title={t('slidesEditor.paragraph')}>
          <PaneSelect<ParagraphAlign>
            label={t('slidesEditor.alignment')}
            value={
              ALIGN_OPTIONS.find(
                (o) =>
                  o.value ===
                  (env.editingText() ? c.format().align : paragraph('align'))
              )?.value
            }
            disabled={ro()}
            options={ALIGN_OPTIONS}
            onChange={(a) => fireAndForget(c.align(a), 'pptx-editor')}
          />
          <PaneNumber
            label={t('slidesEditor.beforeText')}
            unit="pt"
            value={paragraph('marginLeft')}
            min={0}
            max={1000}
            disabled={ro()}
            onCommit={(marginLeft) =>
              fireAndForget(c.paragraphs?.({ marginLeft }), 'pptx-editor')
            }
          />
          <PaneNumber
            label={t('slidesEditor.firstLine')}
            unit="pt"
            value={paragraph('indent')}
            min={-1000}
            max={1000}
            disabled={ro()}
            onCommit={(indent) =>
              fireAndForget(c.paragraphs?.({ indent }), 'pptx-editor')
            }
          />
          <PaneNumber
            label={t('slidesEditor.spaceBefore')}
            unit="pt"
            value={paragraph('spaceBefore')}
            min={0}
            max={1000}
            disabled={ro()}
            onCommit={(v) =>
              fireAndForget(c.spacing(v, undefined), 'pptx-editor')
            }
          />
          <PaneNumber
            label={t('slidesEditor.spaceAfter')}
            unit="pt"
            value={paragraph('spaceAfter')}
            min={0}
            max={1000}
            disabled={ro()}
            onCommit={(v) =>
              fireAndForget(c.spacing(undefined, v), 'pptx-editor')
            }
          />
          <PaneNumber
            label={t('slidesEditor.lineSpacing')}
            testId="pptx-pane-line-spacing"
            unit="×"
            value={paragraph('lineSpacing')}
            min={0.5}
            max={10}
            step={0.1}
            precision={2}
            disabled={ro()}
            onCommit={(v) => fireAndForget(c.lineSpacing(v), 'pptx-editor')}
          />
        </PaneGroup>
      </Show>
    </PaneShell>
  );
}
