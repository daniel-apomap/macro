import { t } from '@app/lib/i18n';
import { useGoToLocation } from '@block-pdf/signal/tab';
import ArrowSquareOut from '@icon/system/regular/arrow-square-out.svg';
import { styled } from 'solid-styled-components';
import type Reference from '../../model/Reference';
import type Term from '../../model/Term';

const IconButton = styled.button`
  flex-basis: 28px;
  width: 28px;
  min-width: 28px;
  display: flex;
  justify-content: flex-end;
  align-self: flex-start;
  line-height: 0px;
`;

export function OpenRefInNewTabIcon(props: { reference: Reference | Term }) {
  const goToLocation = useGoToLocation();

  return (
    <IconButton
      type="button"
      aria-label={t('nav.openInNewTab')}
      on:click={(event) => {
        event.stopPropagation();
        goToLocation({
          pageIndex: props.reference.pageNum,
          yPos: props.reference.yPos,
          callout: 40,
          newTab: true,
        });
      }}
    >
      <ArrowSquareOut aria-hidden="true" class="icon size-[1.5em]" />
    </IconButton>
  );
}
