import { throwOnErr } from '@core/util/result';
import { storageServiceClient } from '@service-storage/client';

/** A CRM company with its contacts, as they are now. */
export const readCompany = (companyId: string) =>
  throwOnErr(() => storageServiceClient.getCompany({ companyId }));
