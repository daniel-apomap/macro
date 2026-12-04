import { t } from '@app/lib/i18n';
import {
  ARTIFACT_HTML_MAX_LENGTH,
  type ArtifactContent,
  type ArtifactItem,
} from '@macro-inc/graphics';
import { Button, Input } from '@ui';
import { InspectorField } from './inspector-field';
import { InspectorSection } from './inspector-section';

export function ArtifactInspector(props: {
  item: ArtifactItem;
  onChange: (content: ArtifactContent) => void;
  position: number;
  count: number;
  onMove: (delta: number) => void;
  onPresent: () => void;
}) {
  return (
    <InspectorSection title={t('workspaceEditors.canvasArtifact')}>
      <InspectorField label={t('workspaceEditors.canvasTitle')}>
        <Input
          size="sm"
          aria-label={t('workspaceEditors.canvasArtifactTitle')}
          value={props.item.geometry.title}
          onChange={(event) =>
            props.onChange({ title: event.currentTarget.value })
          }
        />
      </InspectorField>
      <InspectorField label="HTML">
        <textarea
          class="h-48 w-full resize-y rounded border border-edge-muted bg-panel px-2 py-1 font-mono text-xs text-ink outline-none focus:border-edge-focus"
          aria-label={t('workspaceEditors.canvasArtifactHtml')}
          spellcheck={false}
          maxLength={ARTIFACT_HTML_MAX_LENGTH}
          value={props.item.geometry.html}
          onChange={(event) =>
            props.onChange({ html: event.currentTarget.value })
          }
        />
      </InspectorField>
      <Button variant="ghost" size="sm" onClick={props.onPresent}>
        {t('workspaceEditors.canvasPresent')}
      </Button>
      <InspectorField
        label={t('workspaceEditors.canvasPresentationPosition', {
          position: props.position,
          total: props.count,
        })}
      >
        <div class="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={props.position <= 1}
            onClick={() => props.onMove(-1)}
          >
            {t('workspaceEditors.canvasPresentEarlier')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={props.position >= props.count}
            onClick={() => props.onMove(1)}
          >
            {t('workspaceEditors.canvasPresentLater')}
          </Button>
        </div>
      </InspectorField>
    </InspectorSection>
  );
}
