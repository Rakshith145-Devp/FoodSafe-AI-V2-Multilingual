import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildExtractedFromVision,
  evaluateNutritionalBenefits,
  extractLabel,
  extractLabelFromPhotos,
} from '../src/lib/analysis.ts';
import {
  extractManufacturingDateFromText,
  parseExpiry,
  resolveVisionManufacturingDate,
} from '../src/lib/dates.ts';
import { evaluateLabelCompleteness } from '../src/lib/completeness.ts';
import {
  EXTRACTION_PROMPT,
  VISION_GENERATE_CONTENT_SCHEMA,
  VISION_INTERACTION_SCHEMA,
  buildGenerateContentConfig,
} from '../server/vision.ts';
import type { Profile, ScanResult, VisionExtraction } from '../src/types.ts';

function baseVision(overrides: Partial<VisionExtraction> = {}): VisionExtraction {
  return {
    productName: 'Mixed Vegetable Pickle',
    rawText: '',
    ingredients: ['Mixed Vegetables', 'Edible Oil', 'Salt', 'Spices'],
    declaredContains: [],
    mayContain: [],
    additives: [],
    expiryText: null,
    expiryIso: null,
    sugarPer100g: null,
    sodiumMgPer100g: null,
    saltGPer100g: null,
    confidence: 90,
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

describe('Real-label forensic regression fixes', () => {
  it('1. ignores "Manufactured by" company/plot text and selects genuine MFG date', () => {
    const text = [
      'Manufactured by: ABC Foods Pvt. Ltd., Plot 12/2022, Industrial Estate',
      'Marketed by: XYZ Consumer Goods, Reg. No. 08/2023',
      'MFG: 08/2026',
      'EXP: 07/2027',
    ].join('\n');

    const mfg = extractManufacturingDateFromText(text);
    assert.ok(mfg);
    assert.equal(mfg.iso, '2026-08');
    assert.equal(mfg.kind, 'mfg');

    const exp = parseExpiry(text);
    assert.equal(exp.iso, '2027-07');
  });

  it('2. prevents batch numbers directly below MFG DATE heading from becoming mfg', () => {
    const text = [
      'MFG DATE',
      'B.No. 04/2022',
      'L.No. 05/2023',
      'Lot: 09/2022',
    ].join('\n');

    const mfg = extractManufacturingDateFromText(text);
    assert.equal(mfg, undefined);

    const exp = parseExpiry(text);
    assert.equal(exp.status, 'unknown');
  });

  it('3. excludes Packed by, Survey No., GST, FSSAI, Reg. No., Ref., FY, copyright, Est., and Since', () => {
    const text = [
      'Packed by: XYZ Foods, Survey No. 11/2023',
      'Distributed by: Delta Distributors, Plot 03/2022',
      'FSSAI Lic. No. 10012022000123',
      'GSTIN: 27ABCDE1234F1Z5',
      'Reg. No. 04/2022',
      'Ref. 06/2023',
      'FY 04/2022',
      'Copyright © 02/2022 ABC Foods',
      'Est. 05/2022',
      'Since 01/2023',
    ].join('\n');

    assert.equal(extractManufacturingDateFromText(text), undefined);
    assert.equal(parseExpiry(text).status, 'unknown');
  });

  it('4. blocks ordinary 3-letter packaging words from fuzzy month matching', () => {
    const words = [
      'JAR 22',
      'MAX 23',
      'SET 2022',
      'NOT 2023',
      'FOR 2022',
      'DAY 22',
      'MAN 23',
      'SEC 22',
      'ACT 23',
      'OUT 22',
      'OAT 23',
      'NOW 22',
      'NEW 23',
    ];
    for (const snippet of words) {
      const text = `MFG: ${snippet}\nEXP: ${snippet}`;
      const mfg = extractManufacturingDateFromText(text);
      const exp = parseExpiry(text);
      assert.equal(mfg, undefined, `Expected no MFG date for "${snippet}"`);
      assert.equal(exp.status, 'unknown', `Expected no expiry date for "${snippet}"`);
    }
  });

  it('5. retains genuine dates and controlled OCR-noisy month corrections', () => {
    const exp1 = parseExpiry('EXP: MAR 26');
    assert.equal(exp1.iso, '2026-03');

    const exp2 = parseExpiry('Best before MAY 2026');
    assert.equal(exp2.iso, '2026-05');

    const expNoisy = parseExpiry('EXP: N0V 2026');
    assert.equal(expNoisy.iso, '2026-11');
  });

  it('6. parses compact Indian stamps and excludes batch codes', () => {
    const stamp = 'B.No. PKL22/23\nMFD05/26 EXP04/27';
    const mfg = extractManufacturingDateFromText(stamp);
    assert.ok(mfg);
    assert.equal(mfg.iso, '2026-05');
    assert.equal(parseExpiry(stamp).iso, '2027-04');

    const pkd = extractManufacturingDateFromText('PKD 11/25');
    assert.ok(pkd);
    assert.equal(pkd.iso, '2025-11');
    assert.equal(pkd.kind, 'packed');
  });

  it('7. rejects Vision manufacturing dates matching batch text and marks conflicts uncertain', () => {
    const batchMatch = resolveVisionManufacturingDate({
      mfgText: 'B.No. 04/2022',
      mfgIso: '2022-04',
      mfgKind: 'mfg',
      rawText: 'B.No. 04/2022\nIngredients: Mango, Salt',
    });
    assert.equal(batchMatch, undefined);

    const conflict = resolveVisionManufacturingDate({
      mfgText: '04/2022',
      mfgIso: '2022-04',
      mfgKind: 'mfg',
      rawText: 'MFG: 08/2026\nEXP: 07/2027',
    });
    assert.ok(conflict);
    assert.equal(conflict.status, 'uncertain');
    assert.equal(conflict.iso, undefined);
    assert.ok(conflict.note);

    const extracted = buildExtractedFromVision(
      baseVision({
        rawText: 'MFG: 08/2026\nEXP: 07/2027',
        manufacturingDateText: '04/2022',
        manufacturingDateIso: '2022-04',
        manufacturingDateKind: 'mfg',
        expiryText: 'EXP: 07/2027',
        expiryIso: '2027-07',
      })
    );
    assert.equal(extracted.manufacturingDate?.status, 'uncertain');
    assert.equal(extracted.manufacturingDate?.iso, undefined);
    assert.equal(extracted.shelfLife, undefined);

    const mockScan: ScanResult = {
      id: 't1',
      createdAt: new Date().toISOString(),
      productName: 'Test',
      source: 'gemini',
      ocrConfidence: 90,
      rawText: '',
      extracted,
      findings: [],
      verdict: 'safe',
    };
    assert.equal(evaluateLabelCompleteness(mockScan).packDetails.manufacturingDate, 'unreadable');
  });

  it('8. parses 3-column nutrition tables accurately regardless of column order', () => {
    const orderA = [
      'Nutritional Information',
      'Nutrient | Per Serve (30 g) | Per 100 g | %RDA',
      'Energy (kcal) | 120 | 400 | 6%',
      'Protein (g) | 2.1 | 7.0 | 4%',
      'Total Sugars (g) | 3.6 | 12.0 | -',
      'Added Sugars (g) | 1.5 | 5.0 | 3%',
      'Total Fat (g) | 4.5 | 15.0 | 7%',
      'Sodium (mg) | 180 | 600 | 9%',
    ].join('\n');

    const a = extractLabel(orderA);
    assert.equal(a.nutritionBasis, 'per_100g');
    assert.equal(a.proteinPer100g, 7);
    assert.equal(a.caloriesKcalPer100g, 400);
    assert.equal(a.totalSugarPer100g, 12);
    assert.equal(a.addedSugarPer100g, 5);
    assert.equal(a.sodiumMgPer100g, 600);
    assert.equal(a.nutritionPerServing?.protein, 2.1);
    assert.equal(a.nutritionPerServing?.sodiumMg, 180);
    assert.equal(a.nutritionPercentRda?.protein, 4);
    assert.equal(a.nutritionPercentRda?.sodiumMg, 9);

    const orderB = [
      'Nutrition Facts',
      'Nutrient | %RDA | Per 100 g',
      'Protein (g) | 5% | 9.5',
      'Sodium (mg) | 11% | 440',
      'Total Sugars (g) | 4% | 8.2',
    ].join('\n');

    const b = extractLabel(orderB);
    assert.equal(b.nutritionBasis, 'per_100g');
    assert.equal(b.proteinPer100g, 9.5);
    assert.equal(b.sodiumMgPer100g, 440);
    assert.equal(b.totalSugarPer100g, 8.2);
    assert.equal(b.nutritionPercentRda?.protein, 5);

    const orderC = [
      'Nutritional Information',
      'Nutrient | Per 100 g | Per Serve | %RDA',
      'Protein (g) | 12.0 | 3.6 | 6%',
      'Total Sugars (g) | 14.0 | 4.2 | -',
      'Added Sugars (g) | 8.0 | 2.4 | 5%',
      'Sodium (mg) | 320 | 96 | 4%',
    ].join('\n');

    const c = extractLabel(orderC);
    assert.equal(c.nutritionBasis, 'per_100g');
    assert.equal(c.proteinPer100g, 12);
    assert.equal(c.addedSugarPer100g, 8);
    assert.equal(c.nutritionPerServing?.protein, 3.6);
    assert.equal(c.nutritionPercentRda?.addedSugar, 5);
  });

  it('9. never interprets %RDA values as grams, milligrams, or kcal', () => {
    const label = extractLabel(
      [
        'Nutritional Information (per 100 g):',
        'Protein (g) 5%',
        'Sodium (mg) 12%',
        'Total Sugars (g) 8%',
        'Calcium (mg) 15%',
        'Energy (kcal) 10%',
      ].join('\n')
    );
    assert.equal(label.proteinPer100g, undefined);
    assert.equal(label.sodiumMgPer100g, undefined);
    assert.equal(label.totalSugarPer100g, undefined);
    assert.equal(label.calciumMgPer100g, undefined);
    assert.equal(label.caloriesKcalPer100g, undefined);
  });

  it('10. returns empty/unclear values for column-major Tesseract OCR instead of misaligning', () => {
    const colMajor = [
      'Nutritional Information',
      'Per 100 g',
      'Per Serve',
      '%RDA',
      'Energy',
      'Protein',
      'Carbohydrate',
      'Total Sugars',
      'Sodium',
      '420',
      '7.5',
      '62',
      '14',
      '580',
      '5%',
    ].join('\n');

    const label = extractLabel(colMajor);
    assert.equal(label.nutritionBasis, undefined);
    assert.equal(label.proteinPer100g, undefined);
    assert.equal(label.sodiumMgPer100g, undefined);
    assert.equal(label.totalSugarPer100g, undefined);
    assert.ok(label.nutritionBasisNote);
    assert.match(label.nutritionBasisNote, /misaligned|column-major/i);
  });

  it('11. never mixes bases across Vision/regex fallback or photos, and keeps serving-only values separate', () => {
    // Serving-only table: values preserved in nutritionPerServing, never written into *Per100g
    const servingOnlyText = [
      'Nutrition Facts per serving (30 g)',
      'Protein: 8 g',
      'Total Sugars: 6 g',
      'Sodium: 150 mg',
    ].join('\n');
    const srvLabel = extractLabel(servingOnlyText);
    assert.equal(srvLabel.nutritionBasis, 'per_serving');
    assert.equal(srvLabel.proteinPer100g, undefined);
    assert.equal(srvLabel.totalSugarPer100g, undefined);
    assert.equal(srvLabel.sodiumMgPer100g, undefined);
    assert.equal(srvLabel.nutritionPerServing?.protein, 8);
    assert.equal(srvLabel.nutritionPerServing?.totalSugar, 6);
    assert.equal(srvLabel.nutritionPerServing?.sodiumMg, 150);

    // Vision says per_serving: flat scalars move to nutritionPerServing, *Per100g stay undefined
    const visionSrv = buildExtractedFromVision(
      baseVision({
        rawText: servingOnlyText,
        nutritionBasis: 'per_serving',
        sugarPer100g: 6,
        totalSugarPer100g: 6,
        proteinPer100g: 8,
        sodiumMgPer100g: 150,
      })
    );
    assert.equal(visionSrv.nutritionBasis, 'per_serving');
    assert.equal(visionSrv.proteinPer100g, undefined);
    assert.equal(visionSrv.sodiumMgPer100g, undefined);
    assert.equal(visionSrv.nutritionPerServing?.protein, 8);

    // Vision basis conflicts with regex per_serving table -> fallback must NOT fill *Per100g
    const conflictVision = buildExtractedFromVision(
      baseVision({
        rawText: servingOnlyText,
        nutritionBasis: 'per_100g',
        proteinPer100g: null,
        sodiumMgPer100g: null,
        sugarPer100g: null,
      })
    );
    assert.equal(conflictVision.proteinPer100g, undefined);
    assert.equal(conflictVision.sodiumMgPer100g, undefined);

    // Multi-photo merge never pulls per_serving photo values into per_100g fields
    const merged = extractLabelFromPhotos([
      {
        rawText: 'Nutrition Facts per serving (30 g)\nProtein: 9 g\nSodium: 200 mg',
        confidence: 92,
      },
      {
        rawText: 'Nutrition Facts per 100 g\nTotal Sugars: 15 g',
        confidence: 90,
      },
    ]);
    assert.equal(merged.nutritionBasis, 'per_100g');
    assert.equal(merged.totalSugarPer100g, 15);
    assert.equal(merged.proteinPer100g, undefined);
    assert.equal(merged.nutritionPerServing?.protein, 9);
  });

  it('12. gates evaluateNutritionalBenefits strictly on verified per_100g basis', () => {
    const per100 = extractLabel(
      'Nutrition Facts (per 100 g):\nProtein 12 g\nDietary Fibre 6 g\nSodium 200 mg'
    );
    const scored = evaluateNutritionalBenefits(per100, 90);
    assert.equal(scored.basis, 'per_100g');
    assert.equal(scored.items.length, 2);
    assert.equal(scored.items[0].basis, 'per_100g');

    const perServe = evaluateNutritionalBenefits(
      {
        ...per100,
        nutritionBasis: 'per_serving',
      },
      90
    );
    assert.equal(perServe.basis, 'per_serving');
    assert.equal(perServe.items.length, 0);
    assert.equal(perServe.missingOrUnreliableNoteKey, 'results.nutritionalBenefits.perServingNotScored');

    const unclear = evaluateNutritionalBenefits(
      {
        ...per100,
        nutritionBasis: 'unknown',
      },
      90
    );
    assert.equal(unclear.basis, 'unknown');
    assert.equal(unclear.items.length, 0);
    assert.equal(unclear.missingOrUnreliableNoteKey, 'results.nutritionalBenefits.basisUnclearLimitation');
  });

  it('13. maintains Vision primary and generateContent fallback schema + prompt parity', () => {
    const interactionProps = VISION_INTERACTION_SCHEMA.properties as Record<string, { description?: string }>;
    const fallbackProps = VISION_GENERATE_CONTENT_SCHEMA.properties as Record<string, { description?: string }>;

    assert.deepEqual(Object.keys(fallbackProps).sort(), Object.keys(interactionProps).sort());
    for (const key of Object.keys(interactionProps)) {
      assert.ok(
        typeof fallbackProps[key]?.description === 'string' && fallbackProps[key].description.length > 0,
        `Missing description on fallback schema field "${key}"`
      );
      assert.equal(fallbackProps[key].description, interactionProps[key].description);
    }

    const cfg = buildGenerateContentConfig();
    assert.equal(cfg.systemInstruction, EXTRACTION_PROMPT);
    assert.equal(cfg.responseSchema, VISION_GENERATE_CONTENT_SCHEMA);
    assert.equal(cfg.responseMimeType, 'application/json');
  });

  it('14. preserves 4-locale key parity across en, hi, kn, and ta', () => {
    const localeDir = path.resolve(process.cwd(), 'src/i18n/locales');
    const en = JSON.parse(fs.readFileSync(path.join(localeDir, 'en.json'), 'utf8')) as Record<string, unknown>;
    const enKeys = collectKeys(en);
    for (const lang of ['hi', 'kn', 'ta']) {
      const data = JSON.parse(fs.readFileSync(path.join(localeDir, `${lang}.json`), 'utf8')) as Record<string, unknown>;
      assert.deepEqual(collectKeys(data), enKeys, `Locale key mismatch in ${lang}.json`);
    }
  });

  it('15. deduplicates additives and E/INS numbers across Vision, OCR, and multi-photo merges', () => {
    const extracted = buildExtractedFromVision(
      baseVision({
        rawText: 'Ingredients: Mango, Salt, Preservative (INS 211), Acidity Regulator (E330), INS 999',
        ingredients: ['Mango', 'Salt', 'Sodium benzoate (INS 211)', 'Citric acid (E330)'],
        additives: [
          { code: 'INS 211', name: 'Sodium Benzoate' },
          { code: 'E211', name: 'Preservative (Sodium benzoate)' },
          { code: 'INS 330', name: 'Citric acid' },
          { code: 'E999', name: 'Unknown additive' },
        ],
      })
    );
    const e211s = extracted.additives.filter((a) => a.code === 'E211' || a.ins === '211');
    const e330s = extracted.additives.filter((a) => a.code === 'E330' || a.ins === '330');
    const e999s = extracted.additives.filter((a) => a.code === 'E999' || a.ins === '999');
    assert.equal(e211s.length, 1);
    assert.equal(e330s.length, 1);
    assert.equal(e999s.length, 1);
    assert.equal(e999s[0].name, 'E999');

    const merged = extractLabelFromPhotos([
      { rawText: 'Ingredients: Preservative (E211)', confidence: 90 },
      { rawText: 'Ingredients: Preservative (INS 211)', confidence: 90 },
    ]);
    assert.equal(merged.additives.filter((a) => a.ins === '211').length, 1);
  });

  it('16. distinguishes letter-suffixed E/INS variants without cross-matching (150a vs 150d, 160a vs 160b)', () => {
    const caramelD = extractLabel('Ingredients: Water, Colour (INS 150d)');
    assert.deepEqual(caramelD.additives.map((a) => a.code), ['E150d']);

    const caramelDSpaced = extractLabel('Ingredients: Water, Colour (INS 150 d)');
    assert.deepEqual(caramelDSpaced.additives.map((a) => a.code), ['E150d']);

    const caramelPlain = extractLabel('Ingredients: Sugar, Colour (INS 150)');
    assert.deepEqual(caramelPlain.additives.map((a) => a.code), ['E150a']);

    const annatto = extractLabel('Ingredients: Corn, Natural Colour (INS 160b)');
    assert.deepEqual(annatto.additives.map((a) => a.code), ['E160b']);

    const betaCarotene = extractLabel('Ingredients: Juice, Colour (INS 160a)');
    assert.deepEqual(betaCarotene.additives.map((a) => a.code), ['E160a']);

    const generic160 = extractLabel('Ingredients: Oil, Colour (INS 160)');
    assert.equal(generic160.additives.some((a) => a.code === 'E160a' || a.code === 'E160b'), false);
  });
});

// Keep Profile type referenced only if needed by future cases
export type { Profile };
