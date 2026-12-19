import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADDITIVE_DICTIONARY,
  INGREDIENT_DICTIONARY,
  lookupAdditiveByCode,
  lookupDetailedIngredient,
} from '../src/data/ingredients.ts';
import { SAMPLES } from '../src/data/samples.ts';
import { createScanResult, summarizeAllergens } from '../src/lib/analysis.ts';
import { isValidGtinCheckDigit, isLikelyFssaiNumber, normalizeBarcodeCandidate } from '../src/lib/barcode.ts';
import { evaluateLabelCompleteness } from '../src/lib/completeness.ts';
import { compareProducts } from '../src/lib/compare.ts';
import { buildExplainRequestPayload } from '../src/lib/explain.ts';
import {
  attachOpenFoodFactsCrossCheck,
  buildSupplementaryScanFromOff,
  compareOffWithLabel,
} from '../src/lib/openfoodfacts.ts';
import { validateExplainRequest } from '../server/explain.ts';
import { normalizeVisionPayload } from '../server/vision.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  OpenFoodFactsError,
  clearOpenFoodFactsCacheAndLimits,
  createSupabaseProductCacheAdapter,
  isOffL2CacheConfigured,
  isValidGtinCheckDigit as serverIsValidGtinCheckDigit,
  lookupOpenFoodFactsProduct,
  mapOffApiResponse,
  resetOpenFoodFactsL2DiagnosticsForTests,
  validateBarcode,
  type CacheLogger,
  type ExternalProductCacheAdapter,
} from '../server/openfoodfacts.ts';
import type { Profile } from '../src/types.ts';

const FSSAI_NOODLE_LABEL = [
  'MASALA INSTANT NOODLES',
  'INGREDIENTS: Refined Wheat Flour (Maida), Palmolein Oil, Iodised Salt, Sugar, Milk Solids, Emulsifier INS 322, Acidity Regulator INS 330, Raising Agent INS 500(ii), Flavour Enhancer INS 621, Preservative INS 211.',
  'ALLERGEN ADVICE: Contains Wheat and Milk.',
  'MAY CONTAIN: Soy and Groundnut.',
  'Nutrition per 100 g: Energy 442 kcal, Carbohydrate 61 g, of which Sugars 3.4 g, Sodium 1180 mg.',
  'BEST BEFORE: 20 AUG 2027',
].join('\n');

const FULL_PROFILE: Profile = {
  name: 'Test User',
  allergies: ['milk', 'soy', 'peanuts', 'gluten'],
  diets: ['vegan', 'lactose-free', 'gluten-free'],
  health: ['diabetes', 'hypertension'],
};

describe('FoodSafe AI V2 dictionaries, FSSAI labels, Open Food Facts, and Features A/B/C', () => {
  it('loads curated ingredient and additive JSON dictionaries with accurate allergen certainty & non-alarmist additive metadata', () => {
    assert.ok(ADDITIVE_DICTIONARY.length >= 30);
    assert.ok(INGREDIENT_DICTIONARY.length >= 25);

    const ins322 = lookupAdditiveByCode('INS 322');
    assert.ok(ins322);
    assert.equal(ins322.eNumber, 'E322');
    assert.equal(ins322.commonName, 'Lecithin');
    assert.equal(ins322.relatedAllergen, 'soy');

    const ins500ii = lookupAdditiveByCode('INS 500(ii)');
    assert.ok(ins500ii);
    assert.equal(ins500ii.eNumber, 'E500');
    assert.equal(ins500ii.concern, false);

    const citric = lookupAdditiveByCode('E330');
    assert.ok(citric);
    assert.equal(citric.concern, false);

    const maida = lookupDetailedIngredient('Refined Wheat Flour (Maida)');
    assert.equal(maida.allergen, 'gluten');
    assert.equal(maida.allergenCertainty, 'confirmed');

    const lecithin = lookupDetailedIngredient('Lecithin');
    assert.equal(lecithin.allergen, 'soy');
    assert.equal(lecithin.allergenCertainty, 'ambiguous');
  });

  it('extracts Indian FSSAI INS codes, allergens, expiry, nutrition, and Feature A 5-field insights', () => {
    const res = createScanResult({
      rawText: FSSAI_NOODLE_LABEL,
      source: 'ocr',
      confidence: 92,
      profile: FULL_PROFILE,
    });

    assert.ok(res.extracted.ingredients.length >= 8);
    const additiveCodes = res.extracted.additives.map((a) => a.code);
    assert.ok(additiveCodes.includes('E322'));
    assert.ok(additiveCodes.includes('E330'));
    assert.ok(additiveCodes.includes('E500'));
    assert.ok(additiveCodes.includes('E621'));
    assert.ok(additiveCodes.includes('E211'));

    const e322 = res.extracted.additives.find((a) => a.code === 'E322');
    assert.equal(e322?.ins, '322');
    assert.ok(e322?.functionClass);
    assert.ok(e322?.source);

    const summaries = summarizeAllergens(res.extracted);
    assert.equal(summaries.find((s) => s.allergen === 'gluten')?.classification, 'confirmed');
    assert.equal(summaries.find((s) => s.allergen === 'milk')?.classification, 'confirmed');
    assert.equal(summaries.find((s) => s.allergen === 'soy')?.classification, 'precautionary');
    assert.equal(summaries.find((s) => s.allergen === 'peanuts')?.classification, 'precautionary');

    assert.equal(res.extracted.expiry.iso, '2027-08-20');
    assert.equal(res.extracted.sugarPer100g, 3.4);
    assert.equal(res.extracted.sodiumMgPer100g, 1180);

    // Feature A 5-field enrichment on every IngredientInsight
    const insights = res.extracted.ingredientInsights ?? [];
    assert.ok(insights.length > 0);
    const maidaInsight = insights.find((i) => /maida/i.test(i.name));
    assert.ok(maidaInsight);
    assert.equal(maidaInsight.originalTerm, maidaInsight.name);
    assert.ok(maidaInsight.commonName);
    assert.ok(maidaInsight.simpleExplanation);
    assert.equal(maidaInsight.allergenConnection?.allergen, 'gluten');
    assert.equal(maidaInsight.allergenConnection?.certainty, 'confirmed');
    assert.equal(maidaInsight.detectionConfidence, 92);
  });

  it('evaluates all 6 built-in sample labels cleanly with accurate nutrition, expiry, and allergen outcomes', () => {
    const results = SAMPLES.map((sample) =>
      createScanResult({
        rawText: sample.text,
        source: 'sample',
        confidence: 100,
        profile: FULL_PROFILE,
        fallbackName: sample.name,
      })
    );

    assert.equal(results.length, 6);
    for (const r of results) {
      assert.ok(r.extracted.ingredients.length >= 4, `${r.productName} missing ingredients`);
      assert.ok(r.extracted.sugarPer100g !== undefined, `${r.productName} missing sugar`);
      assert.ok(r.extracted.sodiumMgPer100g !== undefined, `${r.productName} missing sodium`);
      assert.notEqual(r.extracted.expiry.status, 'unknown', `${r.productName} missing expiry`);
      const completeness = evaluateLabelCompleteness(r);
      assert.equal(completeness.overall, 'complete');
      assert.equal(completeness.readCount, 5);
    }

    // Specific allergy & dietary/health verifications across samples
    assert.equal(results[1].verdict, 'danger'); // Peanut Crunch Bar
    assert.ok(results[2].findings.some((f) => /sodium|salt/i.test(f.title))); // Soup
    assert.ok(results[3].findings.some((f) => /sugar/i.test(f.title))); // Honey Flakes
    assert.equal(results[4].extracted.expiry.status, 'expired'); // Crisps
  });

  it('Feature C: Smart Label Completeness Checker distinguishes absent fields from low-confidence unreadable regions', () => {
    const clearComplete = createScanResult({
      rawText: FSSAI_NOODLE_LABEL,
      source: 'ocr',
      confidence: 95,
      profile: FULL_PROFILE,
    });
    const fullReport = evaluateLabelCompleteness(clearComplete);
    assert.equal(fullReport.overall, 'complete');
    assert.equal(fullReport.lowClarity, false);

    // Clear text label where nutrition & expiry are genuinely absent from label text
    const absentResult = createScanResult({
      rawText: 'PLAIN CRACKER\nINGREDIENTS: Wheat Flour, Salt.\nCONTAINS: WHEAT.',
      source: 'sample',
      confidence: 94,
      profile: FULL_PROFILE,
    });
    const absentReport = evaluateLabelCompleteness(absentResult);
    assert.equal(absentReport.items.find((i) => i.id === 'nutrition')?.state, 'absent');
    assert.equal(absentReport.items.find((i) => i.id === 'expiry')?.state, 'absent');

    // Low-clarity photo -> unreadable_low_confidence rather than absent
    const blurryResult = createScanResult({
      rawText: 'PLAIN CRACKER\nINGREDIENTS: Wheat Flour, Salt.',
      source: 'ocr',
      confidence: 42,
      profile: FULL_PROFILE,
    });
    const blurryReport = evaluateLabelCompleteness(blurryResult);
    assert.equal(blurryReport.lowClarity, true);
    assert.equal(blurryReport.items.find((i) => i.id === 'nutrition')?.state, 'unreadable_low_confidence');
    assert.equal(blurryReport.items.find((i) => i.id === 'expiry')?.state, 'unreadable_low_confidence');
    assert.equal(blurryReport.items.find((i) => i.id === 'ocr_regions')?.state, 'unreadable_low_confidence');
  });

  it('Feature B: Compare Two Products summarizes diffs and enforces incomplete-data safety invariant', () => {
    const productA = createScanResult({
      rawText: SAMPLES[2].text, // Tomato soup: milk, traces wheat, sugar 5.8, sodium ~460
      source: 'sample',
      confidence: 100,
      profile: FULL_PROFILE,
      fallbackName: SAMPLES[2].name,
    });
    const productB = createScanResult({
      rawText: 'UNKNOWN SNACK\nINGREDIENTS: Potato Starch, Salt.',
      source: 'ocr',
      confidence: 48,
      profile: FULL_PROFILE,
      fallbackName: 'Unknown Snack',
    });

    const comparison = compareProducts(productA, productB, FULL_PROFILE);
    assert.equal(comparison.profileCompatibility.fewerWarningsIsNotProofOfSafety, true);
    assert.equal(comparison.profileCompatibility.hasIncompleteData, true);
    assert.ok(comparison.ingredients.shared.some((s) => /salt/i.test(s)));
    assert.equal(comparison.sugar.b, null);
    assert.equal(comparison.sugar.lower, 'unknown');
  });

  it('Open Food Facts API v3 validates barcodes, caches L1/L2, handles v3 failure status, and enforces rate limits', async () => {
    clearOpenFoodFactsCacheAndLimits();

    assert.equal(validateBarcode('3017620422003'), '3017620422003');
    assert.equal(validateBarcode(' 3017-6204-22003 '), '3017620422003');
    assert.throws(() => validateBarcode('abc123'), OpenFoodFactsError);
    assert.throws(() => validateBarcode('1234'), OpenFoodFactsError);

    // Standard GTIN-8, GTIN-12, GTIN-13, GTIN-14 check digit validation (client + server parity)
    for (const validGtin of ['96385074', '036000291452', '3017620422003', '00012345678905', '10012345678902']) {
      assert.equal(isValidGtinCheckDigit(validGtin), true, `Expected valid GTIN: ${validGtin}`);
      assert.equal(serverIsValidGtinCheckDigit(validGtin), true, `Expected server valid GTIN: ${validGtin}`);
    }
    for (const badGtin of ['96385075', '036000291453', '3017620422004', '00012345678906', '123456789', '12345678901']) {
      assert.equal(isValidGtinCheckDigit(badGtin), false, `Expected invalid GTIN: ${badGtin}`);
      assert.equal(serverIsValidGtinCheckDigit(badGtin), false, `Expected server invalid GTIN: ${badGtin}`);
    }
    assert.equal(normalizeBarcodeCandidate('3017-6204-22003'), '3017620422003');
    assert.equal(normalizeBarcodeCandidate('00012345678905'), '00012345678905');
    assert.equal(normalizeBarcodeCandidate('3017620422004'), null);

    // FSSAI licence number protection (do NOT rely on check-digit validation alone)
    // 10012011000013 intentionally has a valid GS1 Modulo-10 check digit yet matches Indian FSSAI format
    assert.equal(isValidGtinCheckDigit('10012011000013'), true);
    assert.equal(isLikelyFssaiNumber('10012011000013'), true);
    assert.equal(normalizeBarcodeCandidate('10012011000013'), null);
    assert.equal(normalizeBarcodeCandidate('10012011000013', 'FSSAI Lic. No. 10012011000013'), null);
    // Label context rejects even an EAN-13 if it appears next to FSSAI / Batch / Lic No.
    assert.equal(normalizeBarcodeCandidate('3017620422003', 'FSSAI Lic. No. 3017620422003'), null);
    // Real EAN-13 barcode still passes when the label also contains a separate FSSAI number
    assert.equal(
      normalizeBarcodeCandidate('3017620422003', 'FSSAI Lic. No. 10012011000013\nBarcode 3017620422003'),
      '3017620422003'
    );
    // Vision normalizer rejects FSSAI numbers and context-matched non-barcode numbers
    const visionFssai14 = normalizeVisionPayload({
      rawText: 'FSSAI Lic. No. 10012011000013',
      ingredients: ['Sugar'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      detectedBarcode: '10012011000013',
      confidence: 95,
      unreadableFields: [],
      notes: [],
    });
    assert.equal(visionFssai14.detectedBarcode, null);
    const visionBatch13 = normalizeVisionPayload({
      rawText: 'Batch No. 3017620422003',
      ingredients: ['Sugar'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      detectedBarcode: '3017620422003',
      confidence: 95,
      unreadableFields: [],
      notes: [],
    });
    assert.equal(visionBatch13.detectedBarcode, null);

    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      fetchCalls += 1;
      const headers = new Headers(init?.headers);
      assert.match(headers.get('User-Agent') ?? '', /^FoodSafeAI\/2\.0/);
      assert.match(String(input), /\/api\/v3\/product\/3017620422003\.json\?fields=/);

      return new Response(
        JSON.stringify({
          status: 'success',
          status_id: 'success',
          product: {
            code: '3017620422003',
            product_name_en: 'Hazelnut Spread',
            brands: 'Ferrero',
            quantity: '400 g',
            serving_size: '15 g',
            categories: 'Spreads, Sweet spreads, Hazelnut spreads',
            categories_tags: ['en:spreads', 'en:sweet-spreads'],
            nutriscore_grade: 'e',
            nova_group: 4,
            ingredients_text_en: 'Sugar, palm oil, hazelnuts, skimmed milk powder, soy lecithin.',
            allergens_tags: ['en:milk', 'en:soybeans', 'en:nuts'],
            traces_tags: ['en:gluten'],
            additives_tags: ['en:e322'],
            nutriments: {
              sugars_100g: 56.3,
              salt_100g: 0.107,
              'saturated-fat_100g': 10.6,
              'trans-fat_100g': 0.1,
              proteins_100g: 6.3,
              fiber_100g: 3.4,
              'energy-kcal_100g': 539,
            },
            image_front_url: 'https://images.openfoodfacts.org/images/products/front.jpg',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const upsertedBarcodes: string[] = [];
    const memoryL2Store = new Map<string, ReturnType<typeof mapOffApiResponse>>();
    const mockCacheAdapter: ExternalProductCacheAdapter = {
      async getFresh(barcode) {
        const hit = memoryL2Store.get(barcode);
        return hit ? { ...hit, cached: true, cacheSource: 'supabase' } : null;
      },
      async upsert(product) {
        upsertedBarcodes.push(product.barcode);
        memoryL2Store.set(product.barcode, product);
      },
    };

    const first = await lookupOpenFoodFactsProduct('3017620422003', mockFetch, undefined, mockCacheAdapter);
    assert.equal(first.cached, false);
    assert.equal(first.cacheSource, 'live');
    assert.equal(first.apiVersion, 'v3');
    assert.equal(first.productName, 'Hazelnut Spread');
    assert.deepEqual(first.categories, ['Spreads', 'Sweet spreads', 'Hazelnut spreads']);
    assert.equal(first.nutriscoreGrade, 'e');
    assert.equal(first.novaGroup, 4);
    assert.equal(first.nutriments.sugarsPer100g, 56.3);
    assert.equal(first.nutriments.transFatPer100g, 0.1);
    assert.equal(first.nutriments.servingSizeText, '15 g');
    assert.equal(first.attribution.license, 'Open Database License (ODbL)');
    assert.equal(first.attribution.imageLicense, 'Creative Commons Attribution ShareAlike (CC-BY-SA)');
    assert.deepEqual(upsertedBarcodes, ['3017620422003']);

    // Second request uses L1 memory cache without hitting upstream again
    const second = await lookupOpenFoodFactsProduct('3017620422003', mockFetch, undefined, mockCacheAdapter);
    assert.equal(second.cached, true);
    assert.equal(second.cacheSource, 'memory');
    assert.equal(fetchCalls, 1);

    // Clearing L1 memory cache hits L2 Supabase adapter without calling upstream fetch
    clearOpenFoodFactsCacheAndLimits();
    const l2Hit = await lookupOpenFoodFactsProduct('3017620422003', mockFetch, undefined, mockCacheAdapter);
    assert.equal(l2Hit.cached, true);
    assert.equal(l2Hit.cacheSource, 'supabase');
    assert.equal(fetchCalls, 1);

    // Supplementary scan conversion hydrates verified nutrition and keeps expiry unknown
    const scan = buildSupplementaryScanFromOff(first, FULL_PROFILE);
    assert.equal(scan.source, 'openfoodfacts');
    assert.equal(scan.extracted.expiry.status, 'unknown');
    assert.equal(scan.extracted.sugarPer100g, 56.3);
    assert.equal(scan.extracted.proteinPer100g, 6.3);
    assert.ok(scan.extracted.flags.some((f) => f.allergen === 'milk'));

    // Cross-check comparison preserves scanned label as primary and flags OFF-only allergens / nutrition diffs
    const labelScan = createScanResult({
      rawText: [
        'HAZELNUT SPREAD',
        'Barcode 3017620422003',
        'INGREDIENTS: Sugar, palm oil, hazelnuts, skimmed milk powder, sesame.',
        'Nutrition per 100 g: Sugar 48.0 g, Sodium 42 mg, Protein 6.4 g.',
      ].join('\n'),
      source: 'ocr',
      confidence: 92,
      profile: FULL_PROFILE,
      fallbackName: 'Hazelnut Spread',
    });
    labelScan.extracted.detectedBarcode = '3017620422003';

    const enriched = attachOpenFoodFactsCrossCheck(labelScan, first);
    assert.equal(enriched.extracted.sugarPer100g, 48); // Primary scanned label never overwritten
    assert.equal(enriched.offCrossCheck?.identityMatch, 'verified_barcode');
    assert.ok(enriched.offCrossCheck?.offOnlyAllergens.includes('soy'));
    assert.ok(enriched.offCrossCheck?.offOnlyAllergens.includes('gluten'));
    const sugarComp = enriched.offCrossCheck?.nutritionComparisons.find((c) => c.metric === 'sugar');
    assert.equal(sugarComp?.labelValue, 48);
    assert.equal(sugarComp?.offValue, 56.3);
    assert.equal(sugarComp?.status, 'differs');
    const fibreComp = enriched.offCrossCheck?.nutritionComparisons.find((c) => c.metric === 'fibre');
    assert.equal(fibreComp?.status, 'off_only_supplement');

    // Sanitized AI explain payload carries non-PII externalVerification and omits private custom notes
    const explainPayload = buildExplainRequestPayload(
      enriched,
      {
        ...FULL_PROFILE,
        customPreferences: [
          {
            id: 'c1',
            name: 'Private Doctor Note Rule',
            category: 'allergy',
            avoidIngredients: ['sesame'],
            preferredIngredients: [],
            nutrientRules: [],
            notes: 'Secret private medical note',
          },
        ],
      },
      'en'
    );
    assert.equal(explainPayload.externalVerification?.barcode, '3017620422003');
    assert.equal(explainPayload.externalVerification?.identityMatch, 'verified_barcode');
    const validatedExplain = validateExplainRequest(explainPayload);
    assert.equal(validatedExplain.externalVerification?.source, 'openfoodfacts');
    assert.ok(!JSON.stringify(validatedExplain).includes('Secret private medical note'));

    // Mismatched product identity produces mismatch_warning when barcode is absent and names differ
    const unrelatedScan = createScanResult({
      rawText: 'PLAIN OATMEAL\nINGREDIENTS: Oats, Water.',
      source: 'ocr',
      confidence: 95,
      profile: FULL_PROFILE,
      fallbackName: 'Plain Oatmeal',
    });
    const mismatchReport = compareOffWithLabel(unrelatedScan, first);
    assert.equal(mismatchReport.identityMatch, 'mismatch_warning');

    // Mapper unit test for direct sodium_100g
    const mapped = mapOffApiResponse('8901058000000', {
      status: 'success',
      product: {
        product_name: 'Noodles',
        nutriments: { sodium_100g: 0.85, sugars_100g: 2.5 },
      },
    });
    assert.equal(mapped.nutriments.sodiumMgPer100g, 850);
    assert.equal(mapped.nutriments.sugarsPer100g, 2.5);

    // v3 status: 'failure' returns 404 and caches negative lookup to avoid repeated upstream calls
    clearOpenFoodFactsCacheAndLimits();
    let missingCalls = 0;
    const v3FailureFetch: typeof fetch = async () => {
      missingCalls += 1;
      return new Response(JSON.stringify({ status: 'failure', status_id: 'failure' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000993', v3FailureFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
    );
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000993', v3FailureFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
    );
    assert.equal(missingCalls, 1);

    // L1 memory cache remains resilient when L2 Supabase cache adapter throws errors
    clearOpenFoodFactsCacheAndLimits();
    let resilientCalls = 0;
    const resilientFetch: typeof fetch = async () => {
      resilientCalls += 1;
      return new Response(
        JSON.stringify({
          status: 'success',
          product: { code: '3017620422003', product_name: 'Spread' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const brokenL2Adapter: ExternalProductCacheAdapter = {
      async getFresh() {
        throw new Error('Supabase temporarily unreachable');
      },
      async upsert() {
        throw new Error('Supabase write failed');
      },
    };
    const liveWithBrokenL2 = await lookupOpenFoodFactsProduct('3017620422003', resilientFetch, undefined, brokenL2Adapter);
    assert.equal(liveWithBrokenL2.cacheSource, 'live');
    const memWithBrokenL2 = await lookupOpenFoodFactsProduct('3017620422003', resilientFetch, undefined, brokenL2Adapter);
    assert.equal(memWithBrokenL2.cacheSource, 'memory');
    assert.equal(resilientCalls, 1);

    // Rate limiting kicks in after 12 unique uncached requests/min
    clearOpenFoodFactsCacheAndLimits();
    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ status: 0 }), { status: 404 });
    const validBarcodes = [
      '8901058001006',
      '8901058001013',
      '8901058001020',
      '8901058001037',
      '8901058001044',
      '8901058001051',
      '8901058001068',
      '8901058001075',
      '8901058001082',
      '8901058001099',
      '8901058001105',
      '8901058001112',
    ];
    for (const code of validBarcodes) {
      await assert.rejects(
        () => lookupOpenFoodFactsProduct(code, notFoundFetch, undefined, null),
        (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
      );
    }
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000191', notFoundFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 429
    );
  });

  it('Open Food Facts Supabase L2 cache adapter (mock tests) checks errors, redacts secrets, handles expiry, and fails open', async () => {
    clearOpenFoodFactsCacheAndLimits();
    resetOpenFoodFactsL2DiagnosticsForTests();

    const createSpyLogger = () => {
      const infos: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const warns: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const logger: CacheLogger = {
        info: (message, meta) => infos.push({ message, meta }),
        warn: (message, meta) => warns.push({ message, meta }),
      };
      return { logger, infos, warns };
    };

    // 1. Missing env credentials -> disabled cleanly + sanitized warning logged once per signature
    const missingLog = createSpyLogger();
    assert.equal(isOffL2CacheConfigured({}), false);
    assert.equal(
      isOffL2CacheConfigured({ SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_123' }),
      false
    );
    assert.equal(
      isOffL2CacheConfigured({ SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_role' }),
      true
    );
    assert.equal(createSupabaseProductCacheAdapter({ env: {}, logger: missingLog.logger }), null);
    assert.equal(createSupabaseProductCacheAdapter({ env: {}, logger: missingLog.logger }), null);
    assert.equal(missingLog.warns.length, 1);
    assert.equal(missingLog.warns[0].meta?.hasUrl, false);
    assert.equal(missingLog.warns[0].meta?.hasSecretKey, false);

    // URL set but secret missing -> distinct signature logs once without leaking publishable key
    const missingSecretAdapter = createSupabaseProductCacheAdapter({
      env: { SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_should_not_log' },
      logger: missingLog.logger,
    });
    assert.equal(missingSecretAdapter, null);
    assert.equal(missingLog.warns.length, 2);
    assert.equal(missingLog.warns[1].meta?.hasUrl, true);
    assert.equal(missingLog.warns[1].meta?.hasSecretKey, false);
    assert.equal(JSON.stringify(missingLog.warns).includes('sb_publishable_should_not_log'), false);

    // Helper for mock Supabase client simulating PostgREST table calls
    type Row = Record<string, unknown>;
    const createMockSupabase = (opts?: {
      initialRow?: Row | null;
      selectError?: { code?: string; message: string; hint?: string } | null;
      selectThrow?: Error | null;
      upsertError?: { code?: string; message: string; hint?: string } | null;
      upsertThrow?: Error | null;
      touchError?: { code?: string; message: string } | null;
      touchThrow?: Error | null;
      ignoreGtFilter?: boolean;
    }) => {
      const rows = new Map<string, Row>();
      if (opts?.initialRow) {
        rows.set(`${opts.initialRow.source}:${opts.initialRow.external_id}`, opts.initialRow);
      }
      const calls = {
        selectCount: 0,
        upsertPayloads: [] as Array<{ row: Row; options: unknown }>,
        touchUpdates: [] as Row[],
        gtFilters: [] as Array<{ col: string; val: string }>,
      };

      const client = {
        from(table: string) {
          assert.equal(table, 'external_food_products');
          const eqFilters: Record<string, unknown> = {};
          let gtFilter: { col: string; val: string } | null = null;
          return {
            select() {
              return this;
            },
            update(payload: Row) {
              calls.touchUpdates.push(payload);
              return {
                eq(col1: string, val1: unknown) {
                  eqFilters[col1] = val1;
                  return {
                    eq(col2: string, val2: unknown) {
                      eqFilters[col2] = val2;
                      if (opts?.touchThrow) {
                        return Promise.reject(opts.touchThrow);
                      }
                      return Promise.resolve({ error: opts?.touchError ?? null });
                    },
                  };
                },
              };
            },
            eq(col: string, val: unknown) {
              eqFilters[col] = val;
              return this;
            },
            gt(col: string, val: string) {
              gtFilter = { col, val };
              calls.gtFilters.push({ col, val });
              return this;
            },
            async maybeSingle() {
              calls.selectCount += 1;
              if (opts?.selectThrow) throw opts.selectThrow;
              if (opts?.selectError) return { data: null, error: opts.selectError };
              const row = rows.get(`${eqFilters.source}:${eqFilters.external_id}`) ?? null;
              if (!row) return { data: null, error: null };
              if (!opts?.ignoreGtFilter && gtFilter && typeof row.expires_at === 'string') {
                if (Date.parse(row.expires_at) <= Date.parse(gtFilter.val)) {
                  return { data: null, error: null };
                }
              }
              return {
                data: {
                  payload: row.payload,
                  expires_at: row.expires_at,
                  fetched_at: row.fetched_at,
                },
                error: null,
              };
            },
            async upsert(row: Row, options: unknown) {
              calls.upsertPayloads.push({ row, options });
              if (opts?.upsertThrow) throw opts.upsertThrow;
              if (opts?.upsertError) return { error: opts.upsertError };
              rows.set(`${row.source}:${row.external_id}`, row);
              return { error: null };
            },
          };
        },
      } as unknown as SupabaseClient;

      return { client, rows, calls };
    };

    const samplePayload = {
      status: 'success',
      status_id: 'success',
      product: {
        code: '3017620422003',
        product_name_en: 'Hazelnut Spread',
        brands: 'Ferrero',
        serving_size: '15 g',
        categories: 'Spreads, Sweet spreads',
        nutriments: { sugars_100g: 56.3, salt_100g: 0.1 },
      },
    };
    const makeFetchSpy = () => {
      let count = 0;
      const fetchImpl: typeof fetch = async () => {
        count += 1;
        return new Response(JSON.stringify(samplePayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };
      return { fetchImpl, getCount: () => count };
    };

    // 2. Successful L2 write -> exact schema columns/types + conflict target + Write OK log
    const okMock = createMockSupabase();
    const okLog = createSpyLogger();
    const okAdapter = createSupabaseProductCacheAdapter({ client: okMock.client, logger: okLog.logger })!;
    const okFetch = makeFetchSpy();

    const liveRes = await lookupOpenFoodFactsProduct('3017620422003', okFetch.fetchImpl, undefined, okAdapter);
    assert.equal(liveRes.cacheSource, 'live');
    assert.equal(okFetch.getCount(), 1);
    assert.equal(okMock.calls.upsertPayloads.length, 1);

    const { row: writtenRow, options: upsertOpts } = okMock.calls.upsertPayloads[0];
    assert.deepEqual(upsertOpts, { onConflict: 'source,external_id' });
    assert.equal(writtenRow.source, 'openfoodfacts');
    assert.equal(writtenRow.external_id, '3017620422003');
    assert.equal(writtenRow.api_version, 'v3');
    assert.equal(writtenRow.product_name, 'Hazelnut Spread');
    assert.equal(writtenRow.brands, 'Ferrero');
    assert.deepEqual(writtenRow.categories, ['Spreads', 'Sweet spreads']);
    assert.equal(writtenRow.serving_size, '15 g');
    assert.equal(writtenRow.license, 'Open Database License (ODbL)');
    assert.equal(writtenRow.attribution_url, 'https://world.openfoodfacts.org/product/3017620422003');
    assert.ok(typeof writtenRow.fetched_at === 'string' && Number.isFinite(Date.parse(writtenRow.fetched_at)));
    assert.ok(typeof writtenRow.expires_at === 'string' && Number.isFinite(Date.parse(writtenRow.expires_at)));
    assert.ok(typeof writtenRow.last_accessed_at === 'string' && Number.isFinite(Date.parse(writtenRow.last_accessed_at)));
    assert.ok(typeof writtenRow.payload === 'object' && writtenRow.payload !== null);
    assert.ok(okLog.infos.some((l) => l.message.includes('Write OK')));

    // Invalid barcode rejected cleanly before calling Supabase upsert
    const badBarcodeOk = await okAdapter.upsert({ ...liveRes, barcode: 'not-digits' });
    assert.equal(badBarcodeOk, false);
    assert.equal(okMock.calls.upsertPayloads.length, 1);

    // 3. L1 hit bypasses both L2 and upstream fetch
    const memRes = await lookupOpenFoodFactsProduct('3017620422003', okFetch.fetchImpl, undefined, okAdapter);
    assert.equal(memRes.cacheSource, 'memory');
    assert.equal(okMock.calls.selectCount, 1); // unchanged from first lookup
    assert.equal(okFetch.getCount(), 1);

    // 4. Clearing L1 retrieves from L2 Supabase with zero upstream fetch and touches last_accessed_at
    clearOpenFoodFactsCacheAndLimits();
    const dbRes = await lookupOpenFoodFactsProduct('3017620422003', okFetch.fetchImpl, undefined, okAdapter);
    assert.equal(dbRes.cached, true);
    assert.equal(dbRes.cacheSource, 'supabase');
    assert.equal(okFetch.getCount(), 1);
    assert.ok(okMock.calls.gtFilters.some((f) => f.col === 'expires_at'));
    assert.equal(okMock.calls.touchUpdates.length, 1);
    assert.ok(okLog.infos.some((l) => l.message.includes('Hit.')));

    // 5. Returned Supabase upsert error is logged sanitized and never breaks live lookup or L1 cache
    clearOpenFoodFactsCacheAndLimits();
    const errWriteMock = createMockSupabase({
      upsertError: {
        code: '42501',
        message:
          'Denied with sb_secret_abc123 and sb_publishable_xyz987 and eyJhbGciOi.payload.sig and Bearer tok_secret_123',
        hint: 'Check grants',
      },
    });
    const errWriteLog = createSpyLogger();
    const errWriteAdapter = createSupabaseProductCacheAdapter({
      client: errWriteMock.client,
      logger: errWriteLog.logger,
    })!;
    const errWriteFetch = makeFetchSpy();
    const liveDespiteErr = await lookupOpenFoodFactsProduct(
      '3017620422003',
      errWriteFetch.fetchImpl,
      undefined,
      errWriteAdapter
    );
    assert.equal(liveDespiteErr.cacheSource, 'live');
    assert.equal(await errWriteAdapter.upsert(liveDespiteErr), false);
    const serializedErrLogs = JSON.stringify(errWriteLog.warns);
    assert.ok(serializedErrLogs.includes('42501'));
    assert.ok(serializedErrLogs.includes('[REDACTED_KEY]'));
    assert.ok(serializedErrLogs.includes('[REDACTED_JWT]'));
    assert.ok(serializedErrLogs.includes('Bearer [REDACTED]'));
    assert.equal(serializedErrLogs.includes('sb_secret_abc123'), false);
    assert.equal(serializedErrLogs.includes('sb_publishable_xyz987'), false);
    assert.equal(serializedErrLogs.includes('eyJhbGciOi.payload.sig'), false);
    assert.equal(serializedErrLogs.includes('tok_secret_123'), false);

    // L1 cache still serves subsequent lookup
    const l1AfterWriteErr = await lookupOpenFoodFactsProduct(
      '3017620422003',
      errWriteFetch.fetchImpl,
      undefined,
      errWriteAdapter
    );
    assert.equal(l1AfterWriteErr.cacheSource, 'memory');
    assert.equal(errWriteFetch.getCount(), 1);

    // 6. Thrown exceptions on read and write are caught, sanitized, and fail open
    const throwMock = createMockSupabase({
      selectThrow: new Error('network boom Bearer secret_read_tok'),
      upsertThrow: new Error('write boom sb_secret_write_key'),
    });
    const throwLog = createSpyLogger();
    const throwAdapter = createSupabaseProductCacheAdapter({ client: throwMock.client, logger: throwLog.logger })!;
    clearOpenFoodFactsCacheAndLimits();
    const throwFetch = makeFetchSpy();
    const liveAfterThrows = await lookupOpenFoodFactsProduct(
      '3017620422003',
      throwFetch.fetchImpl,
      undefined,
      throwAdapter
    );
    assert.equal(liveAfterThrows.cacheSource, 'live');
    assert.equal(await throwAdapter.getFresh('3017620422003'), null);
    assert.equal(await throwAdapter.upsert(liveAfterThrows), false);
    const throwLogText = JSON.stringify(throwLog.warns);
    assert.equal(throwLogText.includes('secret_read_tok'), false);
    assert.equal(throwLogText.includes('sb_secret_write_key'), false);

    // 7. Returned Supabase read error + invalid payload + touch error handled safely
    const readErrMock = createMockSupabase({
      selectError: { code: 'PGRST205', message: 'relation missing sb_secret_read_err' },
    });
    const readErrLog = createSpyLogger();
    const readErrAdapter = createSupabaseProductCacheAdapter({
      client: readErrMock.client,
      logger: readErrLog.logger,
    })!;
    clearOpenFoodFactsCacheAndLimits();
    const readErrFetch = makeFetchSpy();
    const liveAfterReadErr = await lookupOpenFoodFactsProduct(
      '3017620422003',
      readErrFetch.fetchImpl,
      undefined,
      readErrAdapter
    );
    assert.equal(liveAfterReadErr.cacheSource, 'live');
    assert.ok(JSON.stringify(readErrLog.warns).includes('PGRST205'));
    assert.equal(JSON.stringify(readErrLog.warns).includes('sb_secret_read_err'), false);

    const invalidPayloadMock = createMockSupabase({
      initialRow: {
        source: 'openfoodfacts',
        external_id: '3017620422003',
        payload: 'not-an-object',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        fetched_at: new Date().toISOString(),
      },
    });
    const invalidPayloadLog = createSpyLogger();
    const invalidPayloadAdapter = createSupabaseProductCacheAdapter({
      client: invalidPayloadMock.client,
      logger: invalidPayloadLog.logger,
    })!;
    assert.equal(await invalidPayloadAdapter.getFresh('3017620422003'), null);
    assert.ok(invalidPayloadLog.warns.some((w) => w.message.includes('Invalid cached payload shape')));

    const touchErrMock = createMockSupabase({
      initialRow: writtenRow,
      touchError: { code: '42501', message: 'touch denied Bearer tok_touch' },
    });
    const touchErrLog = createSpyLogger();
    const touchErrAdapter = createSupabaseProductCacheAdapter({
      client: touchErrMock.client,
      logger: touchErrLog.logger,
    })!;
    const touchHit = await touchErrAdapter.getFresh('3017620422003');
    assert.equal(touchHit?.cacheSource, 'supabase');
    await new Promise((r) => setTimeout(r, 10));
    const touchWarnText = JSON.stringify(touchErrLog.warns);
    assert.ok(touchWarnText.includes('last_accessed_at'));
    assert.equal(touchWarnText.includes('tok_touch'), false);

    // 8. Expired L2 entry (both DB filter and defensive JS expiry check) triggers live refetch + re-upsert
    const expiredRow: Row = {
      ...writtenRow,
      fetched_at: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    };
    const expiredMock = createMockSupabase({ initialRow: expiredRow, ignoreGtFilter: true });
    const expiredLog = createSpyLogger();
    const expiredAdapter = createSupabaseProductCacheAdapter({
      client: expiredMock.client,
      logger: expiredLog.logger,
    })!;
    clearOpenFoodFactsCacheAndLimits();
    const expiredFetch = makeFetchSpy();
    const refreshed = await lookupOpenFoodFactsProduct(
      '3017620422003',
      expiredFetch.fetchImpl,
      undefined,
      expiredAdapter
    );
    assert.equal(refreshed.cacheSource, 'live');
    assert.equal(expiredFetch.getCount(), 1);
    assert.equal(expiredMock.calls.upsertPayloads.length, 1);
  });

  it('self-captured FSSAI dataset directory provides templates without fabricated images or annotations', () => {
    const baseDir = path.resolve(process.cwd(), 'datasets/indian-fssai-labels');
    assert.ok(fs.existsSync(path.join(baseDir, 'README.md')));
    assert.ok(fs.existsSync(path.join(baseDir, 'schema.json')));
    assert.ok(fs.existsSync(path.join(baseDir, 'annotations.template.csv')));

    const templateJson = JSON.parse(
      fs.readFileSync(path.join(baseDir, 'annotations.template.json'), 'utf8')
    ) as { status: string; records: unknown[] };
    assert.equal(templateJson.records.length, 0);

    for (const sub of ['ingredient', 'nutrition', 'expiry']) {
      const files = fs
        .readdirSync(path.join(baseDir, 'images', sub))
        .filter((f) => f !== '.gitkeep');
      assert.equal(files.length, 0);
    }
  });

  it('maintains 100% i18n translation parity for V2 sections across en, kn, hi, and ta', () => {
    const readLocale = (code: string) =>
      JSON.parse(fs.readFileSync(path.resolve(process.cwd(), `src/i18n/locales/${code}.json`), 'utf8')) as Record<
        string,
        Record<string, unknown>
      >;
    const en = readLocale('en');
    const locales = ['kn', 'hi', 'ta'].map((c) => ({ code: c, data: readLocale(c) }));

    const collectKeys = (obj: unknown, prefix = ''): string[] => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
      const keys: string[] = [];
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          keys.push(...collectKeys(v, next));
        } else {
          keys.push(next);
        }
      }
      return keys.sort();
    };

    const namespaces = ['explainIngredients', 'completenessChecker', 'openFoodFacts', 'compare'];
    for (const ns of namespaces) {
      const enKeys = collectKeys(en[ns] ?? {});
      assert.ok(enKeys.length > 0, `Missing namespace ${ns} in en.json`);
      for (const { code, data } of locales) {
        const locKeys = collectKeys(data[ns] ?? {});
        assert.deepEqual(locKeys, enKeys, `Namespace ${ns} keys mismatch in ${code}.json`);
      }
    }

    for (const { code, data } of locales) {
      assert.ok(
        typeof data.results?.sourceOpenFoodFacts === 'string' && data.results.sourceOpenFoodFacts.length > 0,
        `Missing results.sourceOpenFoodFacts in ${code}.json`
      );
    }
  });
});
