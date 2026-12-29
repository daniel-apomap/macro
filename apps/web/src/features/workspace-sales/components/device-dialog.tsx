import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { isMobile } from '@core/mobile/isMobile';
import { getDisplayName, tryMacroId } from '@core/user';
import XIcon from '@icon/system/regular/x.svg';
import { queryReadyGate } from '@queries/gate';
import { Button, Dialog, Input, Panel } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { useSalesHost } from '../context/sales-host';
import { formatDay } from '../core/format';
import { refusalText } from '../core/refusals';
import {
  type Device,
  type DeviceStatus,
  nextDeviceStatuses,
} from '../core/stock';
import { deviceStatusTexts } from '../core/stock-text';
import { useDeviceQuery, useMoveDevice } from '../queries/stock';
import { StatusText } from './status-text';

function actorName(actor: string): string {
  const id = tryMacroId(actor);
  return id ? getDisplayName(id) : actor;
}

/** One device: where it is, where it can go, and where it has been. */
export function DeviceDialog(props: {
  device: Device;
  canMove: boolean;
  onClose: () => void;
}) {
  const host = useSalesHost();
  const query = useDeviceQuery(() => props.device.id);
  const move = useMoveDevice(() => props.device.id);
  const [note, setNote] = createSignal('');
  const details = () => (queryReadyGate(query) ? query.data : undefined);
  const device = () => details() ?? props.device;
  const status = () => deviceStatusTexts[device().status];
  const moveTo = (next: DeviceStatus) =>
    move.mutate(
      { status: next, note: note().trim() },
      {
        onSuccess: () => {
          setNote('');
          toast.success(
            `${device().serial}: ${t(deviceStatusTexts[next].text)}`
          );
        },
        onError: (error) => toast.failure(refusalText(error)),
      }
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && props.onClose()}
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
            {device().serial}
          </Dialog.Title>
        </Panel.Header>
        <Panel.Body scroll={!isMobile()} class="p-5">
          <div class="grid gap-5">
            <div class="flex items-center justify-between gap-4">
              <span>{device().productName}</span>
              <StatusText tone={status().tone}>{t(status().text)}</StatusText>
            </div>
            <Show when={device().companyId}>
              {(companyId) => (
                <Button
                  variant="secondary"
                  class="justify-self-start"
                  onClick={() => {
                    props.onClose();
                    host.openCompany(companyId());
                  }}
                >
                  {device().companyName}
                </Button>
              )}
            </Show>
            <Show when={props.canMove}>
              <div class="grid gap-3">
                <Input
                  aria-label={t('stock.moveNote')}
                  placeholder={t('stock.moveNote')}
                  maxlength={200}
                  value={note()}
                  onInput={(event) => setNote(event.currentTarget.value)}
                />
                <div class="flex flex-wrap gap-2">
                  <For each={nextDeviceStatuses[device().status]}>
                    {(next) => (
                      <Button
                        variant="secondary"
                        disabled={move.isPending}
                        onClick={() => moveTo(next)}
                      >
                        {t(deviceStatusTexts[next].action)}
                      </Button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <section class="grid gap-2">
              <h3 class="text-sm font-medium">{t('sales.history')}</h3>
              <ol class="grid gap-2.5">
                <For each={details()?.events ?? []}>
                  {(event) => (
                    <li class="text-sm">
                      <p>
                        {t(deviceStatusTexts[event.status].text)}
                        <Show when={event.companyName}>
                          {(name) => <>, {name()}</>}
                        </Show>
                        <Show when={event.orderNumber}>
                          {(number) => (
                            <span class="text-ink/60"> ({number()})</span>
                          )}
                        </Show>
                      </p>
                      <Show when={event.note}>
                        <p class="text-ink/70">{event.note}</p>
                      </Show>
                      <p class="text-xs text-ink/60">
                        {actorName(event.actor)},{' '}
                        {formatDay(event.at.slice(0, 10))}
                      </p>
                    </li>
                  )}
                </For>
              </ol>
            </section>
          </div>
        </Panel.Body>
      </Panel>
    </Dialog>
  );
}
