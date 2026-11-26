// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readWorkspaceMarkdown } from './read-workspace-markdown';

describe('workspace Markdown import', () => {
  it('keeps the title and UTF-8 Markdown, without a leading BOM', async () => {
    expect(
      await readWorkspaceMarkdown(
        new File(['\uFEFF# Héllo\n\n**body**'], 'Notes.v2.MD')
      )
    ).toEqual({
      title: 'Notes.v2',
      content: '# Héllo\n\n**body**',
    });
  });
  it('refuses binary, invalid UTF-8 and oversized files before creating a note', async () => {
    for (const file of [
      new File(['x'], 'note.pdf'),
      new File(['x\0'], 'note.md'),
      new File([new Uint8Array([255])], 'note.md'),
      new File([new Uint8Array(128 * 1024 + 1)], 'note.md'),
    ]) {
      await expect(readWorkspaceMarkdown(file)).rejects.toThrow();
    }
  });
});
