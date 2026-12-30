/**
 * The Animations tab: PowerPoint's animation gallery (entrance, emphasis,
 * exit, and motion path effects), effect options, Add Animation, the
 * Animation Pane, timing, reordering, and preview.
 */

import { type TranslationKey, t } from '@app/lib/i18n';
import {
  NumberField,
  PopoverItem,
  PopoverLabel,
  RibbonGroup,
  RibbonPopover,
  RibbonStack,
  RibbonTextButton,
} from '@core/component/OfficeRibbon/controls';
import type {
  AnimationClass,
  AnimationOutline,
  AnimationStart,
} from '@core/pptx-engine/types';
import { fireAndForget } from '@core/util/fireAndForget';
import Star from '@icon/system/fill/star-fill.svg';
import ArrowDown from '@icon/system/regular/arrow-down.svg';
import ArrowUp from '@icon/system/regular/arrow-up.svg';
import ListNumbers from '@icon/system/regular/list-numbers.svg';
import Play from '@icon/system/regular/play.svg';
import Plus from '@icon/system/regular/plus.svg';
import Sliders from '@icon/system/regular/sliders-horizontal.svg';
import { For, type JSX, Show } from 'solid-js';
import { EFFECTS, effectInfo, effectLabel } from '../../core/animation-catalog';
import { useRibbon } from './ribbon';

const CLASS_COLORS: Record<string, string> = {
  entrance: '#3fa34d',
  emphasis: '#e2a400',
  exit: '#d64545',
  path: '#7a7a7a',
  media: '#7a7a7a',
  other: '#7a7a7a',
};

/** PowerPoint's colored star for an animation class. */
export function AnimationIcon(props: { class: string }) {
  return (
    <Show
      when={props.class !== 'path'}
      fallback={
        <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
          <path
            d="M2 13 C6 13 6 3 13 3"
            fill="none"
            stroke={CLASS_COLORS.path}
            stroke-width="1.5"
            stroke-dasharray="2 1.5"
          />
          <circle cx="2" cy="13" r="1.6" fill="#3fa34d" />
          <circle cx="13" cy="3" r="1.6" fill="#d64545" />
        </svg>
      }
    >
      <Star class="size-4" style={{ color: CLASS_COLORS[props.class] }} />
    </Show>
  );
}

const START_LABELS = {
  onClick: 'slideRibbon.onClick',
  withPrevious: 'slideRibbon.withPrevious',
  afterPrevious: 'slideRibbon.afterPrevious',
} as const satisfies Record<AnimationStart, TranslationKey>;

const CLASS_LABELS = {
  entrance: 'slideRibbon.entrance',
  emphasis: 'slideRibbon.emphasis',
  exit: 'slideRibbon.exit',
  path: 'slideRibbon.motionPaths',
} as const;

const EFFECT_LABELS: Readonly<Partial<Record<string, TranslationKey>>> = {
  appear: 'slideRibbon.appear',
  fade: 'slideRibbon.fade',
  fadeOut: 'slideRibbon.fade',
  flyIn: 'slideRibbon.flyIn',
  floatIn: 'slideRibbon.floatIn',
  split: 'slideRibbon.split',
  wipe: 'slideRibbon.wipe',
  shape: 'slideRibbon.shape',
  wheel: 'slideRibbon.wheel',
  randomBars: 'slideRibbon.randomBars',
  growTurn: 'slideRibbon.growTurn',
  zoom: 'slidesEditor.zoom',
  swivel: 'slideRibbon.swivel',
  bounce: 'slideRibbon.bounce',
  pulse: 'slideRibbon.pulse',
  colorPulse: 'slideRibbon.colorPulse',
  teeter: 'slideRibbon.teeter',
  spin: 'slideRibbon.spin',
  growShrink: 'slideRibbon.growShrink',
  desaturate: 'slideRibbon.desaturate',
  darken: 'slideRibbon.darken',
  lighten: 'slideRibbon.lighten',
  transparency: 'slidesEditor.transparency',
  boldFlash: 'slideRibbon.boldFlash',
  wave: 'slideRibbon.wave',
  disappear: 'slideRibbon.disappear',
  flyOut: 'slideRibbon.flyOut',
  floatOut: 'slideRibbon.floatOut',
  shrinkTurn: 'slideRibbon.shrinkTurn',
  path: 'slideRibbon.lines',
};

/** Gallery effects have interface names; imported effects keep their fallback. */
export function localizedEffectLabel(
  animation: Pick<AnimationOutline, 'class' | 'effect'>
) {
  const key = effectInfo(animation.class, animation.effect)
    ? EFFECT_LABELS[animation.effect]
    : undefined;
  return key ? t(key) : effectLabel(animation);
}

const OPTION_LABELS: Readonly<Partial<Record<string, TranslationKey>>> = {
  bottom: 'slideRibbon.fromBottom',
  bottomLeft: 'slideRibbon.fromBottomLeft',
  left: 'slideRibbon.fromLeft',
  topLeft: 'slideRibbon.fromTopLeft',
  top: 'slideRibbon.fromTop',
  topRight: 'slideRibbon.fromTopRight',
  right: 'slideRibbon.fromRight',
  bottomRight: 'slideRibbon.fromBottomRight',
  verticalOut: 'slideRibbon.verticalOut',
  horizontalOut: 'slideRibbon.horizontalOut',
  verticalIn: 'slideRibbon.verticalIn',
  horizontalIn: 'slideRibbon.horizontalIn',
  circleOut: 'slideRibbon.circleOut',
  circleIn: 'slideRibbon.circleIn',
  boxOut: 'slideRibbon.boxOut',
  boxIn: 'slideRibbon.boxIn',
  diamondOut: 'slideRibbon.diamondOut',
  diamondIn: 'slideRibbon.diamondIn',
  plusOut: 'slideRibbon.plusOut',
  plusIn: 'slideRibbon.plusIn',
  horizontal: 'slidesEditor.horizontal',
  vertical: 'slideRibbon.vertical',
  objectCenter: 'slideRibbon.objectCenter',
  slideCenter: 'slideRibbon.slideCenter',
  clockwise: 'slideRibbon.clockwise',
  counterclockwise: 'slideRibbon.counterclockwise',
  up: 'slideRibbon.floatUp',
  down: 'slideRibbon.floatDown',
};

const EXIT_LABELS: Readonly<Partial<Record<string, TranslationKey>>> = {
  bottom: 'slideRibbon.toBottom',
  bottomLeft: 'slideRibbon.toBottomLeft',
  left: 'slideRibbon.toLeft',
  topLeft: 'slideRibbon.toTopLeft',
  top: 'slideRibbon.toTop',
  topRight: 'slideRibbon.toTopRight',
  right: 'slideRibbon.toRight',
  bottomRight: 'slideRibbon.toBottomRight',
};

const PATH_LABELS: Readonly<Partial<Record<string, TranslationKey>>> = {
  down: 'slideRibbon.down',
  left: 'slideRibbon.left',
  right: 'slideRibbon.right',
  up: 'slideRibbon.up',
};

function optionLabel(effect: string | undefined, value: string, label: string) {
  if (value.startsWith('spokes')) {
    return t('slideRibbon.spokes', { count: Number(value.slice(6)) });
  }
  const labels =
    effect === 'flyOut'
      ? EXIT_LABELS
      : effect === 'path'
        ? PATH_LABELS
        : OPTION_LABELS;
  const key = labels[value];
  return key ? t(key) : label;
}

/** The effect gallery: None, then each class's effects. */
function Gallery(props: {
  current?: AnimationOutline;
  showNone: boolean;
  onPick: (cls: AnimationClass, effect: string) => void;
  testId: string;
}) {
  const groups = ['entrance', 'emphasis', 'exit', 'path'] as const;
  return (
    <div
      class="flex max-h-[70vh] w-[34rem] max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-auto"
      data-testid={props.testId}
    >
      <Show when={props.showNone}>
        <div class="grid grid-cols-6 gap-1">
          <Tile
            label={t('slidesEditor.none')}
            testId="pptx-animation-none"
            onClick={() => props.onPick('entrance', 'none')}
            icon={<span class="size-4 rounded-full border border-edge" />}
          />
        </div>
      </Show>
      <For each={groups}>
        {(cls) => (
          <div>
            <PopoverLabel>{t(CLASS_LABELS[cls])}</PopoverLabel>
            <div class="grid grid-cols-6 gap-1">
              <For each={EFFECTS.filter((e) => e.class === cls)}>
                {(e) => (
                  <Tile
                    label={localizedEffectLabel(e)}
                    active={
                      props.current?.class === e.class &&
                      props.current.effect === e.effect
                    }
                    testId={`pptx-animation-${e.class}-${e.effect}`}
                    onClick={() => props.onPick(e.class, e.effect)}
                    icon={<AnimationIcon class={e.class} />}
                  />
                )}
              </For>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

function Tile(props: {
  label: string;
  icon: JSX.Element;
  active?: boolean;
  testId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="flex h-14 flex-col items-center justify-center gap-1 rounded-md px-1 text-center text-[11px] text-ink leading-tight hover:bg-ink/5"
      classList={{ 'bg-accent-bg text-accent': props.active }}
      data-testid={props.testId}
      onClick={() => props.onClick()}
    >
      {props.icon}
      {props.label}
    </button>
  );
}

export function AnimationsTab() {
  const env = useRibbon();
  const c = env.commands;
  const ro = () => env.readonly();
  const anim = env.animation;
  const hasTarget = () => env.selection().length > 0;
  const current = () => {
    const i = anim.current();
    return i === undefined ? undefined : env.slide()?.animations?.[i];
  };
  /** The current animation and those of the same shape set (timing edits). */
  const indexes = () => anim.selected();
  const info = () => {
    const a = current();
    return a ? effectInfo(a.class, a.effect) : undefined;
  };
  const textShape = () => {
    const a = current();
    const shape = env.selection().find((s) => s.id === a?.shapeId);
    return shape?.textEditable && (shape.paragraphs?.length ?? 0) > 1
      ? shape
      : undefined;
  };
  return (
    <>
      <RibbonGroup label={t('slidesEditor.preview')}>
        <RibbonTextButton
          large
          aria-label={t('slidesEditor.preview')}
          tooltip={t('slideRibbon.previewAnimations')}
          data-testid="pptx-animation-preview"
          disabled={!env.slide()?.animations?.length}
          onClick={anim.preview}
        >
          <Play class="size-4" />
          {t('slidesEditor.preview')}
        </RibbonTextButton>
      </RibbonGroup>
      <RibbonGroup label={t('slideRibbon.animation')}>
        <RibbonPopover
          large
          label={t('slideRibbon.animationStyles')}
          text={
            current()
              ? localizedEffectLabel(current()!)
              : t('slidesEditor.animations')
          }
          icon={<AnimationIcon class={current()?.class ?? 'entrance'} />}
          disabled={ro() || !hasTarget()}
          testId="pptx-animation-gallery"
          // The gallery keeps its columns; the row menus' width cap is not for it.
          class="max-w-[calc(100vw-1rem)]"
        >
          {(close) => (
            <Gallery
              current={current()}
              showNone
              testId="pptx-animation-gallery-panel"
              onPick={(cls, effect) => {
                close();
                fireAndForget(
                  c.animate(cls, effect, 'replace', anim.picked()),
                  'pptx-editor'
                );
              }}
            />
          )}
        </RibbonPopover>
        <RibbonPopover
          large
          label={t('slidesEditor.effectOptions')}
          text={t('slideRibbon.effectOptions')}
          icon={<Sliders class="size-4" />}
          disabled={ro() || !current() || (!info()?.options && !textShape())}
          testId="pptx-animation-options"
        >
          {(close) => (
            <div class="flex min-w-56 flex-col">
              <Show when={info()?.options}>
                {(options) => (
                  <>
                    <PopoverLabel>{t('slideRibbon.direction')}</PopoverLabel>
                    <For each={options()}>
                      {(o) => (
                        <PopoverItem
                          label={optionLabel(
                            current()?.effect,
                            o.value,
                            o.label
                          )}
                          active={
                            (current()?.direction ?? options()[0].value) ===
                            o.value
                          }
                          testId={`pptx-animation-option-${o.value}`}
                          onClick={() => {
                            close();
                            fireAndForget(
                              c.updateAnimations(indexes(), {
                                direction: o.value,
                              }),
                              'pptx-editor'
                            );
                          }}
                        />
                      )}
                    </For>
                  </>
                )}
              </Show>
              <Show when={textShape()}>
                {(shape) => (
                  <>
                    <PopoverLabel>{t('slideRibbon.sequence')}</PopoverLabel>
                    <PopoverItem
                      label={t('slideRibbon.asOneObject')}
                      testId="pptx-animation-sequence-object"
                      onClick={() => {
                        close();
                        fireAndForget(
                          c.setSequence(shape(), false),
                          'pptx-editor'
                        );
                      }}
                    />
                    <PopoverItem
                      label={t('slideRibbon.byParagraph')}
                      testId="pptx-animation-sequence-paragraph"
                      onClick={() => {
                        close();
                        fireAndForget(
                          c.setSequence(shape(), true),
                          'pptx-editor'
                        );
                      }}
                    />
                  </>
                )}
              </Show>
            </div>
          )}
        </RibbonPopover>
      </RibbonGroup>
      <RibbonGroup label={t('slideRibbon.advancedAnimation')}>
        <RibbonPopover
          large
          label={t('slideRibbon.addAnimation')}
          text={t('slideRibbon.addAnimation')}
          icon={<Plus class="size-4" />}
          disabled={ro() || !hasTarget()}
          testId="pptx-animation-add"
          // The gallery keeps its columns; the row menus' width cap is not for it.
          class="max-w-[calc(100vw-1rem)]"
        >
          {(close) => (
            <Gallery
              showNone={false}
              testId="pptx-animation-add-panel"
              onPick={(cls, effect) => {
                close();
                fireAndForget(c.animate(cls, effect, 'add'), 'pptx-editor');
              }}
            />
          )}
        </RibbonPopover>
        <RibbonStack>
          <RibbonTextButton
            aria-label={t('slideRibbon.animationPane')}
            aria-pressed={anim.pane()}
            data-testid="pptx-animation-pane-toggle"
            onClick={anim.togglePane}
          >
            <ListNumbers class="size-4" />
            {t('slideRibbon.animationPane')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label={t('slidesEditor.timing')}>
        <RibbonStack>
          <label class="flex items-center gap-1 text-ink-muted text-xs">
            <span class="w-14">Start</span>
            <select
              class="h-7 rounded-md border border-edge-muted bg-input px-1 text-ink text-xs"
              data-testid="pptx-animation-start"
              disabled={ro() || !current()}
              value={current()?.start ?? 'onClick'}
              onChange={(e) =>
                fireAndForget(
                  c.updateAnimations(indexes(), {
                    start: e.currentTarget.value as AnimationStart,
                  }),
                  'pptx-editor'
                )
              }
            >
              <For each={Object.entries(START_LABELS)}>
                {([value, key]) => <option value={value}>{t(key)}</option>}
              </For>
            </select>
          </label>
          <div class="flex items-center gap-1 text-ink-muted text-xs">
            <span class="w-14" aria-hidden="true">
              {t('slidesEditor.duration')}
            </span>
            <NumberField
              label={t('slidesEditor.duration')}
              unit="s"
              value={current() ? current()!.durationMs / 1000 : undefined}
              min={0.01}
              max={59}
              step={0.25}
              precision={2}
              width="4.5rem"
              disabled={ro() || !current() || current()!.durationMs === 0}
              testId="pptx-animation-duration"
              onCommit={(v) =>
                fireAndForget(
                  c.updateAnimations(indexes(), {
                    durationMs: Math.round(v * 1000),
                  }),
                  'pptx-editor'
                )
              }
            />
          </div>
          <div class="flex items-center gap-1 text-ink-muted text-xs">
            <span class="w-14" aria-hidden="true">
              {t('slideRibbon.delay')}
            </span>
            <NumberField
              label={t('slideRibbon.delay')}
              unit="s"
              value={current() ? current()!.delayMs / 1000 : undefined}
              min={0}
              max={59}
              step={0.25}
              precision={2}
              width="4.5rem"
              disabled={ro() || !current()}
              testId="pptx-animation-delay"
              onCommit={(v) =>
                fireAndForget(
                  c.updateAnimations(indexes(), {
                    delayMs: Math.round(v * 1000),
                  }),
                  'pptx-editor'
                )
              }
            />
          </div>
        </RibbonStack>
        <RibbonStack>
          <span class="px-1.5 text-ink-muted text-xs">Reorder Animation</span>
          <RibbonTextButton
            aria-label={t('slideRibbon.moveEarlier')}
            tooltip={t('slideRibbon.moveEarlier')}
            data-testid="pptx-animation-earlier"
            disabled={ro() || (anim.current() ?? 0) === 0}
            onClick={() => {
              const i = anim.current();
              if (i === undefined) return;
              fireAndForget(
                c.moveAnimation(i, -1).then(() => anim.pick(i - 1)),
                'pptx-editor'
              );
            }}
          >
            <ArrowUp />
            {t('slideRibbon.moveEarlier')}
          </RibbonTextButton>
          <RibbonTextButton
            aria-label={t('slideRibbon.moveLater')}
            tooltip={t('slideRibbon.moveLater')}
            data-testid="pptx-animation-later"
            disabled={
              ro() ||
              anim.current() === undefined ||
              anim.current()! >= (env.slide()?.animations?.length ?? 0) - 1
            }
            onClick={() => {
              const i = anim.current();
              if (i === undefined) return;
              fireAndForget(
                c.moveAnimation(i, 1).then(() => anim.pick(i + 1)),
                'pptx-editor'
              );
            }}
          >
            <ArrowDown />
            {t('slideRibbon.moveLater')}
          </RibbonTextButton>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
}
