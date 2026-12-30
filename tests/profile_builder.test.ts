import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import i18next from 'i18next';
import { createApp } from '../server.ts';
import {
  fetchProfileFromSupabase,
  ProfileServiceError,
  upsertProfileToSupabase,
  validateProfilePayload,
} from '../server/profile.ts';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { assess, createScanResult, evaluateNutritionalBenefits } from '../src/lib/analysis.ts';
import { buildExplainRequestPayload } from '../src/lib/explain.ts';
import {
  translateEvidenceSource,
  translateFinding,
  translateFindingClassification,
} from '../src/lib/i18nFormatters.ts';
import {
  BUILDER_CATEGORIES,
  countActiveProfileRules,
  deleteCustomProfileEntry,
  mergeProfiles,
  normalizeProfile,
  PREDEFINED_ALLERGY_IDS,
  PREDEFINED_DIET_IDS,
  PREDEFINED_HEALTH_IDS,
  toggleExtendedAllergy,
  toggleExtendedDiet,
  toggleExtendedHealthCondition,
  toggleNutritionGoal,
  updateNutritionGoalTarget,
  upsertCustomProfileEntry,
} from '../src/lib/profileBuilder.ts';
import type {
  FindingClassification,
  FindingEvidenceSource,
  Profile,
  ProfileCategory,
} from '../src/types.ts';

function baseProfile(overrides: Partial<Profile> = {}): Profile {
  return normalizeProfile({
    name: 'Ananya',
    allergies: [],
    diets: [],
    health: [],
    language: 'en',
    syncConsent: false,
    ...overrides,
  });
}

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('Personalised Health & Dietary Profile Builder', () => {
  const envSnapshot = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    VITE_SUPABASE_PUBLISHABLE_KEY: process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  };

  afterEach(() => {
    for (const [k, v] of Object.entries(envSnapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('Enforces exact 4 allergies / 3 diets / 3 health focus predefined options, name-only custom entries, duplicate rejection, and tombstones', () => {
    assert.deepEqual(PREDEFINED_ALLERGY_IDS, ['milk', 'soy', 'peanuts', 'gluten']);
    assert.deepEqual(PREDEFINED_DIET_IDS, ['vegan', 'lactose-free', 'gluten-free']);
    assert.deepEqual(PREDEFINED_HEALTH_IDS, ['diabetes', 'hypertension', 'heart_disease']);
    assert.deepEqual(BUILDER_CATEGORIES, ['allergy', 'diet', 'health_condition', 'food_avoid']);

    let profile = baseProfile();

    // Toggle predefined options and legacy extended IDs (legacy IDs migrate cleanly to customEntries)
    profile = toggleExtendedAllergy(profile, 'tree_nuts');
    profile = toggleExtendedAllergy(profile, 'peanuts');
    profile = toggleExtendedDiet(profile, 'jain');
    profile = toggleExtendedHealthCondition(profile, 'heart_disease');

    assert.deepEqual(profile.allergies, ['peanuts']);
    assert.deepEqual(profile.health, ['heart_disease']);
    assert.ok(profile.customPreferences?.customEntries?.some((e) => e.id === 'legacy_allergy_tree_nuts'));
    assert.ok(profile.customPreferences?.customEntries?.some((e) => e.id === 'legacy_diet_jain'));

    // Name-only custom entries are accepted
    profile = upsertCustomProfileEntry(profile, {
      name: 'Sesame allergy',
      category: 'allergy',
    });
    // Duplicate name in same category (case-insensitive) is rejected
    assert.throws(
      () =>
        upsertCustomProfileEntry(profile, {
          name: '  sesame allergy ',
          category: 'allergy',
        }),
      (err: unknown) => err instanceof Error && err.message === 'DUPLICATE_CUSTOM_ENTRY'
    );

    // Add 18 more custom entries across all 3 active categories (no artificial limit)
    const categories: ProfileCategory[] = ['allergy', 'diet', 'health_condition'];
    for (let i = 0; i < 18; i++) {
      profile = upsertCustomProfileEntry(profile, {
        id: `custom_${i}`,
        name: `Custom Rule ${i}`,
        category: categories[i % categories.length],
        ingredientsToAvoid: [`item_${i}`],
        ingredientsPreferred: [`good_${i}`],
        nutrientsToMonitor:
          i % 2 === 0
            ? [{ id: `nr_${i}`, nutrient: 'sugar', operator: 'max', threshold: 8, unit: 'g' }]
            : [],
        notes: `Personal note ${i}`,
      });
    }

    // 2 migrated legacy entries + Sesame allergy + 18 custom entries = 21 custom entries
    assert.equal(profile.customPreferences?.customEntries?.length, 21);
    const counts = countActiveProfileRules(profile);
    assert.equal(counts.customCount, 21);
    assert.equal(counts.nutritionGoalsCount, 0);
    assert.equal(counts.allergiesCount, 1 + 2 + 6);
    assert.equal(counts.dietsCount, 1 + 6);
    assert.equal(counts.healthCount, 1 + 6);

    // Edit an entry and verify createdAt is preserved while fields update
    const beforeEdit = profile.customPreferences?.customEntries?.find((e) => e.id === 'custom_2');
    assert.ok(beforeEdit);
    profile = upsertCustomProfileEntry(profile, {
      id: 'custom_2',
      name: 'Edited Custom Rule 2',
      category: 'health_condition',
      ingredientsToAvoid: ['corn syrup', 'palm oil'],
      ingredientsPreferred: ['oats'],
      nutrientsToMonitor: [{ id: 'nr_2', nutrient: 'sodium', operator: 'max', threshold: 250, unit: 'mg' }],
      notes: 'Updated private note',
    });
    const afterEdit = profile.customPreferences?.customEntries?.find((e) => e.id === 'custom_2');
    assert.equal(afterEdit?.createdAt, beforeEdit.createdAt);
    assert.equal(afterEdit?.name, 'Edited Custom Rule 2');
    assert.deepEqual(afterEdit?.ingredientsToAvoid, ['corn syrup', 'palm oil']);
    assert.equal(profile.customPreferences?.customEntries?.length, 21);

    // Delete an entry and verify tombstone creation
    profile = deleteCustomProfileEntry(profile, 'custom_5');
    assert.equal(profile.customPreferences?.customEntries?.length, 20);
    assert.equal(profile.customPreferences?.customEntries?.some((e) => e.id === 'custom_5'), false);
    assert.ok(profile.customPreferences?.deletedCustomEntryIds?.some((t) => t.id === 'custom_5'));
  });

  it('Evaluates extended allergies without false positives and distinguishes confirmed vs precautionary notices', () => {
    let allergyProfile = baseProfile();
    allergyProfile = toggleExtendedAllergy(allergyProfile, 'eggs');
    allergyProfile = toggleExtendedAllergy(allergyProfile, 'tree_nuts');
    allergyProfile = toggleExtendedAllergy(allergyProfile, 'sesame');

    // Safe food containing look-alikes that must NOT trigger false positives
    const safeScan = createScanResult({
      rawText: [
        'Spiced Vegetable Roast',
        'Ingredients: Eggplant, Coconut Milk, Nutmeg, Peanuts, Rice Flour, Salt',
        'Nutrition per 100 g: Sugar: 2 g, Sodium: 120 mg',
        'Best Before: 12/2029',
      ].join('\n'),
      source: 'ocr',
      confidence: 95,
      profile: allergyProfile,
    });
    assert.equal(safeScan.verdict, 'safe');
    assert.equal(
      safeScan.findings.some((f) => f.classification === 'allergy_match'),
      false
    );
    assert.ok(safeScan.findings.some((f) => f.classification === 'no_conflict'));

    // Confirmed match + precautionary trace match
    const matchScan = createScanResult({
      rawText: [
        'Nutty Cookie',
        'Ingredients: Roasted Almonds, Wheat Flour, Sugar',
        'May contain traces of sesame',
        'Best Before: 12/2029',
      ].join('\n'),
      source: 'ocr',
      confidence: 95,
      profile: allergyProfile,
    });
    assert.equal(matchScan.verdict, 'danger');
    const almondFinding = matchScan.findings.find(
      (f) => f.classification === 'allergy_match' && f.level === 'danger'
    );
    const sesameFinding = matchScan.findings.find(
      (f) => f.classification === 'allergy_match' && f.evidenceSource === 'may_contain_notice'
    );
    assert.ok(almondFinding?.responsibleItem?.toLowerCase().includes('almond'));
    assert.equal(almondFinding?.evidenceSource, 'ingredient_list');
    assert.equal(sesameFinding?.level, 'caution');
    assert.ok(sesameFinding?.responsibleItem?.toLowerCase().includes('sesame'));
  });

  it('Evaluates name-only custom diets/health conditions, ignores removed nutrition goals, and preserves non-diagnostic wording', () => {
    // 1. Custom diets saved by name alone (Jain diet, Low-sugar diet)
    let dietProfile = baseProfile();
    dietProfile = upsertCustomProfileEntry(dietProfile, { name: 'Jain diet', category: 'diet' });
    dietProfile = upsertCustomProfileEntry(dietProfile, { name: 'Low-sugar diet', category: 'diet' });

    const jainScan = createScanResult({
      rawText: [
        'Savory Snack',
        'Ingredients: Potato, Onion Powder, Cane Sugar, Sunflower Oil',
        'Nutrition per 100 g: Sugar: 11 g',
        'Best Before: 12/2029',
      ].join('\n'),
      source: 'ocr',
      confidence: 92,
      profile: dietProfile,
    });
    assert.equal(jainScan.verdict, 'caution');
    const jainConflict = jainScan.findings.find(
      (f) => f.classification === 'dietary_conflict' && f.ruleName === 'Jain diet'
    );
    const sugarConflict = jainScan.findings.find(
      (f) => f.classification === 'dietary_conflict' && f.ruleName === 'Low-sugar diet'
    );
    assert.ok(jainConflict?.responsibleItem?.toLowerCase().includes('potato'));
    assert.ok(sugarConflict?.responsibleItem?.toLowerCase().includes('cane sugar') || sugarConflict?.responsibleItem === 'sugar');

    // 2. Heart disease + High cholesterol custom condition + custom rule, while legacy nutritionGoals produce no ghost warnings
    let richProfile = baseProfile();
    richProfile = toggleExtendedHealthCondition(richProfile, 'heart_disease');
    richProfile = toggleNutritionGoal(richProfile, 'calories');
    richProfile = updateNutritionGoalTarget(richProfile, 'calories', 100, 'max');
    richProfile = upsertCustomProfileEntry(richProfile, {
      name: 'High cholesterol',
      category: 'health_condition',
    });
    richProfile = upsertCustomProfileEntry(richProfile, {
      id: 'custom_avoid_rule',
      name: 'Seed Oil Watch',
      category: 'diet',
      ingredientsToAvoid: ['palm oil'],
      ingredientsPreferred: ['oats'],
      nutrientsToMonitor: [{ id: 'cr_1', nutrient: 'sugar', operator: 'max', threshold: 5, unit: 'g' }],
    });

    const richScan = createScanResult({
      rawText: [
        'Creamy Puff',
        'Ingredients: Oats, Palm Oil, Partially Hydrogenated Fat, Sugar',
        'Best Before: 12/2029',
        'Nutrition per 100 g: Energy: 480 kcal, Sugar: 14 g, Saturated fat: 8.5 g, Cholesterol: 45 mg, Protein: 4 g, Dietary fibre: 1.5 g',
      ].join('\n'),
      source: 'ocr',
      confidence: 95,
      profile: richProfile,
    });

    assert.equal(richScan.verdict, 'caution');
    const healthFindings = richScan.findings.filter((f) => f.classification === 'health_nutrition_concern');
    assert.ok(healthFindings.length >= 4);
    assert.ok(healthFindings.some((f) => f.responsibleItem === 'Saturated fat' && f.evidenceSource === 'nutrition_table'));
    assert.ok(healthFindings.some((f) => f.responsibleItem === 'Cholesterol' && f.evidenceSource === 'nutrition_table'));
    // Legacy standalone calorie nutritionGoal must NOT emit a ghost finding
    assert.equal(richScan.findings.some((f) => f.i18nKey === 'finding.nutrition_goal_exceeded'), false);

    // Preferred ingredient finding must NOT hide or downgrade caution/danger verdict
    const prefFinding = richScan.findings.find(
      (f) => f.i18nKey === 'finding.custom_preferred_match' && f.classification === 'no_conflict'
    );
    assert.ok(prefFinding);
    assert.equal(richScan.verdict, 'caution');

    // Non-diagnostic wording check (never claims a diagnosis, prescription, or cure)
    for (const f of healthFindings) {
      assert.equal(/diagnosed with|you have (?:heart disease|diabetes|hypertension)|prescribe|cure/i.test(f.detail), false);
    }

    // 3. Missing nutrient / missing ingredients NEVER yield 'safe'
    const missingNutritionScan = createScanResult({
      rawText: [
        'Plain Crackers',
        'Ingredients: Wheat Flour, Sunflower Oil',
        'Best Before: 12/2029',
      ].join('\n'),
      source: 'ocr',
      confidence: 95,
      profile: richProfile,
    });
    assert.notEqual(missingNutritionScan.verdict, 'safe');
    const missingFindings = missingNutritionScan.findings.filter(
      (f) => f.classification === 'insufficient_info'
    );
    assert.ok(missingFindings.length >= 1);
    assert.ok(missingFindings.every((f) => f.evidenceSource === 'missing_data'));

    // Ensure raw assess with zero ingredients always sets insufficient_info & non-safe verdict
    const emptyAssess = assess(missingNutritionScan.extracted, baseProfile({ health: ['diabetes'] }));
    assert.equal(emptyAssess.verdict, 'caution');
    assert.ok(emptyAssess.findings.some((f) => f.classification === 'insufficient_info'));
  });

  it('Enforces AI data minimization: omits private notes, customPreferences, customEntryId, and custom condition names', () => {
    let profile = baseProfile({
      allergies: ['peanuts'],
      diets: ['vegan'],
      health: ['diabetes'],
    });
    profile = upsertCustomProfileEntry(profile, {
      id: 'secret_medical_1',
      name: 'PCOS Insulin Protocol - Dr Rao Note',
      category: 'health_condition',
      ingredientsToAvoid: ['maltodextrin'],
      ingredientsPreferred: [],
      nutrientsToMonitor: [{ id: 'n_1', nutrient: 'sugar', operator: 'max', threshold: 6, unit: 'g' }],
      notes: 'Take prescription metformin 500mg before dinner',
    });

    const scan = createScanResult({
      rawText: [
        'Protein Shake Mix',
        'Ingredients: Pea Protein, Maltodextrin, Sugar',
        'Best Before: 12/2029',
        'Nutrition per 100 g: Sugar: 12 g',
      ].join('\n'),
      source: 'ocr',
      confidence: 94,
      profile,
    });

    const payload = buildExplainRequestPayload(scan, profile, 'en', 'summary');
    const serialized = JSON.stringify(payload);

    assert.equal(serialized.includes('metformin'), false);
    assert.equal(serialized.includes('Dr Rao'), false);
    assert.equal(serialized.includes('PCOS Insulin Protocol'), false);
    assert.equal(serialized.includes('secret_medical_1'), false);
    assert.equal('customPreferences' in payload, false);
    assert.deepEqual(payload.profileSummary, {
      allergies: ['peanuts'],
      diets: ['vegan'],
      health: ['diabetes'],
    });

    // Ensure custom finding was generalized to mention only label evidence
    const redactedFinding = payload.findings.find((f) => f.title === 'Custom monitoring rule match');
    assert.ok(redactedFinding);
    assert.ok(redactedFinding.detail.includes('Triggered by'));
  });

  it('Secures /api/profile endpoints, validates payloads, integrates Supabase profile store, and ships additive SQL migration', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;

    const srv = await startTestServer();
    try {
      // Unconfigured returns 503 safely
      assert.equal((await fetch(`${srv.baseUrl}/api/profile`)).status, 503);
      assert.equal(
        (
          await fetch(`${srv.baseUrl}/api/profile`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Test' }),
          })
        ).status,
        503
      );

      // Configured without Bearer token rejects with 401
      process.env.SUPABASE_URL = 'https://demo.supabase.co';
      process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_demo';

      assert.equal((await fetch(`${srv.baseUrl}/api/profile`)).status, 401);
      assert.equal(
        (
          await fetch(`${srv.baseUrl}/api/profile`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Test' }),
          })
        ).status,
        401
      );
    } finally {
      await srv.close();
    }

    // Input validation rejects malformed payloads with ProfileServiceError(400)
    assert.throws(
      () => validateProfilePayload({ name: 123 }),
      (err: unknown) => err instanceof ProfileServiceError && err.status === 400
    );
    assert.throws(
      () => validateProfilePayload({ language: 'fr' }),
      (err: unknown) => err instanceof ProfileServiceError && err.status === 400
    );
    assert.throws(
      () =>
        validateProfilePayload({
          customPreferences: {
            customEntries: [{ id: 'x', name: 'Bad', category: 'medical_diagnosis' }],
          },
        }),
      (err: unknown) => err instanceof ProfileServiceError && err.status === 400
    );

    // Accepts valid extended + custom entries
    const valid = validateProfilePayload({
      name: 'Meera',
      allergies: ['milk'],
      diets: ['vegan'],
      health: ['diabetes'],
      language: 'kn',
      syncConsent: true,
      customPreferences: {
        extendedAllergies: ['milk', 'sesame'],
        extendedDiets: ['vegan', 'jain'],
        extendedHealthConditions: ['diabetes', 'heart_disease'],
        nutritionGoals: ['sugar', 'protein'],
        customEntries: [
          {
            id: 'entry_1',
            name: 'No sesame seeds',
            category: 'allergy',
            ingredientsToAvoid: ['tahini', 'sesame'],
            ingredientsPreferred: [],
            nutrientsToMonitor: [],
          },
        ],
      },
    });
    assert.equal(valid.customPreferences?.customEntries?.length, 3);
    assert.ok(valid.customPreferences?.customEntries?.some((e) => e.id === 'legacy_allergy_sesame'));
    assert.ok(valid.customPreferences?.customEntries?.some((e) => e.id === 'legacy_diet_jain'));
    assert.ok(valid.health.includes('heart_disease'));

    // Mock Supabase user_profiles roundtrip & ownership filter
    const rows = new Map<string, Record<string, unknown>>();
    const mockClient = {
      from(table: string) {
        assert.equal(table, 'user_profiles');
        let filterId = '';
        return {
          select() {
            return this;
          },
          eq(col: string, val: string) {
            assert.equal(col, 'id');
            filterId = val;
            return this;
          },
          maybeSingle() {
            return Promise.resolve({ data: rows.get(filterId) ?? null, error: null });
          },
          upsert(payload: Record<string, unknown>) {
            rows.set(String(payload.id), payload);
            return Promise.resolve({ error: null });
          },
        };
      },
    } as unknown as SupabaseClient;

    await upsertProfileToSupabase(mockClient, 'user_a', valid);
    const loadedA = await fetchProfileFromSupabase(mockClient, 'user_a');
    const loadedB = await fetchProfileFromSupabase(mockClient, 'user_b');

    assert.equal(loadedA?.name, 'Meera');
    assert.equal(loadedA?.customPreferences?.customEntries?.[0].name, 'No sesame seeds');
    assert.equal(loadedB, null);

    // SQL migration checks: additive, idempotent, search_path hardened, RLS/authenticated only
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/0002_profile_builder.sql');
    assert.ok(fs.existsSync(sqlPath), 'Missing 0002_profile_builder.sql migration');
    const sql = fs.readFileSync(sqlPath, 'utf8').toLowerCase();
    assert.ok(sql.includes('alter table public.user_profiles'));
    assert.ok(sql.includes('chk_user_profiles_custom_prefs_object'));
    assert.ok(sql.includes('idx_user_profiles_custom_prefs_gin'));
    assert.ok(sql.includes('validate_user_profile_input'));
    assert.ok(sql.includes("set search_path = ''"));
    assert.ok(sql.includes('enable row level security'));
    assert.ok(sql.includes('revoke all on public.user_profiles from anon'));
    assert.ok(sql.includes('grant select, insert, update, delete on public.user_profiles to authenticated'));
    const sql0001 = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0001_foodsafe_initial_schema.sql'), 'utf8').toLowerCase();
    assert.ok(sql0001.includes('auth.uid() = id'));
  });

  it('Merges offline profile edits cleanly without duplication and translates all 5 classifications across all 4 languages', async () => {
    // Offline merge test: preserves offline addition, applies cloud entry, honors offline tombstone
    const cloud = upsertCustomProfileEntry(
      upsertCustomProfileEntry(baseProfile({ name: 'Cloud User', syncConsent: true }), {
        id: 'shared_deleted',
        name: 'To Be Deleted Offline',
        category: 'diet',
        ingredientsToAvoid: ['sugar'],
      }),
      {
        id: 'cloud_only',
        name: 'Cloud Rule',
        category: 'nutrition_goal',
        nutrientsToMonitor: [{ id: 'g1', nutrient: 'sodium', operator: 'max', threshold: 300, unit: 'mg' }],
      }
    );

    // Simulate slightly later offline delete of 'shared_deleted' and new 'offline_added'
    let local = normalizeProfile(cloud);
    local = {
      ...local,
      customPreferences: {
        ...local.customPreferences,
        customEntries: local.customPreferences?.customEntries?.map((e) =>
          e.id === 'shared_deleted' ? { ...e, updatedAt: '2020-01-01T00:00:00.000Z' } : e
        ),
      },
    };
    local = deleteCustomProfileEntry(local, 'shared_deleted');
    local = upsertCustomProfileEntry(local, {
      id: 'offline_added',
      name: 'Offline Allergy',
      category: 'allergy',
      ingredientsToAvoid: ['mustard'],
    });
    local = toggleExtendedAllergy(local, 'sesame');

    const merged = mergeProfiles(local, cloud, true);
    const mergedIds = (merged.customPreferences?.customEntries ?? []).map((e) => e.id);
    assert.equal(mergedIds.includes('shared_deleted'), false);
    assert.equal(mergedIds.includes('cloud_only'), true);
    assert.equal(mergedIds.includes('offline_added'), true);
    assert.equal(mergedIds.includes('legacy_allergy_sesame'), true);
    assert.equal(mergedIds.length, 3);

    // Localization parity test for all 5 classifications, 6 evidence sources, and new findings
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'en',
      resources: {
        en: { translation: en },
        kn: { translation: kn },
        hi: { translation: hi },
        ta: { translation: ta },
      },
      interpolation: { escapeValue: false },
    });

    const classifications: FindingClassification[] = [
      'allergy_match',
      'dietary_conflict',
      'health_nutrition_concern',
      'insufficient_info',
      'no_conflict',
    ];
    const sources: FindingEvidenceSource[] = [
      'declared_notice',
      'ingredient_list',
      'may_contain_notice',
      'nutrition_table',
      'custom_rule',
      'missing_data',
    ];

    for (const lang of ['en', 'kn', 'hi', 'ta'] as const) {
      await i18n.changeLanguage(lang);
      const t = i18n.t.bind(i18n);

      for (const cls of classifications) {
        const label = translateFindingClassification(cls, t);
        assert.ok(label && label !== cls, `Missing translation for classification ${cls} in ${lang}`);
      }
      for (const src of sources) {
        const label = translateEvidenceSource(src, t);
        assert.ok(label && label !== src, `Missing translation for evidence source ${src} in ${lang}`);
      }

      const translatedGoal = translateFinding(
        {
          id: 't1',
          level: 'caution',
          title: 'fallback',
          detail: 'fallback',
          i18nKey: 'finding.nutrition_goal_exceeded',
          i18nParams: { nutrient: 'protein', value: 2, operator: 'min', threshold: 10, unit: 'g' },
          classification: 'health_nutrition_concern',
        },
        t
      );
      assert.equal(translatedGoal.title.includes('finding.'), false);
      assert.ok(translatedGoal.detail.includes('10'));

      assert.ok(i18n.t('results.nutritionalBenefits.badge'));
      assert.ok(i18n.t('results.nutritionalBenefits.roles.calcium'));
      assert.ok(i18n.t('profile.health.heart_disease.label'));
    }
  });

  it('Keeps Milk allergy distinct from Lactose intolerance and verifies end-to-end risks alongside Nutritional Benefits', () => {
    const labelText = [
      'Roasted Peanut Sesame Oat Bite',
      'Serving size: 30 g',
      'Ingredients: Whole Grain Oats, Roasted Peanuts, Sesame Seeds, Honey, Calcium Carbonate, Skim Milk Whey',
      'Nutrition per 100 g: Sugar 16 g, Sodium 520 mg, Saturated Fat 6.5 g, Cholesterol 30 mg, Protein 14 g, Dietary Fibre 7 g, Calcium 260 mg, Iron 4.5 mg, Potassium 350 mg',
      'Best Before: 12/2029',
    ].join('\n');

    // 1. Milk allergy -> AVOID (danger); Lactose-free diet -> CAUTION; Custom lactose intolerance -> separate non-allergy note
    const milkAllergyScan = createScanResult({
      rawText: labelText,
      source: 'ocr',
      confidence: 95,
      profile: baseProfile({ allergies: ['milk'] }),
    });
    assert.equal(milkAllergyScan.verdict, 'danger');
    assert.ok(milkAllergyScan.findings.some((f) => f.classification === 'allergy_match' && f.level === 'danger'));

    const lactoseDietScan = createScanResult({
      rawText: labelText,
      source: 'ocr',
      confidence: 95,
      profile: baseProfile({ diets: ['lactose-free'] }),
    });
    assert.equal(lactoseDietScan.verdict, 'caution');
    assert.ok(lactoseDietScan.findings.some((f) => f.classification === 'dietary_conflict'));

    const customLactoseIntol = upsertCustomProfileEntry(baseProfile(), {
      name: 'Lactose intolerance',
      category: 'allergy',
    });
    const customLactoseScan = createScanResult({
      rawText: labelText,
      source: 'ocr',
      confidence: 95,
      profile: customLactoseIntol,
    });
    const lactoseFinding = customLactoseScan.findings.find((f) => f.ruleName === 'Lactose intolerance');
    assert.ok(lactoseFinding);
    assert.ok(lactoseFinding.detail.toLowerCase().includes('separate from a milk protein allergy'));

    // 2. Section 7 full scenario: Peanut + Sesame custom + Vegan + Diabetes + High cholesterol custom condition
    let comboProfile = baseProfile({
      allergies: ['peanuts'],
      diets: ['vegan'],
      health: ['diabetes'],
    });
    comboProfile = upsertCustomProfileEntry(comboProfile, { name: 'Sesame allergy', category: 'allergy' });
    comboProfile = upsertCustomProfileEntry(comboProfile, { name: 'High cholesterol', category: 'health_condition' });

    const comboScan = createScanResult({
      rawText: labelText,
      source: 'ocr',
      confidence: 96,
      profile: comboProfile,
    });

    assert.equal(comboScan.verdict, 'danger');
    assert.ok(comboScan.findings.some((f) => f.classification === 'allergy_match' && f.level === 'danger'));
    assert.ok(comboScan.findings.some((f) => f.ruleName === 'Sesame allergy' && f.level === 'danger'));
    assert.ok(comboScan.findings.some((f) => f.classification === 'dietary_conflict'));
    assert.ok(comboScan.findings.some((f) => f.classification === 'health_nutrition_concern'));

    // Verify measured Nutritional Benefits without inventing values
    assert.ok(comboScan.nutritionalBenefits);
    assert.equal(comboScan.nutritionalBenefits.servingSizeText, '30 g');
    assert.equal(comboScan.nutritionalBenefits.missingOrUnreliableNoteKey, undefined);
    const keys = comboScan.nutritionalBenefits.items.map((i) => i.nutrient);
    assert.deepEqual(keys, ['protein', 'fibre', 'calcium', 'iron', 'potassium']);
    assert.equal(comboScan.nutritionalBenefits.items.find((i) => i.nutrient === 'protein')?.tier, 'rich');
    assert.equal(comboScan.nutritionalBenefits.items.find((i) => i.nutrient === 'calcium')?.tier, 'rich');
    assert.equal(comboScan.nutritionalBenefits.items.find((i) => i.nutrient === 'potassium')?.tier, 'source');

    // 3. Missing nutrition values / low clarity reports explicit limitation & zero fabricated items
    const emptyBenefits = evaluateNutritionalBenefits(
      { ...comboScan.extracted, proteinPer100g: undefined, fibrePer100g: undefined, calciumMgPer100g: undefined, ironMgPer100g: undefined, potassiumMgPer100g: undefined },
      92
    );
    assert.equal(emptyBenefits.items.length, 0);
    assert.equal(emptyBenefits.missingOrUnreliableNoteKey, 'results.nutritionalBenefits.missingDataLimitation');

    const lowClarityBenefits = evaluateNutritionalBenefits(comboScan.extracted, 42);
    assert.equal(lowClarityBenefits.dataReliable, false);
    assert.equal(lowClarityBenefits.missingOrUnreliableNoteKey, 'results.nutritionalBenefits.lowClarityLimitation');
  });
});
