import { formatLocale, t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { Button } from '@ui';
import { Show } from 'solid-js';
import { AccessLevelSelect } from '../components/AccessLevelSelect';
import type { SharingSource } from '../context/contracts';
import type { AccessLevel } from '../core/types';
import { createRequestComposer } from '../primitives/request-composer';

export function RequestAccessView(props: {
  source: SharingSource;
  allowedLevels: readonly AccessLevel[];
}) {
  const composer = createRequestComposer(
    props.source,
    () => props.allowedLevels
  );
  const send = async () => {
    try {
      await composer.send();
    } catch {
      /* Source exposes the failed write inline. */
    }
  };
  const cancel = async () => {
    try {
      await composer.cancel();
    } catch {
      /* Source exposes the failed write inline. */
    }
  };
  return (
    <Show when={composer.visible()}>
      <div
        class="flex flex-wrap items-center justify-between gap-2"
        data-access-request-row
      >
        <div class="flex flex-col gap-1">
          <span class="font-medium">
            {composer.pending()
              ? t('workspaceDrive.shareAccessRequested')
              : t('runtimeSharing.requestAccess')}
          </span>
          <Show
            when={composer.coolingDown() ? composer.retryAfter() : undefined}
          >
            {(retryAfter) => (
              <span class="text-xs text-ink-muted">
                {t(
                  props.source.state()?.mine?.status === 'denied'
                    ? 'workspaceDrive.shareDeniedRetryAfter'
                    : 'workspaceDrive.shareCanRequestAfter',
                  {
                    date: new Date(retryAfter()).toLocaleString(formatLocale()),
                  }
                )}
              </span>
            )}
          </Show>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs text-ink-muted">
              {t('workspaceDrive.shareAccessLevel')}
            </span>
            <AccessLevelSelect
              label={t('workspaceDrive.shareRequestedAccessLevel')}
              value={composer.level()}
              levels={composer.levels()}
              onChange={composer.setSelected}
              disabled={
                props.source.busy() ||
                composer.coolingDown() ||
                composer.levels().length === 0
              }
            />
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={
              props.source.busy() ||
              composer.coolingDown() ||
              composer.unchanged() ||
              composer.levels().length === 0
            }
            onClick={() => fireAndForget(send(), 'access-requests')}
          >
            {composer.pending()
              ? composer.unchanged()
                ? t('workspaceDrive.shareRequestSent')
                : t('workspaceDrive.shareChangeRequest')
              : t('runtimeSharing.requestAccess')}
          </Button>
          <Show when={composer.pending()}>
            <Button
              variant="ghost"
              size="sm"
              disabled={props.source.busy()}
              onClick={() => fireAndForget(cancel(), 'access-requests')}
            >
              {t('runtimeSharing.cancelRequest')}
            </Button>
          </Show>
        </div>
      </div>
    </Show>
  );
}
