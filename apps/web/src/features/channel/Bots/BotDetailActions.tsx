import { t } from '@app/lib/i18n';
import TrashIcon from '@icon/system/regular/trash.svg';
import { Button } from '@ui';
import { Show } from 'solid-js';

type BotDetailActionsProps = {
  canDelete: boolean;
  dirty: boolean;
  pending: boolean;
  saving: boolean;
  onBack: () => void;
  onDelete: () => void;
};

export function BotDetailActions(props: BotDetailActionsProps) {
  return (
    <div class="flex items-center justify-between gap-3 pt-1">
      <Show when={props.canDelete}>
        <Button
          type="button"
          variant="danger"
          size="sm"
          disabled={props.pending}
          onClick={props.onDelete}
        >
          <TrashIcon class="size-3 touch:size-6 shrink-0 pointer-events-none" />
          {t('settingsBots.deleteBot')}
        </Button>
      </Show>
      <div class="ml-auto flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={props.pending}
          onClick={props.onBack}
        >
          {t('common.back')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!props.dirty || props.pending}
        >
          {props.saving
            ? t('settingsBots.saving')
            : t('settingsBots.saveChanges')}
        </Button>
      </div>
    </div>
  );
}
