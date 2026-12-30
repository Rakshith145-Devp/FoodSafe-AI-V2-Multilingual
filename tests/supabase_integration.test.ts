import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../server.ts';
import {
  extractBearerToken,
  getSupabaseServerConfig,
  isSupabaseServerConfigured,
  SupabaseAuthError,
  verifySupabaseBearerToken,
} from '../server/supabase.ts';
import {
  deleteSyncedScanFromSupabase,
  listSyncedScansFromSupabase,
  SyncServiceError,
  upsertSyncedScansToSupabase,
} from '../server/sync.ts';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import {
  getAuthRedirectUrl,
  inspectAuthCallbackUrl,
  mapSupabaseAuthError,
  processAuthCallbackFromUrl,
  resendConfirmationEmail,
  resetAuthCallbackCacheForTest,
} from '../src/lib/auth.ts';
import { createScanResult } from '../src/lib/analysis.ts';
import {
  hydrateScanFromCloudDto,
  isSupabaseConfigured,
  mergeScanHistories,
} from '../src/lib/supabase.ts';
import { syncPendingScans, toSyncSummaryPayload, prepareScanForSave } from '../src/lib/sync.ts';
import type { Profile } from '../src/types.ts';

const TEST_PROFILE: Profile = {
  name: 'Riya',
  allergies: ['milk', 'peanuts'],
  diets: ['vegan'],
  health: ['diabetes'],
  language: 'en',
  syncConsent: true,
};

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

describe('Supabase server security, schema, cloud sync & local preservation', () => {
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

  it('Parses Supabase server config safely, validates URLs, and extracts Bearer tokens', async () => {
    assert.equal(isSupabaseServerConfigured({}), false);
    assert.deepEqual(
      getSupabaseServerConfig({
        SUPABASE_URL: 'not-a-url',
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_123',
      }),
      { url: '', publishableKey: 'sb_publishable_123', secretKey: '' }
    );
    assert.equal(
      isSupabaseServerConfigured({
        VITE_SUPABASE_URL: 'https://demo.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
      }),
      true
    );
    assert.equal(
      getSupabaseServerConfig({
        SUPABASE_URL: 'https://demo.supabase.co/rest/v1/',
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
      }).url,
      'https://demo.supabase.co'
    );

    assert.equal(extractBearerToken(undefined), null);
    assert.equal(extractBearerToken('Basic abc123'), null);
    assert.equal(extractBearerToken('Bearer   '), null);
    assert.equal(extractBearerToken('bearer my.jwt.token'), 'my.jwt.token');

    await assert.rejects(
      () => verifySupabaseBearerToken('Bearer token', {}),
      (err: unknown) => err instanceof SupabaseAuthError && err.status === 503 && err.code === 'SUPABASE_NOT_CONFIGURED'
    );

    await assert.rejects(
      () =>
        verifySupabaseBearerToken(undefined, {
          SUPABASE_URL: 'https://demo.supabase.co',
          SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
        }),
      (err: unknown) => err instanceof SupabaseAuthError && err.status === 401 && err.code === 'AUTH_REQUIRED'
    );
  });

  it('Enforces authentication on /api/auth/session and /api/sync/scans Express routes', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;

    const srv = await startTestServer();
    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as {
        ok: boolean;
        supabaseConfigured: boolean;
        openFoodFactsL2CacheConfigured: boolean;
      };
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.supabaseConfigured, false);
      assert.equal(healthJson.openFoodFactsL2CacheConfigured, false);

      // Unconfigured /api/auth/config returns configured: false
      const cfgUnconfigured = await fetch(`${srv.baseUrl}/api/auth/config`);
      assert.equal(cfgUnconfigured.status, 200);
      assert.deepEqual(await cfgUnconfigured.json(), {
        ok: true,
        configured: false,
        url: '',
        publishableKey: '',
      });

      // Unconfigured returns 503 cleanly without crashing local mode
      const sessionUnconfigured = await fetch(`${srv.baseUrl}/api/auth/session`);
      assert.equal(sessionUnconfigured.status, 503);

      const syncGetUnconfigured = await fetch(`${srv.baseUrl}/api/sync/scans`);
      assert.equal(syncGetUnconfigured.status, 503);

      // Publishable key alone enables Auth/sync config but NOT server L2 cache
      process.env.SUPABASE_URL = 'https://demo.supabase.co';
      process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_demo';

      const healthPublishableOnly = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as {
        supabaseConfigured: boolean;
        openFoodFactsL2CacheConfigured: boolean;
      };
      assert.equal(healthPublishableOnly.supabaseConfigured, true);
      assert.equal(healthPublishableOnly.openFoodFactsL2CacheConfigured, false);

      // When secret key is also configured, L2 cache flag turns true and /api/auth/config never leaks secretKey
      process.env.SUPABASE_SECRET_KEY = 'sb_secret_should_never_leak';

      const healthWithSecret = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as {
        supabaseConfigured: boolean;
        openFoodFactsL2CacheConfigured: boolean;
      };
      assert.equal(healthWithSecret.supabaseConfigured, true);
      assert.equal(healthWithSecret.openFoodFactsL2CacheConfigured, true);
      assert.equal(JSON.stringify(healthWithSecret).includes('sb_secret_should_never_leak'), false);

      const cfgConfigured = await fetch(`${srv.baseUrl}/api/auth/config`);
      assert.equal(cfgConfigured.status, 200);
      const cfgBody = (await cfgConfigured.json()) as Record<string, unknown>;
      assert.equal(cfgBody.configured, true);
      assert.equal(cfgBody.url, 'https://demo.supabase.co');
      assert.equal(cfgBody.publishableKey, 'sb_publishable_demo');
      assert.equal('secretKey' in cfgBody, false);

      const sessionNoAuth = await fetch(`${srv.baseUrl}/api/auth/session`);
      assert.equal(sessionNoAuth.status, 401);

      const syncGetNoAuth = await fetch(`${srv.baseUrl}/api/sync/scans`);
      assert.equal(syncGetNoAuth.status, 401);

      const syncPostNoAuth = await fetch(`${srv.baseUrl}/api/sync/scans`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'user_1', records: [] }),
      });
      assert.equal(syncPostNoAuth.status, 401);

      const syncDeleteNoAuth = await fetch(`${srv.baseUrl}/api/sync/scans`, { method: 'DELETE' });
      assert.equal(syncDeleteNoAuth.status, 401);

      const syncDeleteOneNoAuth = await fetch(`${srv.baseUrl}/api/sync/scans/scan_1`, { method: 'DELETE' });
      assert.equal(syncDeleteOneNoAuth.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('Handles Supabase cloud scan read, deduplication, conflict protection, and deletion safely', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const mockClient = {
      from(table: string) {
        assert.equal(table, 'scan_records');
        const filters: Record<string, unknown> = {};
        let inIds: string[] | null = null;
        return {
          select() {
            return this;
          },
          eq(col: string, val: unknown) {
            filters[col] = val;
            return this;
          },
          in(_col: string, vals: string[]) {
            inIds = vals;
            return Promise.resolve({
              data: Array.from(store.values()).filter(
                (r) => r.user_id === filters.user_id && (!inIds || inIds.includes(String(r.id)))
              ),
              error: null,
            });
          },
          order() {
            return this;
          },
          limit() {
            return Promise.resolve({
              data: Array.from(store.values()).filter((r) => r.user_id === filters.user_id),
              error: null,
            });
          },
          upsert(rows: Array<Record<string, unknown>>) {
            for (const row of rows) {
              store.set(`${row.user_id}:${row.id}`, row);
            }
            return Promise.resolve({ error: null });
          },
          delete() {
            return {
              eq(col1: string, val1: unknown) {
                filters[col1] = val1;
                const chain = {
                  eq(col2: string, val2: unknown) {
                    filters[col2] = val2;
                    store.delete(`${filters.user_id}:${filters.id}`);
                    return Promise.resolve({ error: null });
                  },
                  then(onFulfilled: (v: { error: null }) => unknown) {
                    for (const [key, row] of store.entries()) {
                      if (row.user_id === filters.user_id) store.delete(key);
                    }
                    return Promise.resolve({ error: null }).then(onFulfilled);
                  },
                };
                return chain;
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient;

    const scan = createScanResult({
      rawText: 'Milk Biscuit\nIngredients: Wheat, Milk Powder, Sugar\nBest Before: 12/2028',
      source: 'ocr',
      confidence: 90,
      profile: TEST_PROFILE,
    });
    const summary1 = toSyncSummaryPayload({ ...scan, updatedAt: '2026-07-02T10:00:00.000Z' }, 'uid_1');

    const push1 = await upsertSyncedScansToSupabase(mockClient, 'uid_1', [summary1]);
    assert.deepEqual(push1.acceptedIds, [scan.id]);

    const pushDup = await upsertSyncedScansToSupabase(mockClient, 'uid_1', [summary1]);
    assert.deepEqual(pushDup.skippedDuplicateIds, [scan.id]);

    const stale = { ...summary1, productName: 'Old Local Name', updatedAt: '2026-07-01T10:00:00.000Z' };
    const pushConflict = await upsertSyncedScansToSupabase(mockClient, 'uid_1', [stale]);
    assert.equal(pushConflict.conflicts.length, 1);
    assert.equal(pushConflict.conflicts[0].reason, 'server_newer');

    const rows = await listSyncedScansFromSupabase(mockClient, 'uid_1');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].productName, scan.productName);

    // Cross-user isolation: another user cannot read or delete uid_1's scan
    const otherUserRows = await listSyncedScansFromSupabase(mockClient, 'uid_2');
    assert.equal(otherUserRows.length, 0);
    await deleteSyncedScanFromSupabase(mockClient, 'uid_2', scan.id);
    assert.equal((await listSyncedScansFromSupabase(mockClient, 'uid_1')).length, 1);

    // Updates with newer timestamp replace the existing scan record
    const editedSummary = {
      ...summary1,
      productName: 'Edited Milk Biscuit',
      updatedAt: '2026-07-03T10:00:00.000Z',
    };
    const pushEdit = await upsertSyncedScansToSupabase(mockClient, 'uid_1', [editedSummary]);
    assert.deepEqual(pushEdit.acceptedIds, [scan.id]);
    assert.equal((await listSyncedScansFromSupabase(mockClient, 'uid_1'))[0].productName, 'Edited Milk Biscuit');

    await assert.rejects(
      () => deleteSyncedScanFromSupabase(mockClient, 'uid_1', 'invalid id!'),
      (err: unknown) => err instanceof SyncServiceError && err.status === 400
    );

    await deleteSyncedScanFromSupabase(mockClient, 'uid_1', scan.id);
    assert.equal((await listSyncedScansFromSupabase(mockClient, 'uid_1')).length, 0);
  });

  it('Preserves local mode, merges cloud and local scans without data loss, and sends Bearer token on sync', async () => {
    assert.equal(isSupabaseConfigured(), false);

    const localUnsynced = prepareScanForSave(
      createScanResult({
        rawText: 'Oat Cookie\nIngredients: Oats, Sugar\nBest Before: 11/2028',
        source: 'ocr',
        confidence: 88,
        thumbUrl: 'data:image/jpeg;base64,localThumb',
        profile: TEST_PROFILE,
      }),
      { ownerId: 'uid_1', syncConsent: true }
    );

    const cloudScan = hydrateScanFromCloudDto(
      {
        id: 'cloud_only_1',
        ownerId: 'uid_1',
        createdAt: '2026-08-01T12:00:00.000Z',
        updatedAt: '2026-08-01T12:00:00.000Z',
        productName: 'Peanut Crunch',
        source: 'gemini',
        ocrConfidence: 95,
        verdict: 'danger',
        extracted: {
          ingredients: ['Roasted Peanuts', 'Sugar'],
          declaredContains: ['peanuts'],
          mayContain: [],
          additives: [],
          expiry: { status: 'valid', iso: '2028-12-01' },
          analysisCompleteness: 'complete',
        },
        findingsCount: 1,
        aiExplanations: {
          en: {
            summary: 'Contains peanuts.',
            whyClassification: 'Matched peanut allergen.',
            ingredientNotes: ['Roasted Peanuts'],
            guidance: 'Avoid if allergic to peanuts.',
            language: 'en',
            model: 'gemini-3.5-flash-lite',
            generatedAt: '2026-08-01T12:00:30.000Z',
          },
        },
        syncedAt: '2026-08-01T12:01:00.000Z',
      },
      TEST_PROFILE
    );

    assert.equal(cloudScan.aiExplanations?.en?.summary, 'Contains peanuts.');

    // Respect sync_consent = false: scan remains local-only and is not pushed online
    const consentOffOutcome = await syncPendingScans({
      scans: [localUnsynced],
      ownerId: 'uid_1',
      isOnline: true,
      syncConsent: false,
      accessToken: 'jwt_token_test',
      fetchImpl: async () => {
        throw new Error('Must not sync when syncConsent is false');
      },
    });
    assert.equal(consentOffOutcome.ran, false);

    assert.equal(cloudScan.syncStatus, 'synced');
    assert.ok(cloudScan.findings.length > 0);

    // Same-ID scan where cloud has newer timestamp still keeps local thumbnail & rawText
    const cloudUpdateForLocal = {
      ...localUnsynced,
      updatedAt: '2099-01-01T00:00:00.000Z',
      productName: 'Updated Cloud Name',
      thumbUrl: undefined,
      rawText: '',
      syncStatus: 'synced' as const,
      syncedAt: '2099-01-01T00:01:00.000Z',
    };

    const merged = mergeScanHistories([localUnsynced], [cloudScan, cloudUpdateForLocal]);
    assert.equal(merged.length, 2);
    const updatedMerged = merged.find((s) => s.id === localUnsynced.id);
    assert.equal(updatedMerged?.productName, 'Updated Cloud Name');
    assert.equal(updatedMerged?.thumbUrl, 'data:image/jpeg;base64,localThumb');
    assert.ok(updatedMerged?.rawText.includes('Oat Cookie'));

    // Verify Bearer token is sent during sync
    let capturedAuth: string | null = null;
    await syncPendingScans({
      scans: [localUnsynced],
      ownerId: 'uid_1',
      isOnline: true,
      syncConsent: true,
      accessToken: 'jwt_token_test',
      fetchImpl: async (_url, init) => {
        const headers = new Headers(init?.headers);
        capturedAuth = headers.get('Authorization');
        return new Response(
          JSON.stringify({
            ok: true,
            acceptedIds: [localUnsynced.id],
            skippedDuplicateIds: [],
            conflicts: [],
            syncedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    assert.equal(capturedAuth, 'Bearer jwt_token_test');
  });

  it('Defines Supabase SQL migration with RLS, strict ownership policies, extensible preferences, and zero raw photo/password storage', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/0001_foodsafe_initial_schema.sql');
    assert.ok(fs.existsSync(sqlPath), 'Missing SQL migration file');
    const sql = fs.readFileSync(sqlPath, 'utf8').toLowerCase();

    assert.ok(sql.includes('create table if not exists public.user_profiles'));
    assert.ok(sql.includes('create table if not exists public.scan_records'));
    assert.ok(sql.includes('custom_preferences jsonb'));
    assert.ok(sql.includes('alter table public.user_profiles enable row level security'));
    assert.ok(sql.includes('alter table public.scan_records enable row level security'));
    assert.ok(sql.includes('revoke all on public.user_profiles from anon'));
    assert.ok(sql.includes('revoke all on public.scan_records from anon'));
    assert.ok(sql.includes('auth.uid() = id'));
    assert.ok(sql.includes('auth.uid() = user_id'));
    assert.equal(sql.includes('thumb_url'), false);
    assert.equal(sql.includes('password_hash'), false);
  });

  it('Resolves HTTPS redirect URLs, maps unconfirmed account errors, handles email callbacks, and supports resend confirmation', async () => {
    resetAuthCallbackCacheForTest();

    assert.equal(
      getAuthRedirectUrl('https://ais-pre-example.run.app/dashboard?foo=bar'),
      'https://ais-pre-example.run.app'
    );
    assert.equal(getAuthRedirectUrl('http://localhost:3000/'), 'http://localhost:3000');
    assert.equal(getAuthRedirectUrl('javascript:alert(1)'), undefined);

    // Exact unconfirmed error message & mapping for both error.code and error.message
    assert.equal(
      en.auth.errors.auth_err_email_unconfirmed,
      'Please confirm your email address before signing in.'
    );
    assert.equal(
      mapSupabaseAuthError({ code: 'email_not_confirmed', message: 'Something went wrong' }).message,
      'auth_err_email_unconfirmed'
    );
    assert.equal(
      mapSupabaseAuthError({ message: 'Email not confirmed' }).message,
      'auth_err_email_unconfirmed'
    );
    assert.equal(
      mapSupabaseAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }).message,
      'auth_err_invalid_credentials'
    );
    assert.equal(
      mapSupabaseAuthError({ code: 'otp_expired', message: 'Email link is invalid or has expired' }).message,
      'auth_err_confirmation_link_invalid'
    );

    // Inspect URL callback variants
    const tokenHashInfo = inspectAuthCallbackUrl(
      'https://ais-pre-example.run.app/?token_hash=hash_123&type=signup'
    );
    assert.equal(tokenHashInfo.kind, 'token_hash');
    assert.equal(tokenHashInfo.tokenHash, 'hash_123');
    assert.equal(tokenHashInfo.type, 'signup');

    const pkceInfo = inspectAuthCallbackUrl('https://ais-pre-example.run.app/?code=pkce_code_1');
    assert.equal(pkceInfo.kind, 'code');
    assert.equal(pkceInfo.code, 'pkce_code_1');

    const implicitInfo = inspectAuthCallbackUrl(
      'https://ais-pre-example.run.app/#access_token=jwt123&refresh_token=ref123&expires_in=3600&token_type=bearer&type=signup'
    );
    assert.equal(implicitInfo.kind, 'implicit');
    assert.equal(implicitInfo.hasAccessToken, true);
    assert.equal(implicitInfo.type, 'signup');

    const errorInfo = inspectAuthCallbackUrl(
      'https://ais-pre-example.run.app/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    assert.equal(errorInfo.kind, 'error');
    assert.equal(errorInfo.errorCode, 'otp_expired');

    // Mock Supabase client callback handling
    let verifiedParams: unknown = null;
    let exchangedCode: string | null = null;
    let resentPayload: unknown = null;

    const mockAuthClient = {
      auth: {
        async getSession() {
          return { data: { session: null }, error: null };
        },
        async verifyOtp(params: unknown) {
          verifiedParams = params;
          return { data: { session: { user: { id: 'u1' } } }, error: null };
        },
        async exchangeCodeForSession(code: string) {
          exchangedCode = code;
          return { data: { session: { user: { id: 'u1' } } }, error: null };
        },
        async resend(payload: unknown) {
          resentPayload = payload;
          return { data: { user: null, session: null }, error: null };
        },
      },
    } as unknown as SupabaseClient;

    const otpOutcome = await processAuthCallbackFromUrl(tokenHashInfo, mockAuthClient);
    assert.deepEqual(otpOutcome, { status: 'confirmed' });
    assert.deepEqual(verifiedParams, { token_hash: 'hash_123', type: 'signup' });

    const codeOutcome = await processAuthCallbackFromUrl(pkceInfo, mockAuthClient);
    assert.deepEqual(codeOutcome, { status: 'confirmed' });
    assert.equal(exchangedCode, 'pkce_code_1');

    const errOutcome = await processAuthCallbackFromUrl(errorInfo, mockAuthClient);
    assert.deepEqual(errOutcome, {
      status: 'error',
      errorCode: 'auth_err_confirmation_link_invalid',
    });

    await resendConfirmationEmail(
      '  User@Example.COM ',
      'https://ais-pre-example.run.app/profile',
      mockAuthClient
    );
    assert.deepEqual(resentPayload, {
      type: 'signup',
      email: 'user@example.com',
      options: { emailRedirectTo: 'https://ais-pre-example.run.app' },
    });

    await assert.rejects(
      () => resendConfirmationEmail('bad-email', 'https://ais-pre-example.run.app', mockAuthClient),
      /auth_err_email/
    );
  });
});
