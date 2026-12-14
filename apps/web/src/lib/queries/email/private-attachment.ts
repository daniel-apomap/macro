import {
  blockAcceptedFileExtensionToMimeType,
  blockAcceptedMimetypeToFileExtension,
} from '@core/constant/allBlocks';
import { catchToResult, throwOnErr } from '@core/util/result';
import { uploadFile } from '@core/util/upload';
import type { Span } from '@macro-inc/observability';
import type { Attachment } from '@service-email/generated/schemas/attachment';
import { fetchPresignedBlobWithProgress } from '@service-storage/util/fetchPresigned';
import { fileExtension } from '@service-storage/util/filename';
import {
  assertQueryAccount,
  currentQueryAccount,
  type QueryAccount,
} from '../auth/account-scope';
import { getEmailAttachmentDownloadUrl } from './attachment';

type MailFile = Pick<
  Attachment,
  'db_id' | 'filename' | 'mime_type' | 'size_bytes'
>;

// Match DSS PrivateFileType. The server validates the bytes and decides
// whether this workspace has an Office converter.
const PRIVATE_TYPES = new Set([
  'pdf',
  'docx',
  'pptx',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
]);
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export function privateAttachmentType(attachment: MailFile) {
  if ((attachment.size_bytes ?? 0) > MAX_UPLOAD_BYTES) return;
  const extension = fileExtension(attachment.filename ?? undefined);
  const mime = attachment.mime_type?.split(';')[0].trim().toLowerCase();
  const type =
    extension || (mime && blockAcceptedMimetypeToFileExtension[mime]);
  return type && PRIVATE_TYPES.has(type) ? type : undefined;
}

async function uploadAttachment(
  account: QueryAccount,
  url: URL,
  name: string,
  fileType: string,
  span: Span
) {
  const bytes = await span.span('email.attachment.private_download', () =>
    throwOnErr(() =>
      fetchPresignedBlobWithProgress(
        url.href,
        () => {},
        { mode: 'same-origin', redirect: 'error' },
        MAX_UPLOAD_BYTES
      )
    )
  );
  assertQueryAccount(account);
  const file = new File([bytes], name, {
    type: blockAcceptedFileExtensionToMimeType[fileType],
  });
  return span.span('email.attachment.private_upload', async (upload) => {
    upload.setAttr('attachment.size_bytes', file.size);
    const result = await uploadFile(file, 'dss', {
      fileType,
      hideProgressIndicator: true,
      skipAnalytics: true,
    });
    if (result.failed || result.type !== 'document') {
      throw new Error('Attachment upload failed');
    }
    upload.setAttr('document.id', result.documentId);
    return result.documentId;
  });
}

/** Private Drive accepts browser uploads, not the hosted internal mail import.
 * Keep only the resulting id for this thread view and login. Even on a repeat
 * open, ask Mail to authorize the attachment before using the copy. */
export function createPrivateAttachmentCopy() {
  const copies = new Map<string, Promise<string>>();

  return (attachment: MailFile, fileType: string, span: Span) =>
    catchToResult(async () => {
      const account = currentQueryAccount();
      assertQueryAccount(account);
      const url = new URL(
        await getEmailAttachmentDownloadUrl(attachment.db_id),
        location.origin
      );
      assertQueryAccount(account);
      if (
        url.origin !== location.origin ||
        !/^\/email\/selfhost\/files\/[\w-]+$/.test(url.pathname)
      ) {
        throw new Error('Invalid attachment URL');
      }

      const key = `${account.session}:${account.userId}:${attachment.db_id}`;
      let copy = copies.get(key);
      span.setAttr('attachment.copy_reused', !!copy);
      if (!copy) {
        const name = attachment.filename || `attachment.${fileType}`;
        copy = uploadAttachment(account, url, name, fileType, span);
        copies.set(key, copy);
      }
      const documentId = await copy.catch((error) => {
        copies.delete(key);
        throw error;
      });
      assertQueryAccount(account);
      return documentId;
    });
}
