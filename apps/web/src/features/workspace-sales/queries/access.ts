import {
  getSalesAccess,
  getSalesPeople,
  putSalesPermission,
  type SalesPermissionChange,
  type SalesPermissions,
} from '@app/lib/service-clients/service-sales/sales';
import { thrownResultErrorHasCode, throwOnErr } from '@core/util/result';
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
    retry: (failures, error) =>
      failures < 3 && !thrownResultErrorHasCode(error, 'NOT_FOUND'),
    staleTime: 60_000,
  });

const peopleOptions = () =>
  queryOptions({
    queryKey: peopleKey,
    queryFn: ({ signal }) => throwOnErr(() => getSalesPeople(signal)),
  });

const nothing: SalesPermissions = {
  quotes: false,
  stock: false,
  forecast: false,
  discounts: false,
  manage: false,
};

/**
 * What the signed-in person may use in the sales service: undefined while
 * loading, and nothing wherever the service is not installed. It only decides
 * what to offer; the service checks every request itself.
 */
export function useSalesPermissions(): Accessor<SalesPermissions | undefined> {
  if (import.meta.env.MODE !== 'selfhost') return () => nothing;
  const access = useQuery(accessOptions);
  return () => {
    if (access.isSuccess) return access.data.permissions;
    return access.isError ? nothing : undefined;
  };
}

/** Whether Customers has sales pages, and whether the navigation offers Stock. */
export function useSalesNavGates() {
  const permissions = useSalesPermissions();
  return () => {
    const may = permissions() ?? nothing;
    return {
      showSales: may.quotes || may.forecast || may.manage,
      showStock: may.stock,
    };
  };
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
