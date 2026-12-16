import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { lookupIngredientReference } from '../src/data/ingredients.ts';
import { createScanResult } from '../src/lib/analysis.ts';
import { deriveConnectionMode } from '../src/lib/connectivity.ts';
import {
  countPendingSyncScans,
  prepareScanForSave,
  syncPendingScans,
  toSyncSummaryPayload,
} from '../src/lib/sync.ts';
import {
  getAiProviderStatus,
  isValidHttpEndpoint,
} from '../server/aiProvider.ts';
import {
  generateLanguageAwareExplanation,
  validateExplainRequest,
} from '../server/explain.ts';
import {
  listSyncedScans,
  upsertSyncedScans,
  validateSyncPushRequest,
} from '../server/sync.ts';
import type { Profile } from '../src/types.ts';

const TEST_PROFILE: Profile = {
  name: 'Kavya',
  allergies: ['milk', 'peanuts'],
  diets: ['vegan'],
  health: ['diabetes'],
};

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return prefix ? [prefix] : [];
  }
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    out.push(...collectLeafKeys(v, next));
  }
  return out;
}

describe('Offline analysis, ingredient reference DB, PWA assets, sync, and modular AI', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
    for (const file of tempFiles.splice(0)) {
      try {
        if (fs.existsSync(file)) fs.rmSync(file, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  });

  it('Classifies confirmed allergens, possible matches, recognized ingredients, and unknown ingredients locally', () => {
    assert.equal(lookupIngredientReference('Whey Powder')?.category, 'dairy');
    assert.deepEqual(lookupIngredientReference('Exotic Dragon Berry Powder'), {
      recognized: false,
      category: 'unknown',
      explanationKey: 'ingredientRef.unknown',
    });

    const scan = createScanResult({
      rawText: [
        'Test Snack Pack',
        'Ingredients: Wheat Flour, Sugar, Lecithin, Whey Powder, Exotic Dragon Berry Powder',
        'Best Before: 12/2028',
        'Nutrition per 100 g: Sugar 25 g, Sodium 200 mg',
      ].join('\n'),
      source: 'ocr',
      confidence: 88,
      profile: TEST_PROFILE,
      fallbackName: 'Test Snack Pack',
    });

    assert.equal(scan.verdict, 'danger');
    assert.equal(scan.extracted.analysisCompleteness, 'complete');

    const insights = scan.extracted.ingredientInsights ?? [];
    const whey = insights.find((i) => i.name.toLowerCase().includes('whey'));
    const lecithin = insights.find((i) => i.name.toLowerCase().includes('lecithin'));
    const sugar = insights.find((i) => i.name.toLowerCase() === 'sugar');
    const unknown = insights.find((i) => i.name.toLowerCase().includes('dragon berry'));

    assert.equal(whey?.status, 'confirmed_allergen');
    assert.equal(lecithin?.status, 'possible_match');
    assert.equal(sugar?.status, 'recognized');
    assert.equal(unknown?.status, 'unknown');
    assert.ok(scan.extracted.unknownIngredients?.some((u) => u.includes('Dragon Berry')));
  });

  it('Marks unreadable or missing ingredient labels as insufficient or partial completeness and never safe without confirmation', () => {
    const emptyOcr = createScanResult({
      rawText: 'Blurry wrapper edge without ingredients or expiry date',
      source: 'ocr',
      confidence: 35,
      profile: TEST_PROFILE,
    });

    assert.equal(emptyOcr.extracted.analysisCompleteness, 'insufficient');
    assert.equal(emptyOcr.verdict, 'caution');
  });

  it('Bundles local Tesseract assets, PWA icons, and offline fallback page on disk', () => {
    const requiredPaths = [
      'public/tesseract/worker.min.js',
      'public/tesseract/tesseract-core-simd-lstm.wasm.js',
      'public/tesseract/tesseract-core-lstm.wasm.js',
      'public/tesseract/eng.traineddata.gz',
      'public/pwa-192x192.png',
      'public/pwa-512x512.png',
      'public/pwa-maskable-512x512.png',
      'public/apple-touch-icon.png',
      'public/icon.svg',
      'public/offline.html',
    ];
    for (const rel of requiredPaths) {
      const full = path.resolve(process.cwd(), rel);
      assert.ok(fs.existsSync(full), `Missing offline/PWA asset: ${rel}`);
      assert.ok(fs.statSync(full).size > 0, `Empty offline/PWA asset: ${rel}`);
    }
  });

  it('Derives separate online-ai-ready, online-ai-unavailable, and offline-local connectivity modes', () => {
    assert.equal(
      deriveConnectionMode(false, {
        online: false,
        aiAvailable: false,
        provider: 'local',
        checkedAt: new Date().toISOString(),
      }),
      'offline-local'
    );
    assert.equal(
      deriveConnectionMode(true, {
        online: true,
        aiAvailable: false,
        provider: 'local',
        checkedAt: new Date().toISOString(),
      }),
      'online-ai-unavailable'
    );
    assert.equal(
      deriveConnectionMode(true, {
        online: true,
        aiAvailable: true,
        provider: 'gemini',
        checkedAt: new Date().toISOString(),
      }),
      'online-ai-ready'
    );
  });

  it('Prepares privacy-safe sync payloads without photos, blocks sync offline, and tracks sync outcomes', async () => {
    const rawScan = createScanResult({
      rawText: 'Oat Biscuits\nIngredients: Oats, Sugar, Milk Solids\nBest Before: 10/2028',
      source: 'ocr',
      confidence: 85,
      thumbUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      thumbUrls: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
      profile: TEST_PROFILE,
    });

    const localOnly = prepareScanForSave(rawScan, { ownerId: 'device', syncConsent: false });
    assert.equal(localOnly.syncStatus, 'local-only');
    assert.equal(countPendingSyncScans([localOnly]), 0);

    const pending = prepareScanForSave(rawScan, { ownerId: 'user_1', syncConsent: true });
    assert.equal(pending.syncStatus, 'pending');
    assert.equal(countPendingSyncScans([pending]), 1);

    const summary = toSyncSummaryPayload(pending, 'user_1');
    assert.equal('thumbUrl' in summary, false);
    assert.equal('thumbUrls' in summary, false);
    assert.equal('rawText' in summary, false);

    // Offline must never attempt network fetch
    let fetchCalled = false;
    const offlineOutcome = await syncPendingScans({
      scans: [pending],
      ownerId: 'user_1',
      isOnline: false,
      syncConsent: true,
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('Should not be called offline');
      },
    });
    assert.equal(fetchCalled, false);
    assert.equal(offlineOutcome.ran, false);

    // Successful online sync marks accepted records synced
    const okOutcome = await syncPendingScans({
      scans: [pending],
      ownerId: 'user_1',
      isOnline: true,
      syncConsent: true,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            acceptedIds: [pending.id],
            skippedDuplicateIds: [],
            conflicts: [],
            syncedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    assert.equal(okOutcome.ran, true);
    assert.deepEqual(okOutcome.syncedIds, [pending.id]);
    assert.deepEqual(okOutcome.failedIds, []);
  });

  it('Validates and deduplicates synced scan records on the server with non-destructive conflict handling', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodsafe-sync-'));
    tempFiles.push(tmpDir);
    const storePath = path.join(tmpDir, 'synced-scans.json');

    const scan = createScanResult({
      rawText: 'Peanut Bar\nIngredients: Peanuts, Sugar\nBest Before: 12/2028',
      source: 'ocr',
      confidence: 92,
      profile: TEST_PROFILE,
    });
    const summary = toSyncSummaryPayload(
      { ...scan, updatedAt: '2026-06-01T10:00:00.000Z' },
      'u_test_1'
    );

    const validated = validateSyncPushRequest({ ownerId: 'u_test_1', records: [summary] });
    const firstPush = upsertSyncedScans(validated.ownerId, validated.records, storePath);
    assert.deepEqual(firstPush.acceptedIds, [scan.id]);
    assert.deepEqual(firstPush.skippedDuplicateIds, []);
    assert.deepEqual(firstPush.conflicts, []);

    // Exact replay is skipped as duplicate
    const dupPush = upsertSyncedScans(validated.ownerId, validated.records, storePath);
    assert.deepEqual(dupPush.acceptedIds, []);
    assert.deepEqual(dupPush.skippedDuplicateIds, [scan.id]);

    // Older incoming timestamp triggers server_newer conflict without overwriting newer server copy
    const newerSummary = { ...summary, productName: 'Updated Bar', updatedAt: '2026-06-02T10:00:00.000Z' };
    const secondPush = upsertSyncedScans(validated.ownerId, [newerSummary], storePath);
    assert.deepEqual(secondPush.acceptedIds, [scan.id]);

    const staleSummary = { ...summary, productName: 'Stale Copy', updatedAt: '2026-05-30T10:00:00.000Z' };
    const conflictPush = upsertSyncedScans(validated.ownerId, [staleSummary], storePath);
    assert.equal(conflictPush.conflicts.length, 1);
    assert.equal(conflictPush.conflicts[0].reason, 'server_newer');

    const stored = listSyncedScans('u_test_1', storePath);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].productName, 'Updated Bar');
  });

  it('Reports modular AI provider status and handles missing AI keys gracefully', async () => {
    assert.equal(isValidHttpEndpoint('https://api.example.com/v1/chat/completions'), true);
    assert.equal(isValidHttpEndpoint('ftp://invalid'), false);

    assert.deepEqual(getAiProviderStatus({}), {
      aiAvailable: false,
      geminiConfigured: false,
      openAiCompatibleConfigured: false,
      provider: 'local',
    });

    assert.equal(
      getAiProviderStatus({ AI_COMPATIBLE_ENDPOINT: 'https://llm.local/v1/chat/completions' }).provider,
      'openai-compatible'
    );

    const payload = validateExplainRequest({
      mode: 'summary',
      language: 'en',
      productName: 'Test Bar',
      verdict: 'caution',
      ingredients: ['Oats', 'Sugar'],
      additives: [],
      findings: [],
    });

    const prevEndpoint = process.env.AI_COMPATIBLE_ENDPOINT;
    delete process.env.AI_COMPATIBLE_ENDPOINT;
    try {
      await assert.rejects(
        () => generateLanguageAwareExplanation(payload, ''),
        /GEMINI_NOT_CONFIGURED|not configured/i
      );
    } finally {
      if (prevEndpoint !== undefined) process.env.AI_COMPATIBLE_ENDPOINT = prevEndpoint;
    }
  });

  it('Maintains full translation key parity for V2.1 offline, PWA, and ingredient keys across en, kn, hi, and ta', () => {
    const enKeys = new Set(collectLeafKeys(en));
    for (const [lang, resource] of [
      ['kn', kn],
      ['hi', hi],
      ['ta', ta],
    ] as const) {
      const langKeys = new Set(collectLeafKeys(resource));
      for (const key of enKeys) {
        assert.ok(langKeys.has(key), `Missing translation key "${key}" in ${lang}.json`);
      }
    }
  });
});
