import { Cloud, CloudOff, RefreshCw, Sparkles, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/uiUtils';
import type { ConnectionMode, SyncStatus } from '@/types';

export function ConnectionStatusChip({
  mode,
  pendingSyncCount,
  isSyncing,
  localOnlyMode = false,
  syncConsent = false,
  onSyncNow,
}: {
  mode: ConnectionMode;
  pendingSyncCount: number;
  isSyncing: boolean;
  localOnlyMode?: boolean;
  syncConsent?: boolean;
  onSyncNow?: () => void;
}) {
  const { t } = useTranslation();

  if (mode === 'offline-local') {
    const label = localOnlyMode ? t('connectivity.localOnlyModeChip') : t('connectivity.offlineLocal');
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] px-2.5 py-1.5 text-xs font-semibold text-[#8A5308] whitespace-nowrap"
        title={label}
      >
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">{localOnlyMode ? t('connectivity.localOnlyShort') : t('connectivity.offlineShort')}</span>
      </span>
    );
  }

  if (syncConsent && pendingSyncCount > 0) {
    return (
      <button
        type="button"
        onClick={onSyncNow}
        disabled={isSyncing}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] px-2.5 py-1.5 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3] whitespace-nowrap disabled:opacity-60"
        title={t('connectivity.syncNow')}
      >
        <RefreshCw className={cn('h-3.5 w-3.5 shrink-0', isSyncing && 'animate-spin')} />
        <span className="hidden sm:inline">
          {isSyncing ? t('connectivity.syncing') : t('connectivity.syncPending', { count: pendingSyncCount })}
        </span>
        <span className="sm:hidden tabular-nums">{pendingSyncCount}</span>
      </button>
    );
  }

  if (mode === 'online-ai-unavailable') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-medium text-[#526058] whitespace-nowrap"
        title={t('connectivity.onlineAiUnavailable')}
      >
        <CloudOff className="h-3.5 w-3.5 shrink-0 text-[#8A5308]" />
        <span className="hidden lg:inline">{t('connectivity.onlineAiUnavailable')}</span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] px-2.5 py-1.5 text-xs font-semibold text-[#1E4D3B] whitespace-nowrap"
      title={t('connectivity.onlineAiReady')}
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0" />
      <span className="hidden lg:inline">{t('connectivity.onlineAiReady')}</span>
    </span>
  );
}

export function SyncStatusBadge({
  status,
  connectionMode = 'online-ai-ready',
  syncConsent = true,
}: {
  status?: SyncStatus;
  connectionMode?: ConnectionMode;
  syncConsent?: boolean;
}) {
  const { t } = useTranslation();

  if (status === 'synced') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#C5DACA] bg-[#EEF5F0] px-2 py-0.5 text-[11px] font-semibold text-[#1E4D3B] whitespace-nowrap">
        <Cloud className="h-3 w-3 shrink-0" />
        <span>{t('connectivity.synced')}</span>
      </span>
    );
  }
  if (status === 'pending' || status === 'failed') {
    if (!syncConsent) {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#E3E7E1] bg-[#FAF9F6] px-2 py-0.5 text-[11px] font-medium text-[#526058] whitespace-nowrap">
          <span>{t('connectivity.localOnlyBadge')}</span>
        </span>
      );
    }
    if (connectionMode === 'offline-local') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#F3DA9E] bg-[#FEF9EC] px-2 py-0.5 text-[11px] font-semibold text-[#8A5308] whitespace-nowrap">
          <WifiOff className="h-3 w-3 shrink-0" />
          <span>{t('connectivity.queuedPausedBadge')}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#F3DA9E] bg-[#FEF9EC] px-2 py-0.5 text-[11px] font-semibold text-[#8A5308] whitespace-nowrap">
        <RefreshCw className="h-3 w-3 shrink-0" />
        <span>{status === 'failed' ? t('connectivity.syncFailed') : t('connectivity.syncPending', { count: 1 })}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-[#E3E7E1] bg-[#FAF9F6] px-2 py-0.5 text-[11px] font-medium text-[#526058] whitespace-nowrap">
      <span>{t('connectivity.localOnlyBadge')}</span>
    </span>
  );
}
