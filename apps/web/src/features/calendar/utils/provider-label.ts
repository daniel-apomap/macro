import { t } from '@app/lib/i18n';
import type { Link as EmailLink } from '@service-email/generated/schemas';
import { match } from 'ts-pattern';

/**
 * The calendar an inbox carries, named for an account row. A self-hosted IMAP
 * inbox's calendar is the administrator-managed CalDAV one.
 */
export function calendarProviderLabel(provider: EmailLink['provider']): string {
  return match(provider)
    .with('GMAIL', () => t('calendar.googleCalendar'))
    .with('OUTLOOK', () => t('calendar.outlookCalendar'))
    .with('IMAP', () => t('calendar.caldavCalendar'))
    .exhaustive();
}
