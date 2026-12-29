import {
  getSalesAccess,
  getSalesPeople,
  putSalesPermission,
  type SalesPermissionChange,
  type SalesPermissions,
} from '@app/lib/service-clients/service-sales/sales';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import {
  queryOptions,
  useMutation,
  useMutationState,
  useQuery,
} from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';

const accessKey = ['workspace-sales', 'access'] as const;
const peopleKey = ['workspace-sales', 'people'] as const;
const changeKey = ['workspace-sales', 'change-permission'] as const;

const accessOptions = () =>
  queryOptions({
    queryKey: accessKey,
    queryFn: ({ signal }) => throwOnErr(() => getSalesAccess(signal)),
    // An installation without the service answers 404, which is final.
    retry: false,
    staleTime: 60_000,
  });

const peopleOptions = () =>
  queryOptions({
    queryKey: peopleKey,
    queryFn: ({ signal }) => throwOnErr(() => getSalesPeople(signal)),
  });

/**
 * What the signed-in person may use in the sales service. Undefined while
 * loading and wherever the service is not installed. It only decides what to
 * offer; the service checks every request itself.
 */
export function useSalesPermissions(): Accessor<SalesPermissions | undefined> {
  if (import.meta.env.MODE !== 'selfhost') return () => undefined;
  const access = useQuery(accessOptions);
  return () => (access.isSuccess ? access.data.permissions : undefined);
}

export const useSalesPeopleQuery = () => useQuery(peopleOptions);

/** Saves changes one after the other, so an answer never undoes a later one. */
export const useChangeSalesPermission = (onFailed: (error: Error) => void) =>
  useMutation(() => ({
    mutationKey: changeKey,
    scope: { id: changeKey.join('/') },
    mutationFn: (change: SalesPermissionChange) =>
      throwOnErr(() => putSalesPermission(change)),
    // A read in flight could answer after the change and show the old value.
    onMutate: () => queryClient.cancelQueries({ queryKey: peopleKey }),
    onSuccess: (people) => {
      queryClient.setQueryData(peopleKey, people);
      // The change may be to the person's own permissions.
      return queryClient.invalidateQueries({ queryKey: accessKey });
    },
    onError: onFailed,
  }));

/** Changes on their way to the service, oldest first, to show them at once. */
export const usePendingSalesPermissions = () =>
  useMutationState(() => ({
    filters: { mutationKey: changeKey, status: 'pending' },
    select: (mutation) => mutation.state.variables as SalesPermissionChange,
  }));
