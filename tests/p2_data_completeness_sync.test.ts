import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  listSyncedScansFromSupabase,
  upsertSyncedScansToSupabase,
  validateSyncPushRequest,
} from '../server/sync.ts';
import { normalizeVisionPayload } from '../server/vision.ts';
import { mapOffApiResponse } from '../server/openfoodfacts.ts';
import {
  buildExtractedFromVision,
  extractLabel,
  extractLabelFromPhotos,
} from '../src/lib/analysis.ts';
import {
  buildSupplementaryScanFromOff,
  compareOffWithLabel,
} from '../src/lib/openfoodfacts.ts';
import {
  syncPendingScans,
  toSyncSummaryPayload,
} from '../src/lib/sync.ts';
import {
  hydrateScanFromCloudDto,
  mergeScanHistories,
} from '../src/lib/supabase.ts';
import type { OpenFoodFactsProduct, Profile, ScanResult } from '../src/types.ts';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    name: 'Test User',
    allergies: ['milk'],
    diet: 'none',
    healthCondition: 'none',
    language: 'en',
    ...overrides,
  };
}

function makeOffProduct(overrides: Partial<OpenFoodFactsProduct> = {}): OpenFoodFactsProduct {
  return {
    barcode: '8901491101837',
    productName: 'Classic Salted Wafers',
    brands: 'Demo Foods',
    quantity: '52 g',
    categories: ['Snacks', 'Chips'],
    categoriesTags: ['en:snacks'],
    nutriscoreGrade: 'd',
    novaGroup: 4,
    apiVersion: 'v3',
    ingredientsText: 'Potatoes, Edible Vegetable Oil, Salt, Milk Solids',
    allergensTags: ['en:milk'],
    tracesTags: ['en:soybeans'],
    additivesTags: ['en:e330'],
    nutriments: {
      sugarsPer100g: 2.1,
      sodiumMgPer100g: 620,
      saltGPer100g: 1.55,
      energyKcalPer100g: 540,
      saturatedFatPer100g: 14.5,
      transFatPer100g: 0,
      cholesterolMgPer100g: 0,
      proteinsPer100g: 6.8,
      fiberPer100g: 4.2,
      calciumMgPer100g: 20,
      ironMgPer100g: 1.4,
      potassiumMgPer100g: 1120,
      servingSizeText: '30 g',
    },
    imageUrl: 'https://images.openfoodfacts.org/images/products/front.jpg',
    ingredientsImageUrl: 'https://images.openfoodfacts.org/images/products/ing.jpg',
    nutritionImageUrl: 'https://images.openfoodfacts.org/images/products/nut.jpg',
    productUrl: 'https://world.openfoodfacts.org/product/8901491101837',
    attribution: {
      source: 'Open Food Facts',
      license: 'Open Database License (ODbL)',
      imageLicense: 'Creative Commons Attribution ShareAlike (CC-BY-SA)',
      url: 'https://world.openfoodfacts.org/product/8901491101837',
    },
    fetchedAt: '2026-12-19T00:00:00.000Z',
    ...overrides,
  };
}

function makeRichScan(overrides: Partial<ScanResult> = {}): ScanResult {
  const off = makeOffProduct();
  const base: ScanResult = {
    id: 'scan_p2_rich_1',
    ownerId: 'user_abc123',
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T01:05:00.000Z',
    productName: 'Classic Salted Wafers',
    source: 'gemini',
    ocrConfidence: 94,
    rawText: 'RAW OCR SHOULD NOT SYNC: Ingredients: Potatoes, Palm Oil, Salt, INS 330',
    thumbUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    thumbUrls: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
    photoCount: 2,
    extracted: {
      ingredients: ['Potatoes', 'Palm Oil', 'Salt', 'Milk Solids'],
      declaredContains: ['milk'],
      mayContain: ['soy'],
      rawDeclaredTerms: ['Milk Solids'],
      rawMayTerms: ['May contain soy lecithin'],
      flags: [],
      additives: [
        {
          code: 'INS 330',
          name: 'Citric acid',
          ins: '330',
          commonName: 'Citric Acid',
          functionClass: 'Acidity regulator',
          source: 'Plant fermentation',
          note: 'Common acidity regulator.',
          concern: false,
          relatedAllergen: null,
        },
        {
          code: 'INS 322',
          name: 'Lecithin',
          ins: '322',
          commonName: 'Soy Lecithin',
          functionClass: 'Emulsifier',
          source: 'Soybean derived',
          note: 'Emulsifier derived from soy.',
          concern: true,
          relatedAllergen: 'soy',
        },
      ],
      additivesReliable: true,
      expiry: {
        iso: '2027-06-30',
        status: 'ok',
        text: 'BEST BEFORE 30 JUN 2027',
        labelType: 'best_before',
        precision: 'day',
        note: 'Parsed from back panel stamp',
        candidates: [
          { raw: 'MFG 01/12/2026', kind: 'mfg', iso: '2026-12-01', precision: 'day' },
          { raw: 'BB 30/06/2027', kind: 'best_before', iso: '2027-06-30', precision: 'day' },
        ],
      },
      mrp: { text: 'MRP Rs. 20.00 (incl. of all taxes)', amount: 20, currency: 'INR' },
      manufacturingDate: {
        text: 'MFG 01/12/2026',
        iso: '2026-12-01',
        precision: 'day',
        kind: 'mfg',
      },
      shelfLife: '7 months from manufacture',
      sugarPer100g: 1.9,
      sodiumMgPer100g: 600,
      saturatedFatPer100g: 14.2,
      transFatPer100g: 0.4,
      cholesterolMgPer100g: 0,
      caloriesKcalPer100g: 538,
      proteinPer100g: 6.5,
      fibrePer100g: 4.1,
      calciumMgPer100g: 22,
      ironMgPer100g: 1.3,
      potassiumMgPer100g: 1100,
      servingSizeText: '30 g',
      warnings: ['High sodium per 100 g'],
      unreadableFields: ['batchCode'],
      extractionNotes: ['Back panel slightly glossy'],
      analysisCompleteness: 'complete',
      detectedBarcode: '8901491101837',
    },
    findings: [
      {
        id: 'hist_f1',
        level: 'danger',
        title: 'Contains milk allergen (historical)',
        detail: 'Historical verdict recorded at scan time.',
        classification: 'declared_allergen',
        responsibleItem: 'Milk Solids',
        evidence: 'Contains: Milk Solids',
        evidenceSource: 'declared_statement',
        ruleName: 'allergen_milk',
      },
    ],
    verdict: 'danger',
    correctedManually: true,
    openFoodFacts: off,
    offCrossCheck: {
      barcode: '8901491101837',
      checkedAt: '2026-12-19T01:05:00.000Z',
      identityMatch: 'verified_barcode',
      matchedAllergens: ['milk'],
      offOnlyAllergens: [],
      labelOnlyAllergens: [],
      sharedIngredients: ['potatoes', 'salt'],
      offOnlyIngredients: [],
      nutritionComparisons: [
        { metric: 'trans_fat', labelValue: 0.4, offValue: 0, unit: 'g', status: 'differs' },
        { metric: 'sodium', labelValue: 600, offValue: 620, unit: 'mg', status: 'match' },
      ],
      notes: ['Label trans fat differs slightly from Open Food Facts record.'],
    },
    aiExplanations: {
      en: {
        verdictSummary: 'Contains milk solids; avoid if allergic to milk.',
        keyReasons: ['Milk solids declared on label'],
        whatToCheck: ['Confirm dairy-free alternatives'],
        disclaimer: 'Informational only.',
        generatedAt: '2026-12-19T01:06:00.000Z',
        model: 'gemini-test',
        language: 'en',
        source: 'ai',
      },
    },
    syncStatus: 'pending',
    ...overrides,
  };
  return base;
}

function createMockSupabase(opts?: { missingEnrichmentColumns?: boolean; errorCode?: '42703' | 'PGRST204' }) {
  const rows = new Map<string, Record<string, unknown>>();
  const upsertCalls: Array<Record<string, unknown>[]> = [];
  const selectCalls: string[] = [];

  const client = {
    from(table: string) {
      assert.equal(table, 'scan_records');
      return {
        select(cols: string) {
          selectCalls.push(cols);
          let filterUserId: string | undefined;
          let filterIds: string[] | undefined;

          const chain = {
            eq(col: string, val: string) {
              if (col === 'user_id') filterUserId = val;
              return chain;
            },
            in(col: string, vals: string[]) {
              if (col === 'id') filterIds = vals;
              return Promise.resolve({
                data: Array.from(rows.values()).filter(
                  (r) =>
                    (!filterUserId || r.user_id === filterUserId) &&
                    (!filterIds || filterIds.includes(String(r.id)))
                ),
                error: null,
              });
            },
            order() {
              return chain;
            },
            limit() {
              if (opts?.missingEnrichmentColumns && /open_food_facts|off_cross_check/.test(cols)) {
                return Promise.resolve({
                  data: null,
                  error: {
                    code: opts.errorCode ?? '42703',
                    message: 'column scan_records.open_food_facts does not exist',
                  },
                });
              }
              const matched = Array.from(rows.values()).filter(
                (r) => !filterUserId || r.user_id === filterUserId
              );
              return Promise.resolve({ data: matched, error: null });
            },
          };
          return chain;
        },
        upsert(batch: Record<string, unknown>[]) {
          upsertCalls.push(batch);
          const hasEnrichmentCols = batch.some(
            (r) => 'open_food_facts' in r || 'off_cross_check' in r
          );
          if (opts?.missingEnrichmentColumns && hasEnrichmentCols) {
            return Promise.resolve({
              error: {
                code: opts.errorCode ?? '42703',
                message: 'column scan_records.open_food_facts does not exist',
              },
            });
          }
          for (const row of batch) {
            rows.set(`${String(row.user_id)}:${String(row.id)}`, { ...row });
          }
          return Promise.resolve({ error: null });
        },
      };
    },
  } as unknown as SupabaseClient;

  return { client, rows, upsertCalls, selectCalls };
}

describe('P2 Cloud sync data completeness & round-trip', () => {
  it('round-trips all enriched scan fields while stripping raw photos and rawText', async () => {
    const rich = makeRichScan();
    const summary = toSyncSummaryPayload(rich, rich.ownerId!);

    // Never leak thumbnails, rawText, or photoCount
    assert.equal('thumbUrl' in summary, false);
    assert.equal('thumbUrls' in summary, false);
    assert.equal('rawText' in summary, false);
    assert.equal('photoCount' in summary, false);

    // Push through backend validation + mock Supabase + list + hydrate
    const validated = validateSyncPushRequest({ ownerId: rich.ownerId, records: [summary] });
    assert.equal(validated.records.length, 1);

    const mock = createMockSupabase();
    const pushOutcome = await upsertSyncedScansToSupabase(mock.client, rich.ownerId!, validated.records);
    assert.deepEqual(pushOutcome.acceptedIds, [rich.id]);
    assert.equal(pushOutcome.conflicts.length, 0);

    const listed = await listSyncedScansFromSupabase(mock.client, rich.ownerId!);
    assert.equal(listed.length, 1);

    const hydrated = hydrateScanFromCloudDto(listed[0], makeProfile());

    // Core enrichment fields preserved
    assert.equal(hydrated.extracted.detectedBarcode, '8901491101837');
    assert.equal(hydrated.extracted.transFatPer100g, 0.4);
    assert.equal(hydrated.extracted.mrp?.amount, 20);
    assert.equal(hydrated.extracted.mrp?.currency, 'INR');
    assert.equal(hydrated.extracted.manufacturingDate?.iso, '2026-12-01');
    assert.equal(hydrated.extracted.manufacturingDate?.kind, 'mfg');
    assert.equal(hydrated.extracted.shelfLife, '7 months from manufacture');
    assert.equal(hydrated.extracted.additivesReliable, true);

    // Rich additive metadata preserved
    assert.equal(hydrated.extracted.additives.length, 2);
    assert.equal(hydrated.extracted.additives[0].ins, '330');
    assert.equal(hydrated.extracted.additives[0].functionClass, 'Acidity regulator');
    assert.equal(hydrated.extracted.additives[0].source, 'Plant fermentation');
    assert.equal(hydrated.extracted.additives[1].relatedAllergen, 'soy');
    assert.equal(hydrated.extracted.additives[1].concern, true);

    // Expiry metadata & candidates preserved
    assert.equal(hydrated.extracted.expiry.labelType, 'best_before');
    assert.equal(hydrated.extracted.expiry.precision, 'day');
    assert.equal(hydrated.extracted.expiry.note, 'Parsed from back panel stamp');
    assert.equal(hydrated.extracted.expiry.candidates?.length, 2);

    // Diagnostic & raw allergen term lists preserved
    assert.deepEqual(hydrated.extracted.warnings, ['High sodium per 100 g']);
    assert.deepEqual(hydrated.extracted.unreadableFields, ['batchCode']);
    assert.deepEqual(hydrated.extracted.extractionNotes, ['Back panel slightly glossy']);
    assert.deepEqual(hydrated.extracted.rawDeclaredTerms, ['Milk Solids']);
    assert.deepEqual(hydrated.extracted.rawMayTerms, ['May contain soy lecithin']);

    // External Open Food Facts kept strictly separate from label values
    assert.equal(hydrated.openFoodFacts?.barcode, '8901491101837');
    assert.equal(hydrated.openFoodFacts?.nutriments.transFatPer100g, 0);
    assert.equal(hydrated.extracted.transFatPer100g, 0.4);
    assert.equal(hydrated.offCrossCheck?.identityMatch, 'verified_barcode');
    assert.equal(hydrated.offCrossCheck?.nutritionComparisons[0].metric, 'trans_fat');

    // AI explanations preserved
    assert.ok(hydrated.aiExplanations?.en);
  });

  it('rejects non-https Open Food Facts URLs and invalid barcodes during backend sanitization', () => {
    const rich = makeRichScan();
    const summary = toSyncSummaryPayload(rich, rich.ownerId!);
    summary.openFoodFacts = {
      ...summary.openFoodFacts!,
      imageUrl: 'http://insecure.example.com/front.jpg',
      productUrl: 'javascript:alert(1)',
    };
    summary.extracted.detectedBarcode = 'not-a-barcode';

    const validated = validateSyncPushRequest({ ownerId: rich.ownerId, records: [summary] });
    const rec = validated.records[0];
    assert.equal(rec.extracted.detectedBarcode, null);
    assert.equal(rec.openFoodFacts?.imageUrl, null);
    assert.equal(rec.openFoodFacts?.productUrl, null);
  });

  it('preserves historical findings snapshot verbatim even under a different profile', async () => {
    const rich = makeRichScan();
    const summary = toSyncSummaryPayload(rich, rich.ownerId!);
    const validated = validateSyncPushRequest({ ownerId: rich.ownerId, records: [summary] });

    // Hydrate with a completely different profile (no milk allergy, vegan instead)
    const differentProfile = makeProfile({ allergies: [], diet: 'vegan', healthCondition: 'none' });
    const hydrated = hydrateScanFromCloudDto(
      { ...validated.records[0], syncedAt: '2026-12-19T01:10:00.000Z' },
      differentProfile
    );

    assert.equal(hydrated.findings.length, 1);
    assert.equal(hydrated.findings[0].id, 'hist_f1');
    assert.equal(hydrated.findings[0].title, 'Contains milk allergen (historical)');
    assert.equal(hydrated.verdict, 'danger');
  });

  it('falls back to assess() for legacy pre-P2 DTOs missing findings', () => {
    const hydrated = hydrateScanFromCloudDto(
      {
        id: 'legacy_scan_1',
        ownerId: 'user_abc123',
        createdAt: '2026-11-01T10:00:00.000Z',
        updatedAt: '2026-11-01T10:00:00.000Z',
        productName: 'Old Biscuit',
        source: 'ocr',
        ocrConfidence: 88,
        verdict: 'danger',
        correctedManually: false,
        extracted: {
          ingredients: ['Wheat Flour', 'Milk Powder', 'Sugar'],
          declaredContains: ['milk', 'gluten'],
          mayContain: [],
          additives: [],
          expiry: { iso: null, status: 'unknown', text: null },
          sugarPer100g: 25,
          sodiumMgPer100g: null,
          saturatedFatPer100g: null,
        },
        findingsCount: 1,
        syncedAt: '2026-11-01T10:01:00.000Z',
      },
      makeProfile({ allergies: ['milk'] })
    );

    assert.ok(hydrated.findings.length > 0);
    assert.equal(hydrated.extracted.transFatPer100g, undefined);
    assert.equal(hydrated.extracted.mrp, undefined);
    assert.equal(hydrated.openFoodFacts, undefined);
  });

  it('falls back gracefully on 42703 and PGRST204 when migration 0004 is not yet applied', async () => {
    for (const errorCode of ['42703', 'PGRST204'] as const) {
      const rich = makeRichScan({ id: `scan_fallback_${errorCode}` });
      const summary = toSyncSummaryPayload(rich, rich.ownerId!);
      const validated = validateSyncPushRequest({ ownerId: rich.ownerId, records: [summary] });

      const mock = createMockSupabase({ missingEnrichmentColumns: true, errorCode });
      const res = await upsertSyncedScansToSupabase(mock.client, rich.ownerId!, validated.records);
      assert.deepEqual(res.acceptedIds, [rich.id]);
      assert.equal(mock.upsertCalls.length, 2);
      assert.equal('open_food_facts' in mock.upsertCalls[1][0], false);
      assert.equal('off_cross_check' in mock.upsertCalls[1][0], false);
      // Still keeps extracted enrichment & findings
      assert.ok('findings' in mock.upsertCalls[1][0]);

      const listed = await listSyncedScansFromSupabase(mock.client, rich.ownerId!);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].extracted.transFatPer100g, 0.4);
      assert.equal(listed[0].extracted.detectedBarcode, '8901491101837');
      assert.equal(listed[0].findings.length, 1);
      assert.equal(listed[0].openFoodFacts, null);
      assert.equal(listed[0].offCrossCheck, null);
      assert.equal(mock.selectCalls.length >= 2, true);
    }
  });

  it('handles conflict resolution (server_newer) and duplicate timestamp skipping', async () => {
    const mock = createMockSupabase();
    const rich = makeRichScan({ updatedAt: '2026-12-19T02:00:00.000Z' });
    const v1 = validateSyncPushRequest({
      ownerId: rich.ownerId,
      records: [toSyncSummaryPayload(rich, rich.ownerId!)],
    });
    await upsertSyncedScansToSupabase(mock.client, rich.ownerId!, v1.records);

    // Same timestamp -> skipped duplicate
    const dupRes = await upsertSyncedScansToSupabase(mock.client, rich.ownerId!, v1.records);
    assert.deepEqual(dupRes.skippedDuplicateIds, [rich.id]);
    assert.equal(dupRes.acceptedIds.length, 0);

    // Older timestamp -> server_newer conflict
    const older = makeRichScan({ updatedAt: '2026-12-19T01:00:00.000Z' });
    const vOld = validateSyncPushRequest({
      ownerId: older.ownerId,
      records: [toSyncSummaryPayload(older, older.ownerId!)],
    });
    const conflictRes = await upsertSyncedScansToSupabase(mock.client, older.ownerId!, vOld.records);
    assert.equal(conflictRes.conflicts.length, 1);
    assert.equal(conflictRes.conflicts[0].reason, 'server_newer');
  });

  it('respects syncConsent=false and offline state in syncPendingScans', async () => {
    const rich = makeRichScan();
    let fetchCalled = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalled = true;
      throw new Error('should not be called');
    };

    const noConsent = await syncPendingScans({
      scans: [rich],
      ownerId: rich.ownerId!,
      isOnline: true,
      syncConsent: false,
      fetchImpl: mockFetch,
    });
    assert.equal(noConsent.ran, false);

    const offline = await syncPendingScans({
      scans: [rich],
      ownerId: rich.ownerId!,
      isOnline: false,
      syncConsent: true,
      fetchImpl: mockFetch,
    });
    assert.equal(offline.ran, false);
    assert.equal(fetchCalled, false);
  });

  it('merges scan histories without losing local OFF data or unsynced scans', () => {
    const localWithOff = makeRichScan({
      id: 'shared_1',
      updatedAt: '2026-12-19T01:00:00.000Z',
      syncStatus: 'synced',
      aiExplanations: {
        en: {
          verdictSummary: 'Local EN explanation',
          keyReasons: [],
          whatToCheck: [],
          disclaimer: 'Info only',
          generatedAt: '2026-12-19T01:01:00.000Z',
          model: 'test',
          language: 'en',
          source: 'ai',
        },
      },
    });
    const localUnsynced = makeRichScan({ id: 'unsynced_local', syncStatus: 'pending' });
    const newerCloudWithoutOff = makeRichScan({
      id: 'shared_1',
      updatedAt: '2026-12-19T03:00:00.000Z',
      openFoodFacts: undefined,
      offCrossCheck: undefined,
      syncStatus: 'synced',
      aiExplanations: {
        kn: {
          verdictSummary: 'Cloud KN explanation',
          keyReasons: [],
          whatToCheck: [],
          disclaimer: 'Info only',
          generatedAt: '2026-12-19T03:01:00.000Z',
          model: 'test',
          language: 'kn',
          source: 'ai',
        },
      },
    });

    const merged = mergeScanHistories([localWithOff, localUnsynced], [newerCloudWithoutOff]);
    assert.equal(merged.length, 2);

    const shared = merged.find((m) => m.id === 'shared_1')!;
    assert.ok(shared.openFoodFacts);
    assert.ok(shared.offCrossCheck);
    assert.ok(shared.aiExplanations?.en);
    assert.ok(shared.aiExplanations?.kn);
    assert.ok(merged.find((m) => m.id === 'unsynced_local'));
  });
});

describe('P2 migration 0004 static safety checks', () => {
  it('exists, is idempotent, adds JSONB object checks, and stores no sensitive/raw photo fields', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/0004_scan_record_enrichment.sql');
    assert.ok(fs.existsSync(sqlPath));
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /add column if not exists open_food_facts jsonb/i);
    assert.match(sql, /add column if not exists off_cross_check jsonb/i);
    assert.match(sql, /pg_constraint/i);
    assert.match(sql, /jsonb_typeof\(open_food_facts\) = 'object'/i);
    assert.match(sql, /jsonb_typeof\(off_cross_check\) = 'object'/i);
    assert.doesNotMatch(sql, /\b(thumb_url|raw_text|password|access_token)\b\s+(text|jsonb)/i);
  });
});

describe('P2 structured trans-fat extraction & cross-check', () => {
  it('normalizes transFatPer100g cleanly in Vision payload (0 preserved, invalid/negative -> null)', () => {
    assert.equal(normalizeVisionPayload({ transFatPer100g: 0 }).transFatPer100g, 0);
    assert.equal(normalizeVisionPayload({ transFatPer100g: 0.75 }).transFatPer100g, 0.75);
    assert.equal(normalizeVisionPayload({ transFatPer100g: -0.2 }).transFatPer100g, null);
    assert.equal(normalizeVisionPayload({ transFatPer100g: null }).transFatPer100g, null);
    assert.equal(normalizeVisionPayload({}).transFatPer100g, null);
    assert.equal(normalizeVisionPayload({ transFatPer100g: '0.5' }).transFatPer100g, null);
  });

  it('maps trans-fat_100g in Open Food Facts response (0 preserved, negative/missing -> null)', () => {
    const zero = mapOffApiResponse('8901491101837', {
      product: { nutriments: { 'trans-fat_100g': 0 } },
    });
    assert.equal(zero.nutriments.transFatPer100g, 0);

    const pos = mapOffApiResponse('8901491101837', {
      product: { nutriments: { 'trans-fat_100g': 1.2 } },
    });
    assert.equal(pos.nutriments.transFatPer100g, 1.2);

    const neg = mapOffApiResponse('8901491101837', {
      product: { nutriments: { 'trans-fat_100g': -1 } },
    });
    assert.equal(neg.nutriments.transFatPer100g, null);

    const missing = mapOffApiResponse('8901491101837', { product: { nutriments: {} } });
    assert.equal(missing.nutriments.transFatPer100g, null);
  });

  it('extracts transFatPer100g from OCR text without coercing missing values to 0', () => {
    assert.equal(extractLabel('Nutrition per 100g: Trans fat: 0.4 g').transFatPer100g, 0.4);
    assert.equal(extractLabel('Nutrition per 100g: Trans fatty acids 0 g').transFatPer100g, 0);
    assert.equal(extractLabel('Nutrition per 100g: Total Sugar 12 g').transFatPer100g, undefined);
  });

  it('propagates transFatPer100g through extractLabelFromPhotos including explicit 0', () => {
    const merged = extractLabelFromPhotos([
      {
        photoIndex: 0,
        role: 'ingredients',
        rawText: 'Ingredients: Wheat flour, Sugar',
        confidence: 90,
      },
      {
        photoIndex: 1,
        role: 'nutrition',
        rawText: 'Nutrition per 100g: Trans fat: 0 g, Sodium: 120 mg',
        confidence: 92,
      },
    ]);
    assert.equal(merged.transFatPer100g, 0);
  });

  it('gives Vision transFatPer100g precedence over text fallback (even when Vision is 0)', () => {
    const visionZero = buildExtractedFromVision({
      productName: 'Test Snack',
      rawText: 'Trans fat: 1.5 g',
      ingredients: ['Oats'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      expiryText: null,
      expiryIso: null,
      sugarPer100g: null,
      sodiumMgPer100g: null,
      saltGPer100g: null,
      saturatedFatPer100g: null,
      transFatPer100g: 0,
      confidence: 95,
      unreadableFields: [],
      notes: [],
    });
    assert.equal(visionZero.transFatPer100g, 0);

    const visionNull = buildExtractedFromVision({
      productName: 'Test Snack',
      rawText: 'Trans fat: 1.5 g',
      ingredients: ['Oats'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      expiryText: null,
      expiryIso: null,
      sugarPer100g: null,
      sodiumMgPer100g: null,
      saltGPer100g: null,
      saturatedFatPer100g: null,
      transFatPer100g: null,
      confidence: 95,
      unreadableFields: [],
      notes: [],
    });
    assert.equal(visionNull.transFatPer100g, 1.5);
  });

  it('preserves transFatPer100g in supplementary OFF scans and cross-checks without overwriting label', () => {
    const offZero = makeOffProduct({
      nutriments: { ...makeOffProduct().nutriments, transFatPer100g: 0 },
    });
    const suppZero = buildSupplementaryScanFromOff(offZero, makeProfile());
    assert.equal(suppZero.extracted.transFatPer100g, 0);

    const offMissing = makeOffProduct({
      nutriments: { ...makeOffProduct().nutriments, transFatPer100g: null },
    });
    const suppMissing = buildSupplementaryScanFromOff(offMissing, makeProfile());
    assert.equal(suppMissing.extracted.transFatPer100g, undefined);

    const labelScan = makeRichScan();
    const offHigh = makeOffProduct({
      nutriments: { ...makeOffProduct().nutriments, transFatPer100g: 1.8 },
    });
    const report = compareOffWithLabel(labelScan, offHigh);
    const tfComp = report.nutritionComparisons.find((c) => c.metric === 'trans_fat');
    assert.ok(tfComp);
    assert.equal(tfComp.labelValue, 0.4);
    assert.equal(tfComp.offValue, 1.8);
    assert.equal(tfComp.status, 'differs');
    // Label scan value must never be mutated by cross-check
    assert.equal(labelScan.extracted.transFatPer100g, 0.4);
  });
});
