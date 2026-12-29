import { useNavigate } from '@app/lib/split-router';
import {
  salesQuoteRoute,
  salesSplitRoute,
  stockOrderRoute,
  stockSplitRoute,
} from '@app/routes/routes';
import { useSplitLayout } from '@components/app/split-layout/layout';
import { useSettingsState } from '@core/constant/SettingsState';
import { fireAndForget } from '@core/util/fireAndForget';
import { createMemo, type ParentProps } from 'solid-js';
import { openCreateCompanyModal } from '../crm/creation-adapter';
import {
  useCrmCompanyPickerSearch,
  useQuickAccessCrmCompaniesQuery,
} from '../crm/crm-search';
import {
  type CompanyChoice,
  type SalesHost,
  SalesHostProvider,
  type SalesMail,
} from './context/sales-host';
import { readCompany } from './queries/company';
import { stockTabSearch, stockTabSearchCodec } from './sales-search';

/** Enough to recognise a company someone opened lately. */
const suggestionCount = 30;

function useCompanyChoices(search: () => string) {
  const suggestions = useQuickAccessCrmCompaniesQuery();
  const found = useCrmCompanyPickerSearch(search);
  const companies = createMemo((): CompanyChoice[] => {
    const text = search().trim().toLocaleLowerCase();
    const known = suggestions
      .companies()
      .filter(
        ({ name, domains }) =>
          name.toLocaleLowerCase().includes(text) ||
          domains.some(({ domain }) => domain.includes(text))
      );
    const all = new Map(
      [...known, ...found.companies()].map((company) => [
        company.id,
        {
          id: company.id,
          name: company.name,
          domain: company.domains[0]?.domain,
        },
      ])
    );
    return [...all.values()].slice(0, text ? undefined : suggestionCount);
  });
  return {
    companies,
    isLoading: () => found.isLoading() || suggestions.query.isLoading,
  };
}

async function readRecipient(companyId: string) {
  const company = await readCompany(companyId);
  // The contact the team heard from last is the likeliest one to decide.
  const contact = company.contacts
    .filter(({ hidden, email }) => !hidden && email)
    .sort((a, b) => b.lastInteraction.localeCompare(a.lastInteraction))[0];
  return {
    company: company.name ?? company.domains[0]?.domain ?? '',
    contact: contact?.name ?? '',
    email: contact?.email ?? '',
  };
}

function createAppSalesHost(): SalesHost {
  const navigate = useNavigate();
  const layout = useSplitLayout();
  const settings = useSettingsState();
  const go = (result: ReturnType<typeof navigate>) =>
    fireAndForget(result, 'sales-navigation');
  return {
    openQuotes: () => go(navigate({ route: salesSplitRoute, params: {} })),
    openQuote: (quoteId) =>
      go(navigate({ route: salesQuoteRoute, params: { quoteId } })),
    openCompany: (id) => layout.openWithSplit({ type: 'company', id }),
    openStock: (tab = 'orders') =>
      go(
        navigate(
          { route: stockSplitRoute, params: {} },
          {
            search: {
              [stockTabSearch.namespace]: stockTabSearchCodec.serialize({
                tab,
              }),
            },
          }
        )
      ),
    openOrder: (orderId) =>
      go(navigate({ route: stockOrderRoute, params: { orderId } })),
    openSettings: () => settings.openSettings('Sales Setup'),
    createCompany: openCreateCompanyModal,
    searchCompanies: useCompanyChoices,
    readRecipient,
    composeMail: (mail: SalesMail) =>
      layout.openWithSplit(
        {
          type: 'component',
          id: 'email-compose',
          params: {
            initialTo: mail.to,
            initialSubject: mail.subject,
            initialBodyText: mail.body,
            initialAttachments: mail.attachments,
          },
          preserveParams: true,
        },
        // A composer already open holds another message.
        { preferNewSplit: true, allowDuplicate: true }
      ),
  };
}

/** Connects the sales views to the router, the CRM and the mail composer. */
export function AppSalesHost(props: ParentProps) {
  return (
    <SalesHostProvider host={createAppSalesHost()}>
      {props.children}
    </SalesHostProvider>
  );
}
