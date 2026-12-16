import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createScanResult } from '../src/lib/analysis.ts';
import { evaluateLabelCompleteness } from '../src/lib/completeness.ts';
import { deriveConnectionMode, probeBackendHealth } from '../src/lib/connectivity.ts';
import {
  extractDateCandidates,
  extractManufacturingDate,
  parseMrp,
  parseShelfLife,
} from '../src/lib/dates.ts';
import {
  loadLocalOnlyMode,
  saveLocalOnlyMode,
} from '../src/lib/storage.ts';
import {
  countPendingSyncScans,
  prepareScanForSave,
  reconcileHistorySyncStatusOnConsentChange,
  syncPendingScans,
  toSyncSummaryPayload,
} from '../src/lib/sync.ts';
import type { Profile } from '../src/types.ts';

const DAIRY_ALLERGY_PROFILE: Profile = {
  name: 'Asha',
  allergies: ['milk'],
  diets: [],
  health: [],
};

describe('Local label field extraction (MRP, MFG/PKD, EXP, shelf life) & transparency', () => {
  it('Extracts Indian MRP formats and ignores unrelated batch, weight, or date numbers', () => {
    assert.deepEqual(parseMrp('MRP ₹45.00 (Incl. of all taxes)'), {
      text: '₹45',
      amount: 45,
      currency: 'INR',
    });
    assert.deepEqual(parseMrp('M.R.P. Rs. 120/-'), {
      text: '₹120',
      amount: 120,
      currency: 'INR',
    });
    assert.deepEqual(parseMrp('MAX. RETAIL PRICE: INR 60.50'), {
      text: '₹60.50',
      amount: 60.5,
      currency: 'INR',
    });
    assert.deepEqual(parseMrp('MRP ?35.00\nNet Wt 100g'), {
      text: '₹35',
      amount: 35,
      currency: 'INR',
    });
    assert.equal(parseMrp('Batch 2026\nNet Wt 150 g\nEXP: 12/2027'), undefined);
  });

  it('Extracts MFG, PKD, EXP, USE BY, BEST BEFORE, and shelf life from Indian packaging', () => {
    const labelText = [
      'MASALA OATS',
      'INGREDIENTS: Rolled Oats (70%), Milk Solids, Salt, Spices',
      'M.R.P. Rs. 85/- (Incl. of all taxes)',
      'P.K.D.: 14/05/2025',
      'E.X.P.: 14/05/2027',
      'Best before 24 months from packaging',
    ].join('\n');

    const res = createScanResult({
      rawText: labelText,
      source: 'ocr',
      confidence: 73,
      profile: DAIRY_ALLERGY_PROFILE,
    });

    assert.equal(res.extracted.mrp?.amount, 85);
    assert.equal(res.extracted.manufacturingDate?.kind, 'packed');
    assert.equal(res.extracted.manufacturingDate?.iso, '2025-05-14');
    assert.equal(res.extracted.expiry.iso, '2027-05-14');
    assert.equal(res.extracted.expiry.status, 'ok');
    assert.match(res.extracted.shelfLife ?? '', /24 months from packaging/i);

    // Space-separated OCR date fallback
    const spacedCandidates = extractDateCandidates('MFG 11 2025\nEXP 14 08 2028');
    const mfg = extractManufacturingDate(spacedCandidates);
    assert.equal(mfg?.iso, '2025-11');
    assert.equal(spacedCandidates.some((c) => c.kind === 'expiry' && c.iso === '2028-08-14'), true);
  });

  it('Never invents an expiry date from MFG + shelf life alone', () => {
    const labelWithoutExpiry = [
      'HERBAL TEA',
      'Ingredients: Green Tea Leaves, Ginger, Milk Solids',
      'MFG: 01/2026',
      'Shelf life: 18 months from manufacture',
      'MRP ₹150.00',
    ].join('\n');

    const res = createScanResult({
      rawText: labelWithoutExpiry,
      source: 'ocr',
      confidence: 73,
      profile: DAIRY_ALLERGY_PROFILE,
    });

    assert.equal(res.extracted.manufacturingDate?.kind, 'mfg');
    assert.equal(res.extracted.manufacturingDate?.iso, '2026-01');
    assert.match(parseShelfLife(labelWithoutExpiry) ?? '', /18 months from manufacture/i);
    assert.equal(res.extracted.expiry.status, 'unknown');
    assert.equal(res.extracted.expiry.iso, undefined);
    // Confirmed milk allergen finding is still preserved even when expiry is not detected
    assert.equal(res.verdict, 'danger');
    assert.ok(res.findings.some((f) => f.i18nKey === 'finding.allergen_confirmed_ingredient'));
  });

  it('Keeps OCR clarity separate from field completeness and distinguishes detected, not detected, and unreadable', () => {
    const clearPartialScan = createScanResult({
      rawText: 'PLAIN BISCUITS\nIngredients: Wheat Flour, Sugar\nMRP ₹20.00',
      source: 'ocr',
      confidence: 73,
      profile: { name: 'Tester', allergies: [], diets: [], health: [] },
    });

    const clearReport = evaluateLabelCompleteness(clearPartialScan);
    assert.equal(clearReport.confidencePct, 73);
    assert.equal(clearReport.lowClarity, false);
    assert.equal(clearReport.packDetails.mrp, 'detected');
    assert.equal(clearReport.packDetails.manufacturingDate, 'not_detected');
    assert.equal(clearReport.packDetails.shelfLife, 'not_detected');

    const lowClarityScan = createScanResult({
      rawText: 'Ingredients: Wheat Flour, Sugar',
      source: 'ocr',
      confidence: 42,
      profile: { name: 'Tester', allergies: [], diets: [], health: [] },
    });

    const lowClarityReport = evaluateLabelCompleteness(lowClarityScan);
    assert.equal(lowClarityReport.confidencePct, 42);
    assert.equal(lowClarityReport.lowClarity, true);
    assert.equal(lowClarityReport.packDetails.mrp, 'unreadable');
    assert.equal(lowClarityReport.packDetails.manufacturingDate, 'unreadable');
    assert.equal(lowClarityReport.packDetails.shelfLife, 'unreadable');
  });
});

describe('Local Only Mode enforcement and cloud sync pause/resume lifecycle', () => {
  it('Forces offline-local connection mode and skips /api/health probe when Local Only Mode is active', async () => {
    assert.equal(
      deriveConnectionMode(
        true,
        {
          online: true,
          aiAvailable: true,
          provider: 'gemini',
          checkedAt: new Date().toISOString(),
        },
        true
      ),
      'offline-local'
    );

    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error('fetch should not be called in Local Only Mode');
    }) as typeof fetch;

    try {
      const health = await probeBackendHealth(true);
      assert.equal(fetchCalled, false);
      assert.equal(health.online, false);
      assert.equal(health.aiAvailable, false);
      assert.equal(health.reason, 'local_only_mode');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('Persists Local Only Mode preference locally', () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage: Storage }).localStorage = {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(k: string) {
        return store.get(k) ?? null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(k: string) {
        store.delete(k);
      },
      setItem(k: string, v: string) {
        store.set(k, v);
      },
    };

    try {
      saveLocalOnlyMode(true);
      assert.equal(loadLocalOnlyMode(), true);
      saveLocalOnlyMode(false);
      assert.equal(loadLocalOnlyMode(), false);
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage: Storage }).localStorage = prevStorage;
      }
    }
  });

  it('Pauses cloud sync in Local Only Mode, reconciles consent toggles, and resumes cleanly when Online Mode is restored', async () => {
    const scan = createScanResult({
      rawText: 'Oats Snack\nIngredients: Oats, Milk Solids\nEXP: 10/2028',
      source: 'ocr',
      confidence: 80,
      thumbUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      profile: DAIRY_ALLERGY_PROFILE,
    });

    // Even when auto-sync preference is saved as true, queued scans must NOT sync during Local Only Mode
    const queuedScan = prepareScanForSave(scan, { ownerId: 'user_local', syncConsent: true });
    assert.equal(queuedScan.syncStatus, 'pending');
    assert.equal(countPendingSyncScans([queuedScan]), 1);

    let networkCalls = 0;
    const pausedOutcome = await syncPendingScans({
      scans: [queuedScan],
      ownerId: 'user_local',
      isOnline: true,
      syncConsent: true,
      isLocalOnlyMode: true,
      fetchImpl: async () => {
        networkCalls++;
        throw new Error('Must not sync while Local Only Mode is enabled');
      },
    });
    assert.equal(networkCalls, 0);
    assert.equal(pausedOutcome.ran, false);

    // Turning Auto-sync consent OFF moves pending/failed scans back to local-only
    const disabledHistory = reconcileHistorySyncStatusOnConsentChange([queuedScan], false);
    assert.equal(disabledHistory[0].syncStatus, 'local-only');
    assert.equal(countPendingSyncScans(disabledHistory), 0);

    // Turning Auto-sync consent back ON queues them again cleanly
    const reEnabledHistory = reconcileHistorySyncStatusOnConsentChange(disabledHistory, true);
    assert.equal(reEnabledHistory[0].syncStatus, 'pending');
    assert.equal(countPendingSyncScans(reEnabledHistory), 1);

    // Restoring Online Mode resumes sync using privacy-safe summaries without photos or raw text
    let capturedBody = '';
    const resumedOutcome = await syncPendingScans({
      scans: reEnabledHistory,
      ownerId: 'user_local',
      isOnline: true,
      syncConsent: true,
      isLocalOnlyMode: false,
      fetchImpl: async (_url, init) => {
        networkCalls++;
        capturedBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            ok: true,
            acceptedIds: [queuedScan.id],
            skippedDuplicateIds: [],
            conflicts: [],
            syncedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    assert.equal(networkCalls, 1);
    assert.equal(resumedOutcome.ran, true);
    assert.deepEqual(resumedOutcome.syncedIds, [queuedScan.id]);

    const summary = toSyncSummaryPayload(queuedScan, 'user_local');
    assert.equal('thumbUrl' in summary, false);
    assert.equal('rawText' in summary, false);
    assert.equal(capturedBody.includes('data:image'), false);
  });
});
