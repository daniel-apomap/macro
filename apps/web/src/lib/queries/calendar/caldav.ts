import { caldavCalendarsAvailable } from '@core/email-link/workspace-managed';
import { throwOnErr } from '@core/util/result';
import type { CalDavAccount } from '@service-calendar/generated/schemas/calDavAccount';
import type { DeliveryFailure as CalDavDeliveryFailure } from '@service-calendar/generated/schemas/deliveryFailure';
import { emailClient } from '@service-email/client';
import type { Link as EmailLink } from '@service-email/generated/schemas';
import { useMutation, useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { assertQueryAccount, type QueryAccount } from '../auth/account-scope';
import { useQueryAccount } from '../auth/use-query-account';
import { queryClient } from '../client';
import { calendarKeys } from './keys';

export type { CalDavAccount, CalDavDeliveryFailure };

function caldavAccountsQueryOptions(account: QueryAccount | undefined) {
  return {
    queryKey: calendarKeys.caldavAccounts(account?.userId).queryKey,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      assertQueryAccount(account);
      const accounts = await throwOnErr(() =>
        emailClient.listCalDavAccounts(signal)
      );
      assertQueryAccount(account);
      return accounts;
    },
    enabled: !!account,
  };
}

function caldavDeliveryFailuresQueryOptions(account: QueryAccount | undefined) {
  return {
    queryKey: calendarKeys.caldavDeliveryFailures(account?.userId).queryKey,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      assertQueryAccount(account);
      const failures = await throwOnErr(() =>
        emailClient.listCalDavDeliveryFailures(signal)
      );
      assertQueryAccount(account);
      return failures;
    },
    enabled: !!account,
  };
}

/**
 * The viewer's administrator-managed CalDAV calendar accounts, one per IMAP
 * inbox that has a calendar; empty while loading or failed. Only the
 * self-hosted calendar build has them, and only it asks: the check is a build
 * constant, so the hooks below it run either always or never.
 */
export function useCalDavAccounts(): Accessor<CalDavAccount[]> {
  if (!caldavCalendarsAvailable) return () => [];
  const account = useQueryAccount();
  const query = useQuery(() => caldavAccountsQueryOptions(account()));
  return () => (query.isSuccess ? query.data : []);
}

/**
 * The viewer's invitation mail that could not be delivered lately, for the
 * event it was about. Call it only in the self-hosted calendar build.
 */
export function useCalDavDeliveryFailuresQuery() {
  const account = useQueryAccount();
  return useQuery(() => caldavDeliveryFailuresQueryOptions(account()));
}

/** Queues an undelivered invitation message again. */
export function useRetryCalDavDeliveryMutation() {
  return useMutation(() => ({
    mutationFn: (failure: CalDavDeliveryFailure) =>
      throwOnErr(() => emailClient.retryCalDavDeliveryFailure(failure.id)),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: calendarKeys.caldavDeliveryFailures._def,
      }),
  }));
}

/**
 * A sync of a CalDAV inbox (`refresh_calendar` `synced`) can change its
 * account's status and settle or add delivery failures, so both are read
 * again. Syncs of other inboxes leave them alone.
 */
export function invalidateCalDavQueries(linkId: string): void {
  if (!caldavCalendarsAvailable) return;
  const known = queryClient
    .getQueriesData<CalDavAccount[]>({
      queryKey: calendarKeys.caldavAccounts._def,
    })
    .some(([, accounts]) =>
      accounts?.some((account) => account.linkId === linkId)
    );
  if (!known) return;
  queryClient.invalidateQueries({
    queryKey: calendarKeys.caldavAccounts._def,
  });
  queryClient.invalidateQueries({
    queryKey: calendarKeys.caldavDeliveryFailures._def,
  });
}

/**
 * Whether an inbox carries a calendar: every Google and Microsoft inbox does,
 * an IMAP inbox only when its administrator set up a CalDAV calendar for it.
 */
export function linkHasCalendar(
  link: Pick<EmailLink, 'id' | 'provider'>,
  caldavAccounts: readonly Pick<CalDavAccount, 'linkId'>[]
): boolean {
  return (
    link.provider !== 'IMAP' ||
    caldavAccounts.some((account) => account.linkId === link.id)
  );
}
