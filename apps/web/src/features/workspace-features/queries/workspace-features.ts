import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import {
  getWorkspaceFeatures,
  putWorkspaceFeatures,
  type WorkspaceFeatureChanges,
  type WorkspaceFeaturesState,
} from '@service-auth/workspace-features';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import { workspaceFeatureKeys } from './keys';

function fetchWorkspaceFeatures() {
  return throwOnErr(() => getWorkspaceFeatures());
}

const workspaceFeaturesQueryOptions = () =>
  queryOptions({
    queryKey: workspaceFeatureKeys.values.queryKey,
    queryFn: fetchWorkspaceFeatures,
  });

/** The values the workspace's admins set; unset keys are absent. */
export function useWorkspaceFeaturesQuery() {
  return useQuery(workspaceFeaturesQueryOptions);
}

function saveWorkspaceFeatures(changes: WorkspaceFeatureChanges) {
  return throwOnErr(() => putWorkspaceFeatures(changes));
}

// A read already in flight could answer after the save and put older values
// back on screen.
function cancelWorkspaceFeatureReads() {
  return queryClient.cancelQueries({
    queryKey: workspaceFeatureKeys.values.queryKey,
  });
}

// The server answers with every stored value, so the page shows exactly what
// it saved, including another admin's changes since the page loaded.
function showSavedValues(values: WorkspaceFeaturesState) {
  queryClient.setQueryData(workspaceFeatureKeys.values.queryKey, values);
}

/** Saves `true`, `false`, or `null` (the build's value) for catalog keys. */
export function useSaveWorkspaceFeaturesMutation() {
  return useMutation(() => ({
    mutationFn: saveWorkspaceFeatures,
    onMutate: cancelWorkspaceFeatureReads,
    onSuccess: showSavedValues,
  }));
}
