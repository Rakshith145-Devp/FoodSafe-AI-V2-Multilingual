import { useCallback, useEffect, useState } from 'react';
import { History, Home, ScanLine, ShieldCheck, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AuthModal from '@/components/AuthModal';
import { changeAppLanguage } from '@/i18n';
import { getLanguageOption, isSupportedLanguage } from '@/i18n/languages';
import {
  loadAccountHistory,
  loadAccountProfile,
  loadCurrentUser,
  registerAccount,
  saveAccountHistory,
  saveAccountProfile,
  signInAccount,
  signOutAccount,
} from '@/lib/auth';
import {
  HISTORY_LIMIT,
  loadHistory,
  loadLanguage,
  loadProfile,
  saveHistory as persistHistory,
  saveProfile as persistProfile,
} from '@/lib/storage';
import { BrandLogo, LanguageSelector, cn } from '@/lib/ui';
import AboutScreen from '@/screens/AboutScreen';
import DashboardScreen from '@/screens/DashboardScreen';
import HistoryScreen from '@/screens/HistoryScreen';
import ProfileScreen from '@/screens/ProfileScreen';
import ResultsScreen from '@/screens/ResultsScreen';
import ScanScreen from '@/screens/ScanScreen';
import type { AiExplanation, AuthUser, LanguageCode, Profile, ScanResult, TabId } from '@/types';

const NAV_ITEMS: { id: TabId; labelKey: string; icon: typeof Home }[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: Home },
  { id: 'scan', labelKey: 'nav.scan', icon: ScanLine },
  { id: 'results', labelKey: 'nav.results', icon: ShieldCheck },
  { id: 'history', labelKey: 'nav.history', icon: History },
  { id: 'profile', labelKey: 'nav.profile', icon: UserRound },
];

export default function App() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<TabId>('dashboard');
  const [user, setUser] = useState<AuthUser | null>(() => loadCurrentUser());
  const [profile, setProfile] = useState<Profile>(() => {
    const u = loadCurrentUser();
    if (u) {
      return loadAccountProfile(u.id) ?? loadProfile();
    }
    return loadProfile();
  });
  const [history, setHistory] = useState<ScanResult[]>(() => {
    const u = loadCurrentUser();
    if (u) {
      return loadAccountHistory(u.id);
    }
    return loadHistory();
  });
  const [language, setLanguage] = useState<LanguageCode>(() => {
    const u = loadCurrentUser();
    if (u) {
      const acctProfile = loadAccountProfile(u.id);
      if (acctProfile?.language && isSupportedLanguage(acctProfile.language)) {
        return acctProfile.language;
      }
    }
    return loadLanguage();
  });
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  useEffect(() => {
    changeAppLanguage(language);
  }, [language]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  const navigateTo = useCallback((nextTab: TabId) => {
    setTab(nextTab);
    window.scrollTo({ top: 0 });
  }, []);

  const persistProfileState = useCallback(
    (nextProfile: Profile, activeUser: AuthUser | null = user) => {
      setProfile(nextProfile);
      persistProfile(nextProfile);
      if (activeUser) {
        saveAccountProfile(activeUser.id, nextProfile);
      }
    },
    [user]
  );

  const persistHistoryState = useCallback(
    (updater: (prev: ScanResult[]) => ScanResult[], activeUser: AuthUser | null = user) => {
      setHistory((prev) => {
        const next = updater(prev).slice(0, HISTORY_LIMIT);
        persistHistory(next);
        if (activeUser) {
          saveAccountHistory(activeUser.id, next);
        }
        return next;
      });
    },
    [user]
  );

  const handleLanguageChange = useCallback(
    (nextLang: LanguageCode) => {
      setLanguage(nextLang);
      changeAppLanguage(nextLang);
      const updatedProfile: Profile = { ...profile, language: nextLang };
      persistProfileState(updatedProfile);
      const langMeta = getLanguageOption(nextLang);
      setToast(t('language.changed', { name: langMeta.nativeName }));
    },
    [persistProfileState, profile, t]
  );

  const handleSaveProfile = (nextProfile: Profile) => {
    const withLang = { ...nextProfile, language };
    persistProfileState(withLang);
    setToast(t('profile.savedToast'));
  };

  const addResult = (result: ScanResult) => {
    persistHistoryState((prev) => [result, ...prev]);
    setCurrentId(result.id);
  };

  const deleteResult = (id: string) => {
    persistHistoryState((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (currentId === id) setCurrentId(next[0]?.id ?? null);
      return next;
    });
  };

  const clearHistory = () => {
    persistHistoryState(() => []);
    setCurrentId(null);
  };

  const openResult = (id: string) => {
    setCurrentId(id);
    navigateTo('results');
  };

  const cacheAiExplanation = useCallback(
    (scanId: string, explanation: AiExplanation) => {
      persistHistoryState((prev) =>
        prev.map((item) =>
          item.id === scanId
            ? {
                ...item,
                aiExplanations: {
                  ...(item.aiExplanations ?? {}),
                  [explanation.language]: explanation,
                },
              }
            : item
        )
      );
    },
    [persistHistoryState]
  );

  const handleSignIn = async (email: string, password: string) => {
    const signedIn = await signInAccount({ email, password });
    setUser(signedIn);
    const acctProfile = loadAccountProfile(signedIn.id) ?? { ...profile, name: signedIn.name };
    const acctHistory = loadAccountHistory(signedIn.id);
    setProfile(acctProfile);
    setHistory(acctHistory);
    setCurrentId(acctHistory[0]?.id ?? null);
    if (acctProfile.language && isSupportedLanguage(acctProfile.language)) {
      setLanguage(acctProfile.language);
      changeAppLanguage(acctProfile.language);
    }
    setToast(t('auth.accountSignedInToast', { name: signedIn.name }));
  };

  const handleRegister = async (name: string, email: string, password: string) => {
    const initialProfile: Profile = {
      ...profile,
      name: profile.name.trim() ? profile.name : name,
      language,
    };
    const created = await registerAccount({
      name,
      email,
      password,
      initialProfile,
      initialHistory: history,
    });
    setUser(created);
    setProfile(initialProfile);
    setToast(t('auth.accountCreatedToast', { name: created.name }));
  };

  const handleSignOut = () => {
    signOutAccount();
    setUser(null);
    const deviceProfile = loadProfile();
    const deviceHistory = loadHistory();
    setProfile(deviceProfile);
    setHistory(deviceHistory);
    setCurrentId(deviceHistory[0]?.id ?? null);
    setToast(t('auth.accountSignedOutToast'));
  };

  const current = history.find((r) => r.id === currentId) ?? history[0] ?? null;

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#1B2420] pb-20 md:pb-12">
      <header className="sticky top-0 z-30 border-b border-[#E3E7E1] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:h-16 sm:gap-8 sm:px-6">
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4D3B] rounded-lg"
          >
            <BrandLogo className="h-8 w-8" />
            <span className="font-display text-base font-extrabold tracking-tight text-[#1B2420] sm:text-lg">
              {t('brand.name')}
            </span>
          </button>

          <nav className="hidden items-center gap-6 md:flex" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={cn(
                    'relative py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0',
                    active ? 'text-[#1E4D3B]' : 'text-[#526058] hover:text-[#1B2420]'
                  )}
                >
                  <span>{t(item.labelKey)}</span>
                  {item.id === 'history' && history.length > 0 && (
                    <span className="ml-1.5 text-xs font-semibold text-[#526058] tabular-nums">
                      ({history.length})
                    </span>
                  )}
                  {active && (
                    <span
                      className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[#1E4D3B]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <LanguageSelector
              id="header-language-select"
              value={language}
              onChange={handleLanguageChange}
              compact
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {tab === 'dashboard' && (
          <DashboardScreen
            profile={profile}
            user={user}
            history={history}
            onNavigate={navigateTo}
            onOpenResult={openResult}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}
        {tab === 'scan' && (
          <ScanScreen
            profile={profile}
            onComplete={addResult}
            onViewResult={openResult}
            onBackToDashboard={() => navigateTo('dashboard')}
            onGoToProfile={() => navigateTo('profile')}
          />
        )}
        {tab === 'results' && (
          <ResultsScreen
            result={current}
            profile={profile}
            language={language}
            onCacheExplanation={cacheAiExplanation}
            onGoToScan={() => navigateTo('scan')}
          />
        )}
        {tab === 'history' && (
          <HistoryScreen
            history={history}
            onOpen={openResult}
            onDelete={deleteResult}
            onClear={clearHistory}
            onGoToScan={() => navigateTo('scan')}
          />
        )}
        {tab === 'profile' && (
          <ProfileScreen
            profile={profile}
            user={user}
            language={language}
            onSave={handleSaveProfile}
            onLanguageChange={handleLanguageChange}
            onOpenAuth={() => setAuthOpen(true)}
            onSignOut={handleSignOut}
            onOpenAbout={() => navigateTo('about')}
          />
        )}
        {tab === 'about' && <AboutScreen onBack={() => navigateTo('dashboard')} />}
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-xl bg-[#1B2420] px-4 py-2.5 text-xs font-semibold text-white shadow-lg md:bottom-6"
        >
          {toast}
        </div>
      )}

      <nav
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E3E7E1] bg-white/95 backdrop-blur-md md:hidden"
        aria-label="Mobile navigation"
      >
        <div className="grid h-16 grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold transition-colors',
                  active ? 'text-[#1E4D3B]' : 'text-[#526058]'
                )}
              >
                <Icon className={cn('h-5 w-5 shrink-0', active && 'text-[#1E4D3B]')} />
                <span className="max-w-full truncate">{t(item.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSignIn={handleSignIn}
        onRegister={handleRegister}
      />
    </div>
  );
}
