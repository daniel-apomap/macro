/**
 * The format pane, docked right of the slide as in PowerPoint: fill and
 * line, size and position, text box and paragraph settings, and the slide
 * background.
 */

import { type TranslationKey, t } from '@app/lib/i18n';
import type { TextDirection } from '@core/pptx-engine/types';
import { fireAndForget } from '@core/util/fireAndForget';
import X from '@icon/system/regular/x.svg';
import { Popover } from '@kobalte/core/popover';
import { Button } from '@ui/components/Button';
import { createSignal, For, type JSX, Show } from 'solid-js';
import { boxOf } from '../core/geometry';
import { swatchCss } from '../core/palette';
import { unionBounds } from '../core/selection';
import { directionChoices } from '../core/text-direction';
import { EffectsPaneSections, PicturePaneSections } from './effects-pane';
import { ColorPicker, NumberField } from './ribbon/controls';
import type { RibbonEnv } from './ribbon/ribbon';

export type PaneSection =
  | 'shape'
  | 'effects'
  | 'size'
  | 'picture'
  | 'text'
  | 'background';

function Section(props: {
  title: string;
  children: JSX.Element;
  open?: boolean;
}) {
  const [open, setOpen] = createSignal(props.open ?? true);
  return (
    <div class="border-edge-muted border-b py-2">
      <button
        type="button"
        class="flex w-full items-center gap-1 px-3 py-1 font-semibold text-ink text-xs"
        aria-expanded={open()}
        onClick={() => setOpen((o) => !o)}
      >
        <span class="inline-block w-3 text-ink-muted">
          {open() ? '▾' : '▸'}
        </span>
        {props.title}
      </button>
      <Show when={open()}>
        <div class="flex flex-col gap-2 px-3 pt-1 pb-1">{props.children}</div>
      </Show>
    </div>
  );
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex items-center justify-between gap-2 text-xs">
      <span class="text-ink-muted">{props.label}</span>
      <div class="flex items-center gap-1">{props.children}</div>
    </div>
  );
}

function Choice<T extends string>(props: {
  name: string;
  label: string;
  value: T | undefined;
  options: [T, string][];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div class="flex flex-col gap-1" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {([value, label]) => (
          <label class="flex items-center gap-2 text-xs">
            <input
              type="radio"
              name={props.name}
              class="accent-accent"
              disabled={props.disabled}
              checked={props.value === value}
              onChange={() => props.onChange(value)}
            />
            {label}
          </label>
        )}
      </For>
    </div>
  );
}

function Select(props: {
  label: string;
  value: string | undefined;
  options: [string, string][];
  onChange: (value: string) => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <select
      aria-label={props.label}
      data-testid={props.testId}
      class="h-7 rounded-md border border-edge-muted bg-input px-1 text-ink text-xs"
      disabled={props.disabled}
      value={props.value ?? ''}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      <Show when={props.value === undefined}>
        <option value="" disabled>
          —
        </option>
      </Show>
      <For each={props.options}>
        {([value, label]) => <option value={value}>{label}</option>}
      </For>
    </select>
  );
}

/** A swatch button opening the color picker. */
function ColorButton(props: {
  env: RibbonEnv;
  label: string;
  value: string | undefined;
  onPick: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const css = () =>
    swatchCss(props.value, props.env.deck()?.themeColors ?? []) ??
    'transparent';
  return (
    <Popover
      open={open()}
      onOpenChange={setOpen}
      placement="bottom-end"
      gutter={4}
    >
      <Popover.Trigger
        class="flex h-7 items-center gap-1 rounded-md border border-edge-muted bg-input px-1.5 text-xs disabled:opacity-50"
        aria-label={props.label}
        disabled={props.disabled}
      >
        <span
          class="size-4 rounded-sm border border-edge-muted"
          style={{ background: css() }}
        />
        <span class="text-ink-muted">▾</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="menu-surface z-action-menu p-2 outline-none">
          <ColorPicker
            themeGrid={props.env.themeGrid()}
            standard={props.env.standardColors}
            onPick={(v) => {
              setOpen(false);
              if (v) props.onPick(v);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

function FillControls(props: {
  env: RibbonEnv;
  current?: string;
  apply: (fill: import('@core/pptx-engine/types').FillSpec | null) => void;
  allowReset?: boolean;
  disabled?: boolean;
}) {
  const [kind, setKind] = createSignal<'none' | 'solid' | 'gradient' | 'reset'>(
    props.current ? 'solid' : 'none'
  );
  const [color, setColor] = createSignal(
    props.current?.replace('#', '') ?? 'accent1'
  );
  const [transparency, setTransparency] = createSignal(0);
  const [stops, setStops] = createSignal<[string, string]>(['accent1', 'bg1']);
  const [angle, setAngle] = createSignal(90);
  const solid = () =>
    props.apply({
      kind: 'solid',
      color: color(),
      ...(transparency() > 0 ? { alpha: 1 - transparency() / 100 } : {}),
    });
  const gradient = () =>
    props.apply({ kind: 'gradient', colors: [...stops()], angle: angle() });
  return (
    <>
      <Choice
        name="fill"
        label={t('slidesEditor.fill')}
        disabled={props.disabled}
        value={kind()}
        options={[
          ...(props.allowReset
            ? ([['reset', t('slidesEditor.layoutBackground')]] as [
                'reset',
                string,
              ][])
            : []),
          ['none', t('slidesEditor.noFill')],
          ['solid', t('slidesEditor.solidFill')],
          ['gradient', t('slidesEditor.gradientFill')],
        ]}
        onChange={(k) => {
          setKind(k);
          if (k === 'none') props.apply({ kind: 'none' });
          else if (k === 'reset') props.apply(null);
          else if (k === 'solid') solid();
          else gradient();
        }}
      />
      <Show when={kind() === 'solid'}>
        <Row label={t('slidesEditor.color')}>
          <ColorButton
            env={props.env}
            label={t('slidesEditor.fillColor')}
            value={color()}
            disabled={props.disabled}
            onPick={(v) => {
              setColor(v);
              solid();
            }}
          />
        </Row>
        <Row label={t('slidesEditor.transparency')}>
          <input
            type="range"
            min={0}
            max={100}
            aria-label={t('slidesEditor.transparency')}
            class="w-24 accent-accent"
            value={transparency()}
            disabled={props.disabled}
            onInput={(e) => setTransparency(Number(e.currentTarget.value))}
            onChange={solid}
          />
          <span class="w-8 text-right tabular-nums">{transparency()}%</span>
        </Row>
      </Show>
      <Show when={kind() === 'gradient'}>
        <Row label={t('slidesEditor.startColor')}>
          <ColorButton
            env={props.env}
            label={t('slidesEditor.gradientStart')}
            value={stops()[0]}
            disabled={props.disabled}
            onPick={(v) => {
              setStops([v, stops()[1]]);
              gradient();
            }}
          />
        </Row>
        <Row label={t('slidesEditor.endColor')}>
          <ColorButton
            env={props.env}
            label={t('slidesEditor.gradientEnd')}
            value={stops()[1]}
            disabled={props.disabled}
            onPick={(v) => {
              setStops([stops()[0], v]);
              gradient();
            }}
          />
        </Row>
        <Row label={t('slidesEditor.angle')}>
          <NumberField
            label={t('slidesEditor.gradientAngle')}
            unit="°"
            value={angle()}
            min={0}
            max={359}
            disabled={props.disabled}
            onCommit={(v) => {
              setAngle(v);
              gradient();
            }}
          />
        </Row>
      </Show>
    </>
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
  const bounds = () => {
    const b = unionBounds(shapes().map(boxOf));
    return b;
  };
  const [lockAspect, setLockAspect] = createSignal(false);
  const [lineKind, setLineKind] = createSignal<'none' | 'solid' | undefined>();
  const pictures = () =>
    shapes().length > 0 && shapes().every((s) => s.kind === 'picture');
  const title = () =>
    props.section === 'background'
      ? t('slidesEditor.formatBackground')
      : props.section === 'text'
        ? t('slidesEditor.formatText')
        : pictures()
          ? t('slidesEditor.formatPicture')
          : t('slidesEditor.formatShape');
  return (
    <aside
      class="flex w-72 shrink-0 flex-col border-edge-muted border-l bg-panel"
      data-testid="pptx-format-pane"
      aria-label={title()}
    >
      <div class="flex h-9 items-center justify-between border-edge-muted border-b px-3">
        <span class="font-semibold text-ink text-sm">{title()}</span>
        <Button
          aria-label={t('common.close')}
          tooltip={t('common.close')}
          size="icon-xs"
          variant="ghost"
          onClick={props.onClose}
        >
          <X class="size-3 touch:size-6 shrink-0 pointer-events-none" />
        </Button>
      </div>
      <Show when={props.section !== 'background'}>
        <div class="flex flex-wrap gap-1 border-edge-muted border-b px-2 py-1.5">
          <For
            each={
              [
                ['shape', 'slidesEditor.fillAndLine'],
                ['effects', 'slidesEditor.effects'],
                ['size', 'slidesEditor.size'],
                ...(shapes().some((s) => s.kind === 'picture')
                  ? ([['picture', 'slidesEditor.picture']] satisfies [
                      PaneSection,
                      TranslationKey,
                    ][])
                  : []),
                ['text', 'slidesEditor.text'],
              ] satisfies [PaneSection, TranslationKey][]
            }
          >
            {([section, label]) => (
              <button
                type="button"
                class="rounded-md px-2 py-1 text-xs"
                classList={{
                  'bg-accent-bg text-accent': props.section === section,
                  'text-ink-muted hover:bg-ink/5': props.section !== section,
                }}
                data-testid={`pptx-pane-tab-${section}`}
                onClick={() => props.onSection(section)}
              >
                {t(label)}
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <Show when={props.section !== 'background' && shapes().length === 0}>
          <p class="p-3 text-ink-muted text-xs">
            {t('slidesEditor.selectShapeToFormat')}
          </p>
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
          <Section title={t('slidesEditor.fill')}>
            <FillControls
              env={env}
              current={one()?.fill}
              disabled={ro()}
              apply={(fill) => {
                if (fill) fireAndForget(c.setFill(fill), 'pptx-editor');
              }}
            />
          </Section>
          <Section title={t('slidesEditor.line')}>
            <Choice
              name="line"
              label={t('slidesEditor.line')}
              disabled={ro()}
              value={lineKind()}
              options={[
                ['none', t('slidesEditor.noLine')],
                ['solid', t('slidesEditor.solidLine')],
              ]}
              onChange={(k) => {
                setLineKind(k);
                fireAndForget(
                  c.setLine(k === 'none' ? { none: true } : { width: 1 }),
                  'pptx-editor'
                );
              }}
            />
            <Row label={t('slidesEditor.color')}>
              <ColorButton
                env={env}
                label={t('slidesEditor.lineColor')}
                value={undefined}
                disabled={ro()}
                onPick={(color) => {
                  setLineKind('solid');
                  fireAndForget(c.setLine({ color }), 'pptx-editor');
                }}
              />
            </Row>
            <Row label={t('slidesEditor.width')}>
              <NumberField
                label={t('slidesEditor.lineWidth')}
                unit="pt"
                value={undefined}
                min={0}
                max={100}
                step={0.25}
                precision={2}
                disabled={ro()}
                onCommit={(width) =>
                  fireAndForget(c.setLine({ width }), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.dashType')}>
              <Select
                label={t('slidesEditor.dashType')}
                value={undefined}
                disabled={ro()}
                options={[
                  ['solid', t('slidesEditor.solid')],
                  ['sysDot', t('slidesEditor.roundDot')],
                  ['sysDash', t('slidesEditor.squareDot')],
                  ['dash', t('slidesEditor.dash')],
                  ['dashDot', t('slidesEditor.dashDot')],
                  ['lgDash', t('slidesEditor.longDash')],
                  ['lgDashDot', t('slidesEditor.longDashDot')],
                ]}
                onChange={(dash) =>
                  fireAndForget(c.setLine({ dash }), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.beginArrow')}>
              <Select
                label={t('slidesEditor.beginArrow')}
                value={undefined}
                disabled={ro()}
                options={[
                  ['none', t('slidesEditor.none')],
                  ['triangle', t('slidesEditor.arrow')],
                  ['stealth', t('slidesEditor.stealthArrow')],
                  ['diamond', t('slidesEditor.diamond')],
                  ['oval', t('slidesEditor.oval')],
                  ['arrow', t('slidesEditor.openArrow')],
                ]}
                onChange={(head) =>
                  fireAndForget(c.setLine({ head }), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.endArrow')}>
              <Select
                label={t('slidesEditor.endArrow')}
                value={undefined}
                disabled={ro()}
                options={[
                  ['none', t('slidesEditor.none')],
                  ['triangle', t('slidesEditor.arrow')],
                  ['stealth', t('slidesEditor.stealthArrow')],
                  ['diamond', t('slidesEditor.diamond')],
                  ['oval', t('slidesEditor.oval')],
                  ['arrow', t('slidesEditor.openArrow')],
                ]}
                onChange={(tail) =>
                  fireAndForget(c.setLine({ tail }), 'pptx-editor')
                }
              />
            </Row>
          </Section>
        </Show>
        <Show when={props.section === 'effects' && shapes().length > 0}>
          <EffectsPaneSections env={env} />
        </Show>
        <Show when={props.section === 'picture' && shapes().length > 0}>
          <PicturePaneSections env={env} />
        </Show>
        <Show when={props.section === 'size' && shapes().length > 0}>
          <Section title={t('slidesEditor.size')}>
            <Row label={t('slidesEditor.height')}>
              <NumberField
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
                    lockAspect() && b && b.h > 0
                      ? { h, w: (b.w * h) / b.h }
                      : { h }
                  );
                }}
              />
            </Row>
            <Row label={t('slidesEditor.width')}>
              <NumberField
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
                    lockAspect() && b && b.w > 0
                      ? { w, h: (b.h * w) / b.w }
                      : { w }
                  );
                }}
              />
            </Row>
            <Row label={t('slidesEditor.rotation')}>
              <NumberField
                label={t('slidesEditor.rotation')}
                unit="°"
                value={one()?.rotation}
                min={-360}
                max={360}
                disabled={ro() || !one()}
                onCommit={(r) => fireAndForget(c.setRotation(r), 'pptx-editor')}
              />
            </Row>
            <label class="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                class="accent-accent"
                checked={lockAspect()}
                onChange={(e) => setLockAspect(e.currentTarget.checked)}
              />
              {t('slidesEditor.lockAspectRatio')}
            </label>
          </Section>
          <Show when={one()}>
            {(shape) => (
              <Section title={t('slidesEditor.altText')}>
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
              </Section>
            )}
          </Show>
          <Section title={t('slidesEditor.position')}>
            <Row label={t('slidesEditor.horizontal')}>
              <NumberField
                label={t('slidesEditor.horizontalPosition')}
                unit="pt"
                value={one()?.x}
                min={-10000}
                max={10000}
                disabled={ro() || !one()}
                onCommit={(x) => fireAndForget(c.move({ x }), 'pptx-editor')}
              />
            </Row>
            <Row label={t('slidesEditor.vertical')}>
              <NumberField
                label={t('slidesEditor.verticalPosition')}
                unit="pt"
                value={one()?.y}
                min={-10000}
                max={10000}
                disabled={ro() || !one()}
                onCommit={(y) => fireAndForget(c.move({ y }), 'pptx-editor')}
              />
            </Row>
          </Section>
        </Show>
        <Show when={props.section === 'text' && shapes().length > 0}>
          <Section title={t('slidesEditor.textBox')}>
            <Row label={t('slidesEditor.textDirection')}>
              <Select
                label={t('slidesEditor.textDirection')}
                value={c.textDirection()}
                disabled={ro()}
                testId="pptx-pane-text-direction"
                options={directionChoices(c.textDirection()).map((d) => [
                  d.value,
                  d.label,
                ])}
                onChange={(d) =>
                  fireAndForget(
                    c.setTextDirection(d as TextDirection),
                    'pptx-editor'
                  )
                }
              />
            </Row>
            <Row label={t('slidesEditor.verticalAlignment')}>
              <Select
                label={t('slidesEditor.verticalAlignment')}
                value={undefined}
                disabled={ro()}
                options={[
                  ['top', t('slidesEditor.top')],
                  ['middle', t('slidesEditor.middle')],
                  ['bottom', t('slidesEditor.bottom')],
                ]}
                onChange={(anchor) =>
                  fireAndForget(
                    c.body({ anchor: anchor as 'top' | 'middle' | 'bottom' }),
                    'pptx-editor'
                  )
                }
              />
            </Row>
            <Choice
              name="autofit"
              label={t('slidesEditor.autofit')}
              disabled={ro()}
              value={undefined}
              options={[
                ['none', t('slidesEditor.noAutofit')],
                ['shrink', t('slidesEditor.shrinkTextOnOverflow')],
                ['resize', t('slidesEditor.resizeShapeToText')],
              ]}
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
                <Row label={t(label)}>
                  <NumberField
                    label={t(label)}
                    unit="pt"
                    value={undefined}
                    min={0}
                    max={500}
                    disabled={ro()}
                    onCommit={(v) => {
                      const insets: [number, number, number, number] = [
                        7.2, 3.6, 7.2, 3.6,
                      ];
                      insets[index] = v;
                      fireAndForget(c.body({ insets }), 'pptx-editor');
                    }}
                  />
                </Row>
              )}
            </For>
            <label class="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                class="accent-accent"
                disabled={ro()}
                onChange={(e) =>
                  fireAndForget(
                    c.body({ wrap: e.currentTarget.checked }),
                    'pptx-editor'
                  )
                }
              />
              {t('slidesEditor.wrapText')}
            </label>
            <Row label={t('slidesEditor.columns')}>
              <NumberField
                label={t('slidesEditor.columns')}
                value={undefined}
                min={1}
                max={16}
                precision={0}
                disabled={ro()}
                onCommit={(columns) =>
                  fireAndForget(c.body({ columns }), 'pptx-editor')
                }
              />
            </Row>
          </Section>
          <Section title={t('slidesEditor.paragraph')}>
            <Row label={t('slidesEditor.alignment')}>
              <Select
                label={t('slidesEditor.alignment')}
                value={c.format().align}
                disabled={ro()}
                options={[
                  ['left', t('slidesEditor.left')],
                  ['center', t('slidesEditor.centered')],
                  ['right', t('slidesEditor.right')],
                  ['justify', t('slidesEditor.justified')],
                  ['distributed', t('slidesEditor.distributed')],
                ]}
                onChange={(a) =>
                  fireAndForget(
                    c.align(a as 'left' | 'center' | 'right' | 'justify'),
                    'pptx-editor'
                  )
                }
              />
            </Row>
            <Row label={t('slidesEditor.beforeText')}>
              <NumberField
                label={t('slidesEditor.indentBeforeText')}
                unit="pt"
                value={undefined}
                min={0}
                max={1000}
                disabled={ro()}
                onCommit={(marginLeft) =>
                  fireAndForget(c.paragraphs?.({ marginLeft }), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.firstLine')}>
              <NumberField
                label={t('slidesEditor.firstLineIndent')}
                unit="pt"
                value={undefined}
                min={-1000}
                max={1000}
                disabled={ro()}
                onCommit={(indent) =>
                  fireAndForget(c.paragraphs?.({ indent }), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.spaceBefore')}>
              <NumberField
                label={t('slidesEditor.spaceBefore')}
                unit="pt"
                value={undefined}
                min={0}
                max={1000}
                disabled={ro()}
                onCommit={(v) =>
                  fireAndForget(c.spacing(v, undefined), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.spaceAfter')}>
              <NumberField
                label={t('slidesEditor.spaceAfter')}
                unit="pt"
                value={undefined}
                min={0}
                max={1000}
                disabled={ro()}
                onCommit={(v) =>
                  fireAndForget(c.spacing(undefined, v), 'pptx-editor')
                }
              />
            </Row>
            <Row label={t('slidesEditor.lineSpacing')}>
              <NumberField
                label={t('slidesEditor.lineSpacingMultiple')}
                unit="×"
                value={undefined}
                min={0.5}
                max={10}
                step={0.1}
                precision={2}
                disabled={ro()}
                onCommit={(v) => fireAndForget(c.lineSpacing(v), 'pptx-editor')}
              />
            </Row>
          </Section>
        </Show>
        <Show when={props.section === 'background'}>
          <Section title={t('slidesEditor.fill')}>
            <FillControls
              env={env}
              allowReset
              disabled={ro()}
              apply={(fill) => c.setBackground(fill)}
            />
          </Section>
          <div class="flex gap-2 p-3">
            <Button
              size="sm"
              variant="secondary"
              disabled={ro()}
              onClick={() => c.applyBackgroundToAll()}
            >
              {t('slidesEditor.applyAll')}
            </Button>
          </div>
        </Show>
      </div>
    </aside>
  );
}
