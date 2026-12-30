import { formatLocale, t } from '@app/lib/i18n';
import { CredentialField } from '@channel/Bots/CredentialField';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import KeyIcon from '@icon/system/regular/key.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import TrashIcon from '@icon/system/regular/trash.svg';
import XIcon from '@icon/system/regular/x.svg';
import {
  formatUserApiKeyExpirationDate,
  isUserApiKeyExpired,
  minCustomExpirationDate,
  resolveUserApiKeyExpiration,
  USER_API_KEY_EXPIRATION_OPTIONS,
  type UserApiKeyExpirationPreset,
} from '@queries/user-api-keys/expiration';
import {
  MAX_USER_API_KEYS,
  normalizeUserApiKeyName,
} from '@queries/user-api-keys/name';
import {
  useCreateUserApiKeyMutation,
  useDeleteUserApiKeyMutation,
  useUserApiKeysQuery,
} from '@queries/user-api-keys/user-api-keys';
import type { CreatedUserApiKey } from '@service-storage/generated/schemas/createdUserApiKey';
import type { UserApiKeyInfo } from '@service-storage/generated/schemas/userApiKeyInfo';
import { Badge, Button, Dialog, Panel, Tooltip } from '@ui';
import { Spinner } from '@ui/components/Spinner';
import { createMemo, createSignal, For, type JSX, Show } from 'solid-js';
import { SettingsSelect } from './components/settings-select';
import { SettingsRowsSkeleton } from './components/settings-skeletons';
import { SettingsCard, SettingsPage, SettingsSection } from './primitives';

const USER_API_KEY_HEADER = 'x-macro-user-api-key';

export function ApiKeys() {
  const keysQuery = useUserApiKeysQuery();
  const createKey = useCreateUserApiKeyMutation();
  const deleteKey = useDeleteUserApiKeyMutation();
  const [createOpen, setCreateOpen] = createSignal(false);
  const [pendingDelete, setPendingDelete] = createSignal<UserApiKeyInfo | null>(
    null
  );

  const keys = () => keysQuery.data ?? [];
  const atLimit = () => keys().length >= MAX_USER_API_KEYS;
  const createDisabled = () => keysQuery.isLoading || atLimit();

  const openCreate = () => {
    if (createDisabled()) return;
    setCreateOpen(true);
  };

  return (
    <SettingsPage
      title={t('settingsNav.tabApiKeys')}
      description={t('settingsCredentials.keysDescription', {
        header: USER_API_KEY_HEADER,
      })}
      actions={
        <Tooltip
          label={t('settingsCredentials.keyLimit', {
            count: MAX_USER_API_KEYS,
          })}
          disabled={!atLimit()}
        >
          <Button
            variant="primary"
            size="sm"
            disabled={createDisabled()}
            onClick={openCreate}
          >
            <PlusIcon class="size-3 touch:size-6 shrink-0 pointer-events-none" />
            {t('settingsCredentials.createKey')}
          </Button>
        </Tooltip>
      }
    >
      <SettingsSection
        title={t('settingsCredentials.yourKeys')}
        description={t('settingsCredentials.yourKeysDescription', {
          count: MAX_USER_API_KEYS,
        })}
      >
        <SettingsCard>
          <Show
            when={!keysQuery.isLoading}
            fallback={<SettingsRowsSkeleton label="Loading API keys" />}
          >
            <Show
              when={!keysQuery.isError}
              fallback={
                <div class="px-6 py-8 text-center text-sm text-ink-muted">
                  {t('settingsCredentials.keysUnavailable')}
                </div>
              }
            >
              <Show
                when={keys().length > 0}
                fallback={
                  <div class="flex min-h-52 flex-col items-center justify-center px-8 text-center">
                    <div class="flex size-11 items-center justify-center rounded-xl bg-accent-bg text-accent">
                      <KeyIcon class="size-6" />
                    </div>
                    <div class="mt-3 text-sm font-medium text-ink">
                      {t('settingsCredentials.firstKey')}
                    </div>
                    <div class="mt-1 max-w-80 text-xs text-ink-muted">
                      {t('settingsCredentials.firstKeyDescription')}
                    </div>
                    <Button
                      class="mt-4"
                      variant="primary"
                      size="sm"
                      onClick={openCreate}
                    >
                      <PlusIcon class="size-3 touch:size-6 shrink-0 pointer-events-none" />
                      {t('settingsCredentials.createKey')}
                    </Button>
                  </div>
                }
              >
                <For each={keys()}>
                  {(key) => (
                    <ApiKeyRow
                      keyInfo={key}
                      deleting={
                        deleteKey.isPending && pendingDelete()?.id === key.id
                      }
                      onDelete={() => setPendingDelete(key)}
                    />
                  )}
                </For>
              </Show>
            </Show>
          </Show>
        </SettingsCard>
      </SettingsSection>

      <CreateApiKeyDialog
        open={createOpen()}
        pending={createKey.isPending}
        onCreate={async (input) => {
          try {
            return await createKey.mutateAsync(input);
          } catch (error) {
            toast.failure(
              error instanceof Error
                ? error.message
                : t('settingsCredentials.createKeyFailed')
            );
            return undefined;
          }
        }}
        onClose={() => setCreateOpen(false)}
      />

      <ConfirmDialog
        open={pendingDelete() !== null}
        title={t('settingsCredentials.deleteApiKey')}
        confirmLabel={t('settingsCredentials.deleteKey')}
        pending={deleteKey.isPending}
        danger
        onConfirm={async () => {
          const key = pendingDelete();
          if (!key) return;
          try {
            await deleteKey.mutateAsync({ id: key.id });
            toast.success(t('settingsCredentials.keyDeleted'));
            setPendingDelete(null);
          } catch {
            toast.failure(t('settingsCredentials.deleteKeyFailed'));
          }
        }}
        onClose={() => !deleteKey.isPending && setPendingDelete(null)}
      >
        <Show when={pendingDelete()}>
          {(key) =>
            t('settingsCredentials.deleteDescription', { name: key().name })
          }
        </Show>
      </ConfirmDialog>
    </SettingsPage>
  );
}

function ApiKeyRow(props: {
  keyInfo: UserApiKeyInfo;
  deleting: boolean;
  onDelete: () => void;
}) {
  const expired = () => isUserApiKeyExpired(props.keyInfo.expiresAt);
  const created = () => {
    const date = new Date(props.keyInfo.createdAt);
    if (!Number.isFinite(date.getTime())) return props.keyInfo.createdAt;
    return new Intl.DateTimeFormat(formatLocale(), {
      dateStyle: 'medium',
    }).format(date);
  };

  return (
    <div class="flex min-h-14 items-center gap-3 px-6 py-3.5">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <div class="truncate text-sm font-medium text-ink">
            {props.keyInfo.name}
          </div>
          <Show when={expired()}>
            <Badge
              variant="outline"
              size="xs"
              class="border-failure/30 bg-failure/10 text-failure"
            >
              {t('settingsCredentials.keyExpired')}
            </Badge>
          </Show>
        </div>
        <div class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-extra-muted">
          <span title={props.keyInfo.createdAt}>
            {t('settingsCredentials.keyCreatedAt', { date: created() })}
          </span>
          <span aria-hidden="true">·</span>
          <Show
            when={props.keyInfo.expiresAt}
            fallback={<span>{t('settingsCredentials.keyNeverExpires')}</span>}
          >
            {(expiresAt) => (
              <span
                class={expired() ? 'text-failure' : undefined}
                title={expiresAt()}
              >
                {t(
                  expired()
                    ? 'settingsCredentials.keyExpiredAt'
                    : 'settingsCredentials.keyExpiresAt',
                  { date: formatUserApiKeyExpirationDate(expiresAt()) }
                )}
              </span>
            )}
          </Show>
        </div>
      </div>
      <Button
        aria-label={t('settingsCredentials.deleteNamed', {
          name: props.keyInfo.name,
        })}
        variant="ghost"
        size="icon-sm"
        tooltip={t('settingsCredentials.deleteKey')}
        disabled={props.deleting}
        onClick={props.onDelete}
      >
        <Show
          when={props.deleting}
          fallback={<TrashIcon class="size-3.5 touch:size-4" />}
        >
          <Spinner
            decorative
            class="size-3.5 touch:size-6 shrink-0 pointer-events-none"
          />
        </Show>
      </Button>
    </div>
  );
}

function CreateApiKeyDialog(props: {
  open: boolean;
  pending: boolean;
  onCreate: (input: {
    name: string;
    expiresAt: string | null;
  }) => Promise<CreatedUserApiKey | undefined>;
  onClose: () => void;
}) {
  const [name, setName] = createSignal('');
  const [expirationPreset, setExpirationPreset] =
    createSignal<UserApiKeyExpirationPreset>('none');
  const [customExpirationDate, setCustomExpirationDate] = createSignal('');
  const [created, setCreated] = createSignal<CreatedUserApiKey>();
  const [nameError, setNameError] = createSignal<string>();
  const [expirationError, setExpirationError] = createSignal<string>();
  let nameInputRef: HTMLInputElement | undefined;

  const expirationOptions = USER_API_KEY_EXPIRATION_OPTIONS.map((option) => ({
    id: option.id,
    name: option.name,
  }));

  const expirationPreview = createMemo(() => {
    const preset = expirationPreset();
    if (preset === 'none') return 'Key will never expire unless deleted.';
    if (preset === 'custom' && customExpirationDate().trim().length === 0) {
      return 'Choose a future date for this key to expire.';
    }
    const resolved = resolveUserApiKeyExpiration(
      preset,
      customExpirationDate()
    );
    if (!resolved.ok || !resolved.expiresAt) return undefined;
    return `Expires on ${formatUserApiKeyExpirationDate(resolved.expiresAt)}.`;
  });

  const reset = () => {
    setName('');
    setExpirationPreset('none');
    setCustomExpirationDate('');
    setCreated(undefined);
    setNameError(undefined);
    setExpirationError(undefined);
  };

  const close = () => {
    if (props.pending) return;
    props.onClose();
    reset();
  };

  const submit = async () => {
    if (props.pending || created()) return;
    const normalized = normalizeUserApiKeyName(name());
    if (!normalized.ok) {
      setNameError(normalized.error);
      return;
    }
    const expiration = resolveUserApiKeyExpiration(
      expirationPreset(),
      customExpirationDate()
    );
    if (!expiration.ok) {
      setExpirationError(expiration.error);
      return;
    }
    setNameError(undefined);
    setExpirationError(undefined);
    const result = await props.onCreate({
      name: normalized.name,
      expiresAt: expiration.expiresAt,
    });
    if (result) setCreated(result);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => (open ? undefined : close())}
      onEscapeKeyDown={(event) => props.pending && event.preventDefault()}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        nameInputRef?.focus();
      }}
      position="center"
      class="w-105 max-w-[calc(100vw-2rem)]"
    >
      <Panel depth={2} active class="rounded-xl text-ink">
        <Panel.Header class="px-5">
          <Dialog.Title class="text-sm font-semibold">
            {created()
              ? t('settingsCredentials.keyCreated')
              : t('settingsCredentials.newKey')}
          </Dialog.Title>
          <div class="ml-auto">
            <Button
              tooltip={t('common.close')}
              variant="ghost"
              size="icon-sm"
              aria-label={t('common.close')}
              disabled={props.pending}
              onClick={close}
            >
              <XIcon class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
            </Button>
          </div>
        </Panel.Header>
        <Panel.Body class="p-5">
          <Show
            when={created()}
            fallback={
              <div class="flex flex-col gap-5">
                <label class="flex flex-col gap-1.5">
                  <span class="text-xs font-medium text-ink">
                    {t('settingsCredentials.name')}
                  </span>
                  <input
                    ref={nameInputRef}
                    value={name()}
                    placeholder={t('settingsCredentials.nameExample')}
                    class="settings-input w-full"
                    aria-invalid={nameError() ? true : undefined}
                    onInput={(event) => {
                      setName(event.currentTarget.value);
                      setNameError(undefined);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter')
                        fireAndForget(submit(), 'api-key-settings');
                    }}
                  />
                  <Show
                    when={nameError()}
                    fallback={
                      <span class="text-xs text-ink-muted">
                        {t('settingsCredentials.nameDescription')}
                      </span>
                    }
                  >
                    {(error) => (
                      <span class="text-xs text-failure">{error()}</span>
                    )}
                  </Show>
                </label>

                <div class="flex flex-col gap-1.5">
                  <span class="text-xs font-medium text-ink">Expiration</span>
                  <SettingsSelect
                    label="Expiration"
                    options={expirationOptions}
                    value={expirationPreset()}
                    disabled={props.pending}
                    onChange={(id) => {
                      setExpirationPreset(id as UserApiKeyExpirationPreset);
                      setExpirationError(undefined);
                    }}
                  />
                  <Show when={expirationPreset() === 'custom'}>
                    <input
                      type="date"
                      aria-label="Custom expiration date"
                      min={minCustomExpirationDate()}
                      value={customExpirationDate()}
                      disabled={props.pending}
                      class="settings-input mt-1 w-full dark-mode:scheme-dark light-mode:scheme-light"
                      aria-invalid={expirationError() ? true : undefined}
                      onInput={(event) => {
                        setCustomExpirationDate(event.currentTarget.value);
                        setExpirationError(undefined);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter')
                          fireAndForget(submit(), 'api-key-settings');
                      }}
                    />
                  </Show>
                  <Show
                    when={expirationError()}
                    fallback={
                      <Show when={expirationPreview()}>
                        {(preview) => (
                          <span class="text-xs text-ink-muted">
                            {preview()}
                          </span>
                        )}
                      </Show>
                    }
                  >
                    {(error) => (
                      <span class="text-xs text-failure">{error()}</span>
                    )}
                  </Show>
                </div>

                <div class="flex justify-end gap-2 border-t border-edge-muted pt-4">
                  <Button variant="ghost" size="sm" onClick={close}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={props.pending}
                    onClick={() => fireAndForget(submit(), 'api-key-settings')}
                  >
                    {props.pending
                      ? t('settingsCredentials.creatingKey')
                      : t('settingsCredentials.createKey')}
                  </Button>
                </div>
              </div>
            }
          >
            {(key) => (
              <div class="flex flex-col gap-5">
                <CredentialField
                  label={t('settingsCredentials.apiKey')}
                  value={key().key}
                  help={t('settingsCredentials.shownOnce')}
                />
                <div class="flex items-center justify-between rounded-lg border border-edge-muted bg-control/40 px-3 py-2 text-xs">
                  <span class="text-ink-muted">Expiration</span>
                  <span
                    class="font-medium text-ink"
                    title={key().expiresAt ?? undefined}
                  >
                    {key().expiresAt
                      ? `Expires ${formatUserApiKeyExpirationDate(key().expiresAt ?? '')}`
                      : 'Never expires'}
                  </span>
                </div>
                <div class="rounded-lg border border-alert/30 bg-alert-bg px-3 py-2.5 text-xs text-alert-ink">
                  {t('settingsCredentials.keepKeySecure', {
                    header: USER_API_KEY_HEADER,
                  })}
                </div>
                <div class="flex justify-end border-t border-edge-muted pt-4">
                  <Button variant="secondary" size="sm" onClick={close}>
                    {t('teamMembers.done')}
                  </Button>
                </div>
              </div>
            )}
          </Show>
        </Panel.Body>
      </Panel>
    </Dialog>
  );
}

function ConfirmDialog(props: {
  open: boolean;
  title: string;
  confirmLabel: string;
  pending: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: JSX.Element;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !open && !props.pending && props.onClose()}
    >
      <Panel depth={2} class="max-h-[75vh] rounded-xl text-ink">
        <Panel.Header class="gap-1 px-2">
          <Dialog.CloseButton
            as={Button}
            variant="ghost"
            size="icon-sm"
            disabled={props.pending}
          >
            <XIcon class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
          </Dialog.CloseButton>
          <Dialog.Title as="span" class="m-0 p-0 text-sm font-medium">
            {props.title}
          </Dialog.Title>
        </Panel.Header>
        <Panel.Body class="flex flex-col gap-3 p-3">
          <p class="text-sm text-ink-muted">{props.children}</p>
          <div class="flex justify-end gap-1 pt-2">
            <Button
              variant="ghost"
              disabled={props.pending}
              onClick={props.onClose}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant={props.danger ? 'danger' : 'primary'}
              disabled={props.pending}
              onClick={props.onConfirm}
            >
              <Show when={props.pending} fallback={props.confirmLabel}>
                <Spinner size="sm" decorative />
              </Show>
            </Button>
          </div>
        </Panel.Body>
      </Panel>
    </Dialog>
  );
}
