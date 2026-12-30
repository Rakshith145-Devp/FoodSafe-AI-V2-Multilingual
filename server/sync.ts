import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SyncedAdditiveRecord {
  code: string;
  name: string;
  note: string;
  concern: boolean;
  ins: string | null;
  commonName: string | null;
  functionClass: string | null;
  source: string | null;
  relatedAllergen: 'milk' | 'soy' | 'peanuts' | 'gluten' | null;
}

export interface SyncedExpiryCandidate {
  raw: string;
  kind: 'use_by' | 'expiry' | 'best_before' | 'mfg' | 'packed' | 'batch' | 'unlabelled';
  iso: string | null;
  precision: 'day' | 'month' | null;
}

export interface SyncedFindingRecord {
  id: string;
  level: 'safe' | 'caution' | 'danger';
  title: string;
  detail: string;
  i18nKey?: string;
  i18nParams?: Record<string, string | number>;
  classification?: string;
  responsibleItem?: string;
  evidence?: string;
  evidenceSource?: string;
  ruleName?: string;
  customEntryId?: string;
}

export interface SyncedScanRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  productName: string;
  source: 'gemini' | 'ocr' | 'sample' | 'openfoodfacts';
  ocrConfidence: number | null;
  verdict: 'safe' | 'caution' | 'danger';
  correctedManually: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: string[];
    mayContain: string[];
    rawDeclaredTerms: string[];
    rawMayTerms: string[];
    additives: SyncedAdditiveRecord[];
    additivesReliable: boolean | null;
    expiry: {
      iso: string | null;
      status: string;
      text: string | null;
      labelType: string | null;
      precision: 'day' | 'month' | null;
      note: string | null;
      candidates: SyncedExpiryCandidate[];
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
    analysisCompleteness: string | null;
    detectedBarcode: string | null;
  };
  findings: SyncedFindingRecord[];
  findingsCount: number;
  openFoodFacts: Record<string, unknown> | null;
  offCrossCheck: Record<string, unknown> | null;
  aiExplanations?: Record<string, unknown>;
  syncedAt: string;
}

export class SyncServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_ALLERGENS = new Set(['milk', 'soy', 'peanuts', 'gluten']);
const VALID_EXPIRY_LABEL_TYPES = new Set(['use_by', 'expiry', 'best_before', 'unlabelled', 'conflict']);
const VALID_CANDIDATE_KINDS = new Set([
  'use_by',
  'expiry',
  'best_before',
  'mfg',
  'packed',
  'batch',
  'unlabelled',
]);
const VALID_IDENTITY_MATCH = new Set([
  'verified_barcode',
  'name_partial',
  'mismatch_warning',
  'no_label_comparison',
]);
const VALID_COMP_METRICS = new Set([
  'sugar',
  'sodium',
  'saturated_fat',
  'trans_fat',
  'protein',
  'fibre',
]);
const VALID_COMP_STATUS = new Set(['match', 'differs', 'label_only', 'off_only_supplement']);
const DEFAULT_DATA_DIR = path.resolve(process.cwd(), '.data');

function getDefaultStorePath(): string {
  return path.join(DEFAULT_DATA_DIR, 'synced-scans.json');
}

function toNullStr(v: unknown, maxLen: number): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function toNullNum(v: unknown, allowNegative = false): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (!allowNegative && v < 0) return null;
  return v;
}

function toStrArr(v: unknown, maxItems: number, maxItemLen = 120): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().slice(0, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function safeHttpsUrl(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  try {
    const parsed = new URL(val.trim());
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

function sanitizeAdditive(raw: unknown): SyncedAdditiveRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const rel = typeof a.relatedAllergen === 'string' && VALID_ALLERGENS.has(a.relatedAllergen)
    ? (a.relatedAllergen as SyncedAdditiveRecord['relatedAllergen'])
    : null;
  return {
    code: typeof a.code === 'string' ? a.code.trim().slice(0, 24) : '',
    name: typeof a.name === 'string' ? a.name.trim().slice(0, 120) : '',
    note: typeof a.note === 'string' ? a.note.trim().slice(0, 300) : '',
    concern: Boolean(a.concern),
    ins: toNullStr(a.ins, 24),
    commonName: toNullStr(a.commonName, 100),
    functionClass: toNullStr(a.functionClass, 80),
    source: toNullStr(a.source, 120),
    relatedAllergen: rel,
  };
}

function sanitizeExpiryCandidate(raw: unknown): SyncedExpiryCandidate | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const rawText = toNullStr(c.raw, 80);
  if (!rawText) return null;
  const kind =
    typeof c.kind === 'string' && VALID_CANDIDATE_KINDS.has(c.kind)
      ? (c.kind as SyncedExpiryCandidate['kind'])
      : 'unlabelled';
  const precision = c.precision === 'day' || c.precision === 'month' ? c.precision : null;
  return {
    raw: rawText,
    kind,
    iso: toNullStr(c.iso, 32),
    precision,
  };
}

function sanitizeFindings(raw: unknown): SyncedFindingRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: SyncedFindingRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (out.length >= 40) break;
    const f = item as Record<string, unknown>;
    const level = f.level;
    if (level !== 'safe' && level !== 'caution' && level !== 'danger') continue;
    const title = toNullStr(f.title, 200);
    const detail = toNullStr(f.detail, 500);
    if (!title || !detail) continue;

    const entry: SyncedFindingRecord = {
      id: toNullStr(f.id, 40) ?? `f${out.length + 1}`,
      level,
      title,
      detail,
    };
    const i18nKey = toNullStr(f.i18nKey, 100);
    if (i18nKey) entry.i18nKey = i18nKey;
    if (f.i18nParams && typeof f.i18nParams === 'object' && !Array.isArray(f.i18nParams)) {
      const params: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(f.i18nParams as Record<string, unknown>).slice(0, 12)) {
        const key = k.slice(0, 40);
        if (typeof v === 'string') params[key] = v.slice(0, 160);
        else if (typeof v === 'number' && Number.isFinite(v)) params[key] = v;
      }
      if (Object.keys(params).length > 0) entry.i18nParams = params;
    }
    const classification = toNullStr(f.classification, 50);
    if (classification) entry.classification = classification;
    const responsibleItem = toNullStr(f.responsibleItem, 160);
    if (responsibleItem) entry.responsibleItem = responsibleItem;
    const evidence = toNullStr(f.evidence, 240);
    if (evidence) entry.evidence = evidence;
    const evidenceSource = toNullStr(f.evidenceSource, 50);
    if (evidenceSource) entry.evidenceSource = evidenceSource;
    const ruleName = toNullStr(f.ruleName, 120);
    if (ruleName) entry.ruleName = ruleName;
    const customEntryId = toNullStr(f.customEntryId, 64);
    if (customEntryId) entry.customEntryId = customEntryId;
    out.push(entry);
  }
  return out;
}

function sanitizeOpenFoodFacts(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const barcode = toNullStr(p.barcode, 20);
  if (!barcode || !/^\d{8,14}$/.test(barcode)) return null;

  const nut = (p.nutriments && typeof p.nutriments === 'object' && !Array.isArray(p.nutriments)
    ? p.nutriments
    : {}) as Record<string, unknown>;
  const attr = (p.attribution && typeof p.attribution === 'object' && !Array.isArray(p.attribution)
    ? p.attribution
    : {}) as Record<string, unknown>;
  const productUrl = safeHttpsUrl(p.productUrl);

  return {
    barcode,
    productName: toNullStr(p.productName, 200),
    brands: toNullStr(p.brands, 140),
    quantity: toNullStr(p.quantity, 80),
    categories: toStrArr(p.categories, 20, 80),
    categoriesTags: toStrArr(p.categoriesTags, 20, 80),
    nutriscoreGrade:
      typeof p.nutriscoreGrade === 'string' && /^[a-e]$/i.test(p.nutriscoreGrade.trim())
        ? p.nutriscoreGrade.trim().toLowerCase()
        : null,
    novaGroup:
      typeof p.novaGroup === 'number' && [1, 2, 3, 4].includes(Math.round(p.novaGroup))
        ? Math.round(p.novaGroup)
        : null,
    apiVersion: 'v3',
    ingredientsText: toNullStr(p.ingredientsText, 2000),
    allergensTags: toStrArr(p.allergensTags, 25, 60),
    tracesTags: toStrArr(p.tracesTags, 25, 60),
    additivesTags: toStrArr(p.additivesTags, 30, 40),
    nutriments: {
      sugarsPer100g: toNullNum(nut.sugarsPer100g),
      sodiumMgPer100g: toNullNum(nut.sodiumMgPer100g),
      saltGPer100g: toNullNum(nut.saltGPer100g),
      energyKcalPer100g: toNullNum(nut.energyKcalPer100g),
      saturatedFatPer100g: toNullNum(nut.saturatedFatPer100g),
      transFatPer100g: toNullNum(nut.transFatPer100g),
      cholesterolMgPer100g: toNullNum(nut.cholesterolMgPer100g),
      proteinsPer100g: toNullNum(nut.proteinsPer100g),
      fiberPer100g: toNullNum(nut.fiberPer100g),
      calciumMgPer100g: toNullNum(nut.calciumMgPer100g),
      ironMgPer100g: toNullNum(nut.ironMgPer100g),
      potassiumMgPer100g: toNullNum(nut.potassiumMgPer100g),
      servingSizeText: toNullStr(nut.servingSizeText, 60),
    },
    imageUrl: safeHttpsUrl(p.imageUrl),
    ingredientsImageUrl: safeHttpsUrl(p.ingredientsImageUrl),
    nutritionImageUrl: safeHttpsUrl(p.nutritionImageUrl),
    productUrl,
    attribution: {
      source: 'Open Food Facts',
      license: toNullStr(attr.license, 80) ?? 'Open Database License (ODbL)',
      imageLicense: toNullStr(attr.imageLicense, 100) ?? 'Creative Commons Attribution ShareAlike (CC-BY-SA)',
      url: safeHttpsUrl(attr.url) ?? productUrl,
    },
    fetchedAt: toNullStr(p.fetchedAt, 40) ?? new Date().toISOString(),
  };
}

function sanitizeOffCrossCheck(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const barcode = toNullStr(c.barcode, 20);
  if (!barcode || !/^\d{8,14}$/.test(barcode)) return null;
  const identityMatch =
    typeof c.identityMatch === 'string' && VALID_IDENTITY_MATCH.has(c.identityMatch)
      ? c.identityMatch
      : 'name_partial';

  const nutritionComparisons = Array.isArray(c.nutritionComparisons)
    ? c.nutritionComparisons
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .slice(0, 10)
        .map((row) => {
          if (typeof row.metric !== 'string' || !VALID_COMP_METRICS.has(row.metric)) return null;
          if (typeof row.status !== 'string' || !VALID_COMP_STATUS.has(row.status)) return null;
          return {
            metric: row.metric,
            labelValue: toNullNum(row.labelValue),
            offValue: toNullNum(row.offValue),
            unit: toNullStr(row.unit, 16) ?? 'g',
            status: row.status,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null)
    : [];

  return {
    barcode,
    checkedAt: toNullStr(c.checkedAt, 40) ?? new Date().toISOString(),
    identityMatch,
    matchedAllergens: toStrArr(c.matchedAllergens, 20, 60),
    offOnlyAllergens: toStrArr(c.offOnlyAllergens, 20, 60),
    labelOnlyAllergens: toStrArr(c.labelOnlyAllergens, 20, 60),
    sharedIngredients: toStrArr(c.sharedIngredients, 25, 80),
    offOnlyIngredients: toStrArr(c.offOnlyIngredients, 20, 80),
    nutritionComparisons,
    notes: toStrArr(c.notes, 15, 280),
  };
}

function normalizeExtractedFromRow(raw: unknown): SyncedScanRecord['extracted'] {
  const ext = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const exp = (ext.expiry && typeof ext.expiry === 'object' && !Array.isArray(ext.expiry)
    ? ext.expiry
    : {}) as Record<string, unknown>;
  const mrpRaw = ext.mrp && typeof ext.mrp === 'object' && !Array.isArray(ext.mrp)
    ? (ext.mrp as Record<string, unknown>)
    : null;
  const mfgRaw = ext.manufacturingDate && typeof ext.manufacturingDate === 'object' && !Array.isArray(ext.manufacturingDate)
    ? (ext.manufacturingDate as Record<string, unknown>)
    : null;

  const mrpText = mrpRaw ? toNullStr(mrpRaw.text, 80) : null;
  const mfgText = mfgRaw ? toNullStr(mfgRaw.text, 80) : null;
  const rawBarcode = toNullStr(ext.detectedBarcode, 20);
  const detectedBarcode = rawBarcode && /^\d{8,14}$/.test(rawBarcode) ? rawBarcode : null;

  return {
    ingredients: toStrArr(ext.ingredients, 60, 100),
    declaredContains: toStrArr(ext.declaredContains, 20, 60),
    mayContain: toStrArr(ext.mayContain, 20, 60),
    rawDeclaredTerms: toStrArr(ext.rawDeclaredTerms, 25, 100),
    rawMayTerms: toStrArr(ext.rawMayTerms, 25, 100),
    additives: Array.isArray(ext.additives)
      ? ext.additives
          .map(sanitizeAdditive)
          .filter((a): a is SyncedAdditiveRecord => a !== null)
          .slice(0, 20)
      : [],
    additivesReliable: typeof ext.additivesReliable === 'boolean' ? ext.additivesReliable : null,
    expiry: {
      iso: toNullStr(exp.iso, 32),
      status: toNullStr(exp.status, 32) ?? 'unknown',
      text: toNullStr(exp.text, 100),
      labelType:
        typeof exp.labelType === 'string' && VALID_EXPIRY_LABEL_TYPES.has(exp.labelType)
          ? exp.labelType
          : null,
      precision: exp.precision === 'day' || exp.precision === 'month' ? exp.precision : null,
      note: toNullStr(exp.note, 260),
      candidates: Array.isArray(exp.candidates)
        ? exp.candidates
            .map(sanitizeExpiryCandidate)
            .filter((c): c is SyncedExpiryCandidate => c !== null)
            .slice(0, 12)
        : [],
    },
    mrp: mrpText
      ? {
          text: mrpText,
          amount: toNullNum(mrpRaw?.amount),
          currency: toNullStr(mrpRaw?.currency, 16),
        }
      : null,
    manufacturingDate: mfgText
      ? {
          text: mfgText,
          iso: toNullStr(mfgRaw?.iso, 32),
          precision: mfgRaw?.precision === 'day' || mfgRaw?.precision === 'month' ? mfgRaw.precision : null,
          kind: mfgRaw?.kind === 'packed' ? 'packed' : 'mfg',
        }
      : null,
    shelfLife: toNullStr(ext.shelfLife, 100),
    shelfLifeSource:
      ext.shelfLifeSource === 'printed' || ext.shelfLifeSource === 'calculated'
        ? ext.shelfLifeSource
        : null,
    shelfLifeBasis: toNullStr(ext.shelfLifeBasis, 40),
    productCategory: toNullStr(ext.productCategory, 80),
    sugarPer100g: toNullNum(ext.sugarPer100g),
    sodiumMgPer100g: toNullNum(ext.sodiumMgPer100g),
    saturatedFatPer100g: toNullNum(ext.saturatedFatPer100g),
    transFatPer100g: toNullNum(ext.transFatPer100g),
    cholesterolMgPer100g: toNullNum(ext.cholesterolMgPer100g),
    caloriesKcalPer100g: toNullNum(ext.caloriesKcalPer100g),
    proteinPer100g: toNullNum(ext.proteinPer100g),
    fibrePer100g: toNullNum(ext.fibrePer100g),
    calciumMgPer100g: toNullNum(ext.calciumMgPer100g),
    ironMgPer100g: toNullNum(ext.ironMgPer100g),
    potassiumMgPer100g: toNullNum(ext.potassiumMgPer100g),
    servingSizeText: toNullStr(ext.servingSizeText, 60),
    warnings: toStrArr(ext.warnings, 20, 240),
    unreadableFields: toStrArr(ext.unreadableFields, 20, 60),
    extractionNotes: toStrArr(ext.extractionNotes, 15, 260),
    analysisCompleteness: toNullStr(ext.analysisCompleteness, 32),
    detectedBarcode,
  };
}

function readAllSyncedRecords(storePath: string): SyncedScanRecord[] {
  try {
    if (!fs.existsSync(storePath)) return [];
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SyncedScanRecord[]) : [];
  } catch {
    return [];
  }
}

function writeAllSyncedRecords(storePath: string, records: SyncedScanRecord[]): void {
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${storePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), 'utf8');
  fs.renameSync(tmpPath, storePath);
}

export function validateOwnerId(ownerId: unknown): string {
  if (typeof ownerId !== 'string' || !SAFE_ID_RE.test(ownerId.trim())) {
    throw new SyncServiceError(400, 'INVALID_OWNER', 'A valid sync owner identifier is required.');
  }
  return ownerId.trim();
}

export function validateSyncPushRequest(body: unknown): {
  ownerId: string;
  records: Omit<SyncedScanRecord, 'syncedAt'>[];
} {
  if (!body || typeof body !== 'object') {
    throw new SyncServiceError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  const obj = body as Record<string, unknown>;
  const ownerId = validateOwnerId(obj.ownerId);

  if (!Array.isArray(obj.records) || obj.records.length === 0) {
    throw new SyncServiceError(400, 'NO_RECORDS', 'Provide at least one scan summary to synchronize.');
  }
  if (obj.records.length > 50) {
    throw new SyncServiceError(400, 'TOO_MANY_RECORDS', 'Up to 50 scan records can be synchronized per batch.');
  }

  const cleanRecords: Omit<SyncedScanRecord, 'syncedAt'>[] = [];

  for (let i = 0; i < obj.records.length; i++) {
    const raw = obj.records[i];
    if (!raw || typeof raw !== 'object') {
      throw new SyncServiceError(400, 'INVALID_RECORD', `Record at index ${i} is invalid.`);
    }
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' && SAFE_ID_RE.test(r.id.trim()) ? r.id.trim() : '';
    if (!id) {
      throw new SyncServiceError(400, 'INVALID_RECORD_ID', `Record at index ${i} has an invalid ID.`);
    }
    const verdict = r.verdict;
    if (verdict !== 'safe' && verdict !== 'caution' && verdict !== 'danger') {
      throw new SyncServiceError(400, 'INVALID_VERDICT', `Record ${id} has an invalid safety verdict.`);
    }
    const productName =
      typeof r.productName === 'string' && r.productName.trim()
        ? r.productName.trim().slice(0, 140)
        : 'Scanned product';
    const createdAt = typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString();
    const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : createdAt;
    const source =
      r.source === 'gemini' || r.source === 'sample' || r.source === 'openfoodfacts'
        ? r.source
        : 'ocr';

    const findings = sanitizeFindings(r.findings);
    const findingsCount =
      typeof r.findingsCount === 'number' && Number.isFinite(r.findingsCount)
        ? Math.max(0, Math.round(r.findingsCount))
        : findings.length;

    cleanRecords.push({
      id,
      ownerId,
      createdAt,
      updatedAt,
      productName,
      source,
      ocrConfidence: toNullNum(r.ocrConfidence),
      verdict,
      correctedManually: Boolean(r.correctedManually),
      extracted: normalizeExtractedFromRow(r.extracted),
      findings,
      findingsCount,
      openFoodFacts: sanitizeOpenFoodFacts(r.openFoodFacts),
      offCrossCheck: sanitizeOffCrossCheck(r.offCrossCheck),
      ...(r.aiExplanations && typeof r.aiExplanations === 'object' && !Array.isArray(r.aiExplanations)
        ? { aiExplanations: r.aiExplanations as Record<string, unknown> }
        : {}),
    });
  }

  return { ownerId, records: cleanRecords };
}

export function upsertSyncedScans(
  ownerId: string,
  incoming: Omit<SyncedScanRecord, 'syncedAt'>[],
  storePath: string = getDefaultStorePath()
): {
  acceptedIds: string[];
  skippedDuplicateIds: string[];
  conflicts: Array<{ id: string; reason: string; serverUpdatedAt: string }>;
  syncedAt: string;
} {
  const all = readAllSyncedRecords(storePath);
  const byKey = new Map<string, SyncedScanRecord>();
  for (const item of all) {
    byKey.set(`${item.ownerId}:${item.id}`, item);
  }

  const syncedAt = new Date().toISOString();
  const acceptedIds: string[] = [];
  const skippedDuplicateIds: string[] = [];
  const conflicts: Array<{ id: string; reason: string; serverUpdatedAt: string }> = [];

  for (const rec of incoming) {
    const key = `${ownerId}:${rec.id}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...rec, ownerId, syncedAt });
      acceptedIds.push(rec.id);
      continue;
    }

    const existingTs = Date.parse(existing.updatedAt || existing.createdAt) || 0;
    const incomingTs = Date.parse(rec.updatedAt || rec.createdAt) || 0;

    if (existingTs === incomingTs) {
      skippedDuplicateIds.push(rec.id);
      continue;
    }

    if (existingTs > incomingTs) {
      conflicts.push({
        id: rec.id,
        reason: 'server_newer',
        serverUpdatedAt: existing.updatedAt,
      });
      continue;
    }

    byKey.set(key, { ...rec, ownerId, syncedAt });
    acceptedIds.push(rec.id);
  }

  writeAllSyncedRecords(storePath, Array.from(byKey.values()).slice(-500));

  return { acceptedIds, skippedDuplicateIds, conflicts, syncedAt };
}

export function listSyncedScans(ownerId: string, storePath: string = getDefaultStorePath()): SyncedScanRecord[] {
  const validOwner = validateOwnerId(ownerId);
  return readAllSyncedRecords(storePath)
    .filter((r) => r.ownerId === validOwner)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

interface SupabaseScanRow {
  id: string;
  user_id: string;
  product_name: string;
  source: SyncedScanRecord['source'];
  ocr_confidence: number | null;
  verdict: SyncedScanRecord['verdict'];
  corrected_manually: boolean;
  extracted: SyncedScanRecord['extracted'];
  findings?: SyncedFindingRecord[] | null;
  findings_count: number;
  open_food_facts?: Record<string, unknown> | null;
  off_cross_check?: Record<string, unknown> | null;
  ai_explanations?: Record<string, unknown> | null;
  client_created_at: string;
  client_updated_at: string;
  synced_at: string;
}

const SCAN_SELECT_V2 =
  'id, user_id, product_name, source, ocr_confidence, verdict, corrected_manually, extracted, findings, findings_count, open_food_facts, off_cross_check, ai_explanations, client_created_at, client_updated_at, synced_at';
const SCAN_SELECT_V1 =
  'id, user_id, product_name, source, ocr_confidence, verdict, corrected_manually, extracted, findings, findings_count, ai_explanations, client_created_at, client_updated_at, synced_at';

function isMissingEnrichmentColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : '';
  const msg = typeof (err as { message?: unknown }).message === 'string' ? (err as { message: string }).message : '';
  return (
    (code === '42703' || code === 'PGRST204') &&
    /open_food_facts|off_cross_check/i.test(msg)
  );
}

function mapSupabaseRowToRecord(row: SupabaseScanRow): SyncedScanRecord {
  const findings = sanitizeFindings(row.findings);
  return {
    id: row.id,
    ownerId: row.user_id,
    createdAt: row.client_created_at,
    updatedAt: row.client_updated_at,
    productName: row.product_name,
    source: row.source,
    ocrConfidence: toNullNum(row.ocr_confidence),
    verdict: row.verdict,
    correctedManually: Boolean(row.corrected_manually),
    extracted: normalizeExtractedFromRow(row.extracted),
    findings,
    findingsCount: typeof row.findings_count === 'number' ? row.findings_count : findings.length,
    openFoodFacts: sanitizeOpenFoodFacts(row.open_food_facts),
    offCrossCheck: sanitizeOffCrossCheck(row.off_cross_check),
    ...(row.ai_explanations && Object.keys(row.ai_explanations).length > 0
      ? { aiExplanations: row.ai_explanations }
      : {}),
    syncedAt: row.synced_at,
  };
}

export async function listSyncedScansFromSupabase(
  client: SupabaseClient,
  userId: string
): Promise<SyncedScanRecord[]> {
  let result = await client
    .from('scan_records')
    .select(SCAN_SELECT_V2)
    .eq('user_id', userId)
    .order('client_created_at', { ascending: false })
    .limit(100);

  if (result.error && isMissingEnrichmentColumnError(result.error)) {
    // Graceful compatibility before migration 0004_scan_record_enrichment.sql is applied
    result = await client
      .from('scan_records')
      .select(SCAN_SELECT_V1)
      .eq('user_id', userId)
      .order('client_created_at', { ascending: false })
      .limit(100);
  }

  if (result.error) {
    throw new SyncServiceError(502, 'SUPABASE_READ_FAILED', 'Could not read scan history from cloud database.');
  }

  return ((result.data ?? []) as unknown as SupabaseScanRow[]).map(mapSupabaseRowToRecord);
}

export async function upsertSyncedScansToSupabase(
  client: SupabaseClient,
  userId: string,
  incoming: Omit<SyncedScanRecord, 'syncedAt'>[]
): Promise<{
  acceptedIds: string[];
  skippedDuplicateIds: string[];
  conflicts: Array<{ id: string; reason: string; serverUpdatedAt: string }>;
  syncedAt: string;
}> {
  const ids = incoming.map((r) => r.id);
  const { data: existingRows, error: fetchError } = await client
    .from('scan_records')
    .select('id, client_created_at, client_updated_at')
    .eq('user_id', userId)
    .in('id', ids);

  if (fetchError) {
    throw new SyncServiceError(502, 'SUPABASE_READ_FAILED', 'Could not check existing cloud scan records.');
  }

  const existingById = new Map<string, { client_created_at: string; client_updated_at: string }>();
  for (const row of (existingRows ?? []) as Array<{
    id: string;
    client_created_at: string;
    client_updated_at: string;
  }>) {
    existingById.set(row.id, row);
  }

  const syncedAt = new Date().toISOString();
  const acceptedIds: string[] = [];
  const skippedDuplicateIds: string[] = [];
  const conflicts: Array<{ id: string; reason: string; serverUpdatedAt: string }> = [];
  const toUpsert: SupabaseScanRow[] = [];

  for (const rec of incoming) {
    const existing = existingById.get(rec.id);
    if (existing) {
      const existingTs = Date.parse(existing.client_updated_at || existing.client_created_at) || 0;
      const incomingTs = Date.parse(rec.updatedAt || rec.createdAt) || 0;

      if (existingTs === incomingTs) {
        skippedDuplicateIds.push(rec.id);
        continue;
      }

      if (existingTs > incomingTs) {
        conflicts.push({
          id: rec.id,
          reason: 'server_newer',
          serverUpdatedAt: existing.client_updated_at,
        });
        continue;
      }
    }

    acceptedIds.push(rec.id);
    toUpsert.push({
      id: rec.id,
      user_id: userId,
      product_name: rec.productName,
      source: rec.source,
      ocr_confidence: rec.ocrConfidence ?? null,
      verdict: rec.verdict,
      corrected_manually: Boolean(rec.correctedManually),
      extracted: rec.extracted,
      findings: rec.findings ?? [],
      findings_count: rec.findingsCount,
      open_food_facts: rec.openFoodFacts ?? null,
      off_cross_check: rec.offCrossCheck ?? null,
      ai_explanations: rec.aiExplanations ?? {},
      client_created_at: rec.createdAt,
      client_updated_at: rec.updatedAt,
      synced_at: syncedAt,
    });
  }

  if (toUpsert.length > 0) {
    let { error: upsertError } = await client
      .from('scan_records')
      .upsert(toUpsert, { onConflict: 'user_id,id' });

    if (upsertError && isMissingEnrichmentColumnError(upsertError)) {
      // Graceful compatibility before migration 0004_scan_record_enrichment.sql is applied
      const v1Rows = toUpsert.map((row) => {
        const rest = { ...row };
        delete rest.open_food_facts;
        delete rest.off_cross_check;
        return rest;
      });
      const fallbackRes = await client
        .from('scan_records')
        .upsert(v1Rows, { onConflict: 'user_id,id' });
      upsertError = fallbackRes.error;
    }

    if (upsertError) {
      throw new SyncServiceError(502, 'SUPABASE_WRITE_FAILED', 'Could not save scan records to cloud database.');
    }
  }

  return { acceptedIds, skippedDuplicateIds, conflicts, syncedAt };
}

export async function deleteSyncedScanFromSupabase(
  client: SupabaseClient,
  userId: string,
  scanId?: string
): Promise<void> {
  if (scanId) {
    if (!SAFE_ID_RE.test(scanId.trim())) {
      throw new SyncServiceError(400, 'INVALID_RECORD_ID', 'Invalid scan record identifier.');
    }
    const { error } = await client
      .from('scan_records')
      .delete()
      .eq('user_id', userId)
      .eq('id', scanId.trim());
    if (error) {
      throw new SyncServiceError(502, 'SUPABASE_DELETE_FAILED', 'Could not delete scan record from cloud database.');
    }
    return;
  }

  const { error } = await client.from('scan_records').delete().eq('user_id', userId);
  if (error) {
    throw new SyncServiceError(502, 'SUPABASE_DELETE_FAILED', 'Could not clear scan history from cloud database.');
  }
}
