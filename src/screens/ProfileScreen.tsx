import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Cloud,
  Globe,
  HeartPulse,
  Leaf,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { SUPPORTED_LANGUAGES } from '@/i18n/languages';
import { Card, LanguageSelector, SectionTitle, cn } from '@/lib/ui';
import type { AllergenId, AuthUser, ConnectionMode, DietId, HealthId, LanguageCode, Profile } from '@/types';

const ALLERGEN_IDS: AllergenId[] = ['milk', 'soy', 'peanuts', 'gluten'];
const DIET_IDS: DietId[] = ['vegan', 'lactose-free', 'gluten-free'];
const HEALTH_IDS: HealthId[] = ['diabetes', 'hypertension'];

function ToggleTile({
  selected,
  label,
  desc,
  onClick,
}: {
  selected: boolean;
  label: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'min-h-[68px] w-full rounded-xl border p-3.5 text-left transition-all duration-150',
        selected
          ? 'border-[#1E4D3B] bg-[#EEF5F0] ring-1 ring-[#1E4D3B]'
          : 'border-[#DCE2DA] bg-white hover:border-[#7CA18C] hover:bg-[#FAF9F6]'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn('text-sm font-semibold', selected ? 'text-[#1E4D3B]' : 'text-[#1B2420]')}>
          {label}
        </span>
        <span
          className={cn(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
            selected ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white' : 'border-[#C7D0C9] bg-white'
          )}
        >
          {selected && <Check className="h-3.5 w-3.5" />}
        </span>
      </div>
      <p className={cn('mt-1 text-xs leading-relaxed', selected ? 'text-[#2B5D49]' : 'text-[#526058]')}>
        {desc}
      </p>
    </button>
  );
}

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
  onOpenAbout,
}: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Profile>(profile);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const toggle = <T,>(list: T[], v: T): T[] =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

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
                  <p className="text-sm font-bold text-[#1E4D3B]">{user.name}</p>
                  <p className="mt-0.5 text-xs text-[#3B5E4C]">{user.email}</p>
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
          <Card className="p-6">
            <SectionTitle
              icon={<ShieldCheck className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('profile.allergiesTitle')}
              subtitle={t('profile.allergiesSubtitle')}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {ALLERGEN_IDS.map((id) => (
                <ToggleTile
                  key={id}
                  label={t(`profile.allergens.${id}.label`)}
                  desc={t(`profile.allergens.${id}.desc`)}
                  selected={draft.allergies.includes(id)}
                  onClick={() => {
                    setDraft({ ...draft, allergies: toggle(draft.allergies, id) });
                    setSaved(false);
                  }}
                />
              ))}
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle
              icon={<Leaf className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('profile.dietsTitle')}
              subtitle={t('profile.dietsSubtitle')}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {DIET_IDS.map((id) => (
                <ToggleTile
                  key={id}
                  label={t(`profile.diets.${id}.label`)}
                  desc={t(`profile.diets.${id}.desc`)}
                  selected={draft.diets.includes(id)}
                  onClick={() => {
                    setDraft({ ...draft, diets: toggle(draft.diets, id) });
                    setSaved(false);
                  }}
                />
              ))}
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle
              icon={<HeartPulse className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('profile.healthTitle')}
              subtitle={t('profile.healthSubtitle')}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {HEALTH_IDS.map((id) => (
                <ToggleTile
                  key={id}
                  label={t(`profile.health.${id}.label`)}
                  desc={t(`profile.health.${id}.desc`)}
                  selected={draft.health.includes(id)}
                  onClick={() => {
                    setDraft({ ...draft, health: toggle(draft.health, id) });
                    setSaved(false);
                  }}
                />
              ))}
            </div>
          </Card>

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
