import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, CloudOff, Lock, Mail, RefreshCw, UserRound, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthMappedError, DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS } from '@/lib/auth';
import { hydrateSupabasePublicConfig, isSupabaseConfigured } from '@/lib/supabase';
import { BrandLogo } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';

export type AuthModalMode = 'signin' | 'register' | 'reset' | 'update-password';

interface Props {
  open: boolean;
  initialMode?: AuthModalMode;
  initialErrorCode?: string | null;
  isOnline?: boolean;
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onRegister: (name: string, email: string, password: string) => Promise<{ needsEmailConfirmation?: boolean } | void>;
  onResendConfirmation?: (email: string) => Promise<void>;
  onResetPassword?: (email: string) => Promise<void>;
  onUpdatePassword?: (newPassword: string) => Promise<void>;
}

export default function AuthModal({
  open,
  initialMode = 'signin',
  initialErrorCode = null,
  isOnline = true,
  onClose,
  onSignIn,
  onRegister,
  onResendConfirmation,
  onResetPassword,
  onUpdatePassword,
}: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [cooldownFromServer, setCooldownFromServer] = useState(false);
  const [cloudConfigured, setCloudConfigured] = useState<boolean>(() => isSupabaseConfigured());
  const wasOpenRef = useRef(false);
  const inFlightRef = useRef(false);
  const lastInitialErrorRef = useRef<string | null>(initialErrorCode);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setTimeout(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (cooldownSeconds === 0 && cooldownFromServer) {
      setCooldownFromServer(false);
    }
  }, [cooldownSeconds, cooldownFromServer]);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    const errorChangedWhileOpen = open && initialErrorCode !== lastInitialErrorRef.current;
    wasOpenRef.current = open;
    lastInitialErrorRef.current = initialErrorCode;

    if (justOpened || errorChangedWhileOpen) {
      setMode(initialMode);
      if (initialErrorCode) {
        setErrorCode(initialErrorCode);
        setError(
          tRef.current(`auth.errors.${initialErrorCode}`, {
            defaultValue: tRef.current('auth.errors.auth_err_generic'),
          })
        );
      } else {
        setErrorCode(null);
        setError(null);
      }
      setInfoNotice(null);
      setPendingConfirmationEmail(null);
      setResending(false);
      inFlightRef.current = false;
    }
  }, [open, initialMode, initialErrorCode]);

  useEffect(() => {
    if (!open) return;
    if (isOnline && !isSupabaseConfigured()) {
      void hydrateSupabasePublicConfig().then((ok) => {
        if (ok) setCloudConfigured(true);
      });
    } else {
      setCloudConfigured(isSupabaseConfigured());
    }
  }, [open, isOnline]);

  if (!open) return null;

  const formatAuthError = (err: unknown): { code: string; message: string } => {
    const code = err instanceof Error ? err.message : 'auth_err_generic';
    const retrySec = err instanceof AuthMappedError ? err.retryAfterSeconds : undefined;
    if (retrySec && retrySec > 0) {
      setCooldownSeconds(retrySec);
      setCooldownFromServer(true);
      if (code === 'auth_err_email_rate_limit') {
        return {
          code,
          message: t('auth.errors.auth_err_email_rate_limit_wait', { seconds: retrySec }),
        };
      }
      if (code === 'auth_err_rate_limit') {
        return {
          code,
          message: t('auth.errors.auth_err_rate_limit_wait', { seconds: retrySec }),
        };
      }
    }
    return {
      code,
      message: t(`auth.errors.${code}`, { defaultValue: t('auth.errors.auth_err_generic') }),
    };
  };

  const switchMode = (nextMode: AuthModalMode) => {
    if (inFlightRef.current || submitting || resending) return;
    setMode(nextMode);
    setError(null);
    setErrorCode(null);
    setInfoNotice(null);
    setPendingConfirmationEmail(null);
  };

  const handleResendClick = async () => {
    if (!onResendConfirmation || inFlightRef.current || resending || submitting || cooldownSeconds > 0) {
      return;
    }
    const targetEmail = (email.trim() || pendingConfirmationEmail || '').trim().toLowerCase();
    inFlightRef.current = true;
    setError(null);
    setErrorCode(null);
    setInfoNotice(null);
    setResending(true);
    try {
      await onResendConfirmation(targetEmail);
      setPendingConfirmationEmail(targetEmail);
      setCooldownSeconds(DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS);
      setCooldownFromServer(false);
      setInfoNotice(t('auth.resendConfirmationSent', { email: targetEmail }));
    } catch (err) {
      const formatted = formatAuthError(err);
      setErrorCode(formatted.code);
      setError(formatted.message);
    } finally {
      inFlightRef.current = false;
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting || resending) return;
    inFlightRef.current = true;
    setError(null);
    setErrorCode(null);
    setInfoNotice(null);
    setSubmitting(true);
    try {
      if (mode === 'register') {
        const outcome = await onRegister(name, email, password);
        setPassword('');
        if (outcome && outcome.needsEmailConfirmation) {
          const normalized = email.trim().toLowerCase();
          setPendingConfirmationEmail(normalized);
          setCooldownSeconds(DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS);
          setCooldownFromServer(false);
          setInfoNotice(t('auth.confirmEmailSent', { email: normalized }));
          return;
        }
        onClose();
      } else if (mode === 'signin') {
        await onSignIn(email, password);
        setPassword('');
        setPendingConfirmationEmail(null);
        onClose();
      } else if (mode === 'reset') {
        if (!onResetPassword) throw new Error('auth_err_cloud_required');
        if (cooldownSeconds > 0) return;
        await onResetPassword(email);
        setCooldownSeconds(DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS);
        setCooldownFromServer(false);
        setInfoNotice(t('auth.resetSentNotice'));
      } else if (mode === 'update-password') {
        if (!onUpdatePassword) throw new Error('auth_err_cloud_required');
        if (password !== confirmPassword) {
          throw new Error('auth_err_password_mismatch');
        }
        await onUpdatePassword(password);
        setPassword('');
        setConfirmPassword('');
        setInfoNotice(t('auth.passwordUpdatedNotice'));
        setTimeout(() => onClose(), 900);
      }
    } catch (err) {
      const formatted = formatAuthError(err);
      setErrorCode(formatted.code);
      setError(formatted.message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const showResendConfirmation =
    cloudConfigured &&
    Boolean(onResendConfirmation) &&
    mode !== 'reset' &&
    mode !== 'update-password' &&
    (Boolean(pendingConfirmationEmail) ||
      errorCode === 'auth_err_email_unconfirmed' ||
      errorCode === 'auth_err_confirmation_link_invalid');

  const titleText =
    mode === 'signin'
      ? t('auth.signInTitle')
      : mode === 'register'
        ? t('auth.registerTitle')
        : mode === 'reset'
          ? t('auth.resetTitle')
          : t('auth.updatePasswordTitle');

  const subtitleText =
    mode === 'reset'
      ? t('auth.resetSubtitle')
      : mode === 'update-password'
        ? t('auth.updatePasswordSubtitle')
        : cloudConfigured
          ? t('auth.cloudSubtitle')
          : t('auth.subtitle');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="relative my-auto max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#E3E7E1] bg-white p-6 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('scan.cancel')}
          className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-xl text-[#526058] transition hover:bg-[#F3F6F4] hover:text-[#1B2420]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <BrandLogo className="h-10 w-10" />
          <div>
            <h2 id="auth-modal-title" className="font-display text-lg font-bold text-[#1B2420]">
              {titleText}
            </h2>
            <p className="text-xs text-[#526058]">{t('brand.name')}</p>
          </div>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-[#526058]">{subtitleText}</p>

        {!isOnline && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] px-3.5 py-2.5 text-xs text-[#8A5308]">
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('auth.offlineAuthNotice')}</span>
          </div>
        )}

        {isOnline && !cloudConfigured && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] px-3.5 py-2.5 text-xs text-[#526058]">
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-[#8A5308]" />
            <span>{t('auth.localDeviceFallbackNotice')}</span>
          </div>
        )}

        {(mode === 'signin' || mode === 'register') && (
          <div className="mt-4 grid grid-cols-2 rounded-xl bg-[#F2F5F2] p-1">
            <button
              type="button"
              disabled={submitting || resending}
              onClick={() => switchMode('signin')}
              className={cn(
                'min-h-[40px] rounded-lg text-sm font-semibold transition disabled:opacity-60',
                mode === 'signin' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
              )}
            >
              {t('auth.tabSignIn')}
            </button>
            <button
              type="button"
              disabled={submitting || resending}
              onClick={() => switchMode('register')}
              className={cn(
                'min-h-[40px] rounded-lg text-sm font-semibold transition disabled:opacity-60',
                mode === 'register' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
              )}
            >
              {t('auth.tabRegister')}
            </button>
          </div>
        )}

        {(mode === 'reset' || mode === 'update-password') && (
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E4D3B] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t('auth.backToSignIn')}</span>
          </button>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="mb-1.5 block text-xs font-semibold text-[#1B2420]">
                {t('auth.nameLabel')}
              </label>
              <div className="relative">
                <UserRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A8C82]" />
                <input
                  id="auth-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('auth.namePlaceholder')}
                  className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
                />
              </div>
            </div>
          )}

          {mode !== 'update-password' && (
            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-xs font-semibold text-[#1B2420]">
                {t('auth.emailLabel')}
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A8C82]" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('auth.emailPlaceholder')}
                  className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
                />
              </div>
            </div>
          )}

          {mode !== 'reset' && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="auth-password" className="block text-xs font-semibold text-[#1B2420]">
                  {mode === 'update-password' ? t('auth.newPasswordLabel') : t('auth.passwordLabel')}
                </label>
                {mode === 'signin' && cloudConfigured && (
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-semibold text-[#1E4D3B] hover:underline"
                  >
                    {t('auth.forgotPasswordLink')}
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A8C82]" />
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={mode === 'register' || mode === 'update-password' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('auth.passwordPlaceholder')}
                  className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
                />
              </div>
            </div>
          )}

          {mode === 'update-password' && (
            <div>
              <label htmlFor="auth-confirm-password" className="mb-1.5 block text-xs font-semibold text-[#1B2420]">
                {t('auth.confirmPasswordLabel')}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A8C82]" />
                <input
                  id="auth-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('auth.passwordPlaceholder')}
                  className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
                />
              </div>
            </div>
          )}

          {infoNotice && (
            <div className="flex items-start gap-2 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] px-3.5 py-2.5 text-xs font-medium text-[#1E4D3B]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{infoNotice}</span>
            </div>
          )}

          {error && (
            <div className="space-y-2 rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] px-3.5 py-2.5 text-xs font-medium text-[#8F201B]">
              <p>{error}</p>
              {mode === 'register' && errorCode === 'auth_err_exists' && (
                <div className="space-y-1.5 border-t border-[#F2C9C5] pt-2 text-[#5E1613]">
                  <p className="font-normal">{t('auth.existingAccountNameHint')}</p>
                  <button
                    type="button"
                    disabled={submitting || resending}
                    onClick={() => switchMode('signin')}
                    className="font-semibold text-[#1E4D3B] hover:underline"
                  >
                    {t('auth.switchToSignInAction')}
                  </button>
                </div>
              )}
            </div>
          )}

          {showResendConfirmation && (
            <button
              type="button"
              onClick={() => void handleResendClick()}
              disabled={resending || submitting || cooldownSeconds > 0}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#C5DACA] bg-[#F4F8F5] px-4 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#E7F0EA] disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', resending && 'animate-spin')} />
              <span>
                {resending
                  ? t('auth.resendingConfirmation')
                  : cooldownSeconds > 0
                    ? t(
                        cooldownFromServer
                          ? 'auth.resendCooldownServer'
                          : 'auth.resendCooldownLocal',
                        { seconds: cooldownSeconds }
                      )
                    : t('auth.resendConfirmationButton')}
              </span>
            </button>
          )}

          <button
            type="submit"
            disabled={submitting || resending || (mode === 'reset' && cooldownSeconds > 0)}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-60"
          >
            {submitting && <RefreshCw className="h-4 w-4 animate-spin" />}
            <span>
              {submitting
                ? t('auth.submitting')
                : mode === 'reset' && cooldownSeconds > 0
                  ? t(
                      cooldownFromServer
                        ? 'auth.resendCooldownServer'
                        : 'auth.resendCooldownLocal',
                      { seconds: cooldownSeconds }
                    )
                  : mode === 'signin'
                    ? t('auth.submitSignIn')
                    : mode === 'register'
                      ? t('auth.submitRegister')
                      : mode === 'reset'
                        ? t('auth.submitReset')
                        : t('auth.submitUpdatePassword')}
            </span>
          </button>
        </form>

        <button
          type="button"
          onClick={onClose}
          className="mt-3 min-h-[40px] w-full text-center text-xs font-medium text-[#526058] hover:text-[#1B2420]"
        >
          {t('auth.continueGuest')}
        </button>
      </div>
    </div>
  );
}
