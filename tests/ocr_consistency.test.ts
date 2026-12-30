import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import i18next from 'i18next';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { createScanResult, extractLabelFromPhotos } from '../src/lib/analysis.ts';
import { translateExpirySummary, translateVerdictExplanation } from '../src/lib/i18nFormatters.ts';
import { computeOcrConfidence } from '../src/lib/ocr.ts';
import type { Profile } from '../src/types.ts';

describe('Offline OCR confidence, 2-photo merge, expiry consistency & evidence-based explanations', () => {
  it('Scores clear readable words accurately while ignoring border punctuation specks and keeping sparse noise low', () => {
    const crispWordsWithBorderSpecks = [
      { text: 'INGREDIENTS:', confidence: 88 },
      { text: 'Wheat', confidence: 91 },
      { text: 'Flour,', confidence: 86 },
      { text: 'Milk', confidence: 90 },
      { text: 'Solids,', confidence: 85 },
      { text: 'Sugar,', confidence: 89 },
      { text: 'Butter.', confidence: 84 },
      { text: '|', confidence: 5 },
      { text: '.', confidence: 8 },
      { text: '-', confidence: 11 },
      { text: '_', confidence: 4 },
      { text: '..', confidence: 6 },
    ];
    const score = computeOcrConfidence(
      crispWordsWithBorderSpecks,
      58,
      'INGREDIENTS: Wheat Flour, Milk Solids, Sugar, Butter.'
    );
    assert.ok(score >= 82, `Expected crisp word confidence >= 82, got ${score}`);

    const sparseNoisyScan = computeOcrConfidence(
      [
        { text: 'ab', confidence: 72 },
        { text: 'xy', confidence: 40 },
        { text: '1', confidence: 20 },
      ],
      35,
      'ab xy 1'
    );
    assert.ok(sparseNoisyScan <= 48, `Expected sparse noisy scan confidence <= 48, got ${sparseNoisyScan}`);
  });

  it('Processes 2 photos independently without cross-photo ingredient bleeding and detects conflicting dates safely', () => {
    const merged = extractLabelFromPhotos(
      [
        {
          photoIndex: 1,
          confidence: 84,
          rawText: 'CHOCO MILK BISCUITS\nINGREDIENTS: Refined Wheat Flour, Milk Solids, Cocoa Mass',
        },
        {
          photoIndex: 2,
          confidence: 78,
          rawText: 'Nutrition per 100 g: of which Sugars 14.2 g, Sodium 310 mg\nBEST BEFORE: 18-09-2028',
        },
      ],
      ['Photo 3 was skipped because it looked too blurry or unevenly lit.']
    );

    assert.deepEqual(merged.ingredients, ['Refined Wheat Flour', 'Milk Solids', 'Cocoa Mass']);
    assert.ok(merged.flags.some((f) => f.allergen === 'milk' && f.source === 'ingredient'));
    assert.ok(merged.flags.some((f) => f.allergen === 'gluten' && f.source === 'ingredient'));
    assert.equal(merged.sugarPer100g, 14.2);
    assert.equal(merged.sodiumMgPer100g, 310);
    assert.equal(merged.expiry.iso, '2028-09-18');
    assert.equal(merged.expiry.status, 'ok');
    assert.equal(merged.extractionNotes?.length, 1);

    const conflictingDates = extractLabelFromPhotos([
      { photoIndex: 1, confidence: 80, rawText: 'INGREDIENTS: Oats\nBEST BEFORE: 10-05-2027' },
      { photoIndex: 2, confidence: 75, rawText: 'EXPIRY: 15-08-2028' },
    ]);
    assert.equal(conflictingDates.expiry.status, 'uncertain');
    assert.equal(conflictingDates.expiry.labelType, 'conflict');
  });

  it('Explains Milk conflict + unknown expiry + 45% low clarity without ever claiming expired', async () => {
    const inst = i18next.createInstance();
    await inst.init({
      resources: {
        en: { translation: en },
        kn: { translation: kn },
        hi: { translation: hi },
        ta: { translation: ta },
      },
      lng: 'en',
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
    });

    const milkAllergyProfile: Profile = {
      name: 'Tester',
      allergies: ['milk'],
      diets: [],
      health: ['diabetes', 'hypertension'],
    };

    const result = createScanResult({
      rawText: [
        '--- Photo 1 ---',
        'CRUNCHY WAFER',
        'CONTAINS: MILK.',
        '--- Photo 2 ---',
        'Net Wt 100g Store in a cool dry place',
      ].join('\n'),
      photoSegments: [
        { photoIndex: 1, confidence: 48, rawText: 'CRUNCHY WAFER\nCONTAINS: MILK.' },
        { photoIndex: 2, confidence: 42, rawText: 'Net Wt 100g Store in a cool dry place' },
      ],
      source: 'ocr',
      confidence: 45,
      photoCount: 2,
      fallbackUsed: true,
      fallbackReason: 'Offline mode',
      profile: milkAllergyProfile,
    });

    assert.equal(result.verdict, 'danger');
    assert.equal(result.extracted.expiry.status, 'unknown');
    assert.equal(result.extracted.sugarPer100g, undefined);
    assert.equal(result.extracted.sodiumMgPer100g, undefined);
    assert.ok(result.extracted.declaredContains.includes('milk'));

    const tEn = inst.getFixedT('en');
    const expirySummary = translateExpirySummary(result.extracted.expiry, tEn);
    assert.equal(expirySummary.headline, 'Expiry date could not be detected.');

    const whyEn = translateVerdictExplanation(result, tEn);
    assert.match(whyEn, /Milk \(dairy\)/i);
    assert.match(whyEn, /Expiry date could not be detected\./);
    assert.match(whyEn, /45%/);
    assert.doesNotMatch(whyEn, /past its expiry date|expired/i);

    for (const lng of ['kn', 'hi', 'ta'] as const) {
      const tLng = inst.getFixedT(lng);
      const whyLng = translateVerdictExplanation(result, tLng);
      assert.ok(whyLng.length > 20, `Expected localized explanation for ${lng}`);
      assert.doesNotMatch(whyLng, /\{\{.*\}\}/, `No raw interpolation placeholders in ${lng}`);
      assert.match(whyLng, /45%/);
    }
  });

  it('Never interprets missing/low-confidence label text as safe when no allergens match', async () => {
    const inst = i18next.createInstance();
    await inst.init({
      resources: { en: { translation: en } },
      lng: 'en',
      interpolation: { escapeValue: false },
    });
    const t = inst.getFixedT('en');

    const emptyProfile: Profile = {
      name: 'Tester',
      allergies: ['peanuts'],
      diets: [],
      health: [],
    };
    const lowConfScan = createScanResult({
      rawText: 'blurry edge text only without ingredient section',
      photoSegments: [{ photoIndex: 1, confidence: 38, rawText: 'blurry edge text only without ingredient section' }],
      source: 'ocr',
      confidence: 38,
      profile: emptyProfile,
    });

    assert.equal(lowConfScan.verdict, 'caution');
    assert.equal(lowConfScan.extracted.analysisCompleteness, 'insufficient');
    const why = translateVerdictExplanation(lowConfScan, t);
    assert.match(why, /38%/);
    assert.match(why, /ingredient list could not be read/i);
    assert.match(why, /Expiry date could not be detected\./);
    assert.doesNotMatch(why, /Nothing in your saved profile conflicted/i);
  });
});
