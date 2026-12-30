import type {
  Additive,
  ExtractedLabel,
  Finding,
  OffCrossCheckReport,
  OpenFoodFactsProduct,
  ScanResult,
} from '@/types';

export interface SyncAdditivePayload {
  code: string;
  name: string;
  note: string;
  concern: boolean;
  ins: string | null;
  commonName: string | null;
  functionClass: string | null;
  source: string | null;
  relatedAllergen: Additive['relatedAllergen'] | null;
}

export interface SyncExpiryCandidatePayload {
  raw: string;
  kind: NonNullable<ExtractedLabel['expiry']['candidates']>[number]['kind'];
  iso: string | null;
  precision: 'day' | 'month' | null;
}

export interface SyncScanSummaryPayload {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  productName: string;
  source: ScanResult['source'];
  ocrConfidence: number | null;
  verdict: ScanResult['verdict'];
  correctedManually: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: ScanResult['extracted']['declaredContains'];
    mayContain: ScanResult['extracted']['mayContain'];
    rawDeclaredTerms: string[];
    rawMayTerms: string[];
    additives: SyncAdditivePayload[];
    additivesReliable: boolean | null;
    expiry: {
      iso: string | null;
      status: ScanResult['extracted']['expiry']['status'];
      text: string | null;
      labelType: ExtractedLabel['expiry']['labelType'] | null;
      precision: ExtractedLabel['expiry']['precision'] | null;
      note: string | null;
      candidates: SyncExpiryCandidatePayload[];
    };
    mrp: {
      text: string;
      amount: number | null;
      currency: string | null;
    } | null;
    manufacturingDate: {
      text: string;
      iso: string | null;
      precision: 'day' | 'month' | null;
      kind: 'mfg' | 'packed';
    } | null;
    shelfLife: string | null;
    shelfLifeSource?: 'printed' | 'calculated' | null;
    shelfLifeBasis?: string | null;
    productCategory?: string | null;
    sugarPer100g: number | null;
    sodiumMgPer100g: number | null;
    saturatedFatPer100g: number | null;
    transFatPer100g: number | null;
    cholesterolMgPer100g: number | null;
    caloriesKcalPer100g: number | null;
    proteinPer100g: number | null;
    fibrePer100g: number | null;
    calciumMgPer100g: number | null;
    ironMgPer100g: number | null;
    potassiumMgPer100g: number | null;
    servingSizeText: string | null;
    warnings: string[];
    unreadableFields: string[];
    extractionNotes: string[];
    analysisCompleteness: ScanResult['extracted']['analysisCompleteness'] | null;
    detectedBarcode: string | null;
  };
  findings: Finding[];
  findingsCount: number;
  openFoodFacts: OpenFoodFactsProduct | null;
  offCrossCheck: OffCrossCheckReport | null;
  aiExplanations?: ScanResult['aiExplanations'];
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

function nullableNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function nullableStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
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
  const ext = scan.extracted;
  const additives: SyncAdditivePayload[] = (ext.additives ?? []).map((a) => ({
    code: a.code,
    name: a.name,
    note: a.note ?? '',
    concern: Boolean(a.concern),
    ins: nullableStr(a.ins),
    commonName: nullableStr(a.commonName),
    functionClass: nullableStr(a.functionClass),
    source: nullableStr(a.source),
    relatedAllergen: a.relatedAllergen ?? null,
  }));

  const expiryCandidates: SyncExpiryCandidatePayload[] = (ext.expiry.candidates ?? []).map((c) => ({
    raw: c.raw,
    kind: c.kind,
    iso: nullableStr(c.iso),
    precision: c.precision ?? null,
  }));

  return {
    id: scan.id,
    ownerId: scan.ownerId ?? ownerId,
    createdAt: scan.createdAt,
    updatedAt: scan.updatedAt ?? scan.createdAt,
    productName: scan.productName,
    source: scan.source,
    ocrConfidence: nullableNum(scan.ocrConfidence),
    verdict: scan.verdict,
    correctedManually: Boolean(scan.correctedManually),
    extracted: {
      ingredients: ext.ingredients ?? [],
      declaredContains: ext.declaredContains ?? [],
      mayContain: ext.mayContain ?? [],
      rawDeclaredTerms: ext.rawDeclaredTerms ?? [],
      rawMayTerms: ext.rawMayTerms ?? [],
      additives,
      additivesReliable: typeof ext.additivesReliable === 'boolean' ? ext.additivesReliable : null,
      expiry: {
        iso: nullableStr(ext.expiry.iso),
        status: ext.expiry.status,
        text: nullableStr(ext.expiry.text),
        labelType: ext.expiry.labelType ?? null,
        precision: ext.expiry.precision ?? null,
        note: nullableStr(ext.expiry.note),
        candidates: expiryCandidates,
      },
      mrp: ext.mrp
        ? {
            text: ext.mrp.text,
            amount: nullableNum(ext.mrp.amount),
            currency: nullableStr(ext.mrp.currency),
          }
        : null,
      manufacturingDate: ext.manufacturingDate
        ? {
            text: ext.manufacturingDate.text,
            iso: nullableStr(ext.manufacturingDate.iso),
            precision: ext.manufacturingDate.precision ?? null,
            kind: ext.manufacturingDate.kind,
          }
        : null,
      shelfLife: nullableStr(ext.shelfLife),
      shelfLifeSource: ext.shelfLifeSource ?? null,
      shelfLifeBasis: nullableStr(ext.shelfLifeBasis),
      productCategory: nullableStr(ext.productCategory),
      sugarPer100g: nullableNum(ext.sugarPer100g),
      sodiumMgPer100g: nullableNum(ext.sodiumMgPer100g),
      saturatedFatPer100g: nullableNum(ext.saturatedFatPer100g),
      transFatPer100g: nullableNum(ext.transFatPer100g),
      cholesterolMgPer100g: nullableNum(ext.cholesterolMgPer100g),
      caloriesKcalPer100g: nullableNum(ext.caloriesKcalPer100g),
      proteinPer100g: nullableNum(ext.proteinPer100g),
      fibrePer100g: nullableNum(ext.fibrePer100g),
      calciumMgPer100g: nullableNum(ext.calciumMgPer100g),
      ironMgPer100g: nullableNum(ext.ironMgPer100g),
      potassiumMgPer100g: nullableNum(ext.potassiumMgPer100g),
      servingSizeText: nullableStr(ext.servingSizeText),
      warnings: ext.warnings ?? [],
      unreadableFields: ext.unreadableFields ?? [],
      extractionNotes: ext.extractionNotes ?? [],
      analysisCompleteness: ext.analysisCompleteness ?? null,
      detectedBarcode: nullableStr(ext.detectedBarcode),
    },
    findings: scan.findings ?? [],
    findingsCount: (scan.findings ?? []).length,
    openFoodFacts: scan.openFoodFacts ?? null,
    offCrossCheck: scan.offCrossCheck ?? null,
    ...(scan.aiExplanations && Object.keys(scan.aiExplanations).length > 0
      ? { aiExplanations: scan.aiExplanations }
      : {}),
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
  accessToken?: string | null;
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
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (opts.accessToken) {
        headers.Authorization = `Bearer ${opts.accessToken}`;
      }
      const res = await doFetch('/api/sync/scans', {
        method: 'POST',
        headers,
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
