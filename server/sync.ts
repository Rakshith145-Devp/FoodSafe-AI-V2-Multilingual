import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SyncedScanRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  productName: string;
  source: 'gemini' | 'ocr' | 'sample' | 'openfoodfacts';
  ocrConfidence?: number;
  verdict: 'safe' | 'caution' | 'danger';
  correctedManually?: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: string[];
    mayContain: string[];
    additives: Array<{ code: string; name: string; concern: boolean }>;
    expiry: {
      iso?: string;
      status: string;
      text?: string;
    };
    sugarPer100g?: number;
    sodiumMgPer100g?: number;
    saturatedFatPer100g?: number;
    cholesterolMgPer100g?: number;
    caloriesKcalPer100g?: number;
    proteinPer100g?: number;
    fibrePer100g?: number;
    calciumMgPer100g?: number;
    ironMgPer100g?: number;
    potassiumMgPer100g?: number;
    servingSizeText?: string;
    analysisCompleteness?: string;
  };
  findingsCount: number;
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
const DEFAULT_DATA_DIR = path.resolve(process.cwd(), '.data');

function getDefaultStorePath(): string {
  return path.join(DEFAULT_DATA_DIR, 'synced-scans.json');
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

    const ext = (r.extracted && typeof r.extracted === 'object' ? r.extracted : {}) as Record<string, unknown>;
    const toStrArr = (v: unknown, max: number) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [];

    const additives = Array.isArray(ext.additives)
      ? ext.additives
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .slice(0, 20)
          .map((a) => ({
            code: typeof a.code === 'string' ? a.code.slice(0, 20) : '',
            name: typeof a.name === 'string' ? a.name.slice(0, 80) : '',
            concern: Boolean(a.concern),
          }))
      : [];

    const exp = (ext.expiry && typeof ext.expiry === 'object' ? ext.expiry : {}) as Record<string, unknown>;

    cleanRecords.push({
      id,
      ownerId,
      createdAt,
      updatedAt,
      productName,
      source,
      ocrConfidence: typeof r.ocrConfidence === 'number' && Number.isFinite(r.ocrConfidence) ? r.ocrConfidence : undefined,
      verdict,
      correctedManually: Boolean(r.correctedManually),
      extracted: {
        ingredients: toStrArr(ext.ingredients, 60),
        declaredContains: toStrArr(ext.declaredContains, 20),
        mayContain: toStrArr(ext.mayContain, 20),
        additives,
        expiry: {
          iso: typeof exp.iso === 'string' ? exp.iso : undefined,
          status: typeof exp.status === 'string' ? exp.status : 'unknown',
          text: typeof exp.text === 'string' ? exp.text.slice(0, 80) : undefined,
        },
        sugarPer100g: typeof ext.sugarPer100g === 'number' && Number.isFinite(ext.sugarPer100g) ? ext.sugarPer100g : undefined,
        sodiumMgPer100g: typeof ext.sodiumMgPer100g === 'number' && Number.isFinite(ext.sodiumMgPer100g) ? ext.sodiumMgPer100g : undefined,
        saturatedFatPer100g: typeof ext.saturatedFatPer100g === 'number' && Number.isFinite(ext.saturatedFatPer100g) ? ext.saturatedFatPer100g : undefined,
        cholesterolMgPer100g: typeof ext.cholesterolMgPer100g === 'number' && Number.isFinite(ext.cholesterolMgPer100g) ? ext.cholesterolMgPer100g : undefined,
        caloriesKcalPer100g: typeof ext.caloriesKcalPer100g === 'number' && Number.isFinite(ext.caloriesKcalPer100g) ? ext.caloriesKcalPer100g : undefined,
        proteinPer100g: typeof ext.proteinPer100g === 'number' && Number.isFinite(ext.proteinPer100g) ? ext.proteinPer100g : undefined,
        fibrePer100g: typeof ext.fibrePer100g === 'number' && Number.isFinite(ext.fibrePer100g) ? ext.fibrePer100g : undefined,
        calciumMgPer100g: typeof ext.calciumMgPer100g === 'number' && Number.isFinite(ext.calciumMgPer100g) ? ext.calciumMgPer100g : undefined,
        ironMgPer100g: typeof ext.ironMgPer100g === 'number' && Number.isFinite(ext.ironMgPer100g) ? ext.ironMgPer100g : undefined,
        potassiumMgPer100g: typeof ext.potassiumMgPer100g === 'number' && Number.isFinite(ext.potassiumMgPer100g) ? ext.potassiumMgPer100g : undefined,
        servingSizeText: typeof ext.servingSizeText === 'string' && ext.servingSizeText.trim() ? ext.servingSizeText.trim().slice(0, 60) : undefined,
        analysisCompleteness: typeof ext.analysisCompleteness === 'string' ? ext.analysisCompleteness : undefined,
      },
      findingsCount: typeof r.findingsCount === 'number' && Number.isFinite(r.findingsCount) ? r.findingsCount : 0,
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
  findings_count: number;
  ai_explanations?: Record<string, unknown> | null;
  client_created_at: string;
  client_updated_at: string;
  synced_at: string;
}

export async function listSyncedScansFromSupabase(
  client: SupabaseClient,
  userId: string
): Promise<SyncedScanRecord[]> {
  const { data, error } = await client
    .from('scan_records')
    .select(
      'id, user_id, product_name, source, ocr_confidence, verdict, corrected_manually, extracted, findings_count, ai_explanations, client_created_at, client_updated_at, synced_at'
    )
    .eq('user_id', userId)
    .order('client_created_at', { ascending: false })
    .limit(100);

  if (error) {
    throw new SyncServiceError(502, 'SUPABASE_READ_FAILED', 'Could not read scan history from cloud database.');
  }

  return ((data ?? []) as SupabaseScanRow[]).map((row) => ({
    id: row.id,
    ownerId: row.user_id,
    createdAt: row.client_created_at,
    updatedAt: row.client_updated_at,
    productName: row.product_name,
    source: row.source,
    ocrConfidence: row.ocr_confidence ?? undefined,
    verdict: row.verdict,
    correctedManually: row.corrected_manually,
    extracted: row.extracted,
    findingsCount: row.findings_count,
    ...(row.ai_explanations && Object.keys(row.ai_explanations).length > 0
      ? { aiExplanations: row.ai_explanations }
      : {}),
    syncedAt: row.synced_at,
  }));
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
      findings_count: rec.findingsCount,
      ai_explanations: rec.aiExplanations ?? {},
      client_created_at: rec.createdAt,
      client_updated_at: rec.updatedAt,
      synced_at: syncedAt,
    });
  }

  if (toUpsert.length > 0) {
    const { error: upsertError } = await client
      .from('scan_records')
      .upsert(toUpsert, { onConflict: 'user_id,id' });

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
