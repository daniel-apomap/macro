/**
 * The Review tab: Proofing (Spelling) and Comments (New Comment, Delete,
 * Previous, Next, Show Comments), as in PowerPoint.
 */

import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import ArrowLeft from '@icon/system/regular/arrow-left.svg';
import ArrowRight from '@icon/system/regular/arrow-right.svg';
import ChatText from '@icon/system/regular/chat-text.svg';
import Chats from '@icon/system/regular/chats.svg';
import CheckIcon from '@icon/system/regular/check.svg';
import TextAUnderline from '@icon/system/regular/text-a-underline.svg';
import Trash from '@icon/system/regular/trash.svg';
import { Show } from 'solid-js';
import type { CommentsState } from '../../primitives/create-comments';
import {
  PopoverItem,
  RibbonGroup,
  RibbonPopover,
  RibbonTextButton,
} from './controls';
import { useRibbon } from './ribbon';

/** What the Review tab drives (Insert ▸ Comment uses it too). */
export interface ReviewEnv {
  comments: CommentsState;
  /** Opens the Spelling pane (F7). */
  spelling: () => void;
}

export function ReviewTab() {
  const env = useRibbon();
  const ro = env.readonly;
  return (
    <Show when={env.review}>
      {(review) => {
        const c = () => review().comments;
        const none = () => c().threads().length === 0;
        return (
          <>
            <RibbonGroup label={t('slideRibbon.proofing')}>
              <RibbonTextButton
                aria-label={t('slideRibbon.spelling')}
                tooltip={t('slideRibbon.spellingShortcut')}
                disabled={ro()}
                data-testid="pptx-review-spelling"
                onClick={() => review().spelling()}
              >
                <TextAUnderline />
                {t('slideRibbon.spelling')}
              </RibbonTextButton>
            </RibbonGroup>
            <RibbonGroup label={t('slidesEditor.comments')}>
              <RibbonTextButton
                aria-label={t('slidesEditor.newComment')}
                tooltip={t('slidesEditor.newCommentShortcut')}
                disabled={ro()}
                data-testid="pptx-review-new-comment"
                onClick={() => c().newComment()}
              >
                <ChatText />
                {t('slidesEditor.newComment')}
              </RibbonTextButton>
              <RibbonPopover
                label={t('slideRibbon.delete')}
                text={t('slideRibbon.delete')}
                icon={<Trash class="size-4" />}
                disabled={ro() || c().count() === 0}
                testId="pptx-review-delete"
              >
                {(close) => (
                  <div class="flex min-w-72 max-w-[22rem] flex-col">
                    <PopoverItem
                      label={t('slideRibbon.delete')}
                      testId="pptx-review-delete-comment"
                      disabled={none()}
                      onClick={() => {
                        close();
                        fireAndForget(c().deleteCurrent(), 'pptx-editor');
                      }}
                    />
                    <PopoverItem
                      label={t('slideRibbon.deleteSlideComments')}
                      testId="pptx-review-delete-slide"
                      disabled={none()}
                      onClick={() => {
                        close();
                        fireAndForget(c().deleteAll('slide'), 'pptx-editor');
                      }}
                    />
                    <PopoverItem
                      label={t('slideRibbon.deletePresentationComments')}
                      testId="pptx-review-delete-all"
                      onClick={() => {
                        close();
                        fireAndForget(
                          c().deleteAll('presentation'),
                          'pptx-editor'
                        );
                      }}
                    />
                  </div>
                )}
              </RibbonPopover>
              <RibbonTextButton
                aria-label={t('slideRibbon.previous')}
                tooltip={t('slideRibbon.previousComment')}
                disabled={c().count() === 0}
                data-testid="pptx-review-previous"
                onClick={() => c().previous()}
              >
                <ArrowLeft />
                {t('slideRibbon.previous')}
              </RibbonTextButton>
              <RibbonTextButton
                aria-label={t('slidesEditor.next')}
                tooltip={t('slideRibbon.nextComment')}
                disabled={c().count() === 0}
                data-testid="pptx-review-next"
                onClick={() => c().next()}
              >
                <ArrowRight />
                {t('slidesEditor.next')}
              </RibbonTextButton>
              <RibbonTextButton
                aria-label={t('slideRibbon.showComments')}
                tooltip={t('slideRibbon.showCommentsPane')}
                aria-pressed={c().paneOpen()}
                data-testid="pptx-review-show-comments"
                onClick={() => c().togglePane()}
              >
                <Chats />
                {t('slideRibbon.showComments')}
              </RibbonTextButton>
              <RibbonPopover
                label={t('slideRibbon.commentDisplay')}
                icon={
                  <span class="sr-only">{t('slideRibbon.commentDisplay')}</span>
                }
                testId="pptx-review-show-menu"
                placement="bottom-end"
              >
                {(close) => (
                  <div class="flex w-48 flex-col">
                    <PopoverItem
                      label={t('slideRibbon.commentsPane')}
                      icon={
                        c().paneOpen() ? (
                          <CheckIcon class="size-3.5" />
                        ) : undefined
                      }
                      active={c().paneOpen()}
                      onClick={() => {
                        close();
                        c().togglePane();
                      }}
                    />
                    <PopoverItem
                      label={t('slideRibbon.showMarkup')}
                      testId="pptx-review-show-markup"
                      icon={
                        c().markup() ? (
                          <CheckIcon class="size-3.5" />
                        ) : undefined
                      }
                      active={c().markup()}
                      onClick={() => {
                        close();
                        c().setMarkup(!c().markup());
                      }}
                    />
                  </div>
                )}
              </RibbonPopover>
            </RibbonGroup>
          </>
        );
      }}
    </Show>
  );
}
