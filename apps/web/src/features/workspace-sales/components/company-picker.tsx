import { t } from '@app/lib/i18n';
import { isMobile } from '@core/mobile/isMobile';
import SearchIcon from '@icon/system/regular/magnifying-glass.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Dialog, InputGroup, Panel } from '@ui';
import { createSignal, For, onMount, Show } from 'solid-js';
import { type CompanyChoice, useSalesHost } from '../context/sales-host';

/** Asks which CRM company something is for. */
export function CompanyPicker(props: {
  title: string;
  isPending: boolean;
  onChoose: (company: CompanyChoice) => void;
  onClose: () => void;
}) {
  const host = useSalesHost();
  const [search, setSearch] = createSignal('');
  const { companies, isLoading } = host.searchCompanies(search);
  let input: HTMLInputElement | undefined;
  onMount(() => input?.focus());
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      position="center"
      class={isMobile() ? undefined : 'w-120 max-w-[calc(100vw-2rem)]'}
    >
      <Panel
        depth={2}
        class={
          isMobile() ? 'text-ink' : 'h-[min(560px,80dvh)] rounded-xl text-ink'
        }
      >
        <Panel.Header class="gap-1 px-2 mobile:px-5">
          <Dialog.CloseButton as={Button} variant="ghost" size="icon-sm">
            <XIcon class="pointer-events-none size-3.5 shrink-0 touch:size-6" />
          </Dialog.CloseButton>
          <Dialog.Title as="span" class="m-0 p-0 text-sm font-medium">
            {props.title}
          </Dialog.Title>
        </Panel.Header>
        <Panel.Toolbar class="p-3">
          <InputGroup size="lg">
            <InputGroup.Addon>
              <SearchIcon class="size-4" />
            </InputGroup.Addon>
            <InputGroup.Input
              ref={input}
              type="search"
              aria-label={t('sales.searchCompany')}
              placeholder={t('sales.searchCompany')}
              value={search()}
              onInput={(event) => setSearch(event.currentTarget.value)}
            />
          </InputGroup>
        </Panel.Toolbar>
        <Panel.Body scroll={!isMobile()} class="p-2">
          <For
            each={companies()}
            fallback={
              <p class="px-3 py-4 text-sm text-ink/60" role="status">
                {isLoading()
                  ? t('sales.searching')
                  : t('sales.noCompany', { search: search().trim() })}
              </p>
            }
          >
            {(company) => (
              <button
                type="button"
                disabled={props.isPending}
                class="flex w-full items-baseline gap-3 rounded-lg px-3 py-2.5 text-left outline-none hover:bg-hover keyboard:focus-visible:ring-2 keyboard:focus-visible:ring-inset keyboard:focus-visible:ring-accent"
                onClick={() => props.onChoose(company)}
              >
                <span class="min-w-0 flex-1 truncate">{company.name}</span>
                <Show when={company.domain}>
                  <span class="shrink-0 text-sm text-ink/60">
                    {company.domain}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </Panel.Body>
        <Dialog.Footer class="px-5 py-3">
          <Button
            variant="ghost"
            onClick={() => {
              props.onClose();
              host.createCompany();
            }}
          >
            <PlusIcon class="size-4" />
            {t('sales.newCompany')}
          </Button>
        </Dialog.Footer>
      </Panel>
    </Dialog>
  );
}
