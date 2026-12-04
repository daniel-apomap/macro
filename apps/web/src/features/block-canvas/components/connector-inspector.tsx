import { t } from '@app/lib/i18n';
import type { ConnectorStyle } from '@macro-inc/graphics';
import { For } from 'solid-js';
import {
  ConnectorEndpointIcon,
  ConnectorRouteIcon,
} from './connector-style-icon';
import { InspectorField } from './inspector-field';
import { InspectorSection } from './inspector-section';
import { InspectorSelect } from './inspector-select';

export function ConnectorInspector(props: {
  value: Partial<ConnectorStyle>;
  onChange: (patch: Partial<ConnectorStyle>) => void;
}) {
  return (
    <InspectorSection title={t('workspaceEditors.canvasConnection')}>
      <InspectorField label={t('workspaceEditors.canvasRoute')}>
        <InspectorSelect
          label={t('workspaceEditors.canvasConnectorRoute')}
          value={props.value.route}
          renderIcon={(route) => <ConnectorRouteIcon route={route} />}
          options={[
            { value: 'straight', label: t('workspaceEditors.canvasStraight') },
            { value: 'stepped', label: t('workspaceEditors.canvasElbow') },
            { value: 'smooth', label: t('workspaceEditors.canvasSmooth') },
          ]}
          onChange={(route) => props.onChange({ route })}
        />
      </InspectorField>
      <div class="grid grid-cols-2 gap-2">
        <For each={['startHead', 'endHead'] as const}>
          {(key) => (
            <InspectorField
              label={t(
                key === 'startHead'
                  ? 'workspaceEditors.canvasStart'
                  : 'workspaceEditors.canvasEnd'
              )}
            >
              <InspectorSelect
                label={t(
                  key === 'startHead'
                    ? 'workspaceEditors.canvasConnectorStartStyle'
                    : 'workspaceEditors.canvasConnectorEndStyle'
                )}
                value={props.value[key]}
                renderIcon={(head) => (
                  <ConnectorEndpointIcon
                    head={head}
                    start={key === 'startHead'}
                  />
                )}
                options={[
                  { value: 'none', label: t('workspaceEditors.canvasNone') },
                  { value: 'arrow', label: t('workspaceEditors.canvasArrow') },
                  {
                    value: 'arrow-filled',
                    label: t('workspaceEditors.canvasFilledArrow'),
                  },
                  { value: 'circle', label: t('workspaceEditors.canvasDot') },
                  {
                    value: 'circle-small',
                    label: t('workspaceEditors.canvasSmallDot'),
                  },
                ]}
                onChange={(value) => props.onChange({ [key]: value })}
              />
            </InspectorField>
          )}
        </For>
      </div>
    </InspectorSection>
  );
}
