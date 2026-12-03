import { workspaceSettingQueries } from '@app/features/workspace-settings/workspace-setting-queries';
import {
  getWorkspaceAiModels,
  putWorkspaceAiModels,
} from '@service-auth/workspace-ai-models';

// The models the workspace's admins allow and the default they chose. A save
// replaces both.
const aiModels = workspaceSettingQueries(
  'ai-models',
  getWorkspaceAiModels,
  putWorkspaceAiModels
);

export const useWorkspaceAiModelsQuery = aiModels.useQuery;
export const useSaveWorkspaceAiModelsMutation = aiModels.useSaveMutation;
