import type { ScanResult } from '@/types';

export interface SyncScanSummaryPayload {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  productName: string;
  source: ScanResult['source'];
  ocrConfidence?: number;
  verdict: ScanResult['verdict'];
  correctedManually?: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: ScanResult['extracted']['declaredContains'];
    mayContain: ScanResult['extracted']['mayContain'];
    additives: ScanResult['extracted']['additives'];
    expiry: {
      iso?: string;
      status: ScanResult['extracted']['expiry']['status'];
      text?: string;
    };
    sugarPer100g?: number;
    sodiumMgPer100g?: number;
    analysisCompleteness?: ScanResult['extracted']['analysisCompleteness'];
  };
  findingsCount: number;
}

export interface SyncResponsePayload {
  ok: boolean;
  acceptedIds: string[];
  skippedDuplicateIds: string[];
  conflicts: Array<{ id: string; reason: string; serverUpdatedAt: string }>;
  syncedAt: string;
  error?: string;
}

let syncInFlight: Promise<SyncBatchOutcome> | null = null;

export interface SyncBatchOutcome {
  ran: boolean;
  syncedIds: string[];
  failedIds: string[];
  conflictIds: string[];
  error?: string;
}

export function prepareScanForSave(
  scan: ScanResult,
  opts: { ownerId: string; syncConsent: boolean }
): ScanResult {
  const now = new Date().toISOString();
  return {
    ...scan,
    ownerId: opts.ownerId,
    updatedAt: scan.updatedAt ?? now,
    syncStatus: opts.syncConsent ? 'pending' : 'local-only',
    syncAttempts: scan.syncAttempts ?? 0,
  };
}

export function toSyncSummaryPayload(scan: ScanResult, ownerId: string): SyncScanSummaryPayload {
  return {
    id: scan.id,
    ownerId: scan.ownerId ?? ownerId,
    createdAt: scan.createdAt,
    updatedAt: scan.updatedAt ?? scan.createdAt,
    productName: scan.productName,
    source: scan.source,
    ocrConfidence: scan.ocrConfidence,
    verdict: scan.verdict,
    correctedManually: scan.correctedManually,
    extracted: {
      ingredients: scan.extracted.ingredients,
      declaredContains: scan.extracted.declaredContains,
      mayContain: scan.extracted.mayContain,
      additives: scan.extracted.additives,
      expiry: {
        iso: scan.extracted.expiry.iso,
        status: scan.extracted.expiry.status,
        text: scan.extracted.expiry.text,
      },
      sugarPer100g: scan.extracted.sugarPer100g,
      sodiumMgPer100g: scan.extracted.sodiumMgPer100g,
      analysisCompleteness: scan.extracted.analysisCompleteness,
    },
    findingsCount: scan.findings.length,
  };
}

export function reconcileHistorySyncStatusOnConsentChange(
  scans: ScanResult[],
  syncConsent: boolean
): ScanResult[] {
  return scans.map((item) => {
    if (syncConsent) {
      return item.syncStatus === 'local-only' || !item.syncStatus
        ? { ...item, syncStatus: 'pending' }
        : item;
    }
    return item.syncStatus === 'pending' || item.syncStatus === 'failed'
      ? { ...item, syncStatus: 'local-only', lastSyncError: undefined }
      : item;
  });
}

export function countPendingSyncScans(scans: ScanResult[]): number {
  return scans.filter((s) => s.syncStatus === 'pending' || s.syncStatus === 'failed').length;
}

export async function syncPendingScans(opts: {
  scans: ScanResult[];
  ownerId: string;
  isOnline: boolean;
  syncConsent: boolean;
  isLocalOnlyMode?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<SyncBatchOutcome> {
  if (opts.isLocalOnlyMode || !opts.isOnline || !opts.syncConsent) {
    return { ran: false, syncedIds: [], failedIds: [], conflictIds: [] };
  }

  const eligible = opts.scans.filter((s) => s.syncStatus === 'pending' || s.syncStatus === 'failed');
  if (eligible.length === 0) {
    return { ran: false, syncedIds: [], failedIds: [], conflictIds: [] };
  }

  if (syncInFlight) {
    return syncInFlight;
  }

  const doFetch = opts.fetchImpl ?? fetch;

  syncInFlight = (async (): Promise<SyncBatchOutcome> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const records = eligible.map((scan) => toSyncSummaryPayload(scan, opts.ownerId));
      const res = await doFetch('/api/sync/scans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ownerId: opts.ownerId,
          records,
        }),
      });
      const data = (await res.json()) as SyncResponsePayload;
      if (!res.ok || !data.ok) {
        return {
          ran: true,
          syncedIds: [],
          failedIds: eligible.map((s) => s.id),
          conflictIds: [],
          error: data.error ?? `Sync failed (${res.status})`,
        };
      }

      const syncedIds = Array.from(
        new Set([...(data.acceptedIds ?? []), ...(data.skippedDuplicateIds ?? [])])
      );
      const conflictIds = (data.conflicts ?? []).map((c) => c.id);

      return {
        ran: true,
        syncedIds,
        failedIds: [],
        conflictIds,
      };
    } catch (err) {
      return {
        ran: true,
        syncedIds: [],
        failedIds: eligible.map((s) => s.id),
        conflictIds: [],
        error: err instanceof Error ? err.message : 'Network error during sync',
      };
    } finally {
      clearTimeout(timer);
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}
