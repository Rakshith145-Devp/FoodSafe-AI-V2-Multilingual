import { useCallback, useEffect, useState } from 'react';
import { loadLocalOnlyMode, saveLocalOnlyMode } from '@/lib/storage';
import type { ConnectionMode, ConnectivityHealth } from '@/types';

const HEALTH_TIMEOUT_MS = 4500;

export async function probeBackendHealth(localOnlyMode = false): Promise<ConnectivityHealth> {
  const now = new Date().toISOString();
  if (localOnlyMode) {
    return {
      online: false,
      aiAvailable: false,
      provider: 'local',
      checkedAt: now,
      reason: 'local_only_mode',
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      online: false,
      aiAvailable: false,
      provider: 'local',
      checkedAt: now,
      reason: 'navigator_offline',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        online: true,
        aiAvailable: false,
        provider: 'local',
        checkedAt: now,
        reason: `http_${res.status}`,
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      geminiConfigured?: boolean;
      aiAvailable?: boolean;
      provider?: string;
      fallbackProvider?: string;
    };
    const aiAvailable = Boolean(data.aiAvailable ?? data.geminiConfigured);
    return {
      online: true,
      aiAvailable,
      provider: data.provider ?? (aiAvailable ? 'gemini' : 'local'),
      fallbackProvider: data.fallbackProvider,
      checkedAt: now,
      reason: aiAvailable ? undefined : 'ai_not_configured',
    };
  } catch {
    const navOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return {
      online: navOnline,
      aiAvailable: false,
      provider: 'local',
      checkedAt: now,
      reason: navOnline ? 'server_unreachable' : 'navigator_offline',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function deriveConnectionMode(
  isNavigatorOnline: boolean,
  health: ConnectivityHealth,
  localOnlyMode = false
): ConnectionMode {
  if (localOnlyMode || !isNavigatorOnline || !health.online) {
    return 'offline-local';
  }
  if (!health.aiAvailable) {
    return 'online-ai-unavailable';
  }
  return 'online-ai-ready';
}

export function useConnectivityState() {
  const [localOnlyMode, setLocalOnlyModeState] = useState<boolean>(() => loadLocalOnlyMode());
  const [isNavigatorOnline, setIsNavigatorOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [health, setHealth] = useState<ConnectivityHealth>(() => ({
    online: typeof navigator !== 'undefined' ? navigator.onLine && !loadLocalOnlyMode() : !loadLocalOnlyMode(),
    aiAvailable: false,
    provider: 'local',
    checkedAt: new Date().toISOString(),
  }));

  const refreshHealth = useCallback(
    async (overrideLocalOnly?: boolean) => {
      const effectiveLocalOnly = overrideLocalOnly ?? localOnlyMode;
      const next = await probeBackendHealth(effectiveLocalOnly);
      setHealth(next);
      return next;
    },
    [localOnlyMode]
  );

  const setLocalOnlyMode = useCallback(
    (enabled: boolean) => {
      setLocalOnlyModeState(enabled);
      saveLocalOnlyMode(enabled);
      if (enabled) {
        setHealth({
          online: false,
          aiAvailable: false,
          provider: 'local',
          checkedAt: new Date().toISOString(),
          reason: 'local_only_mode',
        });
      } else {
        void refreshHealth(false);
      }
    },
    [refreshHealth]
  );

  const markAiUnavailable = useCallback((reason = 'upstream_unavailable') => {
    setHealth((prev) => ({
      ...prev,
      aiAvailable: false,
      checkedAt: new Date().toISOString(),
      reason,
    }));
  }, []);

  const markAiAvailable = useCallback((provider = 'gemini') => {
    setHealth((prev) => ({
      ...prev,
      online: !localOnlyMode,
      aiAvailable: !localOnlyMode,
      provider: localOnlyMode ? 'local' : provider,
      checkedAt: new Date().toISOString(),
      reason: localOnlyMode ? 'local_only_mode' : undefined,
    }));
  }, [localOnlyMode]);

  useEffect(() => {
    if (localOnlyMode) {
      setHealth({
        online: false,
        aiAvailable: false,
        provider: 'local',
        checkedAt: new Date().toISOString(),
        reason: 'local_only_mode',
      });
      return;
    }

    void refreshHealth(false);

    const onOnline = () => {
      setIsNavigatorOnline(true);
      void refreshHealth(false);
    };
    const onOffline = () => {
      setIsNavigatorOnline(false);
      setHealth({
        online: false,
        aiAvailable: false,
        provider: 'local',
        checkedAt: new Date().toISOString(),
        reason: 'navigator_offline',
      });
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const interval = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void refreshHealth(false);
      }
    }, 60_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(interval);
    };
  }, [localOnlyMode, refreshHealth]);

  const mode = deriveConnectionMode(isNavigatorOnline, health, localOnlyMode);

  return {
    localOnlyMode,
    setLocalOnlyMode,
    hydrateLocalOnlyMode: useCallback((enabled: boolean) => {
      setLocalOnlyModeState(enabled);
      if (enabled) {
        setHealth({
          online: false,
          aiAvailable: false,
          provider: 'local',
          checkedAt: new Date().toISOString(),
          reason: 'local_only_mode',
        });
      }
    }, []),
    isOnline: !localOnlyMode && isNavigatorOnline && health.online,
    isNavigatorOnline,
    aiAvailable: mode === 'online-ai-ready',
    mode,
    health,
    refreshHealth,
    markAiUnavailable,
    markAiAvailable,
  };
}
