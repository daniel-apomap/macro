import { preloadFileViewer } from '@app/components/entity-detail/preload-file-viewer';
import { beginInteraction } from '@app/observability/flow';
import { useSplitLayout } from '@components/app/split-layout/layout';
import { toast } from '@core/component/Toast/Toast';
import { fileTypeToBlockName } from '@core/constant/allBlocks';
import { startFileDownload } from '@core/util/createFileDownload';
import { fireAndForget } from '@core/util/fireAndForget';
import { type Span, Telemetry } from '@macro-inc/observability';
import { emailAttachmentDownloadSource } from '@queries/email/attachment-download';
import { getEmailAttachmentDocument } from '@queries/email/integration';
import {
  createPrivateAttachmentCopy,
  privateAttachmentType,
} from '@queries/email/private-attachment';
import {
  discardPrefetchedDocumentFile,
  prefetchDocumentFile,
} from '@queries/storage/binary-document';
import { FileTypeMap } from '@service-storage/fileTypeMap';
import type { FileType } from '@service-storage/generated/schemas/fileType';
import { type EmailAttachment, isCalendarFile } from './core/email-message';

type AttachmentViewer = ReturnType<typeof attachmentBlockName>;

function attachmentBlockName(attachment: EmailAttachment) {
  const fileType = Object.values(FileTypeMap).findLast(
    (type) => type.mime === attachment.mime_type
  )?.extension;
  return fileType ? fileTypeToBlockName(fileType as FileType) : 'unknown';
}

/**
 * Save an attachment through its authorized download URL. No Drive document
 * is created, so nothing lands in the viewer's files unless they ask for it.
 */
export async function downloadEmailAttachment(attachment: EmailAttachment) {
  await startFileDownload(emailAttachmentDownloadSource(attachment));
}

/** Viewers that load the file's bytes before showing it, so a head start helps. */
const PREFETCHED_VIEWERS: readonly AttachmentViewer[] = ['image', 'pdf'];

export function createEmailAttachmentOpener() {
  const { openWithSplit } = useSplitLayout();
  const privateCopy = createPrivateAttachmentCopy();

  // The viewer's code loads while the Drive copy is found (or made), and the
  // file starts loading as soon as the copy's id returns, so neither waits
  // for the split to open.
  const openInViewer = async (
    attachment: EmailAttachment,
    privateType: string | undefined,
    blockName: AttachmentViewer,
    span: Span
  ) => {
    fireAndForget(preloadFileViewer(blockName), 'email-attachment');
    const response = await span.span(
      'email.attachment.document',
      async (phase) => {
        phase.setAttr('email.attachment_id', attachment.db_id);
        const copy = privateType
          ? await privateCopy(attachment, privateType, phase)
          : (await getEmailAttachmentDocument(attachment.db_id)).map(
              (document) => document.document_id
            );
        if (copy.isErr()) phase.error('Attachment document unavailable');
        return copy;
      }
    );
    if (response.isErr()) {
      span.error('Attachment unavailable');
      toast.failure('Attachment unavailable', {
        subtext: 'Please try again',
      });
      return Telemetry.error(
        new Error('Failed to get or create attachment document id')
      );
    }
    const documentId = response.value;

    if (PREFETCHED_VIEWERS.includes(blockName))
      prefetchDocumentFile(documentId, span);

    const opened = openWithSplit(
      { type: blockName, id: documentId },
      { preferNewSplit: true }
    );
    // A split already showing the file is focused, not loaded again.
    if (opened.status === 'reused' || opened.status === 'unavailable')
      discardPrefetchedDocumentFile(documentId);
  };

  const openAttachment = async (attachment: EmailAttachment) => {
    if (attachment.reference_url) {
      window.open(attachment.reference_url, '_blank', 'noopener,noreferrer');
      return;
    }
    const dbId = attachment.db_id;
    if (!dbId) return;
    const selfHosted = import.meta.env.MODE === 'selfhost';
    const privateType = selfHosted
      ? privateAttachmentType(attachment)
      : undefined;
    // Calendar files without a rendered event and formats outside private
    // Drive's upload contract can still be saved directly from Mail.
    if (
      isCalendarFile(attachment.filename, attachment.mime_type) ||
      (selfHosted && !privateType)
    ) {
      await downloadEmailAttachment(attachment);
      return;
    }
    const blockName = privateType
      ? fileTypeToBlockName(privateType)
      : attachmentBlockName(attachment);
    // From the click to the opened viewer's paint: the navigation it commits
    // and the view it mounts join this interaction.
    const interaction = beginInteraction('email.attachment.open', {
      attributes: {
        'email.attachment_id': dbId,
        'email.attachment.viewer': blockName,
      },
    });
    try {
      await openInViewer(attachment, privateType, blockName, interaction.span);
    } finally {
      interaction.end();
    }
  };

  return openAttachment;
}
