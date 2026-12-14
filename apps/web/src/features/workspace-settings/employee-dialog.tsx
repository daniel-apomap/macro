import {
  formatLocale,
  type PluralKey,
  type TranslationKey,
  t,
} from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { isMobile } from '@core/mobile/isMobile';
import { fireAndForget } from '@core/util/fireAndForget';
import XIcon from '@icon/system/regular/x.svg';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Input,
  Panel,
  SecretInput,
  Spinner,
} from '@ui';
import {
  createMemo,
  createResource,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onCleanup,
  type ParentProps,
  Show,
} from 'solid-js';
import { z } from 'zod';
import { SettingsSelect } from '../settings/components/settings-select';
import { ChoiceRow } from '../settings/primitives';

const PROVIDERS = [
  {
    id: 'zoho-eu',
    name: 'Zoho Mail (EU)',
    servers: 'imappro.zoho.eu, smtppro.zoho.eu, calendar.zoho.eu',
    calendarHost: 'calendar.zoho.eu',
    calendarExample: 'https://calendar.zoho.eu/caldav/…/events/',
  },
] as const;
type ProviderId = (typeof PROVIDERS)[number]['id'];

// Saved connections can outlive the choices offered for new credentials.
function providerName(id: string) {
  if (id === 'mailbox-org') return 'mailbox.org';
  return PROVIDERS.find((provider) => provider.id === id)?.name ?? id;
}

// `calendarStatus` is null while the calendar component is not installed or
// the employee has no calendar yet; an older workspace-auth omits it.
const calendarStatus = z.object({
  state: z.enum(['unverified', 'valid', 'rejected']),
  syncStatus: z.string(),
  lastSyncedAt: z.string().nullable(),
  failure: z.string().nullable(),
  schedulingMode: z.enum(['server', 'client']),
});

const settings = z.object({
  provider: z.enum(['zoho-eu', 'mailbox-org']).nullable(),
  calendarUrl: z.string().nullable(),
  loginPending: z.boolean(),
  calendarStatus: calendarStatus.nullish(),
});

/** The calendar sync state an administrator sees, and when it last synced. */
function calendarStatusLine(status: z.infer<typeof calendarStatus>) {
  const synced = status.lastSyncedAt
    ? new Intl.DateTimeFormat(formatLocale(), {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(status.lastSyncedAt))
    : undefined;
  if (status.state === 'rejected' || status.syncStatus === 'reauth_required')
    return { failed: true, text: t('workspaceAdmin.calendarStatusRejected') };
  if (status.syncStatus === 'error')
    return {
      failed: true,
      text: synced
        ? t('workspaceAdmin.calendarStatusErrorSince', { time: synced })
        : t('workspaceAdmin.calendarStatusError'),
    };
  if (status.syncStatus === 'ready')
    return {
      failed: false,
      text: synced
        ? t('workspaceAdmin.calendarStatusReadyAt', { time: synced })
        : t('workspaceAdmin.calendarStatusReady'),
    };
  if (status.syncStatus === 'disabled')
    return { failed: false, text: t('workspaceAdmin.calendarStatusDisabled') };
  return { failed: false, text: t('workspaceAdmin.calendarStatusSyncing') };
}

type MessageKey = Exclude<TranslationKey, PluralKey>;

// workspace-auth answers in English; show its known messages in the interface
// language and anything else as the generic failure.
const SERVER_ERRORS = new Map<string, MessageKey>([
  ['Enter a first and last name', 'workspaceAdmin.employeeNameRequired'],
  ['Invalid team', 'workspaceAdmin.employeeInvalidTeam'],
  ['Cannot manage this employee', 'workspaceAdmin.employeeNotManageable'],
  ['Employee membership changed', 'workspaceAdmin.employeeMembershipChanged'],
  ['Employee changed', 'workspaceAdmin.employeeChanged'],
  ['Invalid employee role or access', 'workspaceAdmin.employeeInvalidRole'],
  [
    'Only the owner can create an admin',
    'workspaceAdmin.employeeAdminOwnerOnly',
  ],
  ['Employee already exists', 'workspaceAdmin.employeeExists'],
  [
    'The employee was created but login setup did not finish. Retry, or use Mail and calendar on their roster row.',
    'workspaceAdmin.employeeLoginUnfinished',
  ],
  [
    'Employee address is not available',
    'workspaceAdmin.employeeAddressUnavailable',
  ],
  [
    'Employee creation is not authorized',
    'workspaceAdmin.employeeCreateForbidden',
  ],
  [
    'Enter a provider-issued application password',
    'workspaceAdmin.employeeAppPasswordRequired',
  ],
  [
    'Invalid provider or calendar address',
    'workspaceAdmin.employeeInvalidProvider',
  ],
  [
    'Use the calendar collection URL from the selected EU provider',
    'workspaceAdmin.employeeCalendarUrlProvider',
  ],
  [
    'Inbox check failed. Check IMAP access and the mail app password.',
    'workspaceAdmin.employeeInboxCheckFailed',
  ],
  [
    'Outgoing mail check failed. Check SMTP access and the mail app password.',
    'workspaceAdmin.employeeOutgoingCheckFailed',
  ],
  [
    'Calendar check failed. Check the collection URL, app password and write permission.',
    'workspaceAdmin.employeeCalendarCheckFailed',
  ],
  [
    'Employee credential encryption is not configured',
    'workspaceAdmin.employeeEncryptionMissing',
  ],
  [
    'No single writable calendar found. Enter the CalDAV collection URL from the provider.',
    'workspaceAdmin.employeeCalendarNotFound',
  ],
  ['Team administrator required', 'workspaceAdmin.employeeNotManageable'],
  [
    'Finish workspace login setup first',
    'workspaceAdmin.invitationLoginPending',
  ],
  [
    'An invitation was sent a moment ago. Wait a minute before resending.',
    'workspaceAdmin.invitationRateLimited',
  ],
  [
    'The invitation could not be sent. Try again later.',
    'workspaceAdmin.invitationDeliveryFailed',
  ],
]);

// Keep app passwords out of analytics, persisted query data and the mutation
// cache. The only returned connection fields are the provider and calendar URL.
async function request(
  path: string,
  method: string,
  body: object,
  fallback: MessageKey = 'workspaceAdmin.employeeFailed'
) {
  const response = await fetch(`/auth/workspace/employees${path}`, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ message: z.string() }).safeParse(data);
    const key = error.success
      ? SERVER_ERRORS.get(error.data.message)
      : undefined;
    throw new Error(t(key ?? fallback));
  }
  return data;
}

const offboardResult = z.object({ cleanupPending: z.boolean() });

export function OffboardEmployeeDialog(props: {
  teamId: string;
  email: string;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [pending, setPending] = createSignal(false);
  const submit = async () => {
    if (pending()) return;
    setPending(true);
    const { email, teamId } = props;
    try {
      const result = offboardResult.parse(
        await request(
          '/offboard',
          'POST',
          { teamId, email },
          'workspaceAdmin.offboardFailed'
        )
      );
      if (result.cleanupPending) {
        toast.alert(t('workspaceAdmin.offboardPending', { email }), {
          persistent: true,
        });
      } else {
        toast.success(t('workspaceAdmin.offboardDone', { email }));
      }
    } catch {
      // A lost response can follow a committed block. Don't suggest that
      // repeating the action is safe without checking the roster first.
      toast.failure(t('workspaceAdmin.offboardFailed'));
    } finally {
      props.onRefresh();
      props.onClose();
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      title={t('workspaceAdmin.offboard')}
      body={t('workspaceAdmin.offboardDescription', { email: props.email })}
      tone="danger"
      confirmLabel={t('workspaceAdmin.offboard')}
      cancelLabel={t('common.cancel')}
      pending={pending()}
      onConfirm={() => fireAndForget(submit(), 'employee-offboard')}
    />
  );
}

/**
 * Emails an employee their sign-in invitation again, and says how it went.
 * The server allows one per employee and minute.
 */
export async function resendEmployeeInvitation(teamId: string, email: string) {
  try {
    await request(
      '/invitation',
      'POST',
      { teamId, email },
      'workspaceAdmin.invitationDeliveryFailed'
    );
    toast.success(t('workspaceAdmin.invitationSent', { email }));
  } catch (e) {
    toast.failure(
      e instanceof Error
        ? e.message
        : t('workspaceAdmin.invitationDeliveryFailed')
    );
  }
}

const invitationResult = z.object({
  invitation: z.enum(['sent', 'failed']).optional(),
});

/**
 * After creating an employee (or finishing their login), say whether their
 * invitation went out. A failed one doesn't undo the account: the warning
 * offers the same resend as the roster row.
 */
function reportInvitation(teamId: string, email: string, data: unknown) {
  const parsed = invitationResult.safeParse(data);
  const status = parsed.success ? parsed.data.invitation : undefined;
  if (status === 'sent') {
    toast.success(t('workspaceAdmin.invitationSent', { email }));
  } else if (status === 'failed') {
    toast.alert(t('workspaceAdmin.invitationNotSent', { email }), {
      persistent: true,
      actions: [
        {
          get label() {
            return t('workspaceAdmin.resendInvitation');
          },
          variant: 'primary',
          onClick: () =>
            fireAndForget(
              resendEmployeeInvitation(teamId, email),
              'employee-invitation'
            ),
        },
      ],
    });
  }
}

function Section(props: ParentProps<{ title: string }>) {
  return (
    <section class="flex flex-col gap-3">
      <h3 class="text-xs font-medium text-ink-muted">{props.title}</h3>
      {props.children}
    </section>
  );
}

function Field(props: ParentProps<{ label: string; hint?: JSX.Element }>) {
  return (
    <label class="grid min-w-0 gap-1 text-sm">
      {props.label}
      {props.children}
      <Show when={props.hint}>
        <span class="text-xs text-ink-muted">{props.hint}</span>
      </Show>
    </label>
  );
}

/**
 * Create an employee (login, membership, an emailed invitation and optionally
 * their company mailbox and calendar), or replace a saved mailbox and
 * calendar connection. Secrets live only in this form's signals and go
 * straight to workspace-auth.
 */
export function EmployeeDialog(props: {
  teamId: string;
  email?: string;
  owner: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const formId = createUniqueId();
  const [firstName, setFirstName] = createSignal('');
  const [lastName, setLastName] = createSignal('');
  const [email, setEmail] = createSignal('');
  const [role, setRole] = createSignal<'member' | 'admin'>('member');
  const [crmAccess, setCrmAccess] = createSignal(false);
  const [provider, setProvider] = createSignal<ProviderId | ''>('');
  const [mailPassword, setMailPassword] = createSignal('');
  const [calendarUrl, setCalendarUrl] = createSignal('');
  const [separateCalendar, setSeparateCalendar] = createSignal(false);
  const [calendarPassword, setCalendarPassword] = createSignal('');
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal('');
  let mounted = true;
  onCleanup(() => {
    mounted = false;
  });

  // A retry with unchanged data can finish an interrupted enrollment. Any
  // edit starts a different operation; it must never replay that receipt.
  const requestId = createMemo(
    on(
      [
        firstName,
        lastName,
        email,
        role,
        crmAccess,
        provider,
        mailPassword,
        calendarUrl,
        separateCalendar,
        calendarPassword,
      ],
      () => crypto.randomUUID()
    )
  );

  const [current, { refetch }] = createResource(
    () => props.email,
    async (address) =>
      settings.parse(
        await request('/settings', 'POST', {
          teamId: props.teamId,
          email: address,
        })
      )
  );
  // Read through `state`: reading a loading resource would suspend the Team
  // page behind this dialog and swap it for its skeleton.
  const saved = () => (current.state === 'ready' ? current() : undefined);

  const chooseProvider = (id: ProviderId | '') => {
    setProvider(id);
    const previous = saved();
    setCalendarUrl(
      id && previous?.provider === id
        ? (previous.calendarUrl ?? '')
        : // The server finds the account's calendar from the bare host.
          (PROVIDERS.find((provider) => provider.id === id)?.calendarHost ?? '')
    );
  };

  const connectionReady = () =>
    !provider() ||
    (mailPassword() !== '' &&
      calendarUrl().trim() !== '' &&
      (!separateCalendar() || calendarPassword() !== ''));
  const canSubmit = () => {
    if (pending() || !connectionReady()) return false;
    if (props.email) return !!saved() && provider() !== '';
    return (
      firstName().trim() !== '' &&
      lastName().trim() !== '' &&
      email().trim() !== ''
    );
  };

  const run = async (operation: () => Promise<void>) => {
    if (pending()) return;
    setPending(true);
    setError('');
    try {
      await operation();
    } catch (e) {
      if (mounted)
        setError(
          e instanceof Error ? e.message : t('workspaceAdmin.employeeFailed')
        );
    } finally {
      if (mounted) setPending(false);
    }
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!canSubmit()) return;
    const connection = provider()
      ? {
          provider: provider(),
          calendarUrl: calendarUrl().trim(),
          mailPassword: mailPassword(),
          calendarPassword: separateCalendar() ? calendarPassword() : '',
        }
      : undefined;
    fireAndForget(
      run(async () => {
        if (props.email) {
          await request('/connection', 'PUT', {
            teamId: props.teamId,
            email: props.email,
            connection,
          });
        } else {
          const address = email().trim();
          const created = await request('', 'POST', {
            teamId: props.teamId,
            requestId: requestId(),
            email: address,
            firstName: firstName().trim(),
            lastName: lastName().trim(),
            role: role(),
            // Admins always have CRM access; the flag is for members.
            crmAccess: role() === 'member' && crmAccess(),
            connection,
          });
          reportInvitation(props.teamId, address, created);
        }
        if (mounted) {
          props.onSaved();
          props.onClose();
        }
      }),
      'employee-setup'
    );
  };

  const retryLogin = () =>
    fireAndForget(
      run(async () => {
        const address = props.email;
        if (!address) return;
        const finished = await request('/retry-login', 'POST', {
          teamId: props.teamId,
          email: address,
        });
        reportInvitation(props.teamId, address, finished);
        if (mounted) await refetch();
      }),
      'employee-login-retry'
    );

  const roles = () => [
    { id: 'member', name: t('teamMembers.member') },
    ...(props.owner ? [{ id: 'admin', name: t('teamMembers.admin') }] : []),
  ];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending()) props.onClose();
      }}
      position="center"
      class={isMobile() ? undefined : 'w-128 max-w-[calc(100vw-2rem)]'}
    >
      <Panel
        depth={2}
        class={isMobile() ? 'text-ink' : 'max-h-[85dvh] rounded-xl text-ink'}
      >
        <Panel.Header class="gap-1 px-2">
          <Dialog.CloseButton as={Button} variant="ghost" size="icon-sm">
            <XIcon class="pointer-events-none size-3.5 shrink-0 touch:size-6" />
          </Dialog.CloseButton>
          <Dialog.Title as="span" class="m-0 p-0 text-sm font-medium">
            {props.email
              ? t('workspaceAdmin.manageConnection')
              : t('workspaceAdmin.createEmployee')}
          </Dialog.Title>
          <Show when={props.email}>
            {(address) => (
              <Dialog.Description class="min-w-0 truncate text-sm text-ink-muted">
                {address()}
              </Dialog.Description>
            )}
          </Show>
        </Panel.Header>
        <Panel.Body scroll={!isMobile()} class="p-5">
          <form
            id={formId}
            class="ph-no-capture flex flex-col gap-6"
            onSubmit={submit}
          >
            <fieldset disabled={pending()} class="flex flex-col gap-6">
              <Show when={!props.email}>
                <Section title={t('workspaceAdmin.employeePerson')}>
                  <div class="grid grid-cols-2 gap-3 mobile:grid-cols-1">
                    <Field label={t('workspaceAdmin.employeeFirstName')}>
                      <Input
                        name="given-name"
                        autocomplete="off"
                        required
                        maxlength={100}
                        value={firstName()}
                        onInput={(e) => setFirstName(e.currentTarget.value)}
                      />
                    </Field>
                    <Field label={t('workspaceAdmin.employeeLastName')}>
                      <Input
                        name="family-name"
                        autocomplete="off"
                        required
                        maxlength={100}
                        value={lastName()}
                        onInput={(e) => setLastName(e.currentTarget.value)}
                      />
                    </Field>
                  </div>
                  <Field
                    label={t('workspaceAccount.emailAddress')}
                    hint={t('workspaceAdmin.employeeEmailHint')}
                  >
                    <Input
                      type="email"
                      autocomplete="off"
                      required
                      maxlength={254}
                      value={email()}
                      onInput={(e) => setEmail(e.currentTarget.value)}
                    />
                  </Field>
                  <p class="text-xs text-ink-muted">
                    {t('workspaceAdmin.invitationHint')}
                  </p>
                </Section>
                <Section title={t('workspaceAdmin.employeeAccess')}>
                  <div class="grid gap-1 text-sm">
                    {t('teamMembers.role')}
                    <SettingsSelect
                      label={t('teamMembers.role')}
                      options={roles()}
                      value={role()}
                      disabled={pending()}
                      onChange={(id) =>
                        setRole(id === 'admin' ? 'admin' : 'member')
                      }
                    />
                  </div>
                  <Checkbox
                    checked={role() === 'admin' || crmAccess()}
                    disabled={role() === 'admin'}
                    onChange={setCrmAccess}
                    class="items-start text-sm"
                  >
                    <Checkbox.Control class="mt-0.5" />
                    <span class="flex flex-col">
                      <Checkbox.Label>{t('crm.memberAccess')}</Checkbox.Label>
                      <Checkbox.Description class="text-xs text-ink-muted">
                        {role() === 'admin'
                          ? t('workspaceAdmin.adminCrmAccess')
                          : t('workspaceAdmin.crmAccessDescription')}
                      </Checkbox.Description>
                    </span>
                  </Checkbox>
                </Section>
              </Show>

              <Section title={t('workspaceAdmin.connectionProvider')}>
                <Show when={props.email}>
                  <Show
                    when={current.state !== 'pending'}
                    fallback={
                      <div
                        role="status"
                        class="flex items-center gap-2 text-sm text-ink-muted"
                      >
                        <Spinner decorative />
                        {t('workspaceAdmin.connectionLoading')}
                      </div>
                    }
                  >
                    <Show when={current.state === 'errored'}>
                      <p role="alert" class="text-sm text-failure">
                        {t('workspaceAdmin.connectionLoadFailed')}
                      </p>
                    </Show>
                    <Show when={saved()?.loginPending}>
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                        <span>{t('workspaceAdmin.loginPending')}</span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={retryLogin}
                        >
                          {t('workspaceAdmin.retryEmployeeLogin')}
                        </Button>
                      </div>
                    </Show>
                    <Show when={saved()?.provider}>
                      {(saved) => (
                        <div class="grid gap-0.5 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                          <span class="font-medium">
                            {t('workspaceAdmin.savedConnection', {
                              provider: providerName(saved()),
                            })}
                          </span>
                          <span class="truncate text-xs text-ink-muted">
                            {current()?.calendarUrl}
                          </span>
                          <Show when={current()?.calendarStatus}>
                            {(status) => (
                              <span
                                role="status"
                                class="text-xs"
                                classList={{
                                  'text-failure': calendarStatusLine(status())
                                    .failed,
                                  'text-ink-muted': !calendarStatusLine(
                                    status()
                                  ).failed,
                                }}
                              >
                                {calendarStatusLine(status()).text}
                              </span>
                            )}
                          </Show>
                        </div>
                      )}
                    </Show>
                    <Show when={saved()?.provider}>
                      <p class="text-sm text-ink-muted">
                        {t('workspaceAdmin.replaceConnection')}
                      </p>
                    </Show>
                  </Show>
                </Show>
                <div
                  role="radiogroup"
                  aria-label={t('workspaceAdmin.connectionProvider')}
                  class="grid gap-2"
                >
                  <Show when={!props.email}>
                    <ChoiceRow
                      name={`${formId}-provider`}
                      value=""
                      checked={provider() === ''}
                      title={t('workspaceAdmin.configureLater')}
                      description={t(
                        'workspaceAdmin.configureLaterDescription'
                      )}
                      disabled={pending()}
                      onChange={() => chooseProvider('')}
                    />
                  </Show>
                  <For each={PROVIDERS}>
                    {(option) => (
                      <ChoiceRow
                        name={`${formId}-provider`}
                        value={option.id}
                        checked={provider() === option.id}
                        title={option.name}
                        description={t('workspaceAdmin.providerServers', {
                          servers: option.servers,
                        })}
                        disabled={pending()}
                        onChange={() => chooseProvider(option.id)}
                      />
                    )}
                  </For>
                </div>
                <Show
                  when={PROVIDERS.find((option) => option.id === provider())}
                >
                  {(chosen) => (
                    <div class="grid gap-3">
                      <p class="text-sm text-ink-muted">
                        {t('workspaceAdmin.connectionHint')}
                      </p>
                      <Field label={t('workspaceAdmin.mailAppPassword')}>
                        <SecretInput
                          required
                          autocomplete="new-password"
                          disabled={pending()}
                          value={mailPassword()}
                          onValueChange={setMailPassword}
                        />
                      </Field>
                      <Field label={t('workspaceAdmin.calendarCollection')}>
                        <Input
                          type="text"
                          inputmode="url"
                          required
                          maxlength={1024}
                          autocomplete="off"
                          placeholder={chosen().calendarExample}
                          value={calendarUrl()}
                          onInput={(e) => setCalendarUrl(e.currentTarget.value)}
                        />
                      </Field>
                      <Checkbox
                        checked={separateCalendar()}
                        onChange={(checked) => {
                          setCalendarPassword('');
                          setSeparateCalendar(checked);
                        }}
                        class="text-sm"
                      >
                        <Checkbox.Control />
                        <Checkbox.Label>
                          {t('workspaceAdmin.separateCalendarPassword')}
                        </Checkbox.Label>
                      </Checkbox>
                      <Show when={separateCalendar()}>
                        <Field label={t('workspaceAdmin.calendarAppPassword')}>
                          <SecretInput
                            required
                            autocomplete="new-password"
                            disabled={pending()}
                            value={calendarPassword()}
                            onValueChange={setCalendarPassword}
                          />
                        </Field>
                      </Show>
                    </div>
                  )}
                </Show>
              </Section>
              <Show when={error()}>
                <p role="alert" class="text-sm text-failure">
                  {error()}
                </p>
              </Show>
            </fieldset>
          </form>
        </Panel.Body>
        <Dialog.Footer class="justify-end gap-2 px-5 py-3">
          <Button
            type="button"
            variant="ghost"
            disabled={pending()}
            onClick={props.onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={pending()}
            disabled={!canSubmit()}
          >
            {props.email
              ? t('workspaceAdmin.verifySave')
              : t('workspaceAdmin.createEmployee')}
          </Button>
        </Dialog.Footer>
      </Panel>
    </Dialog>
  );
}
