import { t } from '@app/lib/i18n';
import Corners from '@icon/system/regular/corners-out.svg';
import Drop from '@icon/system/regular/drop.svg';
import Line from '@icon/system/regular/line-segment.svg';
import type { Appearance } from '@macro-inc/graphics';
import { Show } from 'solid-js';
import type { InspectorNumberScrub } from '../primitives/create-inspector-preview';
import { StrokeStyleIcon } from './connector-style-icon';
import { InspectorColorField } from './inspector-color-field';
import { InspectorField } from './inspector-field';
import { InspectorNumberField } from './inspector-number-field';
import { InspectorSection } from './inspector-section';
import { InspectorSelect } from './inspector-select';

export function StyleInspector(props: {
  canvasColors: readonly string[];
  /** List each colour's swatches under its field (see InspectorColorField). */
  swatchRows?: boolean;
  fill: boolean;
  stroke: boolean;
  strokePattern: boolean;
  corners: boolean;
  text: boolean;
  value: <K extends keyof Appearance>(key: K) => Appearance[K] | undefined;
  onChange: (patch: Partial<Appearance>) => void;
  onScrub: (
    key: 'opacity' | 'strokeWidth' | 'cornerRadius'
  ) => InspectorNumberScrub;
}) {
  return (
    <>
      <InspectorSection title={t('workspaceEditors.canvasAppearance')}>
        <div class="grid grid-cols-2 gap-2">
          <InspectorField label={t('workspaceEditors.canvasOpacity')}>
            <InspectorNumberField
              label={t('workspaceEditors.canvasOpacityPercent')}
              icon={<Drop class="size-3" />}
              value={
                props.value('opacity') === undefined
                  ? undefined
                  : Math.round(props.value('opacity')! * 100)
              }
              max={100}
              unit="%"
              onChange={(value) => props.onChange({ opacity: value / 100 })}
              onScrub={() => props.onScrub('opacity')}
            />
          </InspectorField>
          <Show when={props.corners}>
            <InspectorField label={t('workspaceEditors.canvasCornerRadius')}>
              <InspectorNumberField
                label={t('workspaceEditors.canvasCornerRadius')}
                icon={<Corners class="size-3" />}
                value={props.value('cornerRadius')}
                max={500}
                onChange={(cornerRadius) => props.onChange({ cornerRadius })}
                onScrub={() => props.onScrub('cornerRadius')}
              />
            </InspectorField>
          </Show>
        </div>
      </InspectorSection>
      <Show when={props.fill || props.text}>
        <InspectorSection title={t('workspaceEditors.canvasFill')}>
          <InspectorColorField
            label={t(
              props.text
                ? 'workspaceEditors.canvasText'
                : 'workspaceEditors.canvasFill'
            )}
            canvasColors={props.canvasColors}
            swatchRow={props.swatchRows}
            value={props.value(props.text ? 'stroke' : 'fill')}
            onChange={(color) =>
              props.onChange(props.text ? { stroke: color } : { fill: color })
            }
          />
        </InspectorSection>
      </Show>
      <Show when={props.stroke}>
        <InspectorSection title={t('workspaceEditors.canvasStroke')}>
          <InspectorColorField
            label={t('workspaceEditors.canvasStroke')}
            canvasColors={props.canvasColors}
            swatchRow={props.swatchRows}
            value={props.value('stroke')}
            onChange={(stroke) => props.onChange({ stroke })}
          />
          <div class="grid grid-cols-2 gap-2">
            <InspectorField label={t('workspaceEditors.canvasWeight')}>
              <InspectorNumberField
                label={t('workspaceEditors.canvasStrokeWidth')}
                icon={<Line class="size-3" />}
                value={props.value('strokeWidth')}
                max={40}
                step={0.5}
                onChange={(strokeWidth) => props.onChange({ strokeWidth })}
                onScrub={() => props.onScrub('strokeWidth')}
              />
            </InspectorField>
            <Show when={props.strokePattern}>
              <InspectorField label={t('workspaceEditors.canvasStyle')}>
                <InspectorSelect
                  label={t('workspaceEditors.canvasStrokeStyle')}
                  value={props.value('strokeStyle')}
                  renderIcon={(style) => <StrokeStyleIcon style={style} />}
                  options={[
                    {
                      value: 'solid',
                      label: t('workspaceEditors.canvasSolid'),
                    },
                    {
                      value: 'dashed',
                      label: t('workspaceEditors.canvasDashed'),
                    },
                    {
                      value: 'dotted',
                      label: t('workspaceEditors.canvasDotted'),
                    },
                  ]}
                  onChange={(strokeStyle) => props.onChange({ strokeStyle })}
                />
              </InspectorField>
            </Show>
          </div>
        </InspectorSection>
      </Show>
    </>
  );
}
