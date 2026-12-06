import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { Button, Dialog, Panel } from '@ui';
import { createResource, createSignal, onCleanup, Show } from 'solid-js';
import { z } from 'zod';

const settings = z.object({
  provider: z.enum(['zoho-eu', 'mailbox-org']).nullable(),
  calendarUrl: z.string().nullable(),
  loginPending: z.boolean(),
});

// Keep app passwords out of analytics, persisted query data and the mutation
// cache. The only returned connection fields are the provider and calendar URL.
async function request(path: string, method: string, body: object) {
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
    throw new Error(
      error.success ? error.data.message : t('workspaceAdmin.employeeFailed')
    );
  }
  return data;
}

export function EmployeeDialog(props: {
  teamId: string;
  email?: string;
  owner: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  // A retry can finish an interrupted enrollment. Editing the form starts a
  // different operation; it must never replay a receipt for the earlier data.
  let requestId = crypto.randomUUID();
  const [provider, setProvider] = createSignal('');
  const [role, setRole] = createSignal('member');
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal('');
  let mounted = true;
  onCleanup(() => {
    mounted = false;
  });
  const [current, { refetch }] = createResource(
    () => props.email,
    async (email) => {
      try {
        return settings.parse(
          await request('/settings', 'POST', { teamId: props.teamId, email })
        );
      } catch {
        setError(t('workspaceAdmin.employeeFailed'));
        return undefined;
      }
    }
  );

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
  const submit = (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const connection = provider()
      ? {
          provider: provider(),
          calendarUrl: data.get('calendarUrl'),
          mailPassword: data.get('mailPassword'),
          calendarPassword: data.get('calendarPassword'),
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
          await request('', 'POST', {
            teamId: props.teamId,
            requestId,
            email: data.get('email'),
            firstName: data.get('firstName'),
            lastName: data.get('lastName'),
            role: role(),
            crmAccess: data.has('crmAccess'),
            connection,
          });
        }
        if (mounted) {
          props.onSaved();
          props.onClose();
        }
      }),
      'employee-setup'
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending()) props.onClose();
      }}
    >
      <Panel
        depth={2}
        class="max-h-[85vh] w-full overflow-y-auto rounded-xl text-ink"
      >
        <Panel.Header class="px-5">
          <Dialog.Title>
            {props.email
              ? t('workspaceAdmin.manageConnection')
              : t('workspaceAdmin.createEmployee')}
          </Dialog.Title>
        </Panel.Header>
        <form
          onSubmit={submit}
          onInput={() => {
            requestId = crypto.randomUUID();
          }}
        >
          <Panel.Body>
            <fieldset
              disabled={pending()}
              class="flex flex-col gap-3 p-5 text-sm"
            >
              <Show when={!props.email} fallback={<p>{props.email}</p>}>
                <label>
                  {t('workspaceAdmin.employeeFirstName')}
                  <input
                    class="settings-input w-full"
                    name="firstName"
                    required
                    maxlength={100}
                  />
                </label>
                <label>
                  {t('workspaceAdmin.employeeLastName')}
                  <input
                    class="settings-input w-full"
                    name="lastName"
                    required
                    maxlength={100}
                  />
                </label>
                <label>
                  {t('workspaceAccount.emailAddress')}
                  <input
                    class="settings-input w-full"
                    type="email"
                    name="email"
                    required
                    maxlength={254}
                  />
                </label>
                <label>
                  <input type="checkbox" required />{' '}
                  {t('workspaceAdmin.employeeAddressVerified')}
                </label>
                <label>
                  {t('teamMembers.role')}
                  <select
                    class="settings-input w-full"
                    value={role()}
                    onChange={(e) => setRole(e.currentTarget.value)}
                  >
                    <option value="member">{t('teamMembers.member')}</option>
                    <Show when={props.owner}>
                      <option value="admin">{t('teamMembers.admin')}</option>
                    </Show>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="crmAccess"
                    checked={role() === 'admin'}
                    disabled={role() === 'admin'}
                  />{' '}
                  {t('crm.memberAccess')}
                </label>
              </Show>
              <Show when={current()?.loginPending}>
                <Button
                  type="button"
                  onClick={() =>
                    fireAndForget(
                      run(async () => {
                        await request('/retry-login', 'POST', {
                          teamId: props.teamId,
                          email: props.email,
                        });
                        if (mounted) await refetch();
                      }),
                      'employee-login-retry'
                    )
                  }
                >
                  {t('workspaceAdmin.retryEmployeeLogin')}
                </Button>
              </Show>
              <Show when={current()?.provider}>
                <p>
                  {t('workspaceAdmin.currentConnection', {
                    provider: current()?.provider ?? '',
                    url: current()?.calendarUrl ?? '',
                  })}
                </p>
              </Show>
              <label>
                {t('workspaceAdmin.connectionProvider')}
                <select
                  class="settings-input w-full"
                  value={provider()}
                  onChange={(e) => setProvider(e.currentTarget.value)}
                >
                  <option value="">
                    {props.email
                      ? t('workspaceAdmin.chooseProvider')
                      : t('workspaceAdmin.configureLater')}
                  </option>
                  <option value="zoho-eu">Zoho EU</option>
                  <option value="mailbox-org">mailbox.org</option>
                </select>
              </label>
              <Show when={provider()} keyed>
                {(chosenProvider) => (
                  <>
                    <p class="text-ink-muted">
                      {t('workspaceAdmin.connectionHint')}
                    </p>
                    <label>
                      {t('workspaceAdmin.mailAppPassword')}
                      <input
                        class="settings-input w-full"
                        name="mailPassword"
                        type="password"
                        autocomplete="new-password"
                        required
                        maxlength={512}
                      />
                    </label>
                    <label>
                      {t('workspaceAdmin.calendarCollection')}
                      <input
                        class="settings-input w-full"
                        name="calendarUrl"
                        type="url"
                        required
                        maxlength={1024}
                        value={
                          current()?.provider === chosenProvider
                            ? (current()?.calendarUrl ?? '')
                            : ''
                        }
                      />
                    </label>
                    <label>
                      {t('workspaceAdmin.calendarAppPassword')}
                      <input
                        class="settings-input w-full"
                        name="calendarPassword"
                        type="password"
                        autocomplete="new-password"
                        maxlength={512}
                      />
                    </label>
                  </>
                )}
              </Show>
              <Show when={error()}>
                <p role="alert" class="text-failure-ink">
                  {error()}
                </p>
              </Show>
            </fieldset>
          </Panel.Body>
          <Panel.Footer class="justify-end gap-2 p-3">
            <Button type="button" disabled={pending()} onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                pending() || (!!props.email && (!current() || !provider()))
              }
            >
              {pending()
                ? t('workspaceAdmin.savingEmployee')
                : props.email
                  ? t('workspaceAdmin.verifySave')
                  : t('workspaceAdmin.createEmployee')}
            </Button>
          </Panel.Footer>
        </form>
      </Panel>
    </Dialog>
  );
}
