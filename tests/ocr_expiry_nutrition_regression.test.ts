import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assess,
  buildExtractedFromVision,
  extractLabel,
  extractLabelFromPhotos,
} from '@/lib/analysis';
import {
  extractDateCandidates,
  parseExpiry,
  parseMrp,
  parseShelfLife,
  resolveVisionExpiry,
} from '@/lib/dates';
import type { Profile, VisionExtraction } from '@/types';
import { normalizeVisionPayload } from '../server/vision';

function emptyProfile(): Profile {
  return {
    name: 'Test User',
    allergies: [],
    diets: [],
    health: [],
  };
}

function baseVision(overrides: Partial<VisionExtraction> = {}): VisionExtraction {
  return {
    productName: 'Classic Whole Wheat Crackers',
    rawText: 'Classic Whole Wheat Crackers\nIngredients: Whole wheat flour, vegetable oil.',
    ingredients: ['Whole wheat flour', 'Vegetable oil'],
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

describe('Real-world OCR, expiry-date, pack-detail & nutrition regressions', () => {
  it('1. trailing EXP label belonging to the next date never turns MFG into expiry', () => {
    const raw = '15/11/2025   EXP: 14/11/2027';
    const candidates = extractDateCandidates(raw);
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].iso, '2025-11-15');
    assert.equal(candidates[0].kind, 'unlabelled');
    assert.equal(candidates[1].iso, '2027-11-14');
    assert.equal(candidates[1].kind, 'expiry');

    const exp = parseExpiry(raw, new Date('2026-12-20T00:00:00Z'));
    assert.equal(exp.iso, '2027-11-14');
    assert.equal(exp.status, 'ok');
    assert.equal(exp.labelType, 'expiry');
  });

  it('2. parses spaceless Indian dot-matrix stamps (MFD/EXP/PKD/BB/MRP)', () => {
    const raw = 'MFD05/26EXP04/27\nPKD11/25\nBB11/27\nMRP45';
    const candidates = extractDateCandidates(raw);
    const mfd = candidates.find((c) => c.iso === '2026-05');
    const exp = candidates.find((c) => c.iso === '2027-04');
    const pkd = candidates.find((c) => c.iso === '2025-11');
    const bb = candidates.find((c) => c.iso === '2027-11');
    assert.equal(mfd?.kind, 'mfg');
    assert.equal(exp?.kind, 'expiry');
    assert.equal(pkd?.kind, 'packed');
    assert.equal(bb?.kind, 'best_before');

    const mrp = parseMrp('MRP45');
    assert.equal(mrp?.amount, 45);
    assert.equal(mrp?.text, '₹45');

    const mrpRs = parseMrp('MRPRs45.50');
    assert.equal(mrpRs?.amount, 45.5);

    // Ensure non-stamp words like "EXPORT" or "EXPECT" never match EXP (and uncontextualized MM/YYYY is ignored)
    const nonStamp = extractDateCandidates('EXPORT 12/2026');
    assert.equal(nonStamp.length, 0);
  });

  it('3. Vision expiry earlier than manufacturing date yields uncertain conflict (never expired)', () => {
    const res = resolveVisionExpiry(
      {
        expiryText: 'EXP: 01/05/2026',
        expiryIso: '2026-05-01',
        rawText: 'Ingredients: Oats, Milk.',
        manufacturingDate: { iso: '2026-06-15', text: 'MFG 15/06/2026' },
      },
      new Date('2026-12-20T00:00:00Z')
    );
    assert.equal(res.status, 'uncertain');
    assert.equal(res.labelType, 'conflict');
  });

  it('4. Vision ambiguous DD/MM vs MM/DD with different status returns uncertain', () => {
    const res = resolveVisionExpiry(
      {
        expiryText: 'EXP: 04/01/2027',
        expiryIso: '2027-01-04',
        rawText: '',
      },
      new Date('2027-02-01T00:00:00Z')
    );
    assert.equal(res.status, 'uncertain');
  });

  it('5. Pass 6 space-separated numeric ambiguous date returns uncertain when status differs', () => {
    const exp = parseExpiry('EXP: 04 01 2027', new Date('2027-02-01T00:00:00Z'));
    assert.equal(exp.status, 'uncertain');
    assert.equal(exp.iso, '2027-01-04');
  });

  it('6. Vision vs rawText explicit expiry disagreement returns uncertain conflict', () => {
    const res = resolveVisionExpiry(
      {
        expiryText: 'EXP: 10/01/2026',
        expiryIso: '2026-01-10',
        rawText: 'EXP: 10/12/2027',
      },
      new Date('2026-12-20T00:00:00Z')
    );
    assert.equal(res.status, 'uncertain');
    assert.equal(res.labelType, 'conflict');
  });

  it('7. multi-photo merge never lets expired silence uncertain and treats same-month precision compatibly', () => {
    const compat = extractLabelFromPhotos([
      { rawText: 'Best Before 11/2027', confidence: 88 },
      { rawText: 'Best Before 30/11/2027', confidence: 92 },
    ]);
    assert.equal(compat.expiry.status, 'ok');
    assert.equal(compat.expiry.precision, 'day');
    assert.equal(compat.expiry.iso, '2027-11-30');

    const ambiguousVsExpired = extractLabelFromPhotos([
      { rawText: 'EXP: 04/01/2026', confidence: 90 }, // ambiguous DD/MM vs MM/DD relative to Dec 2026 -> both expired, test with closer date using conflict:
      { rawText: 'EXP: 04/01/2026\nMFG: 15/06/2026', confidence: 80 },
    ]);
    assert.equal(ambiguousVsExpired.expiry.status, 'uncertain');
  });

  it('8. separates FSSAI Total Sugars vs Added Sugars and rejects added > total', () => {
    const label = extractLabel(
      'Ingredients: Refined wheat flour, sugar.\nNutritional Information (per 100 g):\nEnergy 450 kcal\nTotal Sugars 18.5 g\nAdded Sugars 12.0 g\nSodium 480 mg'
    );
    assert.equal(label.totalSugarPer100g, 18.5);
    assert.equal(label.sugarPer100g, 18.5);
    assert.equal(label.addedSugarPer100g, 12);

    const addedOnly = extractLabel(
      'Nutritional Information (per 100 g):\nAdded Sugars 10 g\nSodium 200 mg'
    );
    assert.equal(addedOnly.totalSugarPer100g, undefined);
    assert.equal(addedOnly.sugarPer100g, undefined);
    assert.equal(addedOnly.addedSugarPer100g, 10);

    const impossible = extractLabel(
      'Nutritional Information (per 100 g):\nTotal Sugars 5 g\nAdded Sugars 12 g'
    );
    assert.equal(impossible.sugarPer100g, undefined);
    assert.equal(impossible.totalSugarPer100g, undefined);
    assert.ok(impossible.warnings.some((w) => /exceeded total sugars/i.test(w)));
  });

  it('9. parses comma-grouped sodium and parenthesized unit headers', () => {
    const comma = extractLabel('Nutrition Facts (per 100 g):\nSodium 1,250 mg\nTotal Sugars 2 g');
    assert.equal(comma.sodiumMgPer100g, 1250);
    assert.equal(comma.sodiumSource, 'printed');

    const parenHeader = extractLabel('Nutrition Facts (per 100 g):\nSodium (mg) 480\nTotal Sugars (g) 6.5');
    assert.equal(parenHeader.sodiumMgPer100g, 480);
    assert.equal(parenHeader.sodiumSource, 'printed');
    assert.equal(parenHeader.totalSugarPer100g, 6.5);
  });

  it('10. ignores ingredient-list Salt and flags salt-derived sodium explicitly', () => {
    const ingOnly = extractLabel('Ingredients: Oats, Salt 2.1 g, Spices.\nEnergy: 380 kcal');
    assert.equal(ingOnly.saltGPer100g, undefined);
    assert.equal(ingOnly.sodiumMgPer100g, undefined);

    const nutritionSalt = extractLabel('Nutrition Facts (per 100 g):\nSalt 1.5 g');
    assert.equal(nutritionSalt.saltGPer100g, 1.5);
    assert.equal(nutritionSalt.sodiumSource, 'derived_from_salt');
    assert.equal(nutritionSalt.sodiumMgPer100g, Math.round(1.5 * 393.4 * 10) / 10);
  });

  it('11. detects per-serving nutrition basis and normalizes Vision payload cleanly', () => {
    const perServe = extractLabel('Nutrition Facts per serving (30 g):\nTotal Sugars 6 g\nSodium 140 mg');
    assert.equal(perServe.nutritionBasis, 'per_serving');
    assert.ok(perServe.nutritionBasisNote);

    const normalized = normalizeVisionPayload({
      productName: 'Biscuit',
      rawText: 'Nutrition Facts per serving',
      ingredients: ['Wheat'],
      totalSugarPer100g: 14.5,
      addedSugarPer100g: 9.0,
      nutritionBasis: 'per_serving',
      nutritionBasisNote: 'Per 30 g serve',
    });
    assert.equal(normalized.totalSugarPer100g, 14.5);
    assert.equal(normalized.addedSugarPer100g, 9.0);
    assert.equal(normalized.sugarPer100g, 14.5);
    assert.equal(normalized.nutritionBasis, 'per_serving');
  });

  it('12. unreadable pack details never downgrade safe verdict and extracted fields are cleared', () => {
    const extracted = buildExtractedFromVision(
      baseVision({
        mrpText: '₹40',
        mrpAmount: 40,
        manufacturingDateText: 'MFG 01/2026',
        manufacturingDateIso: '2026-01',
        shelfLifeText: 'Best before 12 months once opened',
        expiryText: 'BB 01/2028',
        expiryIso: '2028-01',
        unreadableFields: ['mrp', 'manufacturingDate', 'shelfLife'],
      })
    );
    assert.equal(extracted.unreadableFields?.includes('mrp'), false);
    assert.equal(extracted.unreadableFields?.includes('manufacturingDate'), false);
    assert.equal(extracted.unreadableFields?.includes('shelfLife'), false);

    // Even when truly absent and listed in unreadableFields, non-safety pack details must not turn Safe -> Caution
    const absentPack = buildExtractedFromVision(
      baseVision({
        expiryText: 'BB 01/2028',
        expiryIso: '2028-01',
        unreadableFields: ['mrp', 'manufacturingDate', 'shelfLife'],
      })
    );
    const { verdict, findings } = assess(absentPack, emptyProfile());
    assert.equal(verdict, 'safe');
    assert.equal(findings.some((f) => f.i18nKey === 'finding.unreadable_fields'), false);

    // Broadened shelf life parses "once opened" and compact "6M from mfg"
    assert.equal(parseShelfLife('Best before 6 months once opened'), 'Best before 6 months once opened');
    assert.equal(parseShelfLife('Best before 6M from mfg'), 'Best before 6M from mfg');
  });

  it('13. maintains 100% translation key parity across en, hi, kn, and ta locales', () => {
    const localesDir = path.resolve(process.cwd(), 'src/i18n/locales');
    const en = collectKeys(JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8')));
    for (const lang of ['hi', 'kn', 'ta']) {
      const target = collectKeys(JSON.parse(fs.readFileSync(path.join(localesDir, `${lang}.json`), 'utf8')));
      assert.deepEqual(target, en, `Locale ${lang}.json keys drifted from en.json`);
    }
  });
});
