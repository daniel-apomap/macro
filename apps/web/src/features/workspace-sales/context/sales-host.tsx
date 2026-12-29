import { createAssertedContextProvider } from '@core/context/createContext';
import type { Accessor } from 'solid-js';
import type { StockTab } from '../core/areas';
import type { Recipient } from '../core/quote';

export type CompanyChoice = { id: string; name: string; domain?: string };

export type SalesMail = {
  to: string;
  subject: string;
  body: string;
  attachments: File[];
};

/**
 * What the sales views need from the rest of the app: where to go, the CRM's
 * companies and the mail composer. `sales-host-adapter.tsx` supplies it.
 */
export type SalesHost = {
  openQuotes: () => void;
  openQuote: (quoteId: string) => void;
  openCompany: (companyId: string) => void;
  openStock: (tab?: StockTab) => void;
  openOrder: (orderId: string) => void;
  openSettings: () => void;
  /** Opens the CRM's own form for a new company. */
  createCompany: () => void;
  searchCompanies: (search: Accessor<string>) => {
    companies: Accessor<CompanyChoice[]>;
    isLoading: Accessor<boolean>;
  };
  /** The company's name and its likeliest contact, as far as the CRM knows. */
  readRecipient: (
    companyId: string
  ) => Promise<Pick<Recipient, 'company' | 'contact' | 'email'>>;
  composeMail: (mail: SalesMail) => void;
};

export const [SalesHostProvider, useSalesHost] = createAssertedContextProvider(
  'SalesHost',
  (props: { host: SalesHost }) => props.host
);
