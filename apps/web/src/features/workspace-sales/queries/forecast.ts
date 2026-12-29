import { salesRequest } from '@app/lib/service-clients/service-sales/sales';
import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import { z } from 'zod';
import { forecastInputSchema } from '../core/forecast';

const forecastKey = ['workspace-sales', 'forecast'] as const;

const forecastOptions = () =>
  queryOptions({
    queryKey: forecastKey,
    queryFn: ({ signal }) =>
      throwOnErr(() =>
        salesRequest('forecast', forecastInputSchema, { signal })
      ),
  });
export const useForecastQuery = () => useQuery(forecastOptions);

/** Reads the payment service again, which can take a while. */
export const useRefreshBilling = () =>
  useMutation(() => ({
    mutationFn: () =>
      throwOnErr(() =>
        salesRequest('forecast/refresh', z.object({}), {
          method: 'POST',
          body: '{}',
        })
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: forecastKey }),
  }));
