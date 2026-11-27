import { editorStateAsMarkdown } from '@core/component/LexicalMarkdown/utils';
import { downloadFile } from '@filesystem/download';
import { createHeadlessEditor } from '@lexical/headless';
import { SupportedNodeTypes } from '@macro-inc/lexical-core/node-list';
import {
  assertQueryAccount,
  mutationQueryAccount,
} from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { syncServiceClient } from '@service-sync/client';
import { useMutation } from '@tanstack/solid-query';
import { strToU8, zipSync } from 'fflate';

export function useWorkspaceExport() {
  const account = useQueryAccount();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (notes: { id: string; name?: string | null }[], ctx) => {
      const scope = mutationQueryAccount(ctx);
      if (!notes.length || notes.length > 40)
        throw Error('Select one to 40 documents');
      const files: Record<string, Uint8Array> = {};
      let size = 0;
      for (const note of notes) {
        assertQueryAccount(scope);
        const raw = await syncServiceClient.getRaw({ documentId: note.id });
        const editor = createHeadlessEditor({ nodes: SupportedNodeTypes });
        editor.setEditorState(editor.parseEditorState(raw));
        const bytes = strToU8(editorStateAsMarkdown(editor, 'external'));
        size += bytes.byteLength;
        if (size > 16 * 1024 * 1024)
          throw Error('Archive exceeds 16 MiB. Select fewer documents.');
        const name = (note.name || 'Untitled')
          .replace(/[^\p{L}\p{N} _-]/gu, '_')
          .slice(0, 80);
        files[`${name}-${note.id}.md`] = bytes;
      }
      assertQueryAccount(scope);
      // Store without compression to avoid blocking the browser on large notes.
      const archive = new Uint8Array(zipSync(files, { level: 0 }));
      const result = await downloadFile(
        new Blob([archive], { type: 'application/zip' }),
        'workspace-markdown.zip'
      );
      assertQueryAccount(scope);
      return result.saved;
    },
  }));
}
