import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { createSignal, onCleanup } from 'solid-js';
import type {
  AuthContext,
  AuthIntent,
  VerifyCodeResult,
} from '../context/auth-context';
import { isCompleteCode, RESEND_AFTER_SECONDS } from '../core/email-code';

export type LoginStep = 'choose' | 'email' | 'verify';

type VerifyFailure = Exclude<VerifyCodeResult['t'], 'verified'>;

const VERIFY_ERRORS = {
  'invalid-code': {
    english: 'Invalid code.',
    key: 'workspaceAccount.invalidCode',
  },
  'rate-limited': {
    english: 'Too many attempts. Wait a minute, then try again.',
    key: 'workspaceAccount.tooManyAttempts',
  },
  failed: {
    english: 'Unable to perform verification.',
    key: 'workspaceAccount.verifyCodeFailed',
  },
} as const satisfies Record<VerifyFailure, { english: string; key: string }>;

type SendError = { message: string; kind: 'fallback' | 'send' };

type EmailLoginCapabilities = Pick<
  AuthContext,
  | 'session'
  | 'sendEmailCode'
  | 'verifyEmailCode'
  | 'completeLogin'
  | 'identify'
  | 'track'
>;

/**
 * Sign-in by emailed one-time code (or, for a few accounts, a password):
 * choose a method, send the code, verify it, then refresh the session.
 */
export function createEmailLogin(
  context: EmailLoginCapabilities,
  options: {
    intent: AuthIntent;
    initialEmail?: string;
    /** Send the code for `initialEmail` right away (dev persona links). */
    autoStart?: boolean;
    /**
     * After the one-time code is verified, before `completeLogin` swaps the
     * page. May return a rollback callback invoked if completion fails.
     */
    onEmailCodeVerified?: () => (() => void) | void;
    /** After a verified sign-in, before the session swaps the page. */
    onVerified?: () => void;
    /** A provider sign-in just failed: open on the email step and say why. */
    fallbackNotice?: string;
  }
) {
  const [step, setStep] = createSignal<LoginStep>(
    options.initialEmail || options.fallbackNotice ? 'email' : 'choose'
  );
  const [email, setEmail] = createSignal(options.initialEmail ?? '');
  const [password, setPassword] = createSignal('');
  const [passwordRequired, setPasswordRequired] = createSignal(false);
  const [sending, setSending] = createSignal(false);
  const [sendError, setSendError] = createSignal<SendError | undefined>(
    options.fallbackNotice
      ? { kind: 'fallback', message: options.fallbackNotice }
      : undefined
  );
  const [code, setCode] = createSignal('');
  const [verifying, setVerifying] = createSignal(false);
  const [verifyError, setVerifyError] = createSignal<VerifyFailure>();
  const [resendIn, setResendIn] = createSignal(0);

  let attempt = 0;
  let verifiedAttempt: number | undefined;
  const resetAttempt = () => {
    attempt += 1;
    verifiedAttempt = undefined;
  };

  let countdown: ReturnType<typeof setInterval> | undefined;
  const startResendCountdown = () => {
    clearInterval(countdown);
    setResendIn(RESEND_AFTER_SECONDS);
    countdown = setInterval(() => {
      setResendIn((seconds) => Math.max(0, seconds - 1));
      if (resendIn() === 0) clearInterval(countdown);
    }, 1000);
  };
  onCleanup(() => clearInterval(countdown));

  const finish = async () => {
    await context.completeLogin();
    const session = context.session();
    if (session.t === 'signed-in') {
      context.track('login', { method: 'email' });
      context.identify(session.user);
    }
    options.onVerified?.();
  };

  const verify = async (value = code()) => {
    const address = email();
    if (verifying() || !isCompleteCode(value) || !address) return;
    setVerifying(true);
    setVerifyError();
    const currentAttempt = attempt;
    if (verifiedAttempt !== currentAttempt) {
      const result = await context.verifyEmailCode({
        email: address,
        code: value,
      });
      if (attempt !== currentAttempt) {
        setVerifying(false);
        return;
      }
      if (result.t !== 'verified') {
        setVerifying(false);
        // A rejected code must not spend another attempt on Verify.
        if (result.t === 'invalid-code') setCode('');
        setVerifyError(result.t);
        return;
      }
      // The one-time code is consumed even if local session cleanup fails.
      // Only this attempt may retry completion without verifying it again.
      verifiedAttempt = currentAttempt;
    }
    const rollback = options.onEmailCodeVerified?.();
    try {
      await finish();
    } catch (error) {
      rollback?.();
      setVerifying(false);
      throw error;
    }
  };

  /** Send (or resend) the code; reports whether a code went out. */
  const send = async (): Promise<boolean> => {
    const address = email().trim();
    if (sending() || !address) return false;
    resetAttempt();
    setSending(true);
    setSendError();
    try {
      const result = await context.sendEmailCode({
        email: address,
        password: passwordRequired() ? password() : undefined,
        isAgent: options.intent === 'agent-signup',
      });
      switch (result.t) {
        case 'code-sent':
          setEmail(address);
          setCode('');
          setStep('verify');
          startResendCountdown();
          if (result.autoCode) {
            setCode(result.autoCode);
            fireAndForget(verify(result.autoCode), 'email-login');
          }
          return true;
        case 'password-required':
          setPasswordRequired(true);
          return false;
        case 'signed-in':
          await finish();
          return false;
        case 'redirected':
          return false;
        case 'failed':
          setSendError({ kind: 'send', message: result.message });
          return false;
      }
    } finally {
      setSending(false);
    }
  };

  if (options.autoStart && options.initialEmail)
    fireAndForget(send(), 'email-login');

  return {
    step,
    email,
    setEmail: (address: string) => {
      if (address !== email()) resetAttempt();
      return setEmail(address);
    },
    password,
    setPassword,
    passwordRequired,
    sending,
    sendError: () => {
      const error = sendError();
      if (!error) return undefined;
      if (import.meta.env.MODE !== 'selfhost') return error.message;
      return error.kind === 'send'
        ? t('workspaceAccount.sendCodeFailed')
        : t('workspaceAccount.signInFailed');
    },
    code,
    setCode,
    verifying,
    verifyError: () => {
      const failure = verifyError();
      if (!failure) return undefined;
      const error = VERIFY_ERRORS[failure];
      return import.meta.env.MODE === 'selfhost' ? t(error.key) : error.english;
    },
    resendIn,
    canVerify: () => isCompleteCode(code()) && !verifying(),
    chooseEmail: () => {
      resetAttempt();
      if (options.intent !== 'login')
        context.track('sign_up_click', { method: 'email' });
      setStep('email');
    },
    submitEmail: () => fireAndForget(send(), 'email-login'),
    verify: (value?: string) => fireAndForget(verify(value), 'email-login'),
    resend: async () => {
      setVerifyError();
      // A failed resend may be retried at once; a sent one restarts the wait.
      if (!(await send())) setResendIn(0);
    },
    back: () => {
      resetAttempt();
      if (step() === 'verify') {
        setCode('');
        setVerifyError();
        setStep('email');
      } else {
        setSendError();
        setStep('choose');
      }
    },
  };
}

export type EmailLogin = ReturnType<typeof createEmailLogin>;
