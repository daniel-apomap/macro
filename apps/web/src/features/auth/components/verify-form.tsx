import { t } from '@app/lib/i18n';
import ArrowLeft from '@icon/system/regular/arrow-left.svg';
import ArrowRight from '@icon/system/regular/arrow-right.svg';
import { Show } from 'solid-js';
import { AuthButton, FormError } from './form-fields';
import { OtpInput } from './otp-input';

export function VerifyForm(props: {
  email: string;
  code: string;
  verifying: boolean;
  canVerify: boolean;
  resendIn: number;
  resending: boolean;
  error?: string;
  onCodeInput: (value: string) => void;
  onVerify: (code?: string) => void;
  onResend: () => void;
  onBack: () => void;
}) {
  const selfhost = import.meta.env.MODE === 'selfhost';

  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        props.onVerify();
      }}
    >
      <p class="wrap-anywhere text-xs text-ink-muted leading-snug">
        {selfhost ? (
          t('workspaceAccount.codeInstructions', { email: props.email })
        ) : (
          <>
            Enter the verification code we sent to{' '}
            <span class="text-ink font-medium break-all">{props.email}</span>.
          </>
        )}
      </p>
      <OtpInput
        // The self-hosted sign-in service issues six-digit codes.
        length={selfhost ? 6 : undefined}
        value={props.code}
        disabled={props.verifying}
        onInput={props.onCodeInput}
        onComplete={(code) => props.onVerify(code)}
      />
      <p class="text-center text-xs text-ink-muted" aria-live="polite">
        {selfhost
          ? t('workspaceAccount.noCodeReceived')
          : "Didn't receive a code?"}{' '}
        <button
          type="button"
          onClick={() => props.onResend()}
          disabled={props.resending || props.verifying || props.resendIn > 0}
          class="font-medium text-ink transition-colors hover:text-ink-muted disabled:text-ink-extra-muted"
        >
          <Show
            when={props.resendIn > 0}
            fallback={selfhost ? t('workspaceAccount.resend') : 'Resend'}
          >
            {selfhost
              ? t('workspaceAccount.resendCountdown', {
                  seconds: props.resendIn,
                })
              : `Resend (${props.resendIn})`}
          </Show>
        </button>
      </p>
      <FormError message={props.error} />
      <AuthButton type="submit" disabled={!props.canVerify}>
        {selfhost ? t('workspaceAccount.verify') : 'Verify'}
        <ArrowRight class="size-5 shrink-0" />
      </AuthButton>
      <AuthButton variant="secondary" onClick={props.onBack}>
        <ArrowLeft class="size-5 shrink-0" />
        {selfhost ? t('workspaceAccount.changeEmail') : 'Change email'}
      </AuthButton>
    </form>
  );
}
