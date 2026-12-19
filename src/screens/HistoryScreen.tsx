import { useState } from 'react';
import { Camera, Leaf, RefreshCw, Scale, Search, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SyncStatusBadge } from '@/components/ConnectionBanner';
import { translateTimeAgo } from '@/lib/i18nFormatters';
import { Card, VerdictBadge } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';
import type { ConnectionMode, ScanResult, Verdict } from '@/types';

interface Props {
  history: ScanResult[];
  pendingSyncCount: number;
  connectionMode: ConnectionMode;
  syncConsent: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  onSyncNow: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  onGoToScan: () => void;
  onCompare: (firstId?: string) => void;
}

type VerdictFilter = 'all' | Verdict;

export default function HistoryScreen({
  history,
  pendingSyncCount,
  connectionMode,
  syncConsent,
  isOnline,
  isSyncing,
  onSyncNow,
  onOpen,
  onDelete,
  onClear,
  onGoToScan,
  onCompare,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<VerdictFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  if (history.length === 0) {
    return (
      <Card className="mx-auto max-w-2xl border-dashed p-10 text-center">
        <Camera className="mx-auto h-10 w-10 text-[#7A8C82]" />
        <h2 className="mt-4 font-display text-lg font-bold text-[#1B2420]">{t('history.emptyTitle')}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#526058]">
          {t('history.emptyBody')}
        </p>
        <button
          type="button"
          onClick={onGoToScan}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
        >
          {t('history.emptyCta')}
        </button>
      </Card>
    );
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = history.filter((item) => {
    if (filter !== 'all' && item.verdict !== filter) return false;
    if (!normalizedQuery) return true;
    return (
      item.productName.toLowerCase().includes(normalizedQuery) ||
      item.extracted.ingredients.some((ing) => ing.toLowerCase().includes(normalizedQuery))
    );
  });

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 4000);
      return;
    }
    setConfirmClear(false);
    onClear();
  };

  const filters: { id: VerdictFilter; label: string }[] = [
    { id: 'all', label: t('history.filterAll') },
    { id: 'danger', label: t('history.filterDanger') },
    { id: 'caution', label: t('history.filterCaution') },
    { id: 'safe', label: t('history.filterSafe') },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-extrabold text-[#1B2420]">{t('history.title')}</h2>
          <p className="mt-1 text-sm text-[#526058]">
            {t('history.subtitle')}
            <span aria-hidden="true"> · </span>
            <span className="tabular-nums font-medium text-[#1B2420]">
              {t('history.count', { count: history.length })}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {history.length >= 2 && (
            <button
              type="button"
              onClick={() => onCompare(history[0]?.id)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#1E4D3B] bg-[#EEF5F0] px-4 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3]"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>{t('compare.compareButton')}</span>
            </button>
          )}
          {syncConsent && pendingSyncCount > 0 && isOnline && connectionMode !== 'offline-local' && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] px-4 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3] disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isSyncing && 'animate-spin')} />
              <span>{isSyncing ? t('connectivity.syncing') : t('connectivity.syncNow')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClearClick}
            className={cn(
              'min-h-[40px] rounded-xl border px-4 py-2 text-xs font-semibold transition',
              confirmClear
                ? 'border-[#B91C1C] bg-[#FDF3F2] text-[#8F201B]'
                : 'border-[#D4DDD6] bg-white text-[#526058] hover:border-[#E5ACA8] hover:bg-[#FDF3F2] hover:text-[#8F201B]'
            )}
          >
            {confirmClear ? t('history.confirmClear') : t('history.clearAll')}
          </button>
        </div>
      </div>

      {syncConsent && pendingSyncCount > 0 && (!isOnline || connectionMode === 'offline-local') && (
        <Card className="border-[#F3DA9E] bg-[#FEF9EC] p-3.5">
          <p className="text-xs font-medium text-[#7A4907]">
            {t('connectivity.pausedWithQueue', { count: pendingSyncCount })}
          </p>
        </Card>
      )}

      <Card className="p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#7A8C82]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('history.searchPlaceholder')}
              className="min-h-[42px] w-full rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] pl-10 pr-4 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:bg-white focus:ring-2 focus:ring-[#1E4D3B]/15"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#F2F5F2] p-1">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={cn(
                  'min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap',
                  filter === f.id
                    ? 'bg-white text-[#1E4D3B] shadow-sm'
                    : 'text-[#526058] hover:text-[#1B2420]'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-[#526058]">{t('history.emptyFilter')}</p>
        </Card>
      ) : (
        <Card className="divide-y divide-[#ECEFE9]">
          {filtered.map((r) => {
            const sourceText =
              r.source === 'gemini'
                ? t('results.sourceGemini')
                : r.source === 'ocr'
                  ? r.fallbackUsed
                    ? t('results.sourceOcrFallback')
                    : t('results.sourceOcr')
                  : r.source === 'openfoodfacts'
                    ? t('results.sourceOpenFoodFacts')
                    : t('results.sourceSample');

            return (
              <div
                key={r.id}
                className="flex flex-wrap items-center gap-3.5 p-4 transition hover:bg-[#FAF9F6] sm:flex-nowrap"
              >
                {r.thumbUrl ? (
                  <img
                    src={r.thumbUrl}
                    alt={r.productName}
                    className="h-14 w-14 shrink-0 rounded-xl border border-[#DCE2DA] object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#EEF5F0] text-[#1E4D3B]">
                    <Leaf className="h-6 w-6" />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onOpen(r.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-sm font-bold text-[#1B2420] sm:text-base">{r.productName}</p>
                  <p className="mt-0.5 truncate text-xs text-[#526058]">
                    {translateTimeAgo(r.createdAt, t)}
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">
                      {t('history.findingsCount', { count: r.findings.length })}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>{sourceText}</span>
                    {r.photoCount && r.photoCount > 1 && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>{t('results.photosCount', { count: r.photoCount })}</span>
                      </>
                    )}
                  </p>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <SyncStatusBadge
                    status={r.syncStatus}
                    connectionMode={connectionMode}
                    syncConsent={syncConsent}
                  />
                  <VerdictBadge verdict={r.verdict} size="sm" />
                  <button
                    type="button"
                    onClick={() => onDelete(r.id)}
                    aria-label={t('history.deleteLabel')}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#7A8C82] transition hover:bg-[#FDF3F2] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
