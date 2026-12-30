import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assess,
  buildExtractedFromVision,
  createScanResult,
  createVisionScanResult,
  extractLabelFromPhotos,
} from '@/lib/analysis';
import {
  calculateShelfLifeFromDates,
  extractManufacturingDateFromText,
  parseExpiry,
  parseMrp,
  parseShelfLife,
} from '@/lib/dates';
import {
  BUILDER_CATEGORIES,
  countActiveProfileRules,
  upsertCustomProfileEntry,
} from '@/lib/profileBuilder';
import { toSyncSummaryPayload } from '@/lib/sync';
import type { ExtractedLabel, Profile, VisionExtraction } from '@/types';
import { normalizeVisionPayload } from '../server/vision';

function emptyProfile(): Profile {
  return {
    name: 'Test User',
    allergies: [],
    diets: [],
    health: [],
  };
}

function minimalLabel(overrides: Partial<ExtractedLabel> = {}): ExtractedLabel {
  return {
    ingredients: ['Mixed Vegetables', 'Salt', 'Mustard Oil', 'Spices'],
    declaredContains: [],
    mayContain: [],
    flags: [],
    additives: [],
    expiry: { status: 'ok', iso: '2028-06-15', labelType: 'best_before', text: 'BB 15/06/2028' },
    warnings: [],
    ...overrides,
  };
}

function minimalVision(overrides: Partial<VisionExtraction> = {}): VisionExtraction {
  return {
    productName: 'Mixed Vegetable Pickle',
    rawText: 'Mixed Vegetable Pickle\nIngredients: Carrot, Mango, Lime, Salt, Spices, Edible Oil.',
    ingredients: ['Carrot', 'Mango', 'Lime', 'Salt', 'Spices', 'Edible Oil'],
    declaredContains: [],
    mayContain: [],
    additives: [],
    expiryText: null,
    expiryIso: null,
    sugarPer100g: null,
    sodiumMgPer100g: null,
    saltGPer100g: null,
    confidence: 92,
    unreadableFields: [],
    notes: [],
    ...overrides,
  };
}

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('Product Identity Matching & Pack Details Regression Suite', () => {
  it('1. Matches "Pickles" food_avoid and diet restrictions against "Mixed Vegetable Pickle" product name', () => {
    for (const category of ['food_avoid', 'diet'] as const) {
      const profile = upsertCustomProfileEntry(emptyProfile(), {
        name: 'Pickles',
        category,
      });
      const res = assess(minimalLabel(), profile, 90, {
        productName: 'Mixed Vegetable Pickle',
      });
      const hit = res.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
      assert.ok(hit, `Expected custom_product_match for category=${category}`);
      assert.equal(hit.level, 'caution');
      assert.equal(hit.evidenceSource, 'product_name');
      assert.equal(hit.classification, 'dietary_conflict');
      assert.equal(res.verdict, 'caution');
    }
  });

  it('2. Flags product name even when ingredient list does not contain the word "pickle"', () => {
    const profile = upsertCustomProfileEntry(emptyProfile(), {
      name: 'Pickles',
      category: 'food_avoid',
    });
    const scan = createVisionScanResult({
      vision: minimalVision(),
      profile,
    });
    assert.ok(!scan.extracted.ingredients.some((i) => /pickle/i.test(i)));
    const matchFinding = scan.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
    assert.ok(matchFinding);
    assert.equal(matchFinding.level, 'caution');
    assert.equal(matchFinding.evidenceSource, 'product_name');
    assert.ok(matchFinding.detail.toLowerCase().includes('not flagged as allergens'));
  });

  it('3. Keeps ingredient-level allergy matches as danger / allergy_match', () => {
    const profile = upsertCustomProfileEntry(emptyProfile(), {
      name: 'Sesame allergy',
      category: 'allergy',
    });
    const res = assess(
      minimalLabel({
        ingredients: ['Wheat Flour', 'Sesame Seeds', 'Salt'],
        declaredContains: [],
      }),
      profile,
      90,
      { productName: 'Crispy Crackers' }
    );
    const match = res.findings.find((fl) => fl.i18nKey === 'finding.custom_avoid_match');
    assert.ok(match);
    assert.equal(match.level, 'danger');
    assert.equal(match.classification, 'allergy_match');
    assert.equal(match.evidenceSource, 'ingredient_list');
    assert.equal(res.verdict, 'danger');
  });

  it('4. Matches product category (Open Food Facts & regional synonyms like "achaar")', () => {
    const profile = upsertCustomProfileEntry(emptyProfile(), {
      name: 'Pickles',
      category: 'food_avoid',
    });
    const offRes = assess(
      minimalLabel({ ingredients: ['Mango', 'Oil', 'Salt', 'Chilli'] }),
      profile,
      90,
      {
        productName: 'Grandma Special Jar',
        offCategories: ['en:condiments', 'en:vegetable-pickles'],
      }
    );
    const offHit = offRes.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
    assert.ok(offHit);
    assert.equal(offHit.level, 'caution');
    assert.equal(offHit.evidenceSource, 'product_category');

    const acharRes = assess(
      minimalLabel({ ingredients: ['Raw Mango', 'Mustard Oil', 'Salt'] }),
      profile,
      90,
      { productName: 'Spicy Mango Achaar' }
    );
    const acharHit = acharRes.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
    assert.ok(acharHit);
    assert.equal(acharHit.level, 'caution');
    assert.equal(acharHit.evidenceSource, 'product_name');
  });

  it('5. Supports conservative singular/plural matching and manual productNameOverride', () => {
    const profile = upsertCustomProfileEntry(emptyProfile(), {
      name: 'Tomatoes',
      category: 'food_avoid',
    });
    const scan = createScanResult({
      rawText: 'Classic Pasta Sauce\nIngredients: Water, Salt, Basil, Garlic.',
      source: 'ocr',
      confidence: 88,
      profile,
      productNameOverride: 'Rich Tomato Pasta Sauce',
    });
    assert.equal(scan.productName, 'Rich Tomato Pasta Sauce');
    const hit = scan.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
    assert.ok(hit);
    assert.equal(hit.level, 'caution');
    assert.equal(hit.evidenceSource, 'product_name');
  });

  it('6. Never fabricates ingredients or marks unrelated pickle ingredients as allergens', () => {
    const profile = upsertCustomProfileEntry(
      { ...emptyProfile(), allergies: ['milk', 'peanuts'] },
      { name: 'Pickles', category: 'food_avoid' }
    );
    const label = minimalLabel({
      ingredients: ['Carrot', 'Turnip', 'Cauliflower', 'Salt', 'Spices'],
      flags: [],
    });
    const res = assess(label, profile, 95, { productName: 'Mixed Vegetable Pickle' });
    assert.equal(label.ingredients.length, 5);
    assert.ok(!res.findings.some((fl) => fl.classification === 'allergy_match'));
    assert.ok(!res.findings.some((fl) => fl.level === 'danger'));
    const hit = res.findings.find((fl) => fl.i18nKey === 'finding.custom_product_match');
    assert.ok(hit);
    assert.equal(hit.classification, 'dietary_conflict');
  });

  it('7. Handles missing MRP cleanly, parses Indian comma-grouped MRP ₹1,250, and never affects verdict', () => {
    assert.equal(parseMrp('Ingredients: Oats, Sugar, Salt.'), undefined);

    const parsed = parseMrp('MRP (Incl. of all taxes):\n₹1,250.00/-');
    assert.ok(parsed);
    assert.equal(parsed.amount, 1250);
    assert.equal(parsed.text, '₹1250');

    const wrapped = parseMrp('MRP\nIncl. of all taxes\nRs. 499/-');
    assert.ok(wrapped);
    assert.equal(wrapped.amount, 499);

    const norm = normalizeVisionPayload({
      rawText: 'Oats',
      ingredients: ['Oats'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      confidence: 90,
      unreadableFields: ['mrp'],
      notes: [],
      mrpText: '₹1,250.00',
      mrpAmount: 1250,
    });
    assert.equal(norm.mrpAmount, 1250);

    const profile = emptyProfile();
    const withMrp = assess(minimalLabel({ mrp: { text: '₹1250', amount: 1250, currency: 'INR' } }), profile, 90);
    const withoutMrp = assess(minimalLabel({ mrp: undefined }), profile, 90);
    assert.equal(withMrp.verdict, withoutMrp.verdict);
  });

  it('8. Handles missing MFG cleanly and retains MFG even when multi-photo expiry conflicts', () => {
    assert.equal(extractManufacturingDateFromText('Ingredients: Flour, Water, Yeast.'), undefined);

    const domMfg = extractManufacturingDateFromText('D.O.M.: 10/03/2026');
    assert.ok(domMfg);
    assert.equal(domMfg.iso, '2026-03-10');
    assert.equal(domMfg.kind, 'mfg');

    const pckd = extractManufacturingDateFromText('PCKD: 05/2026');
    assert.ok(pckd);
    assert.equal(pckd.iso, '2026-05');
    assert.equal(pckd.kind, 'packed');

    const multi = extractLabelFromPhotos([
      { rawText: 'MFG: 01/2026\nEXP: 06/2027\nIngredients: Wheat, Salt', confidence: 85, photoIndex: 0 },
      { rawText: 'EXP: 09/2027', confidence: 80, photoIndex: 1 },
    ]);
    assert.equal(multi.expiry.labelType, 'conflict');
    assert.ok(multi.manufacturingDate, 'MFG must be preserved despite expiry conflict');
    assert.equal(multi.manufacturingDate?.iso, '2026-01');
  });

  it('9. Extracts explicit printed shelf-life phrases across formats with shelfLifeSource="printed"', () => {
    const samples = [
      'Best before: 12 months from manufacture',
      'Shelf life: 1 yr',
      'Validity: 9 months',
      'Consume within 3 days of opening',
      'Best before twelve (12) months from pkd',
      'B/B: 6 mos',
    ];
    for (const s of samples) {
      assert.ok(parseShelfLife(s), `Expected parseShelfLife to match: "${s}"`);
    }

    const extracted = buildExtractedFromVision(
      minimalVision({
        rawText: 'Mango Pickle\nShelf life: 1 yr\nIngredients: Mango, Oil, Salt',
      })
    );
    assert.equal(extracted.shelfLifeSource, 'printed');
    assert.match(extracted.shelfLife ?? '', /1\s*yr/i);
  });

  it('10. Calculates approximate shelf life from reliable MFG & EXP when no printed phrase exists', () => {
    const extracted = buildExtractedFromVision(
      minimalVision({
        rawText: 'Mixed Vegetable Pickle\nIngredients: Carrot, Salt, Oil',
        manufacturingDateText: 'MFG: 01/2026',
        manufacturingDateIso: '2026-01',
        manufacturingDateKind: 'mfg',
        expiryText: 'EXP: 01/2028',
        expiryIso: '2028-01',
        shelfLifeText: null,
      })
    );
    assert.equal(extracted.shelfLifeSource, 'calculated');
    assert.equal(extracted.shelfLifeBasis, 'mfg_exp');
    assert.equal(extracted.shelfLife, '~24 months');
    assert.equal(extracted.expiry.iso, '2028-01');

    // Never calculate on conflicting expiry
    const conflictCalc = calculateShelfLifeFromDates(
      { text: 'MFG: 01/2026', iso: '2026-01', precision: 'month', kind: 'mfg' },
      { status: 'uncertain', labelType: 'conflict', text: '06/2027 / 09/2027' }
    );
    assert.equal(conflictCalc, undefined);
  });

  it('11. Never invents an expiry date from manufacturing date + shelf life', () => {
    const parsed = parseExpiry('MFG: 01/2026\nBest before 12 months from mfg');
    assert.equal(parsed.status, 'unknown');
    assert.equal(parsed.iso, undefined);
  });

  it('12. Preserves profile rules, sync serialization, and 100% 4-locale key parity', () => {
    assert.ok(BUILDER_CATEGORIES.includes('food_avoid'));
    let profile = emptyProfile();
    profile.allergies = ['peanuts'];
    profile.health = ['hypertension'];
    profile = upsertCustomProfileEntry(profile, {
      name: 'Pickles',
      category: 'food_avoid',
    });
    const counts = countActiveProfileRules(profile);
    assert.equal(counts.allergiesCount, 1);
    assert.equal(counts.healthCount, 1);
    assert.equal(counts.foodAvoidCount, 1);
    assert.equal(counts.total, 3);

    const scan = createVisionScanResult({
      vision: minimalVision({
        manufacturingDateText: 'MFG: 01/2026',
        manufacturingDateIso: '2026-01',
        manufacturingDateKind: 'mfg',
        expiryText: 'EXP: 01/2028',
        expiryIso: '2028-01',
        productCategory: 'Pickle',
      }),
      profile,
    });
    const syncPayload = toSyncSummaryPayload(scan, 'user-1');
    assert.equal(syncPayload.extracted.shelfLifeSource, 'calculated');
    assert.equal(syncPayload.extracted.shelfLifeBasis, 'mfg_exp');
    assert.equal(syncPayload.extracted.productCategory, 'Pickle');

    const localesDir = path.join(process.cwd(), 'src/i18n/locales');
    const enKeys = collectKeys(JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8')));
    for (const lang of ['hi', 'kn', 'ta']) {
      const langKeys = collectKeys(JSON.parse(fs.readFileSync(path.join(localesDir, `${lang}.json`), 'utf8')));
      assert.deepEqual(langKeys, enKeys, `Locale ${lang}.json keys must match en.json`);
    }
  });
});
