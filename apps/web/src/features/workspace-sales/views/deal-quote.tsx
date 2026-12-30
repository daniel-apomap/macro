import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import PlusIcon from '@icon/system/regular/plus.svg';
import { Button } from '@ui';
import { createSignal, Show } from 'solid-js';
import { CompanyPicker } from '../components/company-picker';
import { useNewQuote } from './quote-list';

/** A quote that moves the pipeline entry it was started from. */
export function DealQuoteButton(props: {
  pipelineId: string;
  entryId: string;
  companyId: string | undefined;
}) {
  const newQuote = useNewQuote();
  const [isPicking, setIsPicking] = createSignal(false);
  const start = (id: string) => {
    const { pipelineId, entryId } = props;
    fireAndForget(
      newQuote.start({ id }, { deal: { pipelineId, entryId } }),
      'sales-deal'
    );
  };
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        loading={newQuote.isPending()}
        onClick={() =>
          props.companyId ? start(props.companyId) : setIsPicking(true)
        }
      >
        <PlusIcon class="size-3.5" />
        {t('sales.newQuote')}
      </Button>
      <Show when={isPicking()}>
        <CompanyPicker
          title={t('sales.quoteFor')}
          isPending={newQuote.isPending()}
          onChoose={(company) => start(company.id)}
          onClose={() => setIsPicking(false)}
        />
      </Show>
    </>
  );
}
