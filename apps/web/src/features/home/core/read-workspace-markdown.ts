/** Keep even control characters escaped by JSON below the API's 1 MiB limit. */
const maxImportBytes = 128 * 1024;

export async function readWorkspaceMarkdown(file: File) {
  if (!/\.(md|markdown)$/i.test(file.name))
    throw new Error('Choose a .md or .markdown file.');
  if (file.size > maxImportBytes)
    throw new Error('Choose a Markdown file no larger than 128 KiB.');
  const bytes = await file.arrayBuffer();
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Save the Markdown file as UTF-8 before importing it.');
  }
  if (content.includes('\0'))
    throw new Error('Choose a text file, not a binary file.');
  return {
    title: file.name.replace(/\.(md|markdown)$/i, '') || 'Untitled',
    content,
  };
}
