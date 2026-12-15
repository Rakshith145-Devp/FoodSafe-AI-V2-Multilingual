import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assess,
  buildExtractedFromVision,
  createScanResult,
  createVisionScanResult,
  extractLabel,
  summarizeAllergens,
} from '../src/lib/analysis.ts';
import type { ExtractedLabel, Profile, VisionExtraction } from '../src/types.ts';

const BRITANNIA_GOOD_DAY_TEXT = [
  'BRITANNIA GOOD DAY BUTTER COOKIES',
  'INGREDIENTS: Refined Wheat Flour (Maida), Sugar, Edible Vegetable Oil (Palm Oil), Butter (6%), Invert Sugar Syrup, Milk Solids (1.5%), Raising Agents [500(ii), 503(ii)], Iodised Salt, Artificial Flavouring Substances.',
  'CONTAINS ADDED FLAVOUR (ARTIFICIAL FLAVOURING SUBSTANCES - VANILLA).',
  'ALLERGEN ADVICE: Contains Wheat and Milk.',
  'MAY CONTAIN: SOY.',
  'Nutrition per 100 g: Energy 492 kcal, Carbohydrate 68 g, of which Sugars 23.5 g, Fat 21 g, Sodium 408 mg.',
  'BEST BEFORE: 14-05-2026',
].join('\n');

const BRITANNIA_VISION_EXTRACTION: VisionExtraction = {
  productName: 'Britannia Good Day Butter Cookies',
  rawText: BRITANNIA_GOOD_DAY_TEXT,
  ingredients: [
    'Refined Wheat Flour (Maida)',
    'Sugar',
    'Edible Vegetable Oil (Palm Oil)',
    'Butter',
    'Invert Sugar Syrup',
    'Milk Solids',
    'Raising Agents 500(ii), 503(ii)',
    'Iodised Salt',
    'Artificial Flavouring Substances',
  ],
  declaredContains: ['Wheat', 'Milk'],
  mayContain: ['Soy'],
  additives: [
    { code: 'E500', name: 'E500 Raising Agent' },
    { code: 'E503', name: 'E503 Raising Agent' },
  ],
  expiryText: '14-05-2026',
  expiryIso: '2026-05-14',
  sugarPer100g: 23.5,
  sodiumMgPer100g: 408,
  saltGPer100g: null,
  confidence: 100,
  unreadableFields: [],
  notes: [],
};

describe('FoodSafe AI allergen detection & consolidation regression tests', () => {
  it('Britannia Good Day (OCR/text): preserves raw flags while consolidating confirmed milk & gluten findings and keeping soy traces precautionary', () => {
    const profile: Profile = {
      name: 'Tester',
      allergies: ['milk', 'soy', 'gluten', 'peanuts'],
      diets: [],
      health: ['diabetes', 'hypertension'],
    };
    const res = createScanResult({
      rawText: BRITANNIA_GOOD_DAY_TEXT,
      source: 'ocr',
      confidence: 100,
      profile,
    });

    // All raw flags and evidence preserved untouched
    const rawMilkFlags = res.extracted.flags.filter((fl) => fl.allergen === 'milk');
    assert.ok(rawMilkFlags.some((fl) => fl.source === 'declared'));
    assert.ok(rawMilkFlags.some((fl) => fl.source === 'ingredient' && /butter/i.test(fl.ingredient)));
    assert.ok(rawMilkFlags.some((fl) => fl.source === 'ingredient' && /milk solids/i.test(fl.ingredient)));
    assert.ok(rawMilkFlags.length >= 3);

    // Soy is only precautionary traces, never declared or ingredient
    assert.equal(res.extracted.declaredContains.includes('soy'), false);
    assert.ok(res.extracted.mayContain.includes('soy'));
    assert.equal(res.extracted.flags.some((fl) => fl.allergen === 'soy' && fl.source !== 'traces'), false);

    // Summary rows consolidate duplicate allergen entries while retaining all sources
    const summaries = summarizeAllergens(res.extracted);
    const milkSummary = summaries.find((s) => s.allergen === 'milk');
    const glutenSummary = summaries.find((s) => s.allergen === 'gluten');
    const soySummary = summaries.find((s) => s.allergen === 'soy');

    assert.equal(summaries.filter((s) => s.allergen === 'milk').length, 1);
    assert.equal(milkSummary?.classification, 'confirmed');
    assert.ok(milkSummary && milkSummary.declared.length > 0);
    assert.ok(milkSummary?.ingredients.some((i) => /butter/i.test(i)));
    assert.ok(milkSummary?.ingredients.some((i) => /milk solids/i.test(i)));

    assert.equal(glutenSummary?.classification, 'confirmed');
    assert.equal(soySummary?.classification, 'precautionary');
    assert.ok(soySummary && soySummary.precautionary.length > 0);

    // assess() emits ONE consolidated danger finding for milk and ONE for gluten, plus ONE caution for precautionary soy
    const milkDangerFindings = res.findings.filter((f) => f.level === 'danger' && /milk/i.test(f.title));
    assert.equal(milkDangerFindings.length, 1);
    assert.match(milkDangerFindings[0].detail, /Label declaration:/);
    assert.match(milkDangerFindings[0].detail, /Butter/);
    assert.match(milkDangerFindings[0].detail, /Milk Solids/);

    const soyDangerFindings = res.findings.filter((f) => f.level === 'danger' && /soy/i.test(f.title));
    assert.equal(soyDangerFindings.length, 0);
    assert.ok(
      res.findings.some((f) => f.level === 'caution' && /Precautionary statement: May contain soy/i.test(f.title))
    );

    // Expiry and nutrition preserved unchanged
    assert.equal(res.extracted.expiry.iso, '2026-05-14');
    assert.equal(res.extracted.sugarPer100g, 23.5);
    assert.equal(res.extracted.sodiumMgPer100g, 408);
    assert.equal(res.verdict, 'danger');
    assert.ok(res.findings.some((f) => f.title === 'This check is not a guarantee'));
  });

  it('Britannia Good Day (Gemini Vision): treats precautionary soy as caution only and avoids false soy from palm oil or artificial flavouring', () => {
    const soyOnlyProfile: Profile = {
      name: 'Soy Sensitive',
      allergies: ['soy'],
      diets: [],
      health: [],
    };
    const res = createVisionScanResult({
      vision: BRITANNIA_VISION_EXTRACTION,
      profile: soyOnlyProfile,
    });

    assert.equal(res.extracted.flags.some((fl) => fl.allergen === 'soy' && fl.source !== 'traces'), false);
    assert.equal(res.findings.some((f) => f.level === 'danger' && /soy/i.test(f.title)), false);
    assert.ok(
      res.findings.some((f) => f.level === 'caution' && /Precautionary statement: May contain soy/i.test(f.title))
    );
    assert.equal(res.extracted.expiry.iso, '2026-05-14');
    assert.equal(res.extracted.expiry.status, 'expired');
    assert.equal(res.extracted.sugarPer100g, 23.5);
    assert.equal(res.extracted.sodiumMgPer100g, 408);

    const nonExpiredRes = createVisionScanResult({
      vision: { ...BRITANNIA_VISION_EXTRACTION, expiryText: '14-05-2027', expiryIso: '2027-05-14' },
      profile: soyOnlyProfile,
    });
    assert.equal(nonExpiredRes.findings.some((f) => f.level === 'danger'), false);
    assert.equal(nonExpiredRes.verdict, 'caution');
  });

  it('Distinguishes confirmed, precautionary, and uncertain allergen classifications clearly', () => {
    const label = extractLabel(
      [
        'SPICED CRACKER',
        'INGREDIENTS: Wheat Flour, Whey Powder, Butter, Sunflower Oil, Vegetable Fat, Lecithin, Salt.',
        'CONTAINS: WHEAT.',
        'MADE IN A FACILITY THAT PROCESSES PEANUTS.',
      ].join('\n'),
      95
    );

    const summaries = summarizeAllergens(label);
    assert.equal(summaries.find((s) => s.allergen === 'gluten')?.classification, 'confirmed');
    assert.equal(summaries.find((s) => s.allergen === 'milk')?.classification, 'confirmed');
    assert.deepEqual(summaries.find((s) => s.allergen === 'milk')?.ingredients, ['Whey Powder', 'Butter']);
    assert.equal(summaries.find((s) => s.allergen === 'peanuts')?.classification, 'precautionary');
    assert.equal(summaries.find((s) => s.allergen === 'soy')?.classification, 'uncertain');
    assert.deepEqual(summaries.find((s) => s.allergen === 'soy')?.uncertain, ['Vegetable Fat', 'Lecithin']);

    const profile: Profile = {
      name: 'Allergic User',
      allergies: ['milk', 'soy', 'gluten', 'peanuts'],
      diets: [],
      health: [],
    };
    const { findings, verdict } = assess(label, profile, 95);

    assert.equal(verdict, 'danger');
    assert.equal(findings.filter((f) => f.level === 'danger' && /Milk/i.test(f.title)).length, 1);
    assert.ok(findings.some((f) => f.level === 'danger' && /Confirmed ingredient: Milk \(dairy\) \(Whey Powder, Butter\)/i.test(f.title)));
    assert.ok(findings.some((f) => f.level === 'danger' && /Confirmed allergen: Gluten/i.test(f.title)));
    assert.ok(findings.some((f) => f.level === 'caution' && /^Precautionary statement:.*peanuts/i.test(f.title)));
    assert.ok(findings.some((f) => f.level === 'caution' && /^Uncertain ingredient:.*"Vegetable Fat"/i.test(f.title)));
    assert.ok(findings.some((f) => f.level === 'caution' && /^Uncertain ingredient:.*"Lecithin"/i.test(f.title)));
  });

  it('Recognizes expanded synonyms while avoiding false matches like cocoa butter, coated, maltodextrin, palm oil', () => {
    const safeVeganLabel = extractLabel(
      [
        'DARK CHOCOLATE PALM BITES',
        'INGREDIENTS: Sugar, Cocoa Mass, Cocoa Butter, Palm Oil, Maltodextrin, Chocolate Coated Rice Crisps, Sunflower Lecithin, Artificial Flavouring.',
        'BEST BEFORE: 12 DEC 2027',
      ].join('\n'),
      98
    );

    assert.equal(safeVeganLabel.flags.length, 0);
    assert.equal(summarizeAllergens(safeVeganLabel).length, 0);

    const soyAndIndianWheatVision = buildExtractedFromVision({
      productName: 'Savory Snack',
      rawText: 'INGREDIENTS: Maida, Whey Protein, Soy Flour, Soybean Oil, Soy Protein Isolate.',
      ingredients: ['Maida', 'Whey Protein', 'Soy Flour', 'Soybean Oil', 'Soy Protein Isolate'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      expiryText: '12 DEC 2027',
      expiryIso: '2027-12-12',
      sugarPer100g: null,
      sodiumMgPer100g: null,
      saltGPer100g: null,
      confidence: 95,
      unreadableFields: [],
      notes: [],
    });

    assert.ok(soyAndIndianWheatVision.flags.some((f) => f.allergen === 'gluten' && f.ingredient === 'Maida' && f.source === 'ingredient'));
    assert.ok(soyAndIndianWheatVision.flags.some((f) => f.allergen === 'milk' && f.ingredient === 'Whey Protein' && f.source === 'ingredient'));
    assert.ok(soyAndIndianWheatVision.flags.some((f) => f.allergen === 'soy' && f.ingredient === 'Soy Flour' && f.source === 'ingredient'));
    assert.ok(soyAndIndianWheatVision.flags.some((f) => f.allergen === 'soy' && f.ingredient === 'Soybean Oil' && f.source === 'ingredient'));
    assert.ok(soyAndIndianWheatVision.flags.some((f) => f.allergen === 'soy' && f.ingredient === 'Soy Protein Isolate' && f.source === 'ingredient'));
  });

  it('Distinguishes dietary preferences (vegan, gluten-free, lactose-free) from allergies', () => {
    const label = extractLabel(
      [
        'BUTTER BISCUITS',
        'INGREDIENTS: Wheat Flour, Sugar, Butter, Milk Solids.',
        'BEST BEFORE: 12 DEC 2027',
      ].join('\n'),
      95
    );
    const dietOnlyProfile: Profile = {
      name: 'Diet Only',
      allergies: [],
      diets: ['vegan', 'gluten-free', 'lactose-free'],
      health: [],
    };
    const { findings, verdict } = assess(label, dietOnlyProfile, 95);

    assert.equal(verdict, 'caution');
    assert.equal(findings.some((f) => f.level === 'danger'), false);
    assert.ok(findings.some((f) => f.title.startsWith('Dietary preference (Vegan):')));
    assert.ok(findings.some((f) => f.title.startsWith('Dietary preference (Gluten-free):')));
    assert.ok(findings.some((f) => f.title.startsWith('Dietary preference (Lactose-free):')));
  });

  it('Maintains backward compatibility with legacy scan history extracted shapes', () => {
    const legacyExtracted: ExtractedLabel = {
      ingredients: ['Wheat Flour', 'Butter', 'Milk Solids'],
      declaredContains: ['milk'],
      mayContain: ['soy'],
      flags: [
        { allergen: 'milk', ingredient: 'Milk (dairy)', source: 'declared' },
        { allergen: 'milk', ingredient: 'Butter', source: 'ingredient' },
        { allergen: 'milk', ingredient: 'Milk Solids', source: 'ingredient' },
        { allergen: 'gluten', ingredient: 'Wheat Flour', source: 'ingredient' },
        { allergen: 'soy', ingredient: 'may-contain notice', source: 'traces' },
      ],
      additives: [],
      expiry: { status: 'ok', iso: '2027-01-01', text: '2027-01-01' },
      warnings: [],
    };

    const summaries = summarizeAllergens(legacyExtracted);
    assert.equal(summaries.length, 3);
    assert.equal(summaries[0].allergen, 'milk');
    assert.equal(summaries[0].classification, 'confirmed');
    assert.deepEqual(summaries[0].declared, ['Milk (dairy)']);
    assert.deepEqual(summaries[0].ingredients, ['Butter', 'Milk Solids']);
    assert.equal(summaries[2].allergen, 'soy');
    assert.equal(summaries[2].classification, 'precautionary');
  });
});
