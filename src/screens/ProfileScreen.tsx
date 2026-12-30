import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Cloud,
  Globe,
  LogIn,
  LogOut,
  Pencil,
  RefreshCw,
  UserRound,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ProfileBuilderSection from '@/components/ProfileBuilderSection';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { SUPPORTED_LANGUAGES } from '@/i18n/languages';
import { normalizeProfile } from '@/lib/profileBuilder';
import { Card, LanguageSelector, SectionTitle } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';
import type { AuthUser, ConnectionMode, LanguageCode, Profile } from '@/types';

interface Props {
  profile: Profile;
  user: AuthUser | null;
  language: LanguageCode;
  connectionMode: ConnectionMode;
  localOnlyMode: boolean;
  syncConsent: boolean;
  pendingSyncCount: number;
  isSyncing: boolean;
  onSave: (p: Profile) => void;
  onLanguageChange: (lang: LanguageCode) => void;
  onToggleLocalOnlyMode: (enabled: boolean) => void;
  onToggleSyncConsent: (enabled: boolean) => void;
  onSyncNow: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onUpdateAccountName?: (name: string) => Promise<void>;
  onOpenAbout: () => void;
}

export default function ProfileScreen({
  profile,
  user,
  language,
  connectionMode,
  localOnlyMode,
  syncConsent,
  pendingSyncCount,
  isSyncing,
  onSave,
  onLanguageChange,
  onToggleLocalOnlyMode,
  onToggleSyncConsent,
  onSyncNow,
  onOpenAuth,
  onSignOut,
  onUpdateAccountName,
  onOpenAbout,
}: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Profile>(() => normalizeProfile(profile));
  const [saved, setSaved] = useState(false);
  const [editingAccountName, setEditingAccountName] = useState(false);
  const [accountNameDraft, setAccountNameDraft] = useState('');
  const [savingAccountName, setSavingAccountName] = useState(false);
  const [accountNameError, setAccountNameError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(normalizeProfile(profile));
  }, [profile]);

  useEffect(() => {
    if (!user) {
      setEditingAccountName(false);
      setAccountNameError(null);
      setSavingAccountName(false);
    }
  }, [user]);

  const handleSaveAccountName = async () => {
    if (!onUpdateAccountName || savingAccountName) return;
    const trimmed = accountNameDraft.trim();
    if (trimmed.length < 2) {
      setAccountNameError(t('auth.errors.auth_err_name'));
      return;
    }
    if (trimmed.length > 120) {
      setAccountNameError(t('auth.errors.auth_err_name_too_long'));
      return;
    }
    setAccountNameError(null);
    setSavingAccountName(true);
    try {
      await onUpdateAccountName(trimmed);
      setEditingAccountName(false);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'auth_err_generic';
      setAccountNameError(t(`auth.errors.${code}`, { defaultValue: t('auth.errors.auth_err_generic') }));
    } finally {
      setSavingAccountName(false);
    }
  };

  const isLocalPaused = localOnlyMode || connectionMode === 'offline-local';
  const connectionLabel = localOnlyMode
    ? t('connectivity.localOnlyModeActive')
    : connectionMode === 'online-ai-ready'
      ? t('connectivity.onlineAiReady')
      : connectionMode === 'online-ai-unavailable'
        ? t('connectivity.onlineAiUnavailable')
        : t('connectivity.offlineLocal');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-extrabold text-[#1B2420]">{t('profile.title')}</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#526058]">{t('profile.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onOpenAbout}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
        >
          <BookOpen className="h-4 w-4" />
          <span>{t('profile.howItWorksButton')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <Card className="p-6">
            <SectionTitle
              icon={<UserRound className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('auth.accountCardTitle')}
            />
            {user ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#C5DACA] bg-[#EEF5F0] p-4">
                  {editingAccountName ? (
                    <div className="space-y-2.5">
                      <label htmlFor="account-name-input" className="block text-xs font-semibold text-[#1E4D3B]">
                        {t('auth.editNameLabel')}
                      </label>
                      <input
                        id="account-name-input"
                        type="text"
                        maxLength={120}
                        value={accountNameDraft}
                        onChange={(e) => {
                          setAccountNameDraft(e.target.value);
                          setAccountNameError(null);
                        }}
                        disabled={savingAccountName}
                        placeholder={t('auth.namePlaceholder')}
                        className="min-h-[42px] w-full rounded-xl border border-[#C5DACA] bg-white px-3.5 py-2 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15 disabled:opacity-60"
                      />
                      {accountNameError && (
                        <p className="text-xs font-medium text-[#8F201B]">{accountNameError}</p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveAccountName()}
                          disabled={savingAccountName}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-60"
                        >
                          {savingAccountName && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                          <span>{savingAccountName ? t('auth.savingName') : t('auth.saveNameButton')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccountName(false);
                            setAccountNameError(null);
                          }}
                          disabled={savingAccountName}
                          className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[#D4DDD6] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#526058] transition hover:bg-[#F3F6F4] disabled:opacity-60"
                        >
                          {t('scan.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#1E4D3B]">{user.name}</p>
                        <p className="mt-0.5 truncate text-xs text-[#3B5E4C]">{user.email}</p>
                      </div>
                      {onUpdateAccountName && (
                        <button
                          type="button"
                          onClick={() => {
                            setAccountNameDraft(user.name);
                            setAccountNameError(null);
                            setEditingAccountName(true);
                          }}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#C5DACA] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#F4F8F5]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>{t('auth.editNameButton')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-sm font-semibold text-[#1B2420] transition hover:bg-[#F3F6F4]"
                >
                  <LogOut className="h-4 w-4 text-[#526058]" />
                  <span>{t('auth.signOut')}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm leading-relaxed text-[#526058]">{t('auth.guestMode')}</p>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1E4D3B] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
                >
                  <LogIn className="h-4 w-4" />
                  <span>{t('dashboard.signInCta')}</span>
                </button>
              </div>
            )}
          </Card>

          <Card className="p-6">
            <SectionTitle
              icon={<Cloud className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('connectivity.syncConsentTitle')}
              subtitle={t('connectivity.syncConsentDesc')}
            />
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-[#1B2420]">{t('connectivity.workingModeLabel')}</p>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#DCE2DA] bg-[#F2F5F2] p-1">
                  <button
                    type="button"
                    onClick={() => onToggleLocalOnlyMode(false)}
                    className={cn(
                      'min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                      !localOnlyMode
                        ? 'bg-white text-[#1E4D3B] shadow-sm'
                        : 'text-[#526058] hover:text-[#1B2420]'
                    )}
                  >
                    {t('connectivity.onlineModeOption')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLocalOnlyMode(true)}
                    className={cn(
                      'min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                      localOnlyMode
                        ? 'bg-white text-[#8A5308] shadow-sm'
                        : 'text-[#526058] hover:text-[#1B2420]'
                    )}
                  >
                    {t('connectivity.localOnlyModeOption')}
                  </button>
                </div>
              </div>

              <div
                className={cn(
                  'rounded-xl border px-3.5 py-2.5 text-xs font-medium',
                  isLocalPaused
                    ? 'border-[#F3DA9E] bg-[#FEF9EC] text-[#8A5308]'
                    : 'border-[#E3E7E1] bg-[#FAF9F6] text-[#526058]'
                )}
              >
                {connectionLabel}
              </div>

              <button
                type="button"
                onClick={() => onToggleSyncConsent(!syncConsent)}
                className={cn(
                  'flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition',
                  syncConsent
                    ? isLocalPaused
                      ? 'border-[#F3DA9E] bg-[#FEF9EC] text-[#8A5308]'
                      : 'border-[#1E4D3B] bg-[#EEF5F0] text-[#1E4D3B]'
                    : 'border-[#DCE2DA] bg-white text-[#1B2420] hover:bg-[#FAF9F6]'
                )}
              >
                <span className="text-sm font-semibold">
                  {syncConsent
                    ? isLocalPaused
                      ? t('connectivity.syncConsentPaused')
                      : t('connectivity.syncConsentEnabled')
                    : t('connectivity.syncConsentDisabled')}
                </span>
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                    syncConsent
                      ? isLocalPaused
                        ? 'border-[#D9A74A] bg-[#D9A74A] text-white'
                        : 'border-[#1E4D3B] bg-[#1E4D3B] text-white'
                      : 'border-[#C7D0C9] bg-white'
                  )}
                >
                  {syncConsent && <Check className="h-3.5 w-3.5" />}
                </span>
              </button>

              {syncConsent && isLocalPaused && (
                <p className="rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] px-3.5 py-2.5 text-xs leading-relaxed text-[#7A4907]">
                  {pendingSyncCount > 0
                    ? t('connectivity.pausedWithQueue', { count: pendingSyncCount })
                    : t('connectivity.pausedNoQueue')}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <PWAInstallButton />
                {syncConsent && pendingSyncCount > 0 && !isLocalPaused && (
                  <button
                    type="button"
                    onClick={onSyncNow}
                    disabled={isSyncing}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] px-3.5 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3] disabled:opacity-60"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', isSyncing && 'animate-spin')} />
                    <span>
                      {isSyncing
                        ? t('connectivity.syncing')
                        : `${t('connectivity.syncNow')} (${pendingSyncCount})`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle
              icon={<Globe className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('profile.languageTitle')}
              subtitle={t('profile.languageSubtitle')}
            />
            <LanguageSelector
              id="profile-language-select"
              value={language}
              onChange={(lang) => {
                onLanguageChange(lang);
                setDraft((prev) => ({ ...prev, language: lang }));
              }}
            />
            <div className="mt-3 grid grid-cols-2 gap-2">
              {SUPPORTED_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    onLanguageChange(lang.code);
                    setDraft((prev) => ({ ...prev, language: lang.code }));
                  }}
                  className={cn(
                    'min-h-[42px] rounded-xl border px-3 py-2 text-left text-xs font-semibold transition',
                    language === lang.code
                      ? 'border-[#1E4D3B] bg-[#EEF5F0] text-[#1E4D3B]'
                      : 'border-[#DCE2DA] bg-[#FAF9F6] text-[#1B2420] hover:border-[#7CA18C]'
                  )}
                >
                  {lang.nativeName}
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle
              icon={<UserRound className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('profile.nameTitle')}
              subtitle={t('profile.nameSubtitle')}
            />
            <input
              type="text"
              value={draft.name}
              onChange={(e) => {
                setDraft({ ...draft, name: e.target.value });
                setSaved(false);
              }}
              placeholder={t('profile.namePlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-white px-4 py-2.5 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
            />
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-7">
          <ProfileBuilderSection
            draft={draft}
            onChangeDraft={(next) => {
              setDraft(next);
              setSaved(false);
            }}
            onPersistImmediate={(next) => {
              onSave({ ...next, language, syncConsent });
              setSaved(true);
            }}
          />

          <button
            type="button"
            onClick={() => {
              onSave({ ...draft, language, syncConsent });
              setSaved(true);
            }}
            className="min-h-[48px] w-full rounded-xl bg-[#1E4D3B] px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#163A2C] active:scale-[0.99]"
          >
            {saved ? t('profile.savedButton') : t('profile.saveButton')}
          </button>
        </div>
      </div>
    </div>
  );
}
