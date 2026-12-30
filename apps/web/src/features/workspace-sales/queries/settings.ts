import { salesRequest } from '@app/lib/service-clients/service-sales/sales';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import {
  queryOptions,
  useMutation,
  useMutationState,
  useQuery,
} from '@tanstack/solid-query';
import { z } from 'zod';
import {
  mailboxSchema,
  pipelineListSchema,
  type Settings,
  type SettingsAnswer,
  settingsAnswerSchema,
} from '../core/quote';

const settingsOptions = () =>
  queryOptions({
    queryKey: ['workspace-sales', 'settings'] as const,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest('settings', settingsAnswerSchema, { signal })
      ),
    staleTime: 60_000,
  });

export const useSalesSettingsQuery = () => useQuery(settingsOptions);

const mailboxListSchema = z.object({ mailboxes: z.array(mailboxSchema) });
const mailboxOptions = (enabled: boolean) =>
  queryOptions({
    queryKey: ['workspace-sales', 'mailboxes'] as const,
    enabled,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest('mailboxes', mailboxListSchema, { signal })
      ),
  });
export const useMailboxesQuery = (enabled: () => boolean) =>
  useQuery(() => mailboxOptions(enabled()));

const storeAnswer = (answer: SettingsAnswer) => {
  queryClient.setQueryData(settingsOptions().queryKey, answer);
};

const editKey = ['workspace-sales', 'edit-settings'] as const;

export type SettingsEdit = (settings: Settings) => Settings;

/**
 * Saves edits one after the other, each on top of the last. The service
 * refuses one when someone else saved first; the read afterwards shows theirs.
 */
export const useEditSalesSettings = (onFailed: (error: Error) => void) =>
  useMutation(() => ({
    mutationKey: editKey,
    scope: { id: editKey.join('/') },
    mutationFn: (edit: SettingsEdit) => {
      const latest = queryClient.getQueryData(settingsOptions().queryKey);
      if (!latest) throw new Error('The settings are not loaded');
      return throwOnErr(() =>
        salesRequest('settings', settingsAnswerSchema, {
          method: 'PUT',
          body: JSON.stringify({
            baseRevision: latest.revision,
            settings: edit(latest.settings),
          }),
        })
      );
    },
    onMutate: () =>
      queryClient.cancelQueries({ queryKey: settingsOptions().queryKey }),
    onSuccess: storeAnswer,
    onError: (error) => {
      onFailed(error);
      return queryClient.invalidateQueries({
        queryKey: settingsOptions().queryKey,
      });
    },
  }));

/** Edits on their way to the service, oldest first, to show them at once. */
export const usePendingSettingsEdits = () =>
  useMutationState(() => ({
    filters: { mutationKey: editKey, status: 'pending' },
    select: (mutation) => mutation.state.variables as SettingsEdit,
  }));

export type SalesProvider = 'dhl' | 'stripe' | 'mollie';

export type SettingsRequest = {
  path: 'logo' | `connections/${SalesProvider}`;
  /** What to store; without it, what is there is removed. */
  body?: object;
};

/** Stores or removes the logo or a service's credentials. */
export const useChangeSalesSettings = () =>
  useMutation(() => ({
    mutationFn: ({ path, body }: SettingsRequest) =>
      throwOnErr(() =>
        salesRequest(path, settingsAnswerSchema, {
          method: body ? 'PUT' : 'DELETE',
          body: body && JSON.stringify(body),
        })
      ),
    onSuccess: storeAnswer,
  }));

/** Asks DHL whether the account, contract and sender are right. */
export const useCheckDhl = () =>
  useMutation(() => ({
    mutationFn: () =>
      throwOnErr(() =>
        salesRequest('connections/dhl/check', z.object({}), {
          method: 'POST',
          body: '{}',
        })
      ),
  }));

const pipelinesOptions = () =>
  queryOptions({
    queryKey: ['workspace-sales', 'pipelines'] as const,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest('pipelines', pipelineListSchema, { signal })
      ),
    staleTime: 60_000,
  });
export const usePipelinesQuery = () => useQuery(pipelinesOptions);
