import { formatLocale, type TranslationKey, t } from '@app/lib/i18n';
import type {
  SalesAccessChange,
  SalesPermission,
  SalesPerson,
} from '@app/lib/service-clients/service-sales/sales';
import { toast } from '@core/component/Toast/Toast';
import { UserIcon } from '@core/component/UserIcon';
import { getDisplayName, tryMacroId } from '@core/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { thrownResultErrorHasCode } from '@core/util/result';
import { queryReadyGate } from '@queries/gate';
import { Key } from '@solid-primitives/keyed';
import { Button, cn, ToggleSwitch } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '../../settings/primitives';
import {
  useChangeSalesPermission,
  usePendingSalesPermissions,
  useSalesPeopleQuery,
} from '../queries/access';

const PERMISSIONS = [
  'quotes',
  'stock',
  'forecast',
  'discounts',
  'manage',
] as const satisfies readonly SalesPermission[];

const permissionLabels = {
  quotes: 'workspaceSales.quotes',
  stock: 'workspaceSales.stock',
  forecast: 'workspaceSales.forecast',
  discounts: 'workspaceSales.discounts',
  manage: 'workspaceSales.manage',
} as const satisfies Record<SalesPermission, TranslationKey>;

function personName(userId: string): string {
  if (userId === 'operator') return t('workspaceSales.operator');
  const id = tryMacroId(userId);
  return id ? getDisplayName(id) : userId;
}

function changeError(error: unknown): string {
  if (thrownResultErrorHasCode(error, 'last_manager'))
    return t('workspaceSales.lastManager');
  if (thrownResultErrorHasCode(error, 'needs_crm'))
    return t('workspaceSales.needsCrm');
  if (thrownResultErrorHasCode(error, 'no_permission'))
    return t('workspaceSales.noPermission');
  if (thrownResultErrorHasCode(error, 'unknown_person'))
    return t('workspaceSales.unknownPerson');
  return t('workspaceSales.accessChangeFailed');
}

/** One column a permission; below 720px each switch carries its own label. */
const permissionGrid =
  'grid grid-cols-2 gap-x-4 gap-y-2 @[720px]:grid-cols-[repeat(5,5.75rem)] @[720px]:gap-0';

/**
 * Settings → Sales access: who may use quotes, stock and the forecast. Shown
 * to people who manage access. A team admin has no switch turned on by role,
 * and the sales service checks every request against the same switches.
 */
export function SalesAccess() {
  const query = useSalesPeopleQuery();
  const pending = usePendingSalesPermissions();
  const save = useChangeSalesPermission((error) =>
    toast.failure(changeError(error))
  );
  const stored = () => (queryReadyGate(query) ? query.data : undefined);
  /** Everyone, with changes shown at once instead of after the answer. */
  const people = createMemo(() =>
    pending().reduce(
      (current, { userId, permission, granted }) =>
        current.map((person) =>
          person.userId === userId
            ? {
                ...person,
                permissions: { ...person.permissions, [permission]: granted },
              }
            : person
        ),
      stored()?.people ?? []
    )
  );

  const isLastManager = (person: SalesPerson) =>
    person.permissions.manage &&
    people().filter((other) => other.permissions.manage).length === 1;

  const isBlocked = (person: SalesPerson, permission: SalesPermission) => {
    if (permission === 'manage') return isLastManager(person);
    // A switch that is still on can always be turned off.
    return (
      permission === 'quotes' &&
      !person.hasCrmAccess &&
      !person.permissions.quotes
    );
  };

  /** Why a switch cannot be turned, or has no effect. */
  const notes = (person: SalesPerson) => {
    const { quotes, discounts } = person.permissions;
    return [
      isLastManager(person) && t('workspaceSales.lastManager'),
      !person.hasCrmAccess && t('workspaceSales.withoutCrm'),
      person.hasCrmAccess &&
        discounts &&
        !quotes &&
        t('workspaceSales.discountsNeedQuotes'),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  return (
    <SettingsPage
      title={t('settingsNav.tabSalesAccess')}
      description={t('workspaceSales.accessDescription')}
    >
      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label={t('workspaceSales.accessLoading')} muted />
        </SettingsCard>
      </Show>

      <Show when={query.isError && !stored()}>
        <SettingsCard>
          <SettingsRow
            label={t('workspaceSales.accessLoadFailed')}
            description={t('workspaceSales.loadFailedDescription')}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fireAndForget(query.refetch(), 'sales-access')}
            >
              {t('common.retry')}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Show>

      <Show when={stored()}>
        {(access) => (
          <>
            <SettingsSection
              target="sales-access"
              title={t('workspaceSales.accessTitle')}
            >
              <SettingsCard>
                <div
                  aria-hidden="true"
                  class="hidden items-end justify-between gap-4 px-4 pb-2 text-xs text-ink-muted @[720px]:flex"
                >
                  {t('workspaceSales.person')}
                  <div class={cn(permissionGrid, 'items-end')}>
                    <For each={PERMISSIONS}>
                      {(permission) => (
                        <span class="text-center">
                          {t(permissionLabels[permission])}
                        </span>
                      )}
                    </For>
                  </div>
                </div>
                <Key each={people()} by="userId">
                  {(person) => (
                    <div class="flex min-h-14 flex-col justify-center gap-3 px-4 py-3 @[720px]:flex-row @[720px]:items-center @[720px]:justify-between @[720px]:gap-4">
                      <div class="flex min-w-0 items-center gap-3">
                        <UserIcon
                          id={person().userId}
                          size="md"
                          suppressClick
                          showTooltip={false}
                        />
                        <div class="min-w-0">
                          <p class="truncate text-base">
                            {personName(person().userId)}
                          </p>
                          <Show when={notes(person())}>
                            {(text) => (
                              <p class="text-xs text-ink/60">{text()}</p>
                            )}
                          </Show>
                        </div>
                      </div>
                      <div class={permissionGrid}>
                        <For each={PERMISSIONS}>
                          {(permission) => (
                            <div class="flex items-center justify-between gap-2 @[720px]:justify-center">
                              <span
                                aria-hidden="true"
                                class="text-sm text-ink-muted @[720px]:hidden"
                              >
                                {t(permissionLabels[permission])}
                              </span>
                              <ToggleSwitch
                                size="md"
                                labelClass="sr-only"
                                label={t('workspaceSales.permissionFor', {
                                  permission: t(permissionLabels[permission]),
                                  person: personName(person().userId),
                                })}
                                checked={person().permissions[permission]}
                                disabled={isBlocked(person(), permission)}
                                onChange={(granted) =>
                                  save.mutate({
                                    userId: person().userId,
                                    permission,
                                    granted,
                                  })
                                }
                              />
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Key>
              </SettingsCard>
            </SettingsSection>

            <LatestChanges changes={access().changes} />
          </>
        )}
      </Show>
    </SettingsPage>
  );
}

const shownChanges = 5;

function LatestChanges(props: { changes: SalesAccessChange[] }) {
  const [isExpanded, setIsExpanded] = createSignal(false);
  const shown = () =>
    isExpanded() ? props.changes : props.changes.slice(0, shownChanges);
  return (
    <Show when={props.changes.length > 0}>
      <SettingsSection
        target="sales-access-changes"
        title={t('workspaceSales.changesTitle')}
      >
        <SettingsCard>
          <For each={shown()}>{(entry) => <ChangeRow change={entry} />}</For>
          <Show when={!isExpanded() && props.changes.length > shownChanges}>
            <div class="px-2 py-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsExpanded(true)}
              >
                {t('workspaceSales.changesShowAll')}
              </Button>
            </div>
          </Show>
        </SettingsCard>
      </SettingsSection>
    </Show>
  );
}

function ChangeRow(props: { change: SalesAccessChange }) {
  const names = () => ({
    permission: t(permissionLabels[props.change.permission]),
    person: personName(props.change.userId),
  });
  const time = () =>
    new Intl.DateTimeFormat(formatLocale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(props.change.changedAt));
  return (
    <div class="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-2.5 text-sm">
      <span>
        {props.change.granted
          ? t('workspaceSales.changeGranted', names())
          : t('workspaceSales.changeRevoked', names())}
      </span>
      <span class="text-xs text-ink/60">
        {t('workspaceSales.changeBy', {
          person: personName(props.change.changedBy),
          time: time(),
        })}
      </span>
    </div>
  );
}
