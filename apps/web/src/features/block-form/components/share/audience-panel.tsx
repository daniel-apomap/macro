import { t } from '@app/lib/i18n';
import Copy from '@icon/system/regular/copy.svg';
import { CopyButton, Tabs } from '@ui';
import { createUniqueId, Show } from 'solid-js';
import type { FormAudience } from '../../core/form-model';

/** Native link-sharing controls for a form's respondents. */
export function AudiencePanel(props: {
  audience: FormAudience;
  canChange: boolean;
  respondLink: string;
  pending: boolean;
  onChange: (audience: FormAudience) => void;
  onCopyFailure: () => void;
}) {
  const titleId = createUniqueId();
  return (
    <section class="flex flex-col gap-3 text-sm" aria-labelledby={titleId}>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3 id={titleId} class="font-medium text-ink">
          {t('formEditor.whoCanRespond')}
        </h3>
        <Tabs<FormAudience>
          touch="segmented"
          aria-label={t('formEditor.whoCanRespond')}
          value={props.audience}
          options={[
            {
              value: 'members',
              label: t('formEditor.invitedPeople'),
              disabled: !props.canChange || props.pending,
            },
            {
              value: 'public',
              label: t('formEditor.anyoneWithLink'),
              disabled: !props.canChange || props.pending,
            },
          ]}
          onChange={props.onChange}
        />
      </div>
      <p class="text-sm text-ink-muted">
        {props.audience === 'public'
          ? t('formEditor.publicAudienceHint')
          : t('formEditor.invitedAudienceHint')}
      </p>
      <Show when={!props.canChange}>
        <p class="text-xs text-ink-muted">
          {t('formEditor.audienceOwnerOnly')}
        </p>
      </Show>
      <CopyButton
        variant="secondary"
        class="self-start"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(props.respondLink);
            return true;
          } catch {
            props.onCopyFailure();
            return false;
          }
        }}
        icon={<Copy class="size-4" />}
      >
        {t('formEditor.copyFormLink')}
      </CopyButton>
    </section>
  );
}
