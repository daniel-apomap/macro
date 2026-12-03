import type { ResultError } from '@core/util/result';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import type { Result } from 'neverthrow';

/**
 * The read and save hooks for one workspace-wide setting that workspace-auth
 * stores. A save answers with the whole stored value, which replaces the
 * cached read.
 */
export function workspaceSettingQueries<T, Change>(
  name: 'features' | 'ai-models',
  read: (signal: AbortSignal) => Promise<Result<T, ResultError<string>[]>>,
  write: (change: Change) => Promise<Result<T, ResultError<string>[]>>
) {
  const queryKey = ['workspace-settings', name] as const;
  const options = () =>
    queryOptions({
      queryKey,
      queryFn: ({ signal }) => throwOnErr(() => read(signal)),
    });

  return {
    useQuery: () => useQuery(options),
    useSaveMutation: () =>
      useMutation(() => ({
        mutationFn: (change: Change) => throwOnErr(() => write(change)),
        // A read already in flight could answer after the save and put the
        // older value back on screen.
        onMutate: () => queryClient.cancelQueries({ queryKey }),
        onSuccess: (value: T) => queryClient.setQueryData(queryKey, value),
      })),
  };
}
