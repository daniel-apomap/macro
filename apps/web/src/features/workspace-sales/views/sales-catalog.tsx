import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import { thrownResultErrorHasCode } from '@core/util/result';
import UndoIcon from '@icon/system/regular/arrow-u-up-left.svg';
import SearchIcon from '@icon/system/regular/magnifying-glass.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import XIcon from '@icon/system/regular/x.svg';
import { queryReadyGate } from '@queries/gate';
import { Key } from '@solid-primitives/keyed';
import { Button, Dropdown, InputGroup, Tabs } from '@ui';
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '../../settings/primitives';
import {
  type ListedPrice,
  PriceCell,
  PriceList,
  type PriceListRow,
} from '../components/price-list';
import {
  type Entry,
  type EntryKind,
  withEntryFields,
} from '../core/catalog-edit';
import {
  bundleDetails,
  bundlePriceCaption,
  groupDetails,
  itemDetails,
  itemPriceCaption,
  planDetails,
  promotionDetails,
  scheduledDetails,
  scheduledName,
} from '../core/describe';
import { formatCents, today } from '../core/format';
import {
  type Bundle,
  type Catalog,
  catalogOn,
  type Group,
  type Item,
  type Plan,
  type Promotion,
} from '../core/pricing';
import {
  usePendingCatalogChanges,
  useSalesCatalogQuery,
  useSaveSalesCatalog,
} from '../queries/catalog';
import type { EditorProps } from './editor';
import { ItemDialog } from './item-dialog';
import { BundleDialog, GroupDialog, PromotionDialog } from './offer-dialogs';
import { PlanDialog } from './plan-dialog';

type CatalogTab = 'plans' | 'items' | 'offers';

const tabOf = {
  plans: 'plans',
  items: 'items',
  promotions: 'offers',
  groups: 'offers',
  bundles: 'offers',
} as const satisfies Record<EntryKind, CatalogTab>;

type CatalogSection = { tab: CatalogTab; title: string; rows: PriceListRow[] };

/** The entry whose dialog is open; without an id, a new one. */
type Editing = { kind: EntryKind; id?: string };

/** How long a change can be taken back from its notice. */
const undoMs = 8000;

/**
 * Settings → Sales catalogue: everything a quote can offer. Each change saves
 * the whole catalogue as a new revision, so quotes already sent keep theirs.
 */
export function SalesCatalog() {
  const query = useSalesCatalogQuery();
  const pending = usePendingCatalogChanges();
  const [editing, setEditing] = createSignal<Editing>();
  const [tab, setTab] = createSignal<CatalogTab>('plans');
  const [search, setSearch] = createSignal('');

  let undoNotice: number | undefined;
  const save = useSaveSalesCatalog({
    onSaved: ({ message, baseRevision, before, stored }) => {
      // Only the latest change can be taken back without losing another.
      if (undoNotice !== undefined) toast.dismiss(undoNotice);
      const isUndo = baseRevision !== undefined;
      undoNotice = toast.success(message, {
        stack: true,
        duration: undoMs,
        actions: isUndo
          ? undefined
          : [
              {
                label: t('workspaceSales.undo'),
                icon: UndoIcon,
                onClick: () =>
                  save.mutate({
                    change: () => before,
                    baseRevision: stored.revision,
                    message: t('workspaceSales.catalogUndone'),
                  }),
              },
            ],
      });
    },
    onFailed: (error) =>
      toast.failure(
        thrownResultErrorHasCode(error, 'catalog_changed')
          ? t('workspaceSales.catalogChanged')
          : t('workspaceSales.catalogSaveFailed')
      ),
  });

  const stored = () => (queryReadyGate(query) ? query.data : undefined);
  const catalog = createMemo(() => {
    const saved = stored();
    if (!saved) return undefined;
    // Prices whose day has come count as current. The next save stores them so.
    const current = catalogOn(saved.catalog, today());
    // An open dialog waits for the answer; everything else shows it at once.
    const changes = editing() ? [] : pending();
    return changes.reduce((next, { change }) => change(next), current);
  });

  const setFields = <K extends EntryKind>(
    kind: K,
    id: string,
    fields: Partial<Entry<K>>,
    message: string
  ) =>
    save.mutate({
      change: (current) => withEntryFields(current, kind, id, fields),
      message,
    });

  const rowOf = (
    kind: EntryKind,
    entry: Entry,
    details: string,
    prices: ListedPrice[] = []
  ): PriceListRow => {
    const { id, name } = entry;
    return {
      id,
      name,
      details,
      isOffered: entry.active,
      prices,
      onOpen: () => setEditing({ kind, id }),
      onOffer: (active) =>
        setFields(
          kind,
          id,
          { active },
          active
            ? t('workspaceSales.catalogShown', { name })
            : t('workspaceSales.catalogHidden', { name })
        ),
    };
  };
  const priceMessage = (name: string, cents: number) =>
    t('workspaceSales.priceChanged', { name, price: formatCents(cents) });

  const planRow = (plan: Plan) =>
    rowOf('plans', plan, planDetails(plan), [
      {
        caption: plan.perSite
          ? t('workspaceSales.paidMonthlySite')
          : t('workspaceSales.paidMonthly'),
        cents: plan.monthlyPrice,
        onChange: (monthlyPrice) =>
          setFields(
            'plans',
            plan.id,
            { monthlyPrice },
            priceMessage(plan.name, monthlyPrice)
          ),
      },
      {
        caption: plan.perSite
          ? t('workspaceSales.paidYearlySite')
          : t('workspaceSales.paidYearly'),
        cents: plan.yearlyPrice,
        onChange: (yearlyPrice) =>
          setFields(
            'plans',
            plan.id,
            { yearlyPrice },
            priceMessage(plan.name, yearlyPrice)
          ),
      },
    ]);
  const itemRow = (item: Item) =>
    rowOf('items', item, itemDetails(item), [
      {
        caption: itemPriceCaption(item),
        cents: item.price,
        onChange: (price) =>
          setFields(
            'items',
            item.id,
            { price },
            priceMessage(item.name, price)
          ),
      },
    ]);
  const bundleRow = (bundle: Bundle, current: Catalog) =>
    rowOf('bundles', bundle, bundleDetails(bundle, current), [
      {
        caption: bundlePriceCaption(bundle, current),
        cents: bundle.price,
        onChange: (price) =>
          setFields(
            'bundles',
            bundle.id,
            { price },
            priceMessage(bundle.name, price)
          ),
      },
    ]);

  const sectionsOf = (current: Catalog): CatalogSection[] => {
    const itemsOf = (title: string, kind: Item['kind']): CatalogSection => ({
      tab: 'items',
      title,
      rows: current.items.filter((item) => item.kind === kind).map(itemRow),
    });
    return [
      {
        tab: 'plans',
        title: t('workspaceSales.plans'),
        rows: current.plans.map(planRow),
      },
      itemsOf(t('workspaceSales.devices'), 'device'),
      itemsOf(t('workspaceSales.modules'), 'module'),
      itemsOf(t('workspaceSales.services'), 'service'),
      itemsOf(t('workspaceSales.supplies'), 'supply'),
      itemsOf(t('workspaceSales.accessories'), 'accessory'),
      {
        tab: 'offers',
        title: t('workspaceSales.promotions'),
        rows: current.promotions.map((promotion) =>
          rowOf('promotions', promotion, promotionDetails(promotion, current))
        ),
      },
      {
        tab: 'offers',
        title: t('workspaceSales.groups'),
        rows: current.groups.map((group) =>
          rowOf('groups', group, groupDetails(group, current))
        ),
      },
      {
        tab: 'offers',
        title: t('workspaceSales.bundles'),
        rows: current.bundles.map((bundle) => bundleRow(bundle, current)),
      },
    ];
  };

  /** What the search finds in every tab, or all of the chosen tab. */
  const shownSections = createMemo(() => {
    const current = catalog();
    if (!current) return [];
    const searched = search().trim().toLocaleLowerCase();
    const isShown = (row: PriceListRow) =>
      `${row.name} ${row.details}`.toLocaleLowerCase().includes(searched);
    return sectionsOf(current)
      .filter((section) => searched !== '' || section.tab === tab())
      .map((section) => ({ ...section, rows: section.rows.filter(isShown) }))
      .filter((section) => section.rows.length > 0);
  });

  const isEmpty = (current: Catalog) =>
    current.plans.length + current.items.length === 0;

  return (
    <SettingsPage
      title={t('settingsNav.tabSalesCatalog')}
      description={t('workspaceSales.catalogDescription')}
      actions={
        <Show when={catalog()}>
          {(current) => (
            <NewEntryMenu
              hasItems={current().items.length > 0}
              onChoose={(kind) => {
                setSearch('');
                setTab(tabOf[kind]);
                setEditing({ kind });
              }}
            />
          )}
        </Show>
      }
    >
      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label={t('workspaceSales.catalogLoading')} muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !stored()}>
        <SettingsCard>
          <SettingsRow
            label={t('workspaceSales.catalogLoadFailed')}
            description={t('workspaceSales.loadFailedDescription')}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fireAndForget(query.refetch(), 'sales-catalog')}
            >
              {t('common.retry')}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Show>

      <Show when={catalog()}>
        {(current) => (
          <>
            <Show
              when={!isEmpty(current())}
              fallback={
                <SettingsCard>
                  <SettingsRow
                    label={t('workspaceSales.catalogEmptyTitle')}
                    description={t('workspaceSales.catalogEmpty')}
                  />
                </SettingsCard>
              }
            >
              <div class="flex flex-wrap items-center gap-3">
                <Tabs
                  aria-label={t('settingsNav.tabSalesCatalog')}
                  options={[
                    { value: 'plans', label: t('workspaceSales.plans') },
                    { value: 'items', label: t('workspaceSales.items') },
                    { value: 'offers', label: t('workspaceSales.offers') },
                  ]}
                  value={search().trim() ? undefined : tab()}
                  onChange={(next) => {
                    setSearch('');
                    setTab(next);
                  }}
                />
                <InputGroup class="ml-auto min-w-48 flex-1 @[600px]:max-w-64">
                  <InputGroup.Addon>
                    <SearchIcon class="size-4" />
                  </InputGroup.Addon>
                  <InputGroup.Input
                    type="search"
                    aria-label={t('workspaceSales.search')}
                    placeholder={t('workspaceSales.search')}
                    value={search()}
                    onInput={(event) => setSearch(event.currentTarget.value)}
                  />
                </InputGroup>
              </div>
            </Show>

            <PlannedPrices
              catalog={current()}
              onDiscard={(id, name) =>
                save.mutate({
                  change: (latest) => ({
                    ...latest,
                    scheduledPrices: latest.scheduledPrices.filter(
                      (planned) => planned.id !== id
                    ),
                  }),
                  message: t('workspaceSales.plannedDiscarded', { name }),
                })
              }
            />

            <Key each={shownSections()} by="title">
              {(section) => (
                <SettingsSection title={section().title}>
                  <PriceList rows={section().rows} />
                </SettingsSection>
              )}
            </Key>

            <Show when={search().trim() && shownSections().length === 0}>
              <SettingsCard>
                <SettingsRow
                  muted
                  label={t('workspaceSales.nothingFound', {
                    search: search().trim(),
                  })}
                />
              </SettingsCard>
            </Show>

            <Show
              when={
                tab() === 'items' && !search().trim() && !isEmpty(current())
              }
            >
              <SettingsSection title={t('workspaceSales.shipping')}>
                <SettingsCard>
                  <SettingsRow
                    label={t('workspaceSales.shippingPrice')}
                    description={t('workspaceSales.shippingPriceDescription')}
                  >
                    <PriceCell
                      name={t('workspaceSales.shippingPrice')}
                      price={{
                        caption: t('workspaceSales.perOrder'),
                        cents: current().shippingPrice,
                        onChange: (shippingPrice) =>
                          save.mutate({
                            change: (latest) => ({ ...latest, shippingPrice }),
                            message: priceMessage(
                              t('workspaceSales.shippingPrice'),
                              shippingPrice
                            ),
                          }),
                      }}
                    />
                  </SettingsRow>
                </SettingsCard>
              </SettingsSection>
            </Show>

            <Show when={editing()} keyed>
              {(open) => (
                <EntryEditor
                  editing={open}
                  catalog={current()}
                  saving={save.isPending}
                  onSave={(next, message) =>
                    save.mutate(
                      { change: () => next, message },
                      { onSuccess: () => setEditing(undefined) }
                    )
                  }
                  onClose={() => setEditing(undefined)}
                />
              )}
            </Show>
          </>
        )}
      </Show>
    </SettingsPage>
  );
}

function PlannedPrices(props: {
  catalog: Catalog;
  onDiscard: (id: string, name: string) => void;
}) {
  return (
    <Show when={props.catalog.scheduledPrices.length > 0}>
      <SettingsSection title={t('workspaceSales.scheduled')}>
        <SettingsCard>
          <For each={props.catalog.scheduledPrices}>
            {(change) => {
              const name = () => scheduledName(change, props.catalog);
              return (
                <SettingsRow
                  label={name()}
                  description={scheduledDetails(change)}
                >
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('workspaceSales.scheduledDiscard', {
                      name: name(),
                    })}
                    onClick={() => props.onDiscard(change.id, name())}
                  >
                    <XIcon class="size-3.5" />
                  </Button>
                </SettingsRow>
              );
            }}
          </For>
        </SettingsCard>
      </SettingsSection>
    </Show>
  );
}

function NewEntryMenu(props: {
  /** Promotions and bundles are made of items. */
  hasItems: boolean;
  onChoose: (kind: EntryKind) => void;
}) {
  return (
    <Dropdown>
      <Dropdown.Trigger variant="primary">
        <PlusIcon class="size-4" />
        {t('workspaceSales.newEntry')}
      </Dropdown.Trigger>
      <Dropdown.Content class="min-w-48">
        <Dropdown.Group>
          <Dropdown.Item onSelect={() => props.onChoose('plans')}>
            {t('workspaceSales.newPlan')}
          </Dropdown.Item>
          <Dropdown.Item onSelect={() => props.onChoose('items')}>
            {t('workspaceSales.newItem')}
          </Dropdown.Item>
          <Dropdown.Item
            disabled={!props.hasItems}
            onSelect={() => props.onChoose('promotions')}
          >
            {t('workspaceSales.newPromotion')}
          </Dropdown.Item>
          <Dropdown.Item onSelect={() => props.onChoose('groups')}>
            {t('workspaceSales.newGroup')}
          </Dropdown.Item>
          <Dropdown.Item
            disabled={!props.hasItems}
            onSelect={() => props.onChoose('bundles')}
          >
            {t('workspaceSales.newBundle')}
          </Dropdown.Item>
        </Dropdown.Group>
      </Dropdown.Content>
    </Dropdown>
  );
}

function EntryEditor(
  props: Omit<EditorProps<never>, 'entry'> & { editing: Editing }
) {
  const find = <T extends { id: string }>(entries: T[]): T | undefined =>
    entries.find((entry) => entry.id === props.editing.id);
  const shared = {
    get catalog() {
      return props.catalog;
    },
    get saving() {
      return props.saving;
    },
    onSave: (next: Catalog, message: string) => props.onSave(next, message),
    onClose: () => props.onClose(),
  };
  return (
    <Switch>
      <Match when={props.editing.kind === 'plans'}>
        <PlanDialog {...shared} entry={find<Plan>(props.catalog.plans)} />
      </Match>
      <Match when={props.editing.kind === 'items'}>
        <ItemDialog {...shared} entry={find<Item>(props.catalog.items)} />
      </Match>
      <Match when={props.editing.kind === 'groups'}>
        <GroupDialog {...shared} entry={find<Group>(props.catalog.groups)} />
      </Match>
      <Match when={props.editing.kind === 'promotions'}>
        <PromotionDialog
          {...shared}
          entry={find<Promotion>(props.catalog.promotions)}
        />
      </Match>
      <Match when={props.editing.kind === 'bundles'}>
        <BundleDialog {...shared} entry={find<Bundle>(props.catalog.bundles)} />
      </Match>
    </Switch>
  );
}
