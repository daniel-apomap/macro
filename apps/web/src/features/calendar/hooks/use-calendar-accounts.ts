import { useUserId } from '@core/context/user';
import {
  calendarConsentScopes,
  calendarStoppedSyncing,
} from '@core/email-link/consent';
import {
  type CalDavAccount,
  linkHasCalendar,
  useCalDavAccounts,
} from '@queries/calendar/caldav';
import { useEmailLinksQuery } from '@queries/email/link';
import type { ConsentScopes } from '@service-auth/client';
import type { Link as EmailLink } from '@service-email/generated/schemas';
import { createMemo } from 'solid-js';

/** The one calendar action a connected account offers from the calendar view. */
type ConsentAction = 'enable' | 'reconnect' | 'turnOff';

/** A viewer-owned inbox rendered as a manageable calendar account. */
interface CalendarAccountFields {
  linkId: string;
  emailAddress: string;
  /**
   * A `reconnect` for a calendar that used to sync and lost its access, or a
   * CalDAV calendar whose password the provider refused.
   */
  stoppedSyncing: boolean;
  consentScopes: ConsentScopes;
}

/** A Google or Microsoft calendar the viewer grants access to themselves. */
export type ConsentCalendarAccount = CalendarAccountFields & {
  provider: Exclude<EmailLink['provider'], 'IMAP'>;
  action: ConsentAction;
};

/**
 * A self-hosted IMAP inbox's CalDAV calendar. It has no action of its own:
 * the administrator manages it.
 */
type ManagedCalendarAccount = CalendarAccountFields & {
  provider: 'IMAP';
  action: 'managedByAdministrator';
};

export type CalendarAccount = ConsentCalendarAccount | ManagedCalendarAccount;

/**
 * Classifies the viewer's own inboxes into one calendar action each. An inbox
 * that needs a full reconnect offers `reconnect`, whether or not its grant
 * still has calendar access, as the calendar view does; its consent asks for
 * the mailbox and calendar together. Otherwise missing calendar access — never
 * granted, declined, or turned off — offers `enable`, and an inbox that already
 * has it offers `turnOff`. An inbox whose calendar used to sync and lost its
 * capability ({@link calendarStoppedSyncing}) offers `reconnect` instead of
 * `enable`, marked `stoppedSyncing`: its events are gone until it re-grants.
 *
 * An IMAP inbox has a calendar only in the self-hosted build, where its
 * administrator manages a CalDAV calendar for it (`caldavAccounts`); it offers
 * `managedByAdministrator`, and other IMAP inboxes are dropped. Delegated
 * inboxes are dropped too: the viewer reads the owner's calendar but must not
 * enable or delete the owner's calendar from here. The viewer's primary inbox
 * sorts first; the rest keep the links list's order.
 */
export function toCalendarAccounts(
  links: readonly EmailLink[],
  userId: string | undefined,
  caldavAccounts: readonly CalDavAccount[]
): CalendarAccount[] {
  return links
    .filter(
      (link) =>
        link.macro_id === userId && linkHasCalendar(link, caldavAccounts)
    )
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .map((link) => {
      const caldav = caldavAccounts.find(
        (account) => account.linkId === link.id
      );
      if (link.provider === 'IMAP') {
        return {
          linkId: link.id,
          provider: link.provider,
          emailAddress: link.email_address,
          consentScopes: calendarConsentScopes(link),
          stoppedSyncing: caldav?.syncStatus === 'reauth_required',
          action: 'managedByAdministrator',
        };
      }
      const stoppedSyncing = calendarStoppedSyncing(link);
      return {
        linkId: link.id,
        provider: link.provider,
        emailAddress: link.email_address,
        consentScopes: calendarConsentScopes(link),
        stoppedSyncing,
        action:
          link.needs_reauth || stoppedSyncing
            ? 'reconnect'
            : link.needs_calendar_permission
              ? 'enable'
              : 'turnOff',
      };
    });
}

/** Reactive {@link toCalendarAccounts} over the current email links. */
export function useCalendarAccounts() {
  const linksQuery = useEmailLinksQuery();
  const caldavAccounts = useCalDavAccounts();
  const userId = useUserId();
  return createMemo<CalendarAccount[]>(() =>
    toCalendarAccounts(
      linksQuery.isSuccess ? linksQuery.data.links : [],
      userId(),
      caldavAccounts()
    )
  );
}

/**
 * {@link useCalendarAccounts} for callers that must not suspend: `undefined`
 * until the email links have loaded.
 */
export function useLoadedCalendarAccounts() {
  const linksQuery = useEmailLinksQuery();
  const caldavAccounts = useCalDavAccounts();
  const userId = useUserId();
  return createMemo<CalendarAccount[] | undefined>(() =>
    linksQuery.isPending || !linksQuery.data
      ? undefined
      : toCalendarAccounts(linksQuery.data.links, userId(), caldavAccounts())
  );
}
