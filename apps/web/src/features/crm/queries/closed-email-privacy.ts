import type { CrmContext } from '../context/crm-context';

/**
 * Email privacy for an installation that serves only the sharing policy. A
 * self-hosted gateway keeps the mailbox and blacklist routes closed, so this
 * never sends a request; `closed` tells the settings page to work from the
 * policy alone.
 */
export function createClosedEmailPrivacySource(): ReturnType<
  CrmContext['createEmailPrivacy']
> {
  const query = {
    data: undefined,
    isPending: false,
    isSuccess: false,
    isLoading: false,
    isError: false,
    refetch: () => Promise.resolve(),
  };
  const refuse = () =>
    Promise.reject(new Error('Email privacy changes are closed here'));
  return {
    closed: true,
    query,
    update: {
      isPending: false,
      mutate: (_change, options) => {
        options?.onError?.(new Error('Email privacy changes are closed here'));
        options?.onSettled?.();
      },
      mutateAsync: refuse,
    },
    createExcludedThreads: () => query,
  };
}
