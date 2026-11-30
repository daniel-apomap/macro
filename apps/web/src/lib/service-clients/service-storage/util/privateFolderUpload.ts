import {
  PRIVATE_FOLDER_BYTES,
  PRIVATE_FOLDER_ENTRIES,
} from '@core/client/folderUploadLimits';
import { Telemetry } from '@macro-inc/observability';
import { z } from 'zod';

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_REPLY_BYTES = 4 + MAX_MANIFEST_BYTES + PRIVATE_FOLDER_BYTES;
const manifestShape = z
  .array(z.tuple([z.string(), z.number().int().positive().nullable()]))
  .min(1)
  .max(PRIVATE_FOLDER_ENTRIES);

type Entry = { path: string; name: string; parent: string; file?: File };

function invalidReply(): Error {
  return new Error('Could not read the extracted folder');
}

async function readBundle(
  response: Response
): Promise<Uint8Array<ArrayBuffer>> {
  const length = Number(response.headers.get('Content-Length'));
  if (
    response.headers.get('Content-Type') !== 'application/octet-stream' ||
    response.headers.has('Content-Encoding') ||
    !Number.isSafeInteger(length) ||
    length < 6 ||
    length > MAX_REPLY_BYTES ||
    !response.body
  ) {
    throw invalidReply();
  }
  const reader = response.body.getReader();
  const bundle = new Uint8Array(length);
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > length - received) throw invalidReply();
      bundle.set(value, received);
      received += value.byteLength;
    }
    if (received !== length) throw invalidReply();
    return bundle;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function readEntries(bundle: Uint8Array<ArrayBuffer>, root: string): Entry[] {
  const manifestLength = new DataView(bundle.buffer).getUint32(0);
  if (
    manifestLength > MAX_MANIFEST_BYTES ||
    4 + manifestLength > bundle.length
  ) {
    throw invalidReply();
  }
  const manifest = bundle.subarray(4, 4 + manifestLength);
  const json: unknown = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(manifest)
  );
  const entries: Entry[] = [];
  const seen = new Map<string, boolean>();
  let offset = 4 + manifestLength;
  for (const [path, size] of manifestShape.parse(json)) {
    const parts = path.split('/');
    const name = parts.at(-1);
    const parent = parts.slice(0, -1).join('/');
    if (
      parts[0] !== root ||
      !name ||
      name !== name.trim() ||
      name === '.' ||
      name === '..' ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Archive paths must reject control characters.
      /[\\:%\u0000-\u001f\u007f]/.test(name) ||
      seen.has(path) ||
      (parent ? seen.get(parent) !== true : size !== null)
    ) {
      throw invalidReply();
    }

    seen.set(path, size === null);
    if (size === null) {
      entries.push({ path, name, parent });
    } else {
      const end = offset + size;
      if (end > bundle.length) throw invalidReply();
      entries.push({
        path,
        name,
        parent,
        file: new File([bundle.subarray(offset, end)], name),
      });
      offset = end;
    }
  }

  if (offset !== bundle.length) throw invalidReply();
  return entries;
}

/**
 * Start with a complete validated result, then use the normal, authorized
 * folder/file mutations. This worker cannot publish a file or choose an ID.
 */
export async function uploadPrivateFolder(args: {
  archive: File;
  root: string;
  parentId?: string;
  signal: AbortSignal;
  assertCurrent: () => void;
  createFolder: (name: string, parentId?: string) => Promise<string>;
  uploadFile: (file: File, parentId: string) => Promise<void>;
  sending: () => void;
  processing: (fraction: number) => void;
}): Promise<{ projectId: string; failed: number; total: number }> {
  if (args.archive.size > PRIVATE_FOLDER_BYTES) {
    throw new Error('The prepared folder ZIP exceeds 25 MiB');
  }
  args.assertCurrent();
  args.sending();
  const entries = await Telemetry.span(
    'folder_upload.private_unpack',
    async (span) => {
      span.setAttr('folder_upload.zip_bytes', args.archive.size);
      const headers: Record<string, string> = {
        'Content-Type': 'application/zip',
      };
      span.injectTraceHeaders(headers);
      const response = await fetch('/_workspace/drive/unpack', {
        method: 'POST',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers,
        body: args.archive,
        signal: args.signal,
      });
      span.setAttr('http.response.status_code', response.status);
      if (response.status === 422) {
        throw new Error(
          'Folder ZIP is invalid, contains unsupported files, or exceeds its limits'
        );
      }
      if (!response.ok) throw new Error('Folder extraction is unavailable');
      const bundle = await readBundle(response);
      return readEntries(bundle, args.root);
    }
  );
  args.assertCurrent();
  args.processing(0);

  return Telemetry.span('folder_upload.private_publish', async (span) => {
    const projectId = await args.createFolder(args.root, args.parentId);
    span.setAttr('project.id', projectId);
    const folders = new Map([[args.root, projectId]]);
    const total = entries.length - 1;
    let failed = 0;
    let finished = 0;
    for (const entry of entries.slice(1)) {
      args.assertCurrent();
      try {
        const parentId = folders.get(entry.parent);
        if (!parentId) {
          failed++;
        } else if (entry.file) {
          await args.uploadFile(entry.file, parentId);
        } else {
          const id = await args.createFolder(entry.name, parentId);
          folders.set(entry.path, id);
        }
      } catch {
        failed++;
      }
      args.assertCurrent();
      args.processing(++finished / total);
    }
    args.assertCurrent();
    span.setAttr('folder_upload.entries_failed', failed);
    span.setAttr('folder_upload.entries_total', total);
    return { projectId, failed, total };
  });
}
