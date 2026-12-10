/**
 * App adapter for the database page (RFC 02 §7): the table selector’s add menu
 * lists forms over the current table and offers form creation. Creating
 * over an existing table needs database Owner; editors and viewers keep
 * navigation to the forms that exist. Mounted only while forms are on.
 */
import { t } from '@app/lib/i18n';
import { globalSplitManager } from '@app/signal/splitLayout';
import { useSplitLayout } from '@components/app/split-layout/layout';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import ClipboardText from '@icon/system/regular/clipboard-text.svg';
import { createForm, useFormsForDatabaseQuery } from '@queries/storage/forms';
import { Dropdown } from '@ui';
import { Skeleton } from '@ui/components/Skeleton';
import { createSignal, For, Show } from 'solid-js';

/** Make a form over an existing table and open it; resolves why it was refused, if it was. */
async function createFormOverTable(
  target: { databaseId: string; tableId: string; name: string },
  open: (formId: string) => void
): Promise<string | undefined> {
  const created = await createForm(
    {
      name: target.name,
      source: {
        kind: 'table',
        databaseId: target.databaseId,
        tableId: target.tableId,
      },
    },
    'database'
  );
  if (created.isErr()) {
    const [failure] = created.error;
    return t('databaseEditor.formCreationFailed', {
      reason:
        failure?.refusal?.message ??
        failure?.message ??
        t('common.pleaseTryAgain'),
    });
  }
  open(created.value.form.id);
  return undefined;
}

/**
 * The database share dialog's note on derived access (RFC 02 §6): each
 * form's editors hold Edit on this database, revoked from the form.
 */
export function DatabaseFormEditors(props: { databaseId: string }) {
  const forms = useFormsForDatabaseQuery(() => props.databaseId);
  const listed = () => (forms.isSuccess ? forms.data : []);
  const openSharing = (formId: string) =>
    globalSplitManager()?.openWithSplit(
      { type: 'form', id: formId, params: { view: 'share' } },
      { preferNewSplit: true, activate: true, referredFrom: null }
    );
  return (
    <Show when={listed().length > 0}>
      <div class="flex flex-col gap-1.5 rounded-lg border border-edge-muted bg-panel px-3 py-2 text-xs text-ink-muted">
        <p>{t('databaseEditor.formEditorsAccess')}</p>
        <ul class="flex flex-wrap gap-1.5">
          <For each={listed()}>
            {(form) => (
              <li>
                <button
                  type="button"
                  aria-label={t('databaseEditor.formSharing', {
                    name: form.name,
                  })}
                  class="inline-flex items-center gap-1 rounded-full border border-edge-muted px-2 py-0.5 text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-edge-focus"
                  onClick={() => openSharing(form.id)}
                >
                  <ClipboardText
                    class="size-3 text-violet"
                    aria-hidden="true"
                  />
                  {form.name}
                </button>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  );
}

function DatabaseFormsMenu(props: {
  databaseId: string;
  tableId: string;
  tableName: string | undefined;
  canCreate: boolean;
}) {
  const { replaceOrInsertSplit } = useSplitLayout();
  const forms = useFormsForDatabaseQuery(() => props.databaseId);
  const [creating, setCreating] = createSignal(false);
  const onTable = () =>
    forms.isSuccess
      ? forms.data.filter((form) => form.tableId === props.tableId)
      : [];
  async function createFromTable() {
    if (
      !props.canCreate ||
      creating() ||
      !forms.isSuccess ||
      onTable().length > 0
    )
      return;
    setCreating(true);
    const refusal = await createFormOverTable(
      {
        databaseId: props.databaseId,
        tableId: props.tableId,
        name: `${props.tableName ?? 'Table'} form`,
      },
      (formId) => replaceOrInsertSplit({ type: 'form', id: formId })
    );
    setCreating(false);
    if (refusal) toast.failure(refusal);
  }
  return (
    <Show
      when={onTable().length > 0}
      fallback={
        <Show
          when={props.canCreate && forms.isSuccess}
          fallback={
            <Show
              when={!forms.isPending}
              fallback={
                <Skeleton.Row label={t('databaseEditor.loadingForms')} />
              }
            >
              <Dropdown.Item disabled>
                {forms.isError
                  ? t('databaseEditor.formsLoadFailed')
                  : 'No forms for this table'}
              </Dropdown.Item>
            </Show>
          }
        >
          <Dropdown.Item
            disabled={creating()}
            closeOnSelect={false}
            onSelect={() => fireAndForget(createFromTable(), 'database-forms')}
          >
            <ClipboardText class="size-4 text-violet" aria-hidden="true" />
            {creating()
              ? t('databaseEditor.creatingForm')
              : t('databaseEditor.newForm')}
          </Dropdown.Item>
        </Show>
      }
    >
      <Dropdown.Group>
        <Dropdown.GroupLabel>
          {t('databaseEditor.formsForTable', {
            name: props.tableName ?? t('databaseEditor.table'),
          })}
        </Dropdown.GroupLabel>
        <For each={onTable()}>
          {(form) => (
            <Dropdown.Item
              onSelect={() =>
                replaceOrInsertSplit({ type: 'form', id: form.id })
              }
            >
              <ClipboardText class="size-4 text-violet" />
              <span class="flex-1 truncate">{form.name}</span>
              <span class="text-xs text-ink-muted">
                {form.status === 'closed'
                  ? t('databaseEditor.formClosed')
                  : t('databaseEditor.formOpen')}
              </span>
            </Dropdown.Item>
          )}
        </For>
      </Dropdown.Group>
    </Show>
  );
}

export function DatabaseFormsEntry(props: {
  databaseId: string;
  tableId: string | undefined;
  tableName: string | undefined;
  /** Database Owner: only owners attach a form to an existing table. */
  canCreate: boolean;
  enabled: boolean;
}) {
  return (
    <Show
      when={props.enabled && props.tableId ? props.tableId : undefined}
      keyed
    >
      {(tableId) => (
        <DatabaseFormsMenu
          databaseId={props.databaseId}
          tableId={tableId}
          tableName={props.tableName}
          canCreate={props.canCreate}
        />
      )}
    </Show>
  );
}
