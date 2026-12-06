import { t } from '@app/lib/i18n';
import TrashIcon from '@icon/system/regular/trash.svg';
import { Button, Dialog, Surface } from '@ui';

export function BotDeleteDialog(props: {
  open: boolean;
  botName?: string;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !open && !props.pending && props.onClose()}
      position="center"
      class="w-[90%] max-w-120"
    >
      <Surface depth={2} class="rounded-xl text-ink">
        <div class="border-b border-edge-muted px-5 py-3">
          <Dialog.Title class="text-sm font-semibold">
            {props.botName
              ? t('settingsBots.deleteNamed', { name: props.botName })
              : t('settingsBots.deleteTitle')}
          </Dialog.Title>
        </div>
        <div class="flex flex-col gap-4 p-5">
          <Dialog.Description class="text-sm leading-5 text-ink-muted">
            {t('settingsBots.deleteDescription')}
          </Dialog.Description>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={props.pending}
              onClick={props.onClose}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={props.pending}
              onClick={props.onConfirm}
            >
              <TrashIcon class="size-3 touch:size-6 shrink-0 pointer-events-none" />
              {props.pending
                ? t('settingsBots.deleting')
                : t('settingsBots.deleteBot')}
            </Button>
          </div>
        </div>
      </Surface>
    </Dialog>
  );
}
