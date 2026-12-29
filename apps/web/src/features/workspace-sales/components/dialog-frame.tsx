import { t } from '@app/lib/i18n';
import { isMobile } from '@core/mobile/isMobile';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Dialog, Panel } from '@ui';
import { createUniqueId, type JSX, type ParentProps, Show } from 'solid-js';

/** A small form in a dialog: a title, fields, and one button that saves. */
export function DialogFrame(
  props: ParentProps<{
    title: string;
    detail?: JSX.Element;
    submitLabel: string;
    canSubmit: boolean;
    isPending: boolean;
    onSubmit: () => void;
    onClose: () => void;
  }>
) {
  const formId = createUniqueId();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !props.isPending && props.onClose()}
      position="center"
      class={isMobile() ? undefined : 'w-120 max-w-[calc(100vw-2rem)]'}
    >
      <Panel
        depth={2}
        class={isMobile() ? 'text-ink' : 'max-h-[85dvh] rounded-xl text-ink'}
      >
        <Panel.Header class="gap-1 px-2 mobile:px-5">
          <Dialog.CloseButton as={Button} variant="ghost" size="icon-sm">
            <XIcon class="pointer-events-none size-3.5 shrink-0 touch:size-6" />
          </Dialog.CloseButton>
          <Dialog.Title as="span" class="m-0 p-0 text-sm font-medium">
            {props.title}
          </Dialog.Title>
        </Panel.Header>
        <Panel.Body scroll={!isMobile()} class="p-5">
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              if (props.canSubmit && !props.isPending) props.onSubmit();
            }}
          >
            <fieldset disabled={props.isPending} class="grid gap-4">
              <Show when={props.detail}>
                <p class="text-sm text-ink/60">{props.detail}</p>
              </Show>
              {props.children}
            </fieldset>
          </form>
        </Panel.Body>
        <Dialog.Footer class="justify-end gap-2 px-5 py-3">
          <Button
            variant="ghost"
            disabled={props.isPending}
            onClick={props.onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={props.isPending}
            disabled={!props.canSubmit}
          >
            {props.submitLabel}
          </Button>
        </Dialog.Footer>
      </Panel>
    </Dialog>
  );
}
