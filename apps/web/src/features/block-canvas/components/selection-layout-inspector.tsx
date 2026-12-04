import { t } from '@app/lib/i18n';
import ArrowClockwise from '@icon/system/regular/arrow-clockwise.svg';
import ArrowsHorizontal from '@icon/system/regular/arrows-horizontal.svg';
import ArrowsVertical from '@icon/system/regular/arrows-vertical.svg';
import Lock from '@icon/system/regular/lock-simple.svg';
import LockOpen from '@icon/system/regular/lock-simple-open.svg';
import type { Alignment } from '@macro-inc/graphics';
import { Button, ButtonGroup } from '@ui';
import { Show } from 'solid-js';
import type { LayoutField } from '../core/selection-layout';
import type { InspectorNumberScrub } from '../primitives/create-inspector-preview';
import { CanvasAlignmentControls } from './arrange-controls';
import { InspectorNumberField } from './inspector-number-field';
import { InspectorSection } from './inspector-section';

export function SelectionLayoutInspector(props: {
  count: number;
  snapUnit: number | undefined;
  lockAspectRatio: boolean;
  onLockAspectRatio: (locked: boolean) => void;
  onAlign: (alignment: Alignment) => void;
  onDistribute: (axis: 'horizontal' | 'vertical') => void;
  value: (field: LayoutField) => number | undefined;
  onChange: (field: LayoutField, value: number) => void;
  onScrub: (field: LayoutField) => InspectorNumberScrub;
  onTransform: (action: 'rotate90' | 'flipX' | 'flipY') => void;
}) {
  return (
    <fieldset disabled={props.count === 0} class="min-w-0">
      <InspectorSection title={t('workspaceEditors.canvasPosition')}>
        <CanvasAlignmentControls
          count={props.count}
          onAlign={props.onAlign}
          onDistribute={props.onDistribute}
        />
        <div class="grid grid-cols-2 gap-2">
          <InspectorNumberField
            disabled={props.count === 0}
            label={t('workspaceEditors.canvasPositionX')}
            icon={<span>X</span>}
            value={props.value('x')}
            min={-Infinity}
            step={props.snapUnit ?? 'any'}
            onChange={(value) => props.onChange('x', value)}
            onScrub={() => props.onScrub('x')}
          />
          <InspectorNumberField
            disabled={props.count === 0}
            label={t('workspaceEditors.canvasPositionY')}
            icon={<span>Y</span>}
            value={props.value('y')}
            min={-Infinity}
            step={props.snapUnit ?? 'any'}
            onChange={(value) => props.onChange('y', value)}
            onScrub={() => props.onScrub('y')}
          />
        </div>
        <p class="text-[10px] text-ink-muted">
          {t('workspaceEditors.canvasRotation')}
        </p>
        <div class="grid grid-cols-2 items-center gap-2">
          <InspectorNumberField
            disabled={props.count === 0}
            label={t('workspaceEditors.canvasRotation')}
            icon={<ArrowClockwise class="size-4" />}
            value={props.value('rotation')}
            min={-Infinity}
            step={1}
            unit="°"
            onChange={(value) => props.onChange('rotation', value)}
            onScrub={() => props.onScrub('rotation')}
          />
          <ButtonGroup
            finish="raised"
            variant="secondary"
            size="icon-sm"
            class="w-full data-[orientation=horizontal]:rounded-lg"
          >
            <ButtonGroup.Button
              aria-label={t('workspaceEditors.canvasRotate90')}
              tooltip={t('workspaceEditors.canvasRotate90')}
              fullWidth
              onClick={() => props.onTransform('rotate90')}
            >
              <ArrowClockwise class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
            </ButtonGroup.Button>
            <ButtonGroup.Button
              aria-label={t('workspaceEditors.canvasFlipHorizontal')}
              tooltip={t('workspaceEditors.canvasFlipHorizontal')}
              fullWidth
              onClick={() => props.onTransform('flipX')}
            >
              <ArrowsHorizontal class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
            </ButtonGroup.Button>
            <ButtonGroup.Button
              aria-label={t('workspaceEditors.canvasFlipVertical')}
              tooltip={t('workspaceEditors.canvasFlipVertical')}
              fullWidth
              onClick={() => props.onTransform('flipY')}
            >
              <ArrowsVertical class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
            </ButtonGroup.Button>
          </ButtonGroup>
        </div>
      </InspectorSection>
      <InspectorSection title={t('workspaceEditors.canvasLayout')}>
        <p class="text-[10px] text-ink-muted">
          {t('workspaceEditors.canvasDimensions')}
        </p>
        <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
          <InspectorNumberField
            disabled={props.count === 0}
            label={t('workspaceEditors.canvasWidth')}
            icon={<span>{t('workspaceEditors.canvasWidthShort')}</span>}
            value={props.value('width')}
            min={props.snapUnit ?? 0}
            step={props.snapUnit ?? 'any'}
            onChange={(value) => props.onChange('width', value)}
            onScrub={() => props.onScrub('width')}
          />
          <InspectorNumberField
            disabled={props.count === 0}
            label={t('workspaceEditors.canvasHeight')}
            icon={<span>{t('workspaceEditors.canvasHeightShort')}</span>}
            value={props.value('height')}
            min={props.snapUnit ?? 0}
            step={props.snapUnit ?? 'any'}
            onChange={(value) => props.onChange('height', value)}
            onScrub={() => props.onScrub('height')}
          />
          <Button
            variant="ghost"
            aria-label={t('workspaceEditors.canvasLockAspectRatio')}
            tooltip={t('workspaceEditors.canvasLockAspectRatio')}
            size="icon-sm"
            aria-pressed={props.lockAspectRatio}
            class="aria-pressed:bg-active aria-pressed:text-ink"
            onClick={() => props.onLockAspectRatio(!props.lockAspectRatio)}
          >
            <Show
              when={props.lockAspectRatio}
              fallback={
                <LockOpen class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
              }
            >
              <Lock class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
            </Show>
          </Button>
        </div>
        <Show when={props.count > 1}>
          <p class="text-[10px] text-ink-muted">
            {t('workspaceEditors.canvasSpacing')}
          </p>
          <div class="grid grid-cols-2 gap-2">
            <InspectorNumberField
              disabled={props.count === 0}
              label={t('workspaceEditors.canvasHorizontalSpacing')}
              icon={<ArrowsHorizontal class="size-4" />}
              value={props.value('gapX')}
              min={-Infinity}
              step={props.snapUnit ?? 'any'}
              onChange={(value) => props.onChange('gapX', value)}
              onScrub={() => props.onScrub('gapX')}
            />
            <InspectorNumberField
              disabled={props.count === 0}
              label={t('workspaceEditors.canvasVerticalSpacing')}
              icon={<ArrowsVertical class="size-4" />}
              value={props.value('gapY')}
              min={-Infinity}
              step={props.snapUnit ?? 'any'}
              onChange={(value) => props.onChange('gapY', value)}
              onScrub={() => props.onScrub('gapY')}
            />
          </div>
        </Show>
      </InspectorSection>
    </fieldset>
  );
}
