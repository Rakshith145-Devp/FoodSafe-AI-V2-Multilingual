import { useState } from 'react';
import { Lock, Mail, UserRound, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrandLogo, cn } from '@/lib/ui';

interface Props {
  open: boolean;
  initialMode?: 'signin' | 'register';
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onRegister: (name: string, email: string, password: string) => Promise<void>;
}

export default function AuthModal({
  open,
  initialMode = 'signin',
  onClose,
  onSignIn,
  onRegister,
}: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'signin' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'register') {
        await onRegister(name, email, password);
      } else {
        await onSignIn(email, password);
      }
      setPassword('');
      onClose();
    } catch (err) {
      const code = err instanceof Error ? err.message : 'auth_err_invalid_credentials';
      setError(t(`auth.errors.${code}`, { defaultValue: t('auth.errors.auth_err_invalid_credentials') }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-[#E3E7E1] bg-white p-6 shadow-xl">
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
              {mode === 'signin' ? t('auth.signInTitle') : t('auth.registerTitle')}
            </h2>
            <p className="text-xs text-[#526058]">{t('brand.name')}</p>
          </div>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-[#526058]">{t('auth.subtitle')}</p>

        <div className="mt-4 grid grid-cols-2 rounded-xl bg-[#F2F5F2] p-1">
          <button
            type="button"
            onClick={() => { setMode('signin'); setError(null); }}
            className={cn(
              'min-h-[40px] rounded-lg text-sm font-semibold transition',
              mode === 'signin' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
            )}
          >
            {t('auth.tabSignIn')}
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(null); }}
            className={cn(
              'min-h-[40px] rounded-lg text-sm font-semibold transition',
              mode === 'register' ? 'bg-white text-[#1E4D3B] shadow-sm' : 'text-[#526058] hover:text-[#1B2420]'
            )}
          >
            {t('auth.tabRegister')}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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

          <div>
            <label htmlFor="auth-password" className="mb-1.5 block text-xs font-semibold text-[#1B2420]">
              {t('auth.passwordLabel')}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#7A8C82]" />
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.passwordPlaceholder')}
                className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] px-3.5 py-2.5 text-xs font-medium text-[#8F201B]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[46px] w-full rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-60"
          >
            {mode === 'signin' ? t('auth.submitSignIn') : t('auth.submitRegister')}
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
