import { t } from '@app/lib/i18n';
import { For, Show } from 'solid-js';
import { ListRow, ListSection } from '../components/list-section';
import { StatusText } from '../components/status-text';
import { formatDay } from '../core/format';
import type { Device } from '../core/stock';
import { deviceStatusTexts } from '../core/stock-text';

/** More rows than this are found faster by searching. */
const mostRows = 300;

export function DeviceRow(props: {
  device: Device;
  hidesCompany?: boolean;
  onOpen: () => void;
}) {
  const status = () => deviceStatusTexts[props.device.status];
  return (
    <ListRow
      class="grid-cols-[minmax(0,1fr)_auto] @[640px]/stock:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_12rem_6rem]"
      onOpen={props.onOpen}
    >
      <span class="min-w-0">
        <span class="block truncate tabular-nums">{props.device.serial}</span>
        <span class="block truncate text-sm text-ink/60">
          {props.device.productName}
        </span>
      </span>
      <span class="hidden truncate text-sm @[640px]/stock:block">
        <Show when={!props.hidesCompany}>
          {props.device.companyName || t('stock.inOurStock')}
        </Show>
      </span>
      <StatusText tone={status().tone}>{t(status().text)}</StatusText>
      <span class="hidden text-right text-sm text-ink/60 @[640px]/stock:block">
        {formatDay(props.device.since.slice(0, 10))}
      </span>
    </ListRow>
  );
}

export function StockDevices(props: {
  devices: Device[];
  matches: (text: string) => boolean;
  onOpen: (device: Device) => void;
}) {
  const found = () =>
    props.devices.filter((device) =>
      props.matches(
        `${device.serial} ${device.productName} ${device.companyName}`
      )
    );
  return (
    <ListSection title={t('stock.allDevices')} count={found().length}>
      <For
        each={found().slice(0, mostRows)}
        fallback={
          <p class="px-3 text-sm text-ink/60">{t('stock.noDevices')}</p>
        }
      >
        {(device) => (
          <DeviceRow device={device} onOpen={() => props.onOpen(device)} />
        )}
      </For>
      <Show when={found().length > mostRows}>
        <p class="px-3 py-3 text-sm text-ink/60">
          {t('stock.moreDevices', { count: found().length - mostRows })}
        </p>
      </Show>
    </ListSection>
  );
}
