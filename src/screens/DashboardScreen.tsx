import { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  History,
  Leaf,
  Lightbulb,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import dashboardHeroImg from '@/assets/images/dashboard_hero_pantry_1797313084609.jpg';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { translateTimeAgo } from '@/lib/i18nFormatters';
import {
  countActiveProfileRules,
  getCustomProfileEntries,
  getEffectiveAllergies,
  getEffectiveDiets,
  getEffectiveHealthConditions,
} from '@/lib/profileBuilder';
import { Card, SectionTitle, VerdictBadge } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';
import type { AuthUser, ConnectionMode, Profile, ScanResult, TabId } from '@/types';

interface Props {
  profile: Profile;
  user: AuthUser | null;
  history: ScanResult[];
  connectionMode: ConnectionMode;
  localOnlyMode: boolean;
  syncConsent: boolean;
  pendingSyncCount: number;
  isSyncing: boolean;
  onSyncNow: () => void;
  onNavigate: (tab: TabId) => void;
  onOpenResult: (id: string) => void;
  onOpenAuth: () => void;
}

function getGreetingKey(): 'morning' | 'afternoon' | 'evening' {
  const hr = new Date().getHours();
  if (hr < 12) return 'morning';
  if (hr < 17) return 'afternoon';
  return 'evening';
}

export default function DashboardScreen({
  profile,
  user,
  history,
  connectionMode,
  localOnlyMode,
  syncConsent,
  pendingSyncCount,
  isSyncing,
  onSyncNow,
  onNavigate,
  onOpenResult,
  onOpenAuth,
}: Props) {
  const { t } = useTranslation();
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const displayName = (profile.name || user?.name || '').trim();
  const period = getGreetingKey();
  const greetingText =
    period === 'morning'
      ? displayName
        ? t('dashboard.greetingMorning', { name: displayName })
        : t('dashboard.greetingMorningAnon')
      : period === 'afternoon'
        ? displayName
          ? t('dashboard.greetingAfternoon', { name: displayName })
          : t('dashboard.greetingAfternoonAnon')
        : displayName
          ? t('dashboard.greetingEvening', { name: displayName })
          : t('dashboard.greetingEveningAnon');

  const tips = t('dashboard.dailyTips', { returnObjects: true }) as string[];
  const dayIndex = Math.floor(Date.now() / 86400000);
  const dailyTip = Array.isArray(tips) && tips.length > 0 ? tips[dayIndex % tips.length] : '';

  const recentScans = history.slice(0, 4);
  const counts = countActiveProfileRules(profile);
  const hasProfile = counts.total > 0;
  const effAllergies = getEffectiveAllergies(profile);
  const effDiets = getEffectiveDiets(profile);
  const effHealth = getEffectiveHealthConditions(profile);
  const customEntries = getCustomProfileEntries(profile);

  return (
    <div className="space-y-6">
      {connectionMode === 'offline-local' && (
        <Card className="border-[#F3DA9E] bg-[#FEF9EC] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <div>
                <p className="text-sm font-bold text-[#8A5308]">
                  {localOnlyMode ? t('connectivity.localOnlyBannerTitle') : t('connectivity.offlineBannerTitle')}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#7A4907]">
                  {localOnlyMode ? t('connectivity.localOnlyBannerBody') : t('connectivity.offlineBannerBody')}
                </p>
                {syncConsent && pendingSyncCount > 0 && (
                  <p className="mt-1.5 text-xs font-semibold text-[#8A5308]">
                    {t('connectivity.pausedWithQueue', { count: pendingSyncCount })}
                  </p>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {connectionMode !== 'offline-local' && syncConsent && pendingSyncCount > 0 && (
        <Card className="border-[#C5DACA] bg-[#EEF5F0] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#1E4D3B]">
              {t('connectivity.syncPending', { count: pendingSyncCount })}
            </p>
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3 py-1 text-xs font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isSyncing && 'animate-spin')} />
              <span>{isSyncing ? t('connectivity.syncing') : t('connectivity.syncNow')}</span>
            </button>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7">
            <div>
              <p className="text-sm font-medium text-[#3B5E4C]">{greetingText}</p>
              <h2 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-[#1B2420] sm:text-3xl [text-wrap:balance]">
                {t('dashboard.heroTitle')}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#526058] sm:text-base">
                {t('dashboard.heroDescription')}
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('scan')}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#1E4D3B] px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#163A2C] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4D3B] focus-visible:ring-offset-2 whitespace-nowrap"
              >
                <ScanLine className="h-4 w-4 shrink-0" />
                <span>{t('dashboard.scanCta')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#D4DDD6] bg-white px-4 py-2.5 text-sm font-semibold text-[#1B2420] transition hover:border-[#52796F] hover:bg-[#F3F6F4] whitespace-nowrap"
              >
                <History className="h-4 w-4 shrink-0 text-[#3B5E4C]" />
                <span>{t('dashboard.viewHistoryCta')}</span>
              </button>
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => onNavigate('about')}
                className="inline-flex min-h-[44px] items-center gap-1.5 px-2 py-2 text-sm font-medium text-[#3B5E4C] underline-offset-4 hover:underline whitespace-nowrap"
              >
                <BookOpen className="h-4 w-4 shrink-0" />
                <span>{t('dashboard.quickGuideLink')}</span>
              </button>
            </div>
          </div>

          <div className="relative min-h-[220px] bg-[#E8EFEA] lg:col-span-5 lg:min-h-[300px]">
            {!heroImgFailed ? (
              <img
                src={dashboardHeroImg}
                alt={t('brand.name')}
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#E6EDE8] to-[#D4E2D8] p-6 text-center">
                <Leaf className="h-10 w-10 text-[#1E4D3B]" />
                <p className="text-sm font-medium text-[#1E4D3B]">{t('brand.tagline')}</p>
              </div>
            )}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <Card className="p-6">
            <SectionTitle
              icon={<ShieldCheck className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('dashboard.profileSummaryTitle')}
              action={
                <button
                  type="button"
                  onClick={() => onNavigate('profile')}
                  className="text-xs font-semibold text-[#1E4D3B] hover:underline whitespace-nowrap"
                >
                  {t('dashboard.manageProfileCta')}
                </button>
              }
            />

            {hasProfile ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#526058]">
                  <span className="tabular-nums font-medium text-[#1B2420]">
                    {t('dashboard.profileAllergiesCount', { count: counts.allergiesCount })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium text-[#1B2420]">
                    {t('dashboard.profileDietsCount', { count: counts.dietsCount })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium text-[#1B2420]">
                    {t('dashboard.profileHealthCount', { count: counts.healthCount })}
                  </span>
                </div>

                <div className="space-y-2 border-t border-[#ECEFE9] pt-3 text-sm">
                  {effAllergies.length > 0 && (
                    <p className="text-[#526058]">
                      <span className="font-semibold text-[#1B2420]">{t('profile.allergiesTitle')}: </span>
                      {effAllergies
                        .map((a) =>
                          a === 'milk' || a === 'soy' || a === 'peanuts' || a === 'gluten'
                            ? t(`profile.allergens.${a}.label`)
                            : t(`profileBuilder.allergies.${a}`)
                        )
                        .join(', ')}
                    </p>
                  )}
                  {effDiets.length > 0 && (
                    <p className="text-[#526058]">
                      <span className="font-semibold text-[#1B2420]">{t('profile.dietsTitle')}: </span>
                      {effDiets
                        .map((d) =>
                          d === 'vegan' || d === 'lactose-free' || d === 'gluten-free'
                            ? t(`profile.diets.${d}.label`)
                            : t(`profileBuilder.diets.${d}`)
                        )
                        .join(', ')}
                    </p>
                  )}
                  {effHealth.length > 0 && (
                    <p className="text-[#526058]">
                      <span className="font-semibold text-[#1B2420]">{t('profile.healthTitle')}: </span>
                      {effHealth
                        .map((h) =>
                          h === 'diabetes' || h === 'hypertension' || h === 'heart_disease'
                            ? t(`profile.health.${h}.label`)
                            : t(`profileBuilder.health.${h}`)
                        )
                        .join(', ')}
                    </p>
                  )}
                  {customEntries.length > 0 && (
                    <p className="text-[#526058]">
                      <span className="font-semibold text-[#1B2420]">{t('profileBuilder.customSummaryLabel')}: </span>
                      {customEntries.map((c) => c.name).join(', ')}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm leading-relaxed text-[#526058]">{t('dashboard.profileEmpty')}</p>
                <button
                  type="button"
                  onClick={() => onNavigate('profile')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#1E4D3B] px-4 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
                >
                  <span>{t('dashboard.profileSetupCta')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="mt-5 flex items-center justify-between gap-3 border-t border-[#ECEFE9] pt-4">
              <div className="flex min-w-0 items-center gap-2 text-xs text-[#526058]">
                <UserRound className="h-4 w-4 shrink-0 text-[#3B5E4C]" />
                <span className="truncate">
                  {user ? t('auth.signedInAs', { name: user.name }) : t('auth.guestMode')}
                </span>
              </div>
              {!user && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="shrink-0 text-xs font-semibold text-[#1E4D3B] hover:underline whitespace-nowrap"
                >
                  {t('dashboard.signInCta')}
                </button>
              )}
            </div>
          </Card>

          <Card className="bg-[#F2F6F3] p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#1E4D3B] shadow-sm">
                <Lightbulb className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold text-[#1B2420]">{t('dashboard.dailyTipTitle')}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#43524A]">{dailyTip}</p>
              </div>
            </div>
          </Card>
        </div>

        <div className="lg:col-span-7">
          <Card className="h-full p-6">
            <SectionTitle
              icon={<History className="h-5 w-5 text-[#1E4D3B]" />}
              title={t('dashboard.recentTitle')}
              action={
                history.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('history')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E4D3B] hover:underline whitespace-nowrap"
                  >
                    <span>{t('dashboard.recentSeeAll', { count: history.length })}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                ) : undefined
              }
            />

            {recentScans.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D4DDD6] bg-[#FAF9F6] px-6 py-12 text-center">
                <ScanLine className="h-9 w-9 text-[#7A8C82]" />
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#526058]">{t('dashboard.recentEmpty')}</p>
                <button
                  type="button"
                  onClick={() => onNavigate('scan')}
                  className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
                >
                  <ScanLine className="h-4 w-4" />
                  <span>{t('dashboard.scanCta')}</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#ECEFE9]">
                {recentScans.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenResult(item.id)}
                    className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-[#FAF9F6] first:pt-1 last:pb-1"
                  >
                    {item.thumbUrl ? (
                      <img
                        src={item.thumbUrl}
                        alt={item.productName}
                        className="h-12 w-12 shrink-0 rounded-xl border border-[#E3E7E1] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#EEF5F0] text-[#1E4D3B]">
                        <Leaf className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[#1B2420]">{item.productName}</p>
                      <p className="mt-0.5 truncate text-xs text-[#526058]">
                        {translateTimeAgo(item.createdAt, t)}
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">
                          {t('history.findingsCount', { count: item.findings.length })}
                        </span>
                      </p>
                    </div>
                    <VerdictBadge verdict={item.verdict} size="sm" />
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
