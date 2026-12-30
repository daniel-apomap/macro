import { t } from '@app/lib/i18n';
import { isMobile } from '@core/mobile/isMobile';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Dialog, Panel } from '@ui';
import { createSignal, createUniqueId, For } from 'solid-js';

export type SendVia = 'mail' | 'link' | 'sign';

const ways = [
  { via: 'mail', title: 'sales.viaMail', detail: 'sales.viaMailDetail' },
  { via: 'link', title: 'sales.viaLink', detail: 'sales.viaLinkDetail' },
  { via: 'sign', title: 'sales.viaSign', detail: 'sales.viaSignDetail' },
] as const;
const buttons = {
  mail: 'sales.writeMail',
  link: 'sales.copyLink',
  sign: 'sales.startSigning',
} as const;

/** How the quote reaches the customer. Sending fixes its prices. */
export function SendDialog(props: {
  number: string;
  email: string;
  sender?: string;
  amount: string;
  lastDay: string;
  isPending: boolean;
  onSend: (via: SendVia) => void;
  onClose: () => void;
}) {
  const name = createUniqueId();
  const [via, setVia] = createSignal<SendVia>(
    props.sender && props.email ? 'mail' : 'link'
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !props.isPending && props.onClose()}
      position="center"
      class={isMobile() ? undefined : 'w-120 max-w-[calc(100vw-2rem)]'}
    >
      <Panel depth={2} class={isMobile() ? 'text-ink' : 'rounded-xl text-ink'}>
        <Panel.Header class="gap-1 px-2 mobile:px-5">
          <Dialog.CloseButton as={Button} variant="ghost" size="icon-sm">
            <XIcon class="pointer-events-none size-3.5 shrink-0 touch:size-6" />
          </Dialog.CloseButton>
          <Dialog.Title as="span" class="m-0 p-0 text-sm font-medium">
            {t('sales.sendTitle', { number: props.number })}
          </Dialog.Title>
        </Panel.Header>
        <Panel.Body class="grid gap-3 p-5">
          <fieldset class="grid gap-2">
            <legend class="sr-only">{t('sales.sendHow')}</legend>
            <For each={ways}>
              {(way) => (
                <label class="flex items-start gap-3 rounded-lg border border-edge-muted p-3 text-sm has-checked:border-accent has-checked:bg-accent/6">
                  <input
                    type="radio"
                    name={name}
                    class="mt-0.5 accent-accent"
                    disabled={
                      way.via === 'mail' && (!props.sender || !props.email)
                    }
                    checked={via() === way.via}
                    onChange={() => setVia(way.via)}
                  />
                  <span>
                    <span class="block font-medium">{t(way.title)}</span>
                    <span class="block text-ink/60">
                      {way.via === 'mail' && !props.sender
                        ? t('sales.mailboxUnavailable')
                        : way.via === 'mail' && !props.email
                          ? t('sales.noEmail')
                          : t(way.detail, {
                              email: props.email,
                              sender: props.sender ?? '',
                            })}
                    </span>
                  </span>
                </label>
              )}
            </For>
          </fieldset>
          <p class="text-sm text-ink/60">
            {t('sales.sendFixes', {
              amount: props.amount,
              date: props.lastDay,
            })}
          </p>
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
            variant="primary"
            loading={props.isPending}
            disabled={via() === 'mail' && (!props.sender || !props.email)}
            onClick={() => props.onSend(via())}
          >
            {t(buttons[via()])}
          </Button>
        </Dialog.Footer>
      </Panel>
    </Dialog>
  );
}
