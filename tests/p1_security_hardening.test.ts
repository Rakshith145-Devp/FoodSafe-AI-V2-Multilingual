import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server.ts';
import {
  createSlidingWindowRateLimiter,
  parseRateLimitEnv,
} from '../server/rateLimit.ts';
import {
  OpenFoodFactsError,
  validateBarcode,
} from '../server/openfoodfacts.ts';
import {
  ProfileServiceError,
  validateProfilePayload,
} from '../server/profile.ts';
import {
  MAX_CUSTOM_PROFILE_ENTRIES,
  deleteCustomProfileEntry,
  normalizeProfile,
  upsertCustomProfileEntry,
} from '../src/lib/profileBuilder.ts';
import type { Profile } from '../src/types.ts';

async function withServer(
  app: ReturnType<typeof createApp>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeCustomEntry(index: number) {
  return {
    id: `cp_test_${index}`,
    name: `Custom Rule ${index}`,
    category: 'allergy' as const,
    ingredientsToAvoid: [`ingredient-${index}`],
    ingredientsPreferred: [],
    nutrientsToMonitor: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('P1 Backend Security and Input Hardening', () => {
  it('bounds tracked IPs and resets sliding windows accurately', () => {
    assert.equal(parseRateLimitEnv(undefined, 10), 10);
    assert.equal(parseRateLimitEnv('0', 10), 10);
    assert.equal(parseRateLimitEnv('-5', 10), 10);
    assert.equal(parseRateLimitEnv('abc', 10), 10);
    assert.equal(parseRateLimitEnv('15', 10), 15);

    let now = 1_000_000;
    const limiter = createSlidingWindowRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      maxTrackedIps: 3,
      now: () => now,
    });

    assert.equal(limiter.check('1.1.1.1').allowed, true);
    assert.equal(limiter.check('2.2.2.2').allowed, true);
    assert.equal(limiter.check('3.3.3.3').allowed, true);
    assert.equal(limiter.size(), 3);

    // Adding a 4th IP evicts the oldest tracked IP to keep storage bounded.
    assert.equal(limiter.check('4.4.4.4').allowed, true);
    assert.equal(limiter.size(), 3);

    // Same IP is blocked on the 3rd request within the window with Retry-After >= 1.
    assert.equal(limiter.check('4.4.4.4').allowed, true);
    const blocked = limiter.check('4.4.4.4');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1 && blocked.retryAfterSec <= 60);

    // Advancing past the window allows traffic again.
    now += 60_001;
    assert.equal(limiter.check('4.4.4.4').allowed, true);
  });

  it('rate-limits /api/scan/vision (default 10/min) and /api/scan/explain (default 20/min) independently', async () => {
    const app = createApp();
    await withServer(app, async (baseUrl) => {
      // Vision: 10 allowed (returns 400 validation error, not 429), 11th returns 429 + Retry-After.
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${baseUrl}/api/scan/vision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.notEqual(res.status, 429, `Vision request #${i + 1} should not be rate-limited`);
      }
      const visionLimited = await fetch(`${baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(visionLimited.status, 429);
      const visionRetryAfter = Number(visionLimited.headers.get('retry-after'));
      assert.ok(Number.isInteger(visionRetryAfter) && visionRetryAfter >= 1);
      const visionBody = (await visionLimited.json()) as { ok: boolean; code: string; error: string };
      assert.equal(visionBody.ok, false);
      assert.equal(visionBody.code, 'RATE_LIMITED');
      assert.ok(visionBody.error.length > 0);

      // Exhausting Vision does NOT block Explain (independent quotas).
      for (let i = 0; i < 20; i++) {
        const res = await fetch(`${baseUrl}/api/scan/explain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.notEqual(res.status, 429, `Explain request #${i + 1} should not be rate-limited`);
      }
      const explainLimited = await fetch(`${baseUrl}/api/scan/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(explainLimited.status, 429);
      const explainRetryAfter = Number(explainLimited.headers.get('retry-after'));
      assert.ok(Number.isInteger(explainRetryAfter) && explainRetryAfter >= 1);
      const explainBody = (await explainLimited.json()) as { ok: boolean; code: string; error: string };
      assert.equal(explainBody.ok, false);
      assert.equal(explainBody.code, 'RATE_LIMITED');
    });
  });

  it('ignores spoofed leftmost X-Forwarded-For prefixes behind trust proxy: 1', async () => {
    const app = createApp({ visionRateLimitPerMin: 2 });
    await withServer(app, async (baseUrl) => {
      // Spoofing the leftmost IP must NOT bypass the limit when the proxy-appended IP is the same.
      const res1 = await fetch(`${baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.1, 203.0.113.50',
        },
        body: JSON.stringify({}),
      });
      const res2 = await fetch(`${baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.2, 203.0.113.50',
        },
        body: JSON.stringify({}),
      });
      const res3 = await fetch(`${baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.3, 203.0.113.50',
        },
        body: JSON.stringify({}),
      });
      assert.notEqual(res1.status, 429);
      assert.notEqual(res2.status, 429);
      assert.equal(res3.status, 429);

      // A genuinely different proxy-appended client IP retains its own quota.
      const otherClient = await fetch(`${baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.4, 198.51.100.7',
        },
        body: JSON.stringify({}),
      });
      assert.notEqual(otherClient.status, 429);
    });
  });

  it('sets non-breaking HTTP security headers without breaking iframe previews', async () => {
    const app = createApp();
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('x-powered-by'), null);
      // Must NOT block Google AI Studio preview iframe or camera/PWA features.
      assert.equal(res.headers.get('x-frame-options'), null);
      assert.equal(res.headers.get('content-security-policy'), null);
    });
  });

  it('validates GTIN-8/12/13/14 check digits and rejects FSSAI licence numbers on server and HTTP route', async () => {
    // Valid GTIN formats including legitimate GTIN-14 codes (not matching FSSAI patterns)
    assert.equal(validateBarcode('96385074'), '96385074'); // GTIN-8
    assert.equal(validateBarcode('036000291452'), '036000291452'); // GTIN-12 (UPC-A)
    assert.equal(validateBarcode('3017620422003'), '3017620422003'); // GTIN-13 (EAN-13)
    assert.equal(validateBarcode(' 3017-6204-22003 '), '3017620422003'); // normalized
    assert.equal(validateBarcode('08901058000122'), '08901058000122'); // GTIN-14 indicator 0
    assert.equal(validateBarcode('30012345678906'), '30012345678906'); // GTIN-14 indicator 3
    assert.equal(validateBarcode('13912345678902'), '13912345678902'); // GTIN-14 non-FSSAI state code 39

    // Malformed lengths & non-numeric inputs
    for (const bad of ['', 'abc', '1234567', '123456789', '12345678901', '123456789012345']) {
      assert.throws(
        () => validateBarcode(bad),
        (err: unknown) => err instanceof OpenFoodFactsError && err.status === 400 && err.code === 'INVALID_BARCODE'
      );
    }

    // Invalid check digits
    for (const badCheck of ['96385075', '036000291453', '3017620422004', '08901058000123']) {
      assert.throws(
        () => validateBarcode(badCheck),
        (err: unknown) =>
          err instanceof OpenFoodFactsError && err.status === 400 && err.code === 'INVALID_BARCODE_CHECK_DIGIT'
      );
    }

    // Indian FSSAI 14-digit licence number WITH a valid GS1 check digit must still be rejected
    assert.throws(
      () => validateBarcode('10012011000013'),
      (err: unknown) =>
        err instanceof OpenFoodFactsError && err.status === 400 && err.code === 'LIKELY_FSSAI_NUMBER'
    );

    // HTTP route surfaces the exact 400 validation errors before touching upstream APIs
    const app = createApp();
    await withServer(app, async (baseUrl) => {
      const badCheckRes = await fetch(`${baseUrl}/api/openfoodfacts/product/3017620422004`);
      assert.equal(badCheckRes.status, 400);
      const badCheckBody = (await badCheckRes.json()) as { code: string };
      assert.equal(badCheckBody.code, 'INVALID_BARCODE_CHECK_DIGIT');

      const fssaiRes = await fetch(`${baseUrl}/api/openfoodfacts/product/10012011000013`);
      assert.equal(fssaiRes.status, 400);
      const fssaiBody = (await fssaiRes.json()) as { code: string };
      assert.equal(fssaiBody.code, 'LIKELY_FSSAI_NUMBER');
    });
  });

  it('enforces MAX_CUSTOM_PROFILE_ENTRIES (50) on client and server while preserving existing saved entries', () => {
    assert.equal(MAX_CUSTOM_PROFILE_ENTRIES, 50);

    const fiftyEntries = Array.from({ length: MAX_CUSTOM_PROFILE_ENTRIES }, (_, i) => makeCustomEntry(i));
    const profileAtLimit: Profile = normalizeProfile({
      name: 'Test User',
      language: 'en',
      customPreferences: { customEntries: fiftyEntries },
    });

    // Server accepts exactly 50 entries.
    const validated50 = validateProfilePayload(profileAtLimit);
    assert.equal(validated50.customPreferences?.customEntries?.length, MAX_CUSTOM_PROFILE_ENTRIES);

    // Editing an existing entry at the limit is still allowed on the client.
    const edited = upsertCustomProfileEntry(profileAtLimit, {
      id: 'cp_test_0',
      name: 'Updated Custom Rule 0',
      category: 'allergy',
      ingredientsToAvoid: ['updated-ingredient'],
    });
    assert.equal(edited.customPreferences?.customEntries?.length, MAX_CUSTOM_PROFILE_ENTRIES);
    assert.equal(edited.customPreferences?.customEntries?.[0].name, 'Updated Custom Rule 0');

    // Adding entry #51 is rejected on the client with CUSTOM_ENTRY_LIMIT_EXCEEDED.
    assert.throws(
      () =>
        upsertCustomProfileEntry(profileAtLimit, {
          name: 'Overflow Rule 51',
          category: 'diet',
          ingredientsToAvoid: ['sugar'],
        }),
      (err: unknown) => err instanceof Error && err.message === 'CUSTOM_ENTRY_LIMIT_EXCEEDED'
    );

    // Deleting an entry at the limit reduces count to 49 and keeps deletion tombstone.
    const afterDelete = deleteCustomProfileEntry(profileAtLimit, 'cp_test_0');
    assert.equal(afterDelete.customPreferences?.customEntries?.length, MAX_CUSTOM_PROFILE_ENTRIES - 1);
    assert.ok(afterDelete.customPreferences?.deletedCustomEntryIds?.some((t) => t.id === 'cp_test_0'));

    // Server rejects 51 entries with HTTP 400 TOO_MANY_CUSTOM_ENTRIES.
    const fiftyOneEntries = Array.from({ length: MAX_CUSTOM_PROFILE_ENTRIES + 1 }, (_, i) => makeCustomEntry(i));
    assert.throws(
      () =>
        validateProfilePayload({
          name: 'Test User',
          language: 'en',
          customPreferences: { customEntries: fiftyOneEntries },
        }),
      (err: unknown) =>
        err instanceof ProfileServiceError && err.status === 400 && err.code === 'TOO_MANY_CUSTOM_ENTRIES'
    );

    // normalizeProfile MUST preserve existing legacy profiles with >50 saved entries (no silent data loss).
    const normalizedLegacy = normalizeProfile({
      name: 'Legacy User',
      language: 'en',
      customPreferences: { customEntries: fiftyOneEntries },
    });
    assert.equal(normalizedLegacy.customPreferences?.customEntries?.length, MAX_CUSTOM_PROFILE_ENTRIES + 1);
  });
});
