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
import { isValidGtinCheckDigit, normalizeBarcodeCandidate } from '../src/lib/barcode.ts';
import { evaluateLabelCompleteness } from '../src/lib/completeness.ts';
import { compareProducts } from '../src/lib/compare.ts';
import { buildExplainRequestPayload } from '../src/lib/explain.ts';
import {
  attachOpenFoodFactsCrossCheck,
  buildSupplementaryScanFromOff,
  compareOffWithLabel,
} from '../src/lib/openfoodfacts.ts';
import { validateExplainRequest } from '../server/explain.ts';
import {
  OpenFoodFactsError,
  clearOpenFoodFactsCacheAndLimits,
  lookupOpenFoodFactsProduct,
  mapOffApiResponse,
  validateBarcode,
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

    // GTIN check digit validation accepts valid EAN-13 and rejects altered check digits
    assert.equal(isValidGtinCheckDigit('3017620422003'), true);
    assert.equal(normalizeBarcodeCandidate('3017-6204-22003'), '3017620422003');
    assert.equal(isValidGtinCheckDigit('3017620422004'), false);
    assert.equal(normalizeBarcodeCandidate('3017620422004'), null);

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
      () => lookupOpenFoodFactsProduct('8901058000999', v3FailureFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
    );
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000999', v3FailureFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
    );
    assert.equal(missingCalls, 1);

    // Rate limiting kicks in after 12 unique uncached requests/min
    clearOpenFoodFactsCacheAndLimits();
    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ status: 0 }), { status: 404 });
    for (let i = 0; i < 12; i++) {
      await assert.rejects(
        () => lookupOpenFoodFactsProduct(`89010580001${String(i).padStart(2, '0')}`, notFoundFetch, undefined, null),
        (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
      );
    }
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000199', notFoundFetch, undefined, null),
      (err: unknown) => err instanceof OpenFoodFactsError && err.status === 429
    );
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
