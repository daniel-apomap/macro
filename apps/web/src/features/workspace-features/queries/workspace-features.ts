import { workspaceSettingQueries } from '@app/features/workspace-settings/workspace-setting-queries';
import {
  getWorkspaceFeatures,
  putWorkspaceFeatures,
} from '@service-auth/workspace-features';

// The values the workspace's admins set, with unset keys absent. A save sends
// `true`, `false`, or `null` (the build's value) for catalog keys.
const features = workspaceSettingQueries(
  'features',
  getWorkspaceFeatures,
  putWorkspaceFeatures
);

export const useWorkspaceFeaturesQuery = features.useQuery;
export const useSaveWorkspaceFeaturesMutation = features.useSaveMutation;
