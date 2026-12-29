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
import { today } from '../core/format';
import { type Catalog, catalogOn, catalogSchema } from '../core/pricing';

const storedCatalogSchema = z.object({
  /** 0 until the first catalogue is saved. */
  revision: z.number(),
  catalog: catalogSchema,
  savedBy: z.string().nullable(),
  savedAt: z.string().nullable(),
});
export type StoredCatalog = z.infer<typeof storedCatalogSchema>;

const catalogKey = ['workspace-sales', 'catalog'] as const;
const saveKey = ['workspace-sales', 'save-catalog'] as const;

const catalogOptions = () =>
  queryOptions({
    queryKey: catalogKey,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest('catalog', storedCatalogSchema, { signal })
      ),
  });

export const useSalesCatalogQuery = () => useQuery(catalogOptions);

export type CatalogChange = {
  change: (current: Catalog) => Catalog;
  /** What to tell the person once it is saved. */
  message: string;
  /** Save only if this is still the latest revision. Defaults to the one shown. */
  baseRevision?: number;
};

export type SavedCatalogChange = CatalogChange & {
  before: Catalog;
  stored: StoredCatalog;
};

/**
 * Saves changes one after the other, each as the whole catalogue in a new
 * revision. The service refuses one when someone else saved first; the read
 * afterwards shows theirs.
 */
export const useSaveSalesCatalog = (handlers: {
  onSaved: (saved: SavedCatalogChange) => void;
  onFailed: (error: Error) => void;
}) =>
  useMutation(() => ({
    mutationKey: saveKey,
    scope: { id: saveKey.join('/') },
    mutationFn: async (change: CatalogChange): Promise<SavedCatalogChange> => {
      const latest = queryClient.getQueryData(catalogOptions().queryKey);
      if (!latest) throw new Error('The catalogue is not loaded');
      const stored = await throwOnErr(() =>
        salesRequest('catalog', storedCatalogSchema, {
          method: 'PUT',
          body: JSON.stringify({
            baseRevision: change.baseRevision ?? latest.revision,
            catalog: change.change(catalogOn(latest.catalog, today())),
          }),
        })
      );
      return { ...change, before: latest.catalog, stored };
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: catalogKey }),
    onSuccess: (saved) => {
      queryClient.setQueryData(catalogOptions().queryKey, saved.stored);
      handlers.onSaved(saved);
    },
    onError: (error) => {
      handlers.onFailed(error);
      return queryClient.invalidateQueries({ queryKey: catalogKey });
    },
  }));

/** Changes on their way to the service, oldest first, to show them at once. */
export const usePendingCatalogChanges = () =>
  useMutationState(() => ({
    filters: { mutationKey: saveKey, status: 'pending' },
    select: (mutation) => mutation.state.variables as CatalogChange,
  }));
