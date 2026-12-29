import { t } from '@app/lib/i18n';
import { isMobile } from '@core/mobile/isMobile';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Dialog, Panel } from '@ui';
import { createUniqueId, type JSX, Show } from 'solid-js';
import type { Example } from '../core/catalog-edit';
import { formatCents, formatNames } from '../core/format';

export type EntryDialogProps = {
  title: string;
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
  /** Left out for an entry that is not saved yet. */
  removal?: { usedBy: string[]; onDelete: () => void };
  example?: { subject: string; price: Example; comparison: 'before' | 'list' };
  children: JSX.Element;
};

/** The frame every catalogue entry is edited in. */
export function EntryDialog(props: EntryDialogProps) {
  const formId = createUniqueId();
  const isUsed = () => (props.removal?.usedBy.length ?? 0) > 0;
  const inUse = () =>
    t('workspaceSales.deleteInUse', {
      names: formatNames(props.removal?.usedBy ?? []),
    });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.saving) props.onClose();
      }}
      position="center"
      class={isMobile() ? undefined : 'w-136 max-w-[calc(100vw-2rem)]'}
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
        <Panel.Toolbar class="justify-between gap-4 px-5 py-2.5">
          <ExampleBar example={props.example} />
        </Panel.Toolbar>
        <Panel.Body scroll={!isMobile()} class="p-5">
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              if (props.canSave && !props.saving) props.onSave();
            }}
          >
            <fieldset disabled={props.saving} class="flex flex-col gap-5">
              {props.children}
              <Show when={isUsed()}>
                <p class="text-xs text-ink-muted">{inUse()}</p>
              </Show>
            </fieldset>
          </form>
        </Panel.Body>
        <Dialog.Footer class="justify-end gap-2 px-5 py-3">
          <Show when={props.removal}>
            {(removal) => (
              <Button
                variant="ghost"
                class="mr-auto text-failure"
                disabled={isUsed() || props.saving}
                tooltip={isUsed() ? inUse() : undefined}
                onClick={() => removal().onDelete()}
              >
                {t('workspaceSales.delete')}
              </Button>
            )}
          </Show>
          <Button
            variant="ghost"
            disabled={props.saving}
            onClick={props.onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={props.saving}
            disabled={!props.canSave}
            tooltip={props.canSave ? undefined : t('workspaceSales.incomplete')}
          >
            {t('workspaceSales.save')}
          </Button>
        </Dialog.Footer>
      </Panel>
    </Dialog>
  );
}

/** What a customer would pay with the edit, in view however long the form is. */
function ExampleBar(props: { example: EntryDialogProps['example'] }) {
  const comparison = () => {
    if (!props.example) return undefined;
    const { firstYear, comparedWith } = props.example.price;
    if (comparedWith === null || comparedWith === firstYear) return undefined;
    const price = formatCents(comparedWith);
    return props.example.comparison === 'before'
      ? t('workspaceSales.exampleBefore', { price })
      : t('workspaceSales.exampleOtherwise', { price });
  };
  return (
    <>
      <p class="min-w-0 text-xs text-ink-muted">
        <span class="block">{t('workspaceSales.example')}</span>
        <span class="block min-h-4 truncate">{props.example?.subject}</span>
      </p>
      <p role="status" class="shrink-0 text-right tabular-nums">
        <span class="block text-base font-medium">
          {props.example ? formatCents(props.example.price.firstYear) : '–'}
        </span>
        <span class="block min-h-4 text-xs text-ink-muted">{comparison()}</span>
      </p>
    </>
  );
}
