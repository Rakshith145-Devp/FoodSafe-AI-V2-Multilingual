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
import { evaluateLabelCompleteness } from '../src/lib/completeness.ts';
import { compareProducts } from '../src/lib/compare.ts';
import { buildSupplementaryScanFromOff } from '../src/lib/openfoodfacts.ts';
import {
  OpenFoodFactsError,
  clearOpenFoodFactsCacheAndLimits,
  lookupOpenFoodFactsProduct,
  mapOffApiResponse,
  validateBarcode,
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

  it('Open Food Facts server module validates barcodes, maps ODbL attribution, caches responses, and enforces rate limits', async () => {
    clearOpenFoodFactsCacheAndLimits();

    assert.equal(validateBarcode('3017620422003'), '3017620422003');
    assert.equal(validateBarcode(' 3017-6204-22003 '), '3017620422003');
    assert.throws(() => validateBarcode('abc123'), OpenFoodFactsError);
    assert.throws(() => validateBarcode('1234'), OpenFoodFactsError);

    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      fetchCalls += 1;
      const headers = new Headers(init?.headers);
      assert.match(headers.get('User-Agent') ?? '', /^FoodSafeAI\/2\.0/);
      assert.match(String(input), /\/api\/v2\/product\/3017620422003\.json/);

      return new Response(
        JSON.stringify({
          status: 1,
          product: {
            code: '3017620422003',
            product_name_en: 'Hazelnut Spread',
            brands: 'Ferrero',
            quantity: '400 g',
            ingredients_text_en: 'Sugar, palm oil, hazelnuts, skimmed milk powder, soy lecithin.',
            allergens_tags: ['en:milk', 'en:soybeans', 'en:nuts'],
            traces_tags: ['en:gluten'],
            additives_tags: ['en:e322'],
            nutriments: {
              sugars_100g: 56.3,
              salt_100g: 0.107,
              'energy-kcal_100g': 539,
            },
            image_front_url: 'https://images.openfoodfacts.org/images/products/front.jpg',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await lookupOpenFoodFactsProduct('3017620422003', mockFetch);
    assert.equal(first.cached, false);
    assert.equal(first.productName, 'Hazelnut Spread');
    assert.equal(first.nutriments.sugarsPer100g, 56.3);
    assert.equal(first.attribution.license, 'Open Database License (ODbL)');
    assert.equal(first.attribution.imageLicense, 'Creative Commons Attribution ShareAlike (CC-BY-SA)');

    // Second request uses cache without hitting upstream again
    const second = await lookupOpenFoodFactsProduct('3017620422003', mockFetch);
    assert.equal(second.cached, true);
    assert.equal(fetchCalls, 1);

    // Supplementary scan conversion keeps expiry unknown (never invents package expiry)
    const scan = buildSupplementaryScanFromOff(first, FULL_PROFILE);
    assert.equal(scan.source, 'openfoodfacts');
    assert.equal(scan.extracted.expiry.status, 'unknown');
    assert.ok(scan.extracted.flags.some((f) => f.allergen === 'milk'));

    // Mapper unit test for direct sodium_100g
    const mapped = mapOffApiResponse('8901058000000', {
      status: 1,
      product: {
        product_name: 'Noodles',
        nutriments: { sodium_100g: 0.85, sugars_100g: 2.5 },
      },
    });
    assert.equal(mapped.nutriments.sodiumMgPer100g, 850);
    assert.equal(mapped.nutriments.sugarsPer100g, 2.5);

    // Rate limiting kicks in after 12 unique uncached requests/min
    clearOpenFoodFactsCacheAndLimits();
    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ status: 0 }), { status: 404 });
    for (let i = 0; i < 12; i++) {
      await assert.rejects(
        () => lookupOpenFoodFactsProduct(`89010580001${String(i).padStart(2, '0')}`, notFoundFetch),
        (err: unknown) => err instanceof OpenFoodFactsError && err.status === 404
      );
    }
    await assert.rejects(
      () => lookupOpenFoodFactsProduct('8901058000199', notFoundFetch),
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

    const namespaces = ['explainIngredients', 'completenessChecker', 'openFoodFacts', 'compare'];
    for (const ns of namespaces) {
      const enKeys = Object.keys(en[ns] ?? {}).sort();
      assert.ok(enKeys.length > 0, `Missing namespace ${ns} in en.json`);
      for (const { code, data } of locales) {
        const locKeys = Object.keys(data[ns] ?? {}).sort();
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
