import { z } from 'zod';

export const WORKSPACE_SAVED_VIEW_KIND = 'workspace-home';

export const workspaceSavedViewConfig = z.strictObject({
  kind: z.literal(WORKSPACE_SAVED_VIEW_KIND),
  version: z.literal(1),
  filters: z
    .strictObject({
      text: z
        .string()
        .trim()
        // Private document search accepts up to 512 UTF-8 bytes.
        .refine((text) => new TextEncoder().encode(text).length <= 512),
      folderId: z.uuid().optional(),
    })
    .refine(({ text, folderId }) => Boolean(text || folderId)),
});

export type WorkspaceSavedViewConfig = z.infer<typeof workspaceSavedViewConfig>;
export type WorkspaceSavedViewFilters = WorkspaceSavedViewConfig['filters'];
