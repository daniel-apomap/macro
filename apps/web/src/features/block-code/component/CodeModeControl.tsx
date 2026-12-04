import { t } from '@app/lib/i18n';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import { Tabs } from '@ui';
import type { CodeBlockMode } from './CodeContent';

export function CodeModeControl(props: {
  mode: CodeBlockMode;
  onModeChange: (mode: CodeBlockMode) => void;
}) {
  return (
    <Tabs
      aria-label={t('editorControls.htmlViews')}
      size={isTouchDevice() ? 'md' : 'sm'}
      touch="inset"
      class="shrink-0"
      options={[
        { value: 'render', label: t('editorControls.render') },
        { value: 'code', label: t('viewMenus.code') },
      ]}
      value={props.mode}
      onChange={props.onModeChange}
    />
  );
}
