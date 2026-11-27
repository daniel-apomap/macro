import type { QueryAccount } from '@queries/auth/account-scope';

export const workspaceSavedViewsKey = (account: QueryAccount) =>
  ['workspace-saved-views', account.userId, account.session] as const;
