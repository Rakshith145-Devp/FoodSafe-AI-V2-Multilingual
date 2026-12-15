import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import i18next from 'i18next';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { createScanResult } from '../src/lib/analysis.ts';
import { translateAdditiveNote, translateExpirySummary, translateFinding } from '../src/lib/i18nFormatters.ts';
import { validateExplainRequest, ExplainServiceError } from '../server/explain.ts';
import type { Profile } from '../src/types.ts';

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

describe('Multilingual i18n parity, safety formatting & explain API validation', () => {
  it('All four locales (en, kn, hi, ta) share identical key coverage', () => {
    const enKeys = collectKeys(en as unknown as Record<string, unknown>);
    const knKeys = collectKeys(kn as unknown as Record<string, unknown>);
    const hiKeys = collectKeys(hi as unknown as Record<string, unknown>);
    const taKeys = collectKeys(ta as unknown as Record<string, unknown>);

    assert.deepEqual(knKeys, enKeys, 'Kannada locale keys must match English');
    assert.deepEqual(hiKeys, enKeys, 'Hindi locale keys must match English');
    assert.deepEqual(taKeys, enKeys, 'Tamil locale keys must match English');
  });

  it('Deterministic findings, additives, and expiry translate into kn/hi/ta while preserving E-numbers, ingredients, and numbers', async () => {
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

    const profile: Profile = {
      name: 'Tester',
      allergies: ['milk', 'gluten'],
      diets: ['vegan'],
      health: ['diabetes', 'hypertension'],
    };

    const scan = createScanResult({
      rawText: [
        'TEST BISCUITS',
        'INGREDIENTS: Wheat flour, sugar, milk solids, salt, E322 lecithin, E211 sodium benzoate.',
        'CONTAINS: WHEAT, MILK.',
        'Nutrition per 100 g: of which sugars 28.5 g, Sodium 650 mg.',
        'Best before: 12 Nov 2025.',
      ].join('\n'),
      source: 'ocr',
      confidence: 95,
      profile,
    });

    assert.equal(scan.verdict, 'danger');

    for (const lng of ['en', 'kn', 'hi', 'ta'] as const) {
      await inst.changeLanguage(lng);
      const t = inst.t.bind(inst);

      const milkFinding = scan.findings.find((f) => f.i18nKey?.startsWith('finding.allergen_confirmed') && f.i18nParams?.allergen === 'milk');
      assert.ok(milkFinding, 'Expected milk confirmed finding');
      const translatedMilk = translateFinding(milkFinding, t);
      assert.ok(translatedMilk.title.length > 0);
      assert.match(translatedMilk.detail, /milk solids/i);

      const sugarFinding = scan.findings.find((f) => f.i18nKey === 'finding.sugar_high');
      assert.ok(sugarFinding, 'Expected high sugar finding');
      const translatedSugar = translateFinding(sugarFinding, t);
      assert.match(translatedSugar.title, /28\.5/);

      const e211 = scan.extracted.additives.find((a) => a.code === 'E211');
      assert.ok(e211);
      const additiveNote = translateAdditiveNote(e211, t);
      assert.match(additiveNote, /Sodium Benzoate/);

      const exp = translateExpirySummary(scan.extracted.expiry, t);
      assert.match(exp.headline, /12 Nov 2025/);
    }
  });

  it('validateExplainRequest validates summary and ask modes cleanly across languages', () => {
    const summaryReq = validateExplainRequest({
      mode: 'summary',
      language: 'kn',
      productName: 'Peanut Crunch Bar',
      verdict: 'danger',
      ingredients: ['Peanuts (28%)', 'Milk solids'],
      additives: [{ code: 'E422', name: 'E422 Glycerol', concern: false }],
      findings: [{ level: 'danger', title: 'Confirmed allergen: Peanuts', detail: 'Conflicts with peanut allergy.' }],
    });
    assert.equal(summaryReq.mode, 'summary');
    assert.equal(summaryReq.language, 'kn');
    assert.equal(summaryReq.verdict, 'danger');

    const askReq = validateExplainRequest({
      mode: 'ask',
      language: 'ta',
      question: 'Is E322 from soy?',
      productName: 'Cookies',
      verdict: 'caution',
    });
    assert.equal(askReq.mode, 'ask');
    assert.equal(askReq.language, 'ta');
    assert.equal(askReq.question, 'Is E322 from soy?');

    assert.throws(
      () => validateExplainRequest({ mode: 'ask', language: 'hi', productName: 'Cookies', verdict: 'caution', question: '' }),
      ExplainServiceError
    );
  });

  it('Generated hero and scan guide images exist on disk', () => {
    assert.ok(fs.existsSync(path.resolve('src/assets/images/dashboard_hero_pantry_1797313084609.jpg')));
    assert.ok(fs.existsSync(path.resolve('src/assets/images/scan_guide_label_1797313084828.jpg')));
  });
});
