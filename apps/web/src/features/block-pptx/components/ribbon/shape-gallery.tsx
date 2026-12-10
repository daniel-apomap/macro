/**
 * PowerPoint's shape gallery: preset shapes by category, each drawn from the
 * engine's own preset geometry.
 */

import { t } from '@app/lib/i18n';
import type { PresetPath } from '@core/pptx-engine/types';
import { For, Show } from 'solid-js';
import { createSettledResource } from '../../primitives/create-settled-resource';

const SHAPE_CATEGORIES = [
  { id: 'lines', key: 'slideRibbon.lines', presets: ['line', 'arrow'] },
  {
    id: 'rectangles',
    key: 'slideRibbon.rectangles',
    presets: [
      'rect',
      'roundRect',
      'snip1Rect',
      'snip2SameRect',
      'snip2DiagRect',
      'snipRoundRect',
      'round1Rect',
      'round2SameRect',
      'round2DiagRect',
    ],
  },
  {
    id: 'basic',
    key: 'slideRibbon.basicShapes',
    presets: [
      'ellipse',
      'triangle',
      'rtTriangle',
      'parallelogram',
      'trapezoid',
      'diamond',
      'pentagon',
      'hexagon',
      'heptagon',
      'octagon',
      'decagon',
      'dodecagon',
      'pie',
      'chord',
      'teardrop',
      'frame',
      'halfFrame',
      'corner',
      'diagStripe',
      'plus',
      'plaque',
      'can',
      'cube',
      'bevel',
      'donut',
      'noSmoking',
      'blockArc',
      'foldedCorner',
      'smileyFace',
      'heart',
      'lightningBolt',
      'sun',
      'moon',
      'cloud',
      'arc',
      'bracketPair',
      'bracePair',
      'leftBracket',
      'rightBracket',
      'leftBrace',
      'rightBrace',
    ],
  },
  {
    id: 'blockArrows',
    key: 'slideRibbon.blockArrows',
    presets: [
      'rightArrow',
      'leftArrow',
      'upArrow',
      'downArrow',
      'leftRightArrow',
      'upDownArrow',
      'quadArrow',
      'leftRightUpArrow',
      'bentArrow',
      'uturnArrow',
      'leftUpArrow',
      'bentUpArrow',
      'curvedRightArrow',
      'curvedLeftArrow',
      'curvedUpArrow',
      'curvedDownArrow',
      'stripedRightArrow',
      'notchedRightArrow',
      'homePlate',
      'chevron',
      'rightArrowCallout',
      'downArrowCallout',
      'leftArrowCallout',
      'upArrowCallout',
      'leftRightArrowCallout',
      'quadArrowCallout',
      'circularArrow',
    ],
  },
  {
    id: 'equation',
    key: 'slideRibbon.equationShapes',
    presets: [
      'mathPlus',
      'mathMinus',
      'mathMultiply',
      'mathDivide',
      'mathEqual',
      'mathNotEqual',
    ],
  },
  {
    id: 'flowchart',
    key: 'slideRibbon.flowchart',
    presets: [
      'flowChartProcess',
      'flowChartAlternateProcess',
      'flowChartDecision',
      'flowChartInputOutput',
      'flowChartPredefinedProcess',
      'flowChartInternalStorage',
      'flowChartDocument',
      'flowChartMultidocument',
      'flowChartTerminator',
      'flowChartPreparation',
      'flowChartManualInput',
      'flowChartManualOperation',
      'flowChartConnector',
      'flowChartOffpageConnector',
      'flowChartPunchedCard',
      'flowChartPunchedTape',
      'flowChartSummingJunction',
      'flowChartOr',
      'flowChartCollate',
      'flowChartSort',
      'flowChartExtract',
      'flowChartMerge',
      'flowChartOnlineStorage',
      'flowChartDelay',
      'flowChartMagneticTape',
      'flowChartMagneticDisk',
      'flowChartMagneticDrum',
      'flowChartDisplay',
    ],
  },
  {
    id: 'starsAndBanners',
    key: 'slideRibbon.starsAndBanners',
    presets: [
      'irregularSeal1',
      'irregularSeal2',
      'star4',
      'star5',
      'star6',
      'star7',
      'star8',
      'star10',
      'star12',
      'star16',
      'star24',
      'star32',
      'ribbon2',
      'ribbon',
      'ellipseRibbon2',
      'ellipseRibbon',
      'verticalScroll',
      'horizontalScroll',
      'wave',
      'doubleWave',
    ],
  },
  {
    id: 'callouts',
    key: 'slideRibbon.callouts',
    presets: [
      'wedgeRectCallout',
      'wedgeRoundRectCallout',
      'wedgeEllipseCallout',
      'cloudCallout',
      'borderCallout1',
      'borderCallout2',
      'borderCallout3',
      'accentCallout1',
      'accentCallout2',
      'accentCallout3',
      'callout1',
      'callout2',
      'callout3',
    ],
  },
] as const;

type ShapeCategory = (typeof SHAPE_CATEGORIES)[number]['id'];
type ShapePreset = (typeof SHAPE_CATEGORIES)[number]['presets'][number];

export const CLOSED_SHAPE_CATEGORIES: readonly ShapeCategory[] = [
  'rectangles',
  'basic',
  'blockArrows',
  'flowchart',
  'starsAndBanners',
  'callouts',
];

function presetLabel(preset: ShapePreset) {
  return t(`slideRibbon.shapePreset_${preset}`);
}

const W = 22;
const H = 18;

function LinePreview(props: { arrow: boolean }) {
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="size-full overflow-visible">
      <line
        x1="2"
        y1={H - 2}
        x2={W - 2}
        y2="2"
        class="stroke-current"
        stroke-width="1.2"
      />
      <Show when={props.arrow}>
        <path d={`M${W - 2} 2 l-5.5 1 l3 3.5 z`} class="fill-current" />
      </Show>
    </svg>
  );
}

export function ShapeGallery(props: {
  load?: (
    names: string[],
    w: number,
    h: number
  ) => Promise<Record<string, PresetPath[]>>;
  onPick: (preset: string) => void;
  /** Categories to show (all by default). */
  categories?: readonly ShapeCategory[];
}) {
  const [paths] = createSettledResource(
    () => props.load,
    (load) =>
      load(
        SHAPE_CATEGORIES.flatMap<ShapePreset>((c) => c.presets),
        W,
        H
      ),
    'pptx-shape-gallery'
  );
  const categories = () =>
    props.categories
      ? SHAPE_CATEGORIES.filter((c) => props.categories!.includes(c.id))
      : SHAPE_CATEGORIES;
  return (
    <div class="flex max-h-[60vh] w-[19rem] flex-col gap-1 overflow-y-auto">
      <For each={categories()}>
        {(category) => (
          <div>
            <div class="px-1 pt-1 pb-0.5 font-medium text-ink-muted text-xs">
              {t(category.key)}
            </div>
            <div class="flex flex-wrap">
              <For each={[...category.presets]}>
                {(preset) => (
                  <button
                    type="button"
                    title={presetLabel(preset)}
                    aria-label={presetLabel(preset)}
                    data-testid={`pptx-shape-${preset}`}
                    class="flex size-7 items-center justify-center rounded-md p-1 text-ink-muted hover:bg-ink/5 hover:text-ink"
                    onClick={() => props.onPick(preset)}
                  >
                    <Show
                      when={preset !== 'line' && preset !== 'arrow'}
                      fallback={<LinePreview arrow={preset === 'arrow'} />}
                    >
                      <svg
                        viewBox={`-1 -1 ${W + 2} ${H + 2}`}
                        class="size-full overflow-visible"
                      >
                        <For each={paths()?.[preset] ?? []}>
                          {(p) => (
                            <path
                              d={p.d}
                              class={p.fill ? 'fill-current/15' : 'fill-none'}
                              stroke={p.stroke ? 'currentColor' : 'none'}
                              stroke-width="1"
                              stroke-linejoin="round"
                            />
                          )}
                        </For>
                      </svg>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
