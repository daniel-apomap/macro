import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import {
  getWorkspaceAiModels,
  putWorkspaceAiModels,
  type WorkspaceAiModels,
  type WorkspaceAiModelsChange,
} from '@service-auth/workspace-ai-models';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import { workspaceAiModelKeys } from './keys';

function fetchWorkspaceAiModels({ signal }: { signal: AbortSignal }) {
  return throwOnErr(() => getWorkspaceAiModels(signal));
}

const workspaceAiModelsQueryOptions = () =>
  queryOptions({
    queryKey: workspaceAiModelKeys.policy.queryKey,
    queryFn: fetchWorkspaceAiModels,
  });

/** The models the workspace's admins allow and the default they chose. */
export function useWorkspaceAiModelsQuery() {
  return useQuery(workspaceAiModelsQueryOptions);
}

function saveWorkspaceAiModels(change: WorkspaceAiModelsChange) {
  return throwOnErr(() => putWorkspaceAiModels(change));
}

// A read already in flight could answer after the save and put the older
// policy back on screen.
function cancelWorkspaceAiModelReads() {
  return queryClient.cancelQueries({
    queryKey: workspaceAiModelKeys.policy.queryKey,
  });
}

// The server answers with the policy it stored, so the page shows exactly
// what was saved.
function showSavedPolicy(policy: WorkspaceAiModels) {
  queryClient.setQueryData(workspaceAiModelKeys.policy.queryKey, policy);
}

/** Replaces the workspace's allowed models and default. */
export function useSaveWorkspaceAiModelsMutation() {
  return useMutation(() => ({
    mutationFn: saveWorkspaceAiModels,
    onMutate: cancelWorkspaceAiModelReads,
    onSuccess: showSavedPolicy,
  }));
}
