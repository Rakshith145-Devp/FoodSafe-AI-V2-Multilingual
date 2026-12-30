import { useCallback, useEffect, useRef, useState } from 'react';
import { History, Home, ScanLine, ShieldCheck, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AuthModal, { type AuthModalMode } from '@/components/AuthModal';
import { ConnectionStatusChip } from '@/components/ConnectionBanner';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { changeAppLanguage } from '@/i18n';
import { getLanguageOption, isSupportedLanguage } from '@/i18n/languages';
import {
  hydrateAuthFromIdb,
  inspectAuthCallbackUrl,
  loadAccountHistory,
  loadAccountProfile,
  loadCurrentUser,
  processAuthCallbackFromUrl,
  registerWithSupabase,
  requestPasswordReset,
  resendConfirmationEmail,
  restoreSupabaseSession,
  saveAccountHistory,
  saveAccountProfile,
  signInWithSupabase,
  signOutAccount,
  signOutWithSupabase,
  updateAccountDisplayName,
  updatePasswordForSession,
} from '@/lib/auth';
import { useConnectivityState } from '@/lib/connectivity';
import { preloadOfflineOcrAssets } from '@/lib/ocr';
import {
  clearCloudScans,
  deleteCloudScan,
  fetchCloudScans,
  getSupabaseAccessToken,
  getSupabaseClient,
  hydrateSupabasePublicConfig,
  isSupabaseConfigured,
  mergeScanHistories,
  upsertCloudProfile,
} from '@/lib/supabase';
import { normalizeProfile } from '@/lib/profileBuilder';
import {
  HISTORY_LIMIT,
  hasPendingProfileSync,
  hydrateDeviceStorageFromIdb,
  loadHistory,
  loadLanguage,
  loadProfile,
  loadSyncConsent,
  saveHistory as persistHistory,
  saveProfile as persistProfile,
  saveSyncConsent,
  setPendingProfileSync,
} from '@/lib/storage';
import {
  countPendingSyncScans,
  prepareScanForSave,
  reconcileHistorySyncStatusOnConsentChange,
  syncPendingScans,
} from '@/lib/sync';
import { BrandLogo, LanguageSelector } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';
import AboutScreen from '@/screens/AboutScreen';
import CompareScreen from '@/screens/CompareScreen';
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
  const connectivity = useConnectivityState();
  const { hydrateLocalOnlyMode } = connectivity;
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
  const [syncConsent, setSyncConsent] = useState<boolean>(() => loadSyncConsent());
  const [isSyncing, setIsSyncing] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [compareAId, setCompareAId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('signin');
  const [authInitialErrorCode, setAuthInitialErrorCode] = useState<string | null>(null);
  const [supabaseReady, setSupabaseReady] = useState<boolean>(() => isSupabaseConfigured());

  const touchedRef = useRef({
    user: false,
    profile: false,
    history: false,
    language: false,
    syncConsent: false,
    localOnlyMode: false,
  });
  const authInFlightRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;
  const profileRef = useRef(profile);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    changeAppLanguage(language);
  }, [language]);

  useEffect(() => {
    if (!connectivity.isOnline) return;
    const timer = setTimeout(() => {
      void preloadOfflineOcrAssets();
    }, 1500);
    return () => clearTimeout(timer);
  }, [connectivity.isOnline]);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthInitialErrorCode(null);
        setAuthModalMode('update-password');
        setAuthOpen(true);
        return;
      }
      if (event === 'SIGNED_IN' && session?.user) {
        if (userRef.current?.id === session.user.id || authInFlightRef.current) return;
        void (async () => {
          const restored = await restoreSupabaseSession(profileRef.current);
          if (!restored) return;
          setUser((prev) => (prev?.id === restored.user.id ? prev : restored.user));
          setProfile(restored.profile);
          setHistory(restored.history);
          if (typeof restored.profile.syncConsent === 'boolean') {
            setSyncConsent(restored.profile.syncConsent);
            saveSyncConsent(restored.profile.syncConsent);
          }
          if (restored.profile.language && isSupportedLanguage(restored.profile.language)) {
            setLanguage(restored.profile.language);
            changeAppLanguage(restored.profile.language);
          }
        })();
      }
      if (event === 'SIGNED_OUT') {
        if (!userRef.current) return;
        setUser(null);
        const deviceProfile = loadProfile();
        const deviceHistory = loadHistory();
        setProfile(deviceProfile);
        setHistory(deviceHistory);
        setCurrentId(deviceHistory[0]?.id ?? null);
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [supabaseReady]);

  useEffect(() => {
    let cancelled = false;
    const initialCallbackInfo =
      typeof window !== 'undefined' && window.location?.href
        ? inspectAuthCallbackUrl(window.location.href)
        : undefined;

    void (async () => {
      const [deviceData, authData] = await Promise.all([
        hydrateDeviceStorageFromIdb(),
        hydrateAuthFromIdb(),
      ]);
      if (cancelled) return;

      if (!touchedRef.current.syncConsent) {
        setSyncConsent(deviceData.syncConsent);
      }
      if (!touchedRef.current.localOnlyMode) {
        hydrateLocalOnlyMode(deviceData.localOnlyMode);
      }

      if (authData.user && !touchedRef.current.user) {
        setUser(authData.user);
        if (authData.profile && !touchedRef.current.profile) {
          setProfile(authData.profile);
        }
        if (authData.history.length > 0 && !touchedRef.current.history) {
          setHistory(authData.history);
        }
        const acctLang = authData.profile?.language;
        if (acctLang && isSupportedLanguage(acctLang) && !touchedRef.current.language) {
          setLanguage(acctLang);
          changeAppLanguage(acctLang);
        }
      } else {
        if (!touchedRef.current.profile) {
          setProfile(deviceData.profile);
        }
        if (!touchedRef.current.history && deviceData.history.length > 0) {
          setHistory(deviceData.history);
        }
        if (!touchedRef.current.language) {
          setLanguage(deviceData.language);
          changeAppLanguage(deviceData.language);
        }
      }

      if (!deviceData.localOnlyMode) {
        const hydrated = await hydrateSupabasePublicConfig();
        if (cancelled) return;
        if (hydrated) {
          setSupabaseReady(true);
          authInFlightRef.current = true;
          try {
            const callbackOutcome = await processAuthCallbackFromUrl(initialCallbackInfo);
            if (cancelled) return;

            const restored = await restoreSupabaseSession(authData.profile ?? deviceData.profile);
            if (cancelled) return;

            if (restored && !touchedRef.current.user) {
              setUser(restored.user);
              if (!touchedRef.current.profile) {
                setProfile(restored.profile);
              }
              if (!touchedRef.current.history) {
                setHistory(restored.history);
              }
              if (!touchedRef.current.syncConsent && typeof restored.profile.syncConsent === 'boolean') {
                setSyncConsent(restored.profile.syncConsent);
                saveSyncConsent(restored.profile.syncConsent);
              }
              const cloudLang = restored.profile.language;
              if (cloudLang && isSupportedLanguage(cloudLang) && !touchedRef.current.language) {
                setLanguage(cloudLang);
                changeAppLanguage(cloudLang);
              }

              if (callbackOutcome.status === 'confirmed') {
                setAuthOpen(false);
                setAuthInitialErrorCode(null);
                setTab('dashboard');
                setToast(tRef.current('auth.emailConfirmedToast'));
              } else if (callbackOutcome.status === 'recovery') {
                setAuthInitialErrorCode(null);
                setAuthModalMode('update-password');
                setAuthOpen(true);
              }
            } else if (!restored) {
              if (callbackOutcome.status === 'error') {
                setAuthInitialErrorCode(callbackOutcome.errorCode ?? 'auth_err_confirmation_link_invalid');
                setAuthModalMode('signin');
                setAuthOpen(true);
              }
              const isNavOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
              if (authData.user && authData.isSupabaseCached && isNavOnline && !touchedRef.current.user) {
                signOutAccount();
                setUser(null);
                if (!touchedRef.current.profile) {
                  setProfile(deviceData.profile);
                }
                if (!touchedRef.current.history) {
                  setHistory(deviceData.history);
                }
              }
            }
          } finally {
            authInFlightRef.current = false;
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrateLocalOnlyMode]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  const navigateTo = useCallback((nextTab: TabId) => {
    setTab(nextTab);
    window.scrollTo({ top: 0 });
  }, []);

  const persistProfileState = useCallback(
    (nextProfile: Profile, activeUser: AuthUser | null = user) => {
      const normalized = normalizeProfile(nextProfile);
      touchedRef.current.profile = true;
      setProfile(normalized);
      persistProfile(normalized);
      if (activeUser) {
        saveAccountProfile(activeUser.id, normalized);
        if (isSupabaseConfigured()) {
          if (connectivity.isOnline && !connectivity.localOnlyMode) {
            void upsertCloudProfile(activeUser.id, normalized).then((ok) => {
              setPendingProfileSync(activeUser.id, !ok);
            });
          } else {
            setPendingProfileSync(activeUser.id, true);
          }
        }
      }
    },
    [connectivity.isOnline, connectivity.localOnlyMode, user]
  );

  const persistHistoryState = useCallback(
    (updater: (prev: ScanResult[]) => ScanResult[], activeUser: AuthUser | null = user) => {
      touchedRef.current.history = true;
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
      touchedRef.current.language = true;
      setLanguage(nextLang);
      changeAppLanguage(nextLang);
      const updatedProfile: Profile = { ...profile, language: nextLang };
      persistProfileState(updatedProfile);
      const langMeta = getLanguageOption(nextLang);
      setToast(t('language.changed', { name: langMeta.nativeName }));
    },
    [persistProfileState, profile, t]
  );

  const handleUpdateAccountName = useCallback(
    async (nextName: string) => {
      if (!user) return;
      if (authInFlightRef.current) return;
      authInFlightRef.current = true;
      try {
        const result = await updateAccountDisplayName({
          user,
          name: nextName,
          currentProfile: profileRef.current,
          isOnline: connectivity.isOnline && !connectivity.localOnlyMode,
        });
        touchedRef.current.user = true;
        touchedRef.current.profile = true;
        setUser(result.user);
        setProfile(result.profile);
        persistProfile(result.profile);
        if (result.authMetadataSynced && !result.cloudProfileSynced) {
          setToast(t('auth.nameUpdatedPartialToast'));
        } else {
          setToast(t('auth.nameUpdatedToast'));
        }
      } finally {
        authInFlightRef.current = false;
      }
    },
    [connectivity.isOnline, connectivity.localOnlyMode, t, user]
  );

  const handleSaveProfile = (nextProfile: Profile) => {
    const withLang = normalizeProfile({ ...nextProfile, language, syncConsent });
    const trimmedName = (withLang.name ?? '').trim();
    if (
      user &&
      trimmedName.length >= 2 &&
      trimmedName.length <= 120 &&
      trimmedName !== user.name &&
      !authInFlightRef.current
    ) {
      // Persist locally first and let updateAccountDisplayName perform the single
      // cloud write for both Auth metadata and user_profiles (avoiding a racing
      // upsertCloudProfile call that could overwrite pendingProfileSync).
      touchedRef.current.profile = true;
      setProfile(withLang);
      persistProfile(withLang);
      saveAccountProfile(user.id, withLang);
      authInFlightRef.current = true;
      void updateAccountDisplayName({
        user,
        name: trimmedName,
        currentProfile: withLang,
        isOnline: connectivity.isOnline && !connectivity.localOnlyMode,
      })
        .then((res) => {
          touchedRef.current.user = true;
          touchedRef.current.profile = true;
          setUser(res.user);
          setProfile(res.profile);
          persistProfile(res.profile);
          setToast(
            res.authMetadataSynced && !res.cloudProfileSynced
              ? t('auth.nameUpdatedPartialToast')
              : t('profile.savedToast')
          );
        })
        .catch(() => {
          setToast(t('profile.savedToast'));
        })
        .finally(() => {
          authInFlightRef.current = false;
        });
      return;
    }
    persistProfileState(withLang);
    setToast(t('profile.savedToast'));
  };

  const handleToggleLocalOnlyMode = useCallback(
    (enabled: boolean) => {
      touchedRef.current.localOnlyMode = true;
      connectivity.setLocalOnlyMode(enabled);
      setToast(
        enabled ? t('connectivity.localOnlyEnabledToast') : t('connectivity.onlineRestoredToast')
      );
    },
    [connectivity, t]
  );

  const handleToggleSyncConsent = useCallback(
    (enabled: boolean) => {
      touchedRef.current.syncConsent = true;
      setSyncConsent(enabled);
      saveSyncConsent(enabled);
      const nextProfile: Profile = { ...profile, syncConsent: enabled };
      persistProfileState(nextProfile);
      persistHistoryState((prev) => reconcileHistorySyncStatusOnConsentChange(prev, enabled));

      if (enabled && user && isSupabaseConfigured() && connectivity.isOnline && !connectivity.localOnlyMode) {
        void (async () => {
          const token = await getSupabaseAccessToken();
          if (!token) return;
          const cloudScans = await fetchCloudScans(token, nextProfile);
          if (cloudScans.length > 0) {
            persistHistoryState((prev) => mergeScanHistories(prev, cloudScans));
          }
        })();
      }
    },
    [connectivity.isOnline, connectivity.localOnlyMode, persistHistoryState, persistProfileState, profile, user]
  );

  const ownerId = user?.id ?? 'device';
  const pendingSyncCount = countPendingSyncScans(history);

  const loadPendingDeletes = (uid: string): string[] => {
    try {
      const raw = localStorage.getItem(`foodsafe.pendingDeletes.${uid}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };

  const savePendingDeletes = (uid: string, ids: string[]) => {
    try {
      if (ids.length === 0) localStorage.removeItem(`foodsafe.pendingDeletes.${uid}`);
      else localStorage.setItem(`foodsafe.pendingDeletes.${uid}`, JSON.stringify(ids));
    } catch {
      // ignore
    }
  };

  const handleSyncNow = useCallback(
    async (silent = false) => {
      if (connectivity.localOnlyMode || !connectivity.isOnline || isSyncing) return;

      const cloudConfigured = isSupabaseConfigured();
      if (user && hasPendingProfileSync(user.id) && cloudConfigured) {
        const profileOk = await upsertCloudProfile(user.id, profileRef.current);
        if (profileOk) setPendingProfileSync(user.id, false);
      }

      if (!syncConsent) return;

      if (cloudConfigured && !user) {
        if (!silent) {
          setToast(t('connectivity.signInToSyncToast'));
          setAuthModalMode('signin');
          setAuthOpen(true);
        }
        return;
      }

      const pendingDeletes = user ? loadPendingDeletes(user.id) : [];
      if (countPendingSyncScans(history) === 0 && pendingDeletes.length === 0) {
        return;
      }

      setIsSyncing(true);
      try {
        const accessToken = cloudConfigured ? await getSupabaseAccessToken() : null;
        if (cloudConfigured && !accessToken) {
          if (!silent) {
            setToast(t('connectivity.signInToSyncToast'));
          }
          return;
        }

        if (user && accessToken && pendingDeletes.length > 0) {
          const remaining: string[] = [];
          for (const delId of pendingDeletes) {
            const ok = delId === '__ALL__'
              ? await clearCloudScans(accessToken)
              : await deleteCloudScan(delId, accessToken);
            if (!ok) remaining.push(delId);
          }
          savePendingDeletes(user.id, remaining);
        }

        const outcome = await syncPendingScans({
          scans: history,
          ownerId,
          isOnline: connectivity.isOnline,
          syncConsent,
          isLocalOnlyMode: connectivity.localOnlyMode,
          accessToken,
        });
        if (!outcome.ran) return;

        const now = new Date().toISOString();
        const syncedSet = new Set(outcome.syncedIds);
        const failedSet = new Set(outcome.failedIds);
        const conflictSet = new Set(outcome.conflictIds);

        persistHistoryState((prev) =>
          prev.map((item) => {
            if (syncedSet.has(item.id)) {
              return {
                ...item,
                syncStatus: 'synced',
                syncedAt: now,
                lastSyncError: undefined,
              };
            }
            if (conflictSet.has(item.id)) {
              return {
                ...item,
                syncStatus: 'local-only',
                lastSyncError: 'server_newer',
              };
            }
            if (failedSet.has(item.id)) {
              return {
                ...item,
                syncStatus: 'failed',
                syncAttempts: (item.syncAttempts ?? 0) + 1,
                lastSyncError: outcome.error,
              };
            }
            return item;
          })
        );

        if (outcome.conflictIds.length > 0) {
          setToast(t('connectivity.syncConflictNote', { count: outcome.conflictIds.length }));
        } else if (!silent && outcome.syncedIds.length > 0) {
          setToast(t('connectivity.syncDoneToast', { count: outcome.syncedIds.length }));
        } else if (!silent && outcome.failedIds.length > 0) {
          setToast(t('connectivity.syncPartialToast'));
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [
      connectivity.isOnline,
      connectivity.localOnlyMode,
      history,
      isSyncing,
      ownerId,
      persistHistoryState,
      syncConsent,
      t,
      user,
    ]
  );

  useEffect(() => {
    if (connectivity.localOnlyMode || !connectivity.isOnline || isSyncing) {
      return;
    }
    if (isSupabaseConfigured() && !user) return;
    const pendingProfile = user ? hasPendingProfileSync(user.id) : false;
    const pendingDeleteCount = user && syncConsent ? loadPendingDeletes(user.id).length : 0;
    const hasPendingScanWork = syncConsent && (pendingSyncCount > 0 || pendingDeleteCount > 0);
    if (!pendingProfile && !hasPendingScanWork) return;

    const timer = setTimeout(() => {
      void handleSyncNow(true);
    }, 500);
    return () => clearTimeout(timer);
  }, [
    connectivity.isOnline,
    connectivity.localOnlyMode,
    handleSyncNow,
    isSyncing,
    pendingSyncCount,
    profile,
    syncConsent,
    user,
  ]);

  const addResult = (result: ScanResult) => {
    const prepared = prepareScanForSave(result, { ownerId, syncConsent });
    persistHistoryState((prev) => [prepared, ...prev]);
    setCurrentId(prepared.id);
  };

  const updateScan = (updated: ScanResult) => {
    const prepared = prepareScanForSave(
      { ...updated, updatedAt: new Date().toISOString() },
      { ownerId, syncConsent }
    );
    persistHistoryState((prev) =>
      prev.map((item) => (item.id === prepared.id ? prepared : item))
    );
    setToast(t('editText.correctedToast'));
  };

  const deleteResult = (id: string) => {
    persistHistoryState((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (currentId === id) setCurrentId(next[0]?.id ?? null);
      return next;
    });
    if (user && isSupabaseConfigured() && syncConsent) {
      void (async () => {
        const token =
          connectivity.isOnline && !connectivity.localOnlyMode ? await getSupabaseAccessToken() : null;
        if (!token || !(await deleteCloudScan(id, token))) {
          const existing = loadPendingDeletes(user.id);
          if (!existing.includes(id)) savePendingDeletes(user.id, [...existing, id]);
        }
      })();
    }
  };

  const clearHistory = () => {
    persistHistoryState(() => []);
    setCurrentId(null);
    if (user && isSupabaseConfigured() && syncConsent) {
      void (async () => {
        const token =
          connectivity.isOnline && !connectivity.localOnlyMode ? await getSupabaseAccessToken() : null;
        if (!token || !(await clearCloudScans(token))) {
          savePendingDeletes(user.id, ['__ALL__']);
        }
      })();
    }
  };

  const openResult = (id: string) => {
    setCurrentId(id);
    navigateTo('results');
  };

  const openCompare = (firstId?: string) => {
    setCompareAId(firstId ?? current?.id ?? history[0]?.id ?? null);
    navigateTo('compare');
  };

  const cacheAiExplanation = useCallback(
    (scanId: string, explanation: AiExplanation) => {
      const now = new Date().toISOString();
      persistHistoryState((prev) =>
        prev.map((item) =>
          item.id === scanId
            ? {
                ...item,
                updatedAt: now,
                syncStatus: syncConsent ? 'pending' : item.syncStatus,
                aiExplanations: {
                  ...(item.aiExplanations ?? {}),
                  [explanation.language]: explanation,
                },
              }
            : item
        )
      );
    },
    [persistHistoryState, syncConsent]
  );

  const handleSignIn = async (email: string, password: string) => {
    if (authInFlightRef.current) return;
    touchedRef.current.user = true;
    authInFlightRef.current = true;
    try {
      const result = await signInWithSupabase({ email, password, fallbackProfile: profile });
      setUser(result.user);
      setProfile(result.profile);
      setHistory(result.history);
      setCurrentId(result.history[0]?.id ?? null);
      if (typeof result.profile.syncConsent === 'boolean') {
        setSyncConsent(result.profile.syncConsent);
        saveSyncConsent(result.profile.syncConsent);
      }
      if (result.profile.language && isSupportedLanguage(result.profile.language)) {
        setLanguage(result.profile.language);
        changeAppLanguage(result.profile.language);
      }
      setToast(t('auth.accountSignedInToast', { name: result.user.name }));
    } finally {
      authInFlightRef.current = false;
    }
  };

  const handleRegister = async (name: string, email: string, password: string) => {
    if (authInFlightRef.current) return { needsEmailConfirmation: false };
    touchedRef.current.user = true;
    authInFlightRef.current = true;
    try {
      const trimmedName = name.trim();
      const initialProfile: Profile = {
        ...profile,
        name: trimmedName,
        language,
        syncConsent,
      };
      const created = await registerWithSupabase({
        name: trimmedName,
        email,
        password,
        initialProfile,
        initialHistory: history,
      });
      if (created.needsEmailConfirmation || !created.user) {
        return { needsEmailConfirmation: true };
      }
      setUser(created.user);
      setProfile(created.profile);
      setHistory(created.history);
      setToast(t('auth.accountCreatedToast', { name: created.user.name }));
      return { needsEmailConfirmation: false };
    } finally {
      authInFlightRef.current = false;
    }
  };

  const handleResendConfirmation = async (email: string) => {
    if (authInFlightRef.current) return;
    authInFlightRef.current = true;
    try {
      await resendConfirmationEmail(email);
    } finally {
      authInFlightRef.current = false;
    }
  };

  const handleSignOut = () => {
    touchedRef.current.user = true;
    setUser(null);
    const deviceProfile = loadProfile();
    const deviceHistory = loadHistory();
    setProfile(deviceProfile);
    setHistory(deviceHistory);
    setCurrentId(deviceHistory[0]?.id ?? null);
    setToast(t('auth.accountSignedOutToast'));
    void signOutWithSupabase();
  };

  const handleResetPassword = async (email: string) => {
    if (authInFlightRef.current) return;
    authInFlightRef.current = true;
    try {
      await requestPasswordReset(email);
    } finally {
      authInFlightRef.current = false;
    }
  };

  const handleUpdatePassword = async (newPassword: string) => {
    if (authInFlightRef.current) return;
    authInFlightRef.current = true;
    try {
      await updatePasswordForSession(newPassword);
      setToast(t('auth.passwordUpdatedNotice'));
    } finally {
      authInFlightRef.current = false;
    }
  };

  const current = history.find((r) => r.id === currentId) ?? history[0] ?? null;

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#1B2420] pb-20 md:pb-12">
      <header className="sticky top-0 z-30 border-b border-[#E3E7E1] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:h-16 sm:gap-6 sm:px-6">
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

          <nav className="hidden items-center gap-5 md:flex" aria-label="Main navigation">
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

          <div className="flex items-center gap-2 shrink-0">
            <ConnectionStatusChip
              mode={connectivity.mode}
              pendingSyncCount={pendingSyncCount}
              isSyncing={isSyncing}
              localOnlyMode={connectivity.localOnlyMode}
              syncConsent={syncConsent}
              onSyncNow={() => void handleSyncNow(false)}
            />
            <PWAInstallButton compact />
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
            connectionMode={connectivity.mode}
            localOnlyMode={connectivity.localOnlyMode}
            syncConsent={syncConsent}
            pendingSyncCount={pendingSyncCount}
            isSyncing={isSyncing}
            onSyncNow={() => void handleSyncNow(false)}
            onNavigate={navigateTo}
            onOpenResult={openResult}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}
        {tab === 'scan' && (
          <ScanScreen
            profile={profile}
            connectionMode={connectivity.mode}
            localOnlyMode={connectivity.localOnlyMode}
            isOnline={connectivity.isOnline}
            onAiUnavailable={connectivity.markAiUnavailable}
            onAiAvailable={() => connectivity.markAiAvailable()}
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
            connectionMode={connectivity.mode}
            syncConsent={syncConsent}
            isOnline={connectivity.isOnline}
            canCompare={history.length >= 2}
            onCacheExplanation={cacheAiExplanation}
            onUpdateScan={updateScan}
            onAiUnavailable={connectivity.markAiUnavailable}
            onAiAvailable={() => connectivity.markAiAvailable()}
            onGoToScan={() => navigateTo('scan')}
            onCompare={openCompare}
          />
        )}
        {tab === 'history' && (
          <HistoryScreen
            history={history}
            pendingSyncCount={pendingSyncCount}
            connectionMode={connectivity.mode}
            syncConsent={syncConsent}
            isOnline={connectivity.isOnline}
            isSyncing={isSyncing}
            onSyncNow={() => void handleSyncNow(false)}
            onOpen={openResult}
            onDelete={deleteResult}
            onClear={clearHistory}
            onGoToScan={() => navigateTo('scan')}
            onCompare={openCompare}
          />
        )}
        {tab === 'compare' && (
          <CompareScreen
            history={history}
            profile={profile}
            initialAId={compareAId}
            onBack={() => navigateTo('history')}
            onOpenScan={openResult}
            onGoToScan={() => navigateTo('scan')}
          />
        )}
        {tab === 'profile' && (
          <ProfileScreen
            profile={profile}
            user={user}
            language={language}
            connectionMode={connectivity.mode}
            localOnlyMode={connectivity.localOnlyMode}
            syncConsent={syncConsent}
            pendingSyncCount={pendingSyncCount}
            isSyncing={isSyncing}
            onSave={handleSaveProfile}
            onLanguageChange={handleLanguageChange}
            onToggleLocalOnlyMode={handleToggleLocalOnlyMode}
            onToggleSyncConsent={handleToggleSyncConsent}
            onSyncNow={() => void handleSyncNow(false)}
            onOpenAuth={() => setAuthOpen(true)}
            onSignOut={handleSignOut}
            onUpdateAccountName={handleUpdateAccountName}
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
        initialMode={authModalMode}
        initialErrorCode={authInitialErrorCode}
        isOnline={connectivity.isOnline}
        onClose={() => {
          setAuthOpen(false);
          setAuthModalMode('signin');
          setAuthInitialErrorCode(null);
        }}
        onSignIn={handleSignIn}
        onRegister={handleRegister}
        onResendConfirmation={handleResendConfirmation}
        onResetPassword={handleResetPassword}
        onUpdatePassword={handleUpdatePassword}
      />
    </div>
  );
}
