import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { createSignal } from 'solid-js';
import { DialogFrame } from '../components/dialog-frame';
import { Field } from '../components/fields';
import {
  customerMailSchema,
  type Mailbox,
  type QuoteDetails,
  type Settings,
} from '../core/quote';
import { followUpMail, offerMail } from '../core/quote-mail';
import { refusalText } from '../core/refusals';
import { useSendCustomerMail } from '../queries/quotes';
import { copyOf } from './editor';

/** Capture exactly what the person reviews. A refresh while writing must not
 * silently change the recipient, sender, price or version they approve. */
export function CustomerMail(props: {
  quote: QuoteDetails;
  settings: Settings;
  mailbox: Mailbox;
  offer?: { settingsRevision: number; catalogRevision: number };
  onClose: () => void;
}) {
  const quote = copyOf(props.quote);
  const mailbox = copyOf(props.mailbox);
  const { settings, offer } = props;
  const template = offer
    ? offerMail(quote, settings)
    : followUpMail(quote, settings);
  const [subject, setSubject] = createSignal(template.subject);
  const [beforeLink, setBeforeLink] = createSignal(template.beforeLink);
  const [afterLink, setAfterLink] = createSignal(template.afterLink);
  const mail = () => ({
    subject: subject(),
    beforeLink: beforeLink(),
    afterLink: afterLink(),
  });
  const send = useSendCustomerMail();
  return (
    <DialogFrame
      title={t('sales.sendTitle', { number: quote.number })}
      detail={t('sales.viaMailDetail', {
        sender: mailbox.email,
        email: quote.recipient.email,
      })}
      canSubmit={customerMailSchema.safeParse(mail()).success}
      isPending={send.isPending}
      submitLabel={t('sales.send')}
      onClose={props.onClose}
      onSubmit={() =>
        send.mutate(
          { quote, mailbox, mail: mail(), offer },
          {
            onSuccess: props.onClose,
            onError: (error) => toast.failure(refusalText(error)),
          }
        )
      }
    >
      <Field label={t('sales.mailSubject')}>
        <input
          class="settings-input w-full"
          maxLength={200}
          value={subject()}
          onInput={(event) => setSubject(event.currentTarget.value)}
        />
      </Field>
      <Field label={t('sales.mailMessage')}>
        <textarea
          class="settings-input min-h-28 w-full py-2"
          maxLength={8000}
          value={beforeLink()}
          onInput={(event) => setBeforeLink(event.currentTarget.value)}
        />
      </Field>
      <span class="text-sm text-accent">{t('sales.mailLink')}</span>
      <textarea
        class="settings-input min-h-32 w-full py-2"
        aria-label={t('sales.mailClosing')}
        maxLength={8000}
        value={afterLink()}
        onInput={(event) => setAfterLink(event.currentTarget.value)}
      />
      {offer && <span class="text-sm text-ink/60">{quote.number}.pdf</span>}
    </DialogFrame>
  );
}
