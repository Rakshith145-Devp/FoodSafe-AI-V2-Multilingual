import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assess,
  buildExtractedFromVision,
  createScanResult,
  createVisionScanResult,
  parseExpiry,
} from '../src/lib/analysis.ts';
import { extractDateCandidates, resolveVisionExpiry } from '../src/lib/dates.ts';
import { normalizeVisionPayload } from '../server/vision.ts';
import type { Profile } from '../src/types.ts';

const EMPTY_PROFILE: Profile = {
  name: 'Pickle Tester',
  allergies: ['milk', 'soy', 'peanuts', 'gluten'],
  diets: [],
  health: ['hypertension'],
};

const FULL_PICKLE_PACKET_TEXT = [
  'GRANDMA SPECIAL MANGO PICKLE',
  'INGREDIENTS: Cut Mango Pieces (65%), Edible Vegetable Oil (Mustard Oil), Iodised Salt, Chilli Powder, Fenugreek, Turmeric, Asafoetida (Hing, Wheat Flour).',
  'Nutrition per 100 g: Energy 210 kcal, Sugars 2.5 g, Sodium 1850 mg.',
  'Batch No: 04/2025',
  'MFG: 15/11/2025',
  'PKD: Nov 2025',
  'Best before 24 months from packaging.',
  'Use By November 2027',
  'Store in a cool, dry place.',
].join('\n');

describe('FoodSafe AI expiry date extraction & interpretation regression tests', () => {
  it('Test 1 (Full packet): distinguishes MFG, PKD, Batch, relative shelf-life, and Use By November 2027 without falsely marking expired', () => {
    const res = createScanResult({
      rawText: FULL_PICKLE_PACKET_TEXT,
      source: 'ocr',
      confidence: 98,
      profile: EMPTY_PROFILE,
    });

    assert.equal(res.extracted.expiry.status, 'ok');
    assert.equal(res.extracted.expiry.labelType, 'use_by');
    assert.equal(res.extracted.expiry.precision, 'month');
    assert.equal(res.extracted.expiry.iso, '2027-11');
    assert.match(res.extracted.expiry.text ?? '', /November 2027/i);
    assert.match(res.extracted.expiry.note ?? '', /end of that month/i);
    assert.equal(res.findings.some((f) => /Product appears expired/i.test(f.title)), false);
    // Preserves non-expiry dates in candidate trace without promoting them
    const kinds = res.extracted.expiry.candidates?.map((c) => `${c.kind}:${c.iso}`) ?? [];
    assert.ok(kinds.includes('batch:2025-04'));
    assert.ok(kinds.includes('mfg:2025-11-15'));
    assert.ok(kinds.includes('packed:2025-11'));
    assert.ok(kinds.includes('use_by:2027-11'));
    // Preserves allergen and nutrition detection on the same packet
    assert.ok(res.extracted.flags.some((f) => f.allergen === 'gluten'));
    assert.equal(res.extracted.sodiumMgPer100g, 1850);
  });

  it('Test 2 (Close-up expiry only): parses "Use By November 2027" consistently with full packet', () => {
    const now = new Date(Date.UTC(2026, 11, 15)); // Dec 15, 2026
    const expiry = parseExpiry('Use By November 2027', now);

    assert.equal(expiry.status, 'ok');
    assert.equal(expiry.labelType, 'use_by');
    assert.equal(expiry.precision, 'month');
    assert.equal(expiry.iso, '2027-11');
    assert.equal(expiry.text, 'Use By November 2027');
  });

  it('Test 3 (Month-year policy & dynamic evaluation): does not invent day 01 and applies end-of-month validity', () => {
    const dec15_2026 = new Date(Date.UTC(2026, 11, 15)); // 2026-12-15
    const sameMonthBb = parseExpiry('Best Before: December 2026', dec15_2026);
    assert.equal(sameMonthBb.status, 'ok'); // valid through 2026-12-31 (16 days left > 14)
    assert.equal(sameMonthBb.iso, '2026-12');
    assert.equal(sameMonthBb.precision, 'month');

    const dec20_2026 = new Date(Date.UTC(2026, 11, 20)); // 2026-12-20
    const sameMonthSoon = parseExpiry('Best Before: December 2026', dec20_2026);
    assert.equal(sameMonthSoon.status, 'soon'); // 11 days until 2026-12-31

    const pastMonthBb = parseExpiry('Best Before: November 2026', dec15_2026);
    assert.equal(pastMonthBb.status, 'expired'); // 2026-11-30 < 2026-12-15
    assert.equal(pastMonthBb.iso, '2026-11');
  });

  it('Test 4 (Manufacturing vs expiry): MFG-only label never shows expired, and MFG later than EXP triggers conflict verification', () => {
    const now = new Date(Date.UTC(2026, 11, 15));
    const mfgOnly = parseExpiry('MFG DATE: 10/04/2025\nPKD: 04/2025\nLOT: 12/2024', now);
    assert.equal(mfgOnly.status, 'unknown');
    assert.match(mfgOnly.note ?? '', /manufacturing\/packed/i);

    const { findings } = assess(
      {
        ingredients: ['Mango', 'Salt'],
        declaredContains: [],
        mayContain: [],
        flags: [],
        additives: [],
        expiry: mfgOnly,
        warnings: [],
      },
      EMPTY_PROFILE
    );
    assert.equal(findings.some((f) => /Product appears expired/i.test(f.title)), false);
    assert.ok(findings.some((f) => /No expiry date detected/i.test(f.title)));

    // Impossible order: MFG after EXP -> uncertain conflict
    const inverted = parseExpiry('MFG: 10/08/2027\nEXP: 10/05/2026', now);
    assert.equal(inverted.status, 'uncertain');
    assert.equal(inverted.labelType, 'conflict');
    assert.match(inverted.note ?? '', /earlier than the manufacturing/i);
  });

  it('Test 5 (Best Before & relative shelf life): handles explicit Best Before and ignores relative duration text', () => {
    const now = new Date(Date.UTC(2026, 11, 15));
    const bbExplicit = parseExpiry('BEST BEFORE 14 Mar 2027', now);
    assert.equal(bbExplicit.status, 'ok');
    assert.equal(bbExplicit.labelType, 'best_before');
    assert.equal(bbExplicit.iso, '2027-03-14');

    const relativeOnly = parseExpiry('Best before 24 months from packaging\n11/2025', now);
    assert.equal(relativeOnly.status, 'uncertain');
    assert.equal(relativeOnly.labelType, 'unlabelled');
    assert.match(relativeOnly.note ?? '', /without a Use By, Best Before, or Expiry label/i);
  });

  it('Test 6 (Partial, blurred, or ambiguous dates): flags uncertain verification instead of guessing', () => {
    const now = new Date(Date.UTC(2026, 11, 15));
    const missingYear = parseExpiry('USE BY: 14 Nov', now);
    assert.equal(missingYear.status, 'uncertain');
    assert.match(missingYear.note ?? '', /partially visible or incomplete/i);

    const maskedYear = parseExpiry('EXP: 11/20??', now);
    assert.equal(maskedYear.status, 'uncertain');
    assert.match(maskedYear.note ?? '', /partially visible or incomplete/i);

    // 04/01/2027 evaluated on 2027-02-01 could be Jan 4 (expired) or Apr 1 (ok) -> must warn!
    const feb1_2027 = new Date(Date.UTC(2027, 1, 1));
    const ambiguousDayMonth = parseExpiry('EXP: 04/01/2027', feb1_2027);
    assert.equal(ambiguousDayMonth.status, 'uncertain');
    assert.match(ambiguousDayMonth.note ?? '', /DD\/MM or MM\/DD/i);
  });

  it('Test 7 (Multiple conflicting expiry dates): flags conflict warning rather than silently picking one', () => {
    const now = new Date(Date.UTC(2026, 11, 15));
    const conflict = parseExpiry('BEST BEFORE: 05/2026\nEXPIRY DATE: 11/2027', now);
    assert.equal(conflict.status, 'uncertain');
    assert.equal(conflict.labelType, 'conflict');
    assert.match(conflict.note ?? '', /Multiple conflicting expiry dates/i);

    const { findings, verdict } = assess(
      {
        ingredients: ['Mango', 'Oil', 'Salt'],
        declaredContains: [],
        mayContain: [],
        flags: [],
        additives: [],
        expiry: conflict,
        warnings: [],
      },
      { name: 'Plain', allergies: [], diets: [], health: [] }
    );
    assert.equal(verdict, 'caution');
    assert.ok(findings.some((f) => /Expiry date needs verification/i.test(f.title)));
  });

  it('Test 8 (Missing day & MM/YYYY formats): parses 11/2027, 12-2026, and NOV/27 cleanly', () => {
    const now = new Date(Date.UTC(2026, 11, 15));
    const mmSlashYyyy = parseExpiry('EXP: 11/2027', now);
    assert.equal(mmSlashYyyy.iso, '2027-11');
    assert.equal(mmSlashYyyy.precision, 'month');
    assert.equal(mmSlashYyyy.status, 'ok');

    const mmDashYyyy = parseExpiry('USE BY: 12-2026', now);
    assert.equal(mmDashYyyy.iso, '2026-12');
    assert.equal(mmDashYyyy.precision, 'month');
    assert.equal(mmDashYyyy.status, 'ok');

    const shortMonthSlash = parseExpiry('BB: NOV/27', now);
    assert.equal(shortMonthSlash.iso, '2027-11');
    assert.equal(shortMonthSlash.precision, 'month');
    assert.equal(shortMonthSlash.status, 'ok');
  });

  it('Test 9 (Multiple common date formats & side-by-side table columns): handles DD/MM/YYYY, YYYY-MM-DD, DD.MMM.YY, and dual headers', () => {
    const now = new Date(Date.UTC(2026, 11, 15));

    assert.equal(parseExpiry('EXP: 28/02/2027', now).iso, '2027-02-28');
    assert.equal(parseExpiry('USE BY: 2027-08-19', now).iso, '2027-08-19');
    assert.equal(parseExpiry('B.B. 14.AUG.27', now).iso, '2027-08-14');

    const sideBySide = [
      'MFG DATE        USE BY',
      '12/05/2025      November 2027',
    ].join('\n');
    const candidates = extractDateCandidates(sideBySide);
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].kind, 'mfg');
    assert.equal(candidates[1].kind, 'use_by');

    const parsedDual = parseExpiry(sideBySide, now);
    assert.equal(parsedDual.status, 'ok');
    assert.equal(parsedDual.iso, '2027-11');
    assert.equal(parsedDual.precision, 'month');
  });

  it('Test 10 (Expired/soon/ok status & Vision guardrail): catches Gemini misclassifying MFG or fabricating day 01', () => {
    const now = new Date(Date.UTC(2026, 11, 15));

    // Soon vs Expired vs Valid
    assert.equal(parseExpiry('EXP: 10/12/2026', now).status, 'expired');
    assert.equal(parseExpiry('EXP: 25/12/2026', now).status, 'soon');
    assert.equal(parseExpiry('EXP: 20/01/2027', now).status, 'ok');

    // Gemini Vision guardrail 1: Gemini wrongly picked MFG date in expiryIso while rawText has Use By November 2027
    const corrected = resolveVisionExpiry(
      {
        expiryText: '15/11/2025',
        expiryIso: '2025-11-15',
        rawText: FULL_PICKLE_PACKET_TEXT,
      },
      now
    );
    assert.equal(corrected.status, 'ok');
    assert.equal(corrected.iso, '2027-11');
    assert.equal(corrected.precision, 'month');
    assert.match(corrected.text ?? '', /November 2027/i);

    // Gemini Vision guardrail 2: close-up where Gemini emitted synthetic YYYY-MM-01 for "Use By November 2027"
    const closeUpCorrected = resolveVisionExpiry(
      {
        expiryText: 'Use By November 2027',
        expiryIso: '2027-11-01',
        rawText: 'Use By November 2027',
      },
      now
    );
    assert.equal(closeUpCorrected.status, 'ok');
    assert.equal(closeUpCorrected.iso, '2027-11');
    assert.equal(closeUpCorrected.precision, 'month');
    assert.equal(closeUpCorrected.text, 'Use By November 2027');

    // normalizeVisionPayload supports YYYY-MM directly as well
    const normalized = normalizeVisionPayload({
      rawText: 'Use By November 2027',
      ingredients: ['Mango'],
      declaredContains: [],
      mayContain: [],
      additives: [],
      expiryText: 'Use By November 2027',
      expiryIso: '2027-11',
      confidence: 96,
      unreadableFields: [],
      notes: [],
    });
    assert.equal(normalized.expiryIso, '2027-11');

    const extractedVision = buildExtractedFromVision(normalized);
    assert.equal(extractedVision.expiry.iso, '2027-11');
    assert.equal(extractedVision.expiry.precision, 'month');
    assert.equal(extractedVision.expiry.status, 'ok');

    const scanRes = createVisionScanResult({
      vision: normalized,
      profile: { name: 'Plain', allergies: [], diets: [], health: [] },
    });
    assert.equal(scanRes.extracted.expiry.status, 'ok');
    // Must still include non-guarantee disclaimer and never claim absolute safety
    assert.ok(scanRes.findings.some((f) => f.title === 'This check is not a guarantee'));
  });
});
