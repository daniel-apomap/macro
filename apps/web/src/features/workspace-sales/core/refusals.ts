import { type TranslationKey, t } from '@app/lib/i18n';
import { ThrownResultError } from '@core/util/result';

/** Refusals of the sales service, in words for people. */
const texts: Record<string, TranslationKey> = {
  no_permission: 'sales.refusedPermission',
  quote_changed: 'sales.refusedQuoteChanged',
  settings_changed: 'sales.refusedSettingsChanged',
  seller_missing: 'sales.refusedSellerMissing',
  mailbox_unavailable: 'sales.mailboxUnavailable',
  email_missing: 'sales.noEmail',
  address_missing: 'sales.refusedAddressMissing',
  nothing_chosen: 'sales.refusedNothingChosen',
  expired: 'sales.refusedExpired',
  wrong_date: 'sales.refusedDate',
  was_sent: 'sales.refusedWasSent',
  channel_failed: 'sales.refusedChannel',
  wrong_image: 'sales.refusedImage',
  order_changed: 'sales.refusedOrderChanged',
  not_in_stock: 'sales.refusedNotInStock',
  serials_missing: 'sales.refusedSerialsMissing',
  serial_taken: 'sales.refusedSerialTaken',
  product_in_use: 'sales.refusedProductInUse',
  dhl_missing: 'sales.refusedDhlMissing',
  dhl_refused: 'sales.refusedDhl',
  billing_refused: 'sales.refusedBilling',
  billing_unreachable: 'sales.refusedBillingAway',
  dhl_unreachable: 'sales.refusedDhlAway',
  dhl_sign_in: 'sales.refusedDhlSignIn',
  crm_failed: 'sales.refusedCrm',
  name_taken: 'sales.refusedNameTaken',
  device_changed: 'sales.refusedDeviceChanged',
};

export function refusalCode(error: unknown): string | undefined {
  return error instanceof ThrownResultError ? error.errors[0]?.code : undefined;
}

/** Why something did not work, or that it did not. */
export function refusalText(error: unknown): string {
  const code = refusalCode(error);
  const text = t(texts[code ?? ''] ?? 'sales.failed');
  // DHL names the line of the address or parcel it does not accept.
  const reason =
    code === 'dhl_refused' && error instanceof ThrownResultError
      ? error.errors[0]?.message
      : undefined;
  return reason ? `${text} ${reason}` : text;
}
