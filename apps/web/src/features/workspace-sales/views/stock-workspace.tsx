import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import DeviceIcon from '@icon/system/regular/device-mobile-speaker.svg';
import SearchIcon from '@icon/system/regular/magnifying-glass.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import StackIcon from '@icon/system/regular/stack.svg';
import PackageIcon from '@phosphor/package.svg';
import TruckIcon from '@phosphor/truck.svg';
import { queryReadyGate } from '@queries/gate';
import { Button, InputGroup } from '@ui';
import { createSignal, Match, Show, Switch } from 'solid-js';
import { DeviceDialog } from '../components/device-dialog';
import type { StockTab } from '../core/areas';
import { type Device, missingUnits } from '../core/stock';
import { useSalesPermissions } from '../queries/access';
import { useStockQuery } from '../queries/stock';
import { OrderView } from './order-view';
import {
  type FrameTab,
  SalesContent,
  SalesFrame,
  SalesTopBar,
} from './sales-frame';
import { NoSalesAccess } from './sales-workspace';
import { StockDevices } from './stock-devices';
import { NewOrder, StockOrders } from './stock-orders';
import { StockProducts } from './stock-products';
import { StockSupply } from './stock-supply';

/** Orders to pack, what is on the shelf, and every device out there. */
export function StockWorkspace(props: {
  tab: StockTab;
  orderId?: string;
  onTab: (tab: StockTab) => void;
}) {
  const permissions = useSalesPermissions();
  return (
    <Show when={permissions()}>
      {(may) => (
        <Show when={may().stock} fallback={<NoSalesAccess />}>
          <Stock {...props} />
        </Show>
      )}
    </Show>
  );
}

function Stock(props: {
  tab: StockTab;
  orderId?: string;
  onTab: (tab: StockTab) => void;
}) {
  const query = useStockQuery();
  const stock = () => (queryReadyGate(query) ? query.data : undefined);
  const [search, setSearch] = createSignal('');
  const [device, setDevice] = createSignal<Device>();
  const [isAdding, setIsAdding] = createSignal(false);
  const matches = (text: string) =>
    text.toLocaleLowerCase().includes(search().trim().toLocaleLowerCase());
  const tabs = (): FrameTab<StockTab>[] => [
    {
      value: 'orders',
      label: t('stock.orders'),
      icon: PackageIcon,
      count: stock()?.orders.filter(
        (order) => order.status === 'new' || order.status === 'packing'
      ).length,
    },
    { value: 'products', label: t('stock.shelf'), icon: StackIcon },
    { value: 'devices', label: t('stock.devices'), icon: DeviceIcon },
    {
      value: 'supply',
      label: t('stock.supply'),
      icon: TruckIcon,
      count: stock()?.products.filter((product) => missingUnits(product) > 0)
        .length,
    },
  ];
  const title = () =>
    tabs().find((tab) => tab.value === props.tab)?.label ?? '';
  /** A scanner types the number and presses Enter. */
  const openScanned = () => {
    const serial = search().trim().replace(/\s+/g, '').toUpperCase();
    const found = stock()?.devices.find((entry) => entry.serial === serial);
    if (found) {
      setDevice(found);
      setSearch('');
    }
  };
  return (
    <SalesFrame
      id="stock"
      title={t('stock.title')}
      tabs={tabs()}
      tab={props.tab}
      onTab={(tab) => {
        setSearch('');
        setIsAdding(false);
        props.onTab(tab);
      }}
    >
      <Switch>
        <Match when={props.orderId} keyed>
          {(id) => <OrderView orderId={id} />}
        </Match>
        <Match when={true}>
          <SalesTopBar
            title={title()}
            actions={
              <>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    openScanned();
                  }}
                >
                  <InputGroup class="w-56 mobile:w-36">
                    <InputGroup.Addon>
                      <SearchIcon class="size-4" />
                    </InputGroup.Addon>
                    <InputGroup.Input
                      type="search"
                      aria-label={t('stock.search')}
                      placeholder={t('stock.search')}
                      value={search()}
                      onInput={(event) => setSearch(event.currentTarget.value)}
                    />
                  </InputGroup>
                </form>
                <Show when={props.tab === 'orders' || props.tab === 'products'}>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setIsAdding(true)}
                  >
                    <PlusIcon class="size-4" />
                    <span class="mobile:sr-only">
                      {props.tab === 'orders'
                        ? t('stock.newOrder')
                        : t('stock.newProduct')}
                    </span>
                  </Button>
                </Show>
              </>
            }
          />
          <SalesContent class="@container/stock">
            <div class="mx-auto grid max-w-4xl gap-6 px-3 py-4">
              <Switch
                fallback={
                  <p class="px-3 text-sm text-ink/60" role="status">
                    {t('sales.loading')}
                  </p>
                }
              >
                <Match when={stock()}>
                  {(loaded) => (
                    <Switch>
                      <Match when={props.tab === 'orders'}>
                        <StockOrders stock={loaded()} matches={matches} />
                        <Show when={isAdding()}>
                          <NewOrder
                            products={loaded().products}
                            onClose={() => setIsAdding(false)}
                          />
                        </Show>
                      </Match>
                      <Match when={props.tab === 'products'}>
                        <StockProducts
                          stock={loaded()}
                          matches={matches}
                          isAdding={isAdding()}
                          onAdded={() => setIsAdding(false)}
                        />
                      </Match>
                      <Match when={props.tab === 'devices'}>
                        <StockDevices
                          devices={loaded().devices}
                          matches={matches}
                          onOpen={setDevice}
                        />
                      </Match>
                      <Match when={props.tab === 'supply'}>
                        <StockSupply stock={loaded()} />
                      </Match>
                    </Switch>
                  )}
                </Match>
                <Match when={query.isError}>
                  <div class="grid justify-items-start gap-3 px-3">
                    <p>{t('stock.loadFailed')}</p>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        fireAndForget(query.refetch(), 'sales-stock')
                      }
                    >
                      {t('common.retry')}
                    </Button>
                  </div>
                </Match>
              </Switch>
            </div>
          </SalesContent>
        </Match>
      </Switch>
      <Show when={device()} keyed>
        {(open) => (
          <DeviceDialog
            device={open}
            canMove
            onClose={() => setDevice(undefined)}
          />
        )}
      </Show>
    </SalesFrame>
  );
}
