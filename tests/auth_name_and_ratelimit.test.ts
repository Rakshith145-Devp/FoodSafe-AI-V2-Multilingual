import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { createScanResult } from '../src/lib/analysis.ts';
import {
  AuthMappedError,
  DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS,
  loadAccountHistory,
  loadAccountProfile,
  mapSupabaseAuthError,
  parseRetryAfterSeconds,
  registerAccount,
  resendConfirmationEmail,
  saveAccountHistory,
  saveAccountProfile,
  signInAccount,
  signOutAccount,
  updateAccountDisplayName,
} from '../src/lib/auth.ts';
import { hasPendingProfileSync, setPendingProfileSync } from '../src/lib/storage.ts';
import type { AuthUser, Profile } from '../src/types.ts';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
}

function makeRichProfile(name: string): Profile {
  return {
    name,
    allergies: ['peanuts', 'milk'],
    diets: ['vegan'],
    health: ['diabetes'],
    customPreferences: {
      version: 2,
      extendedAllergies: ['peanuts', 'milk'],
      extendedDiets: ['vegan'],
      extendedHealthConditions: ['diabetes'],
      nutritionGoals: [],
      nutritionTargets: {},
      customEntries: [
        {
          id: 'cp-palm-oil',
          name: 'No palm oil',
          category: 'diet',
          ingredientsToAvoid: ['palm oil', 'palmolein'],
          ingredientsPreferred: [],
          nutrientsToMonitor: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    },
    language: 'kn',
    syncConsent: true,
  };
}

function createMockSupabaseAuthClient(options?: {
  initialFullName?: string;
  userId?: string;
  email?: string;
  updateUserError?: unknown;
  resendError?: unknown;
}) {
  const state = {
    userId: options?.userId ?? 'sb-user-101',
    email: options?.email ?? 'priya@example.com',
    fullName: options?.initialFullName ?? 'Priya Old',
    updateUserCalls: [] as Array<{ data?: { full_name?: string } }>,
    resendCalls: [] as Array<Record<string, unknown>>,
  };

  const client = {
    auth: {
      updateUser: async (payload: { data?: { full_name?: string } }) => {
        state.updateUserCalls.push(payload);
        if (options?.updateUserError) {
          return { data: { user: null }, error: options.updateUserError };
        }
        if (typeof payload.data?.full_name === 'string') {
          state.fullName = payload.data.full_name;
        }
        return {
          data: {
            user: {
              id: state.userId,
              email: state.email,
              created_at: '2026-01-01T00:00:00.000Z',
              user_metadata: { full_name: state.fullName },
            },
          },
          error: null,
        };
      },
      resend: async (payload: Record<string, unknown>) => {
        state.resendCalls.push(payload);
        if (options?.resendError) {
          return { data: { user: null, session: null }, error: options.resendError };
        }
        return { data: { user: null, session: null }, error: null };
      },
    },
  } as unknown as SupabaseClient;

  return { client, state };
}

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('Phase 3 (mock): Account name correction & Auth rate-limit / 403 handling', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('1. Uses the trimmed registration name over a stale guest profile name', async () => {
    const email = `reg-name-${Date.now()}@example.com`;
    const staleGuestProfile = makeRichProfile('Old Guest Name');
    const created = await registerAccount({
      name: '  Priya Sharma  ',
      email,
      password: 'Password123!',
      initialProfile: staleGuestProfile,
    });

    assert.equal(created.name, 'Priya Sharma');
    const savedProfile = loadAccountProfile(created.id);
    assert.ok(savedProfile);
    assert.equal(savedProfile.name, 'Priya Sharma');
    assert.deepEqual(savedProfile.allergies, staleGuestProfile.allergies);
    assert.equal(savedProfile.language, 'kn');

    // Also verify registerWithSupabase source sets profileToSave.name = name
    const authSrc = fs.readFileSync(path.resolve('src/lib/auth.ts'), 'utf8');
    assert.match(authSrc, /const profileToSave: Profile = \{\s*\.\.\.\(input\.initialProfile \?\? DEFAULT_PROFILE\),\s*name,\s*\};/);
  });

  it('2. Blocks duplicate registration with auth_err_exists and preserves the existing account name', async () => {
    const email = `dup-${Date.now()}@example.com`;
    const first = await registerAccount({
      name: 'Wrong Name',
      email,
      password: 'Password123!',
      initialProfile: makeRichProfile('Wrong Name'),
    });

    await assert.rejects(
      () =>
        registerAccount({
          name: 'Corrected Name',
          email,
          password: 'Password123!',
        }),
      /auth_err_exists/
    );

    const signedIn = await signInAccount({ email, password: 'Password123!' });
    assert.equal(signedIn.id, first.id);
    assert.equal(signedIn.name, 'Wrong Name');
  });

  it('3. Allows existing users to sign in normally with valid credentials', async () => {
    const email = `login-${Date.now()}@example.com`;
    const registered = await registerAccount({
      name: 'Kiran Rao',
      email,
      password: 'ValidPassword1!',
    });
    signOutAccount();

    const signedIn = await signInAccount({ email, password: 'ValidPassword1!' });
    assert.equal(signedIn.id, registered.id);
    assert.equal(signedIn.email, email);
    assert.equal(signedIn.name, 'Kiran Rao');
  });

  it('4. Validates and trims edited account names (<2 chars and >120 chars rejected)', async () => {
    const user: AuthUser = {
      id: 'u-validate-name',
      name: 'Initial',
      email: 'val@example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const { client, state } = createMockSupabaseAuthClient({ userId: user.id });

    await assert.rejects(
      () =>
        updateAccountDisplayName({
          user,
          name: ' A ',
          currentProfile: makeRichProfile('Initial'),
          isOnline: true,
          clientOverride: client,
        }),
      (err: unknown) => err instanceof AuthMappedError && err.message === 'auth_err_name'
    );

    await assert.rejects(
      () =>
        updateAccountDisplayName({
          user,
          name: 'X'.repeat(121),
          currentProfile: makeRichProfile('Initial'),
          isOnline: true,
          clientOverride: client,
        }),
      (err: unknown) => err instanceof AuthMappedError && err.message === 'auth_err_name_too_long'
    );

    assert.equal(state.updateUserCalls.length, 0);

    const updated = await updateAccountDisplayName({
      user,
      name: '  Ananya Nair  ',
      currentProfile: makeRichProfile('Initial'),
      isOnline: true,
      clientOverride: client,
      upsertProfileOverride: async () => true,
    });
    assert.equal(updated.user.name, 'Ananya Nair');
    assert.equal(updated.profile.name, 'Ananya Nair');
    assert.equal(state.updateUserCalls.length, 1);
    assert.equal(state.updateUserCalls[0].data?.full_name, 'Ananya Nair');
  });

  it('5. Persists edited name across logout and subsequent login (local account keeps passwordHash)', async () => {
    const email = `persist-${Date.now()}@example.com`;
    const created = await registerAccount({
      name: 'Misspelled Name',
      email,
      password: 'Password123!',
      initialProfile: makeRichProfile('Misspelled Name'),
    });

    const localResult = await updateAccountDisplayName({
      user: created,
      name: 'Corrected Full Name',
      currentProfile: makeRichProfile('Misspelled Name'),
    });
    assert.equal(localResult.user.name, 'Corrected Full Name');
    assert.equal(localResult.profile.name, 'Corrected Full Name');
    assert.equal(localResult.authMetadataSynced, false);
    assert.equal(localResult.cloudProfileSynced, false);

    signOutAccount();
    const reSignedIn = await signInAccount({ email, password: 'Password123!' });
    assert.equal(reSignedIn.id, created.id);
    assert.equal(reSignedIn.name, 'Corrected Full Name');
    assert.equal(loadAccountProfile(created.id)?.name, 'Corrected Full Name');
  });

  it('6. Syncs auth.updateUser metadata and user_profiles.display_name with safe partial-failure handling', async () => {
    const user: AuthUser = {
      id: 'sb-partial-sync-1',
      name: 'Old Name',
      email: 'partial@example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const { client, state } = createMockSupabaseAuthClient({ userId: user.id, email: user.email });
    const upsertPayloads: Array<{ userId: string; displayName: string }> = [];

    const partial = await updateAccountDisplayName({
      user,
      name: 'Synced Metadata Name',
      currentProfile: makeRichProfile('Old Name'),
      isOnline: true,
      clientOverride: client,
      upsertProfileOverride: async (uid, prof) => {
        upsertPayloads.push({ userId: uid, displayName: prof.name });
        return false;
      },
    });

    assert.equal(partial.authMetadataSynced, true);
    assert.equal(partial.cloudProfileSynced, false);
    assert.equal(state.fullName, 'Synced Metadata Name');
    assert.deepEqual(upsertPayloads, [{ userId: user.id, displayName: 'Synced Metadata Name' }]);
    assert.equal(hasPendingProfileSync(user.id), true);

    const recovered = await updateAccountDisplayName({
      user: partial.user,
      name: 'Recovered Name',
      currentProfile: partial.profile,
      isOnline: true,
      clientOverride: client,
      upsertProfileOverride: async () => true,
    });
    assert.equal(recovered.authMetadataSynced, true);
    assert.equal(recovered.cloudProfileSynced, true);
    assert.equal(hasPendingProfileSync(user.id), false);

    // Auth update failure leaves saved local profile untouched and clears nothing
    const failingMock = createMockSupabaseAuthClient({
      userId: 'sb-auth-fail-1',
      updateUserError: { status: 429, code: 'over_request_rate_limit', message: 'Too many requests' },
    });
    saveAccountProfile('sb-auth-fail-1', makeRichProfile('Safe Original'));
    setPendingProfileSync('sb-auth-fail-1', false);

    await assert.rejects(
      () =>
        updateAccountDisplayName({
          user: { id: 'sb-auth-fail-1', name: 'Safe Original', email: 'f@example.com', createdAt: '2026-01-01T00:00:00.000Z' },
          name: 'Should Not Apply',
          currentProfile: makeRichProfile('Safe Original'),
          isOnline: true,
          clientOverride: failingMock.client,
          upsertProfileOverride: async () => {
            throw new Error('upsert must not run when auth.updateUser fails');
          },
        }),
      (err: unknown) => err instanceof AuthMappedError && err.message === 'auth_err_rate_limit'
    );
    assert.equal(loadAccountProfile('sb-auth-fail-1')?.name, 'Safe Original');
  });

  it('7. Enforces synchronous duplicate-submission locks and local email cooldown constant', () => {
    assert.equal(DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS, 60);

    const authModalSrc = fs.readFileSync(path.resolve('src/components/AuthModal.tsx'), 'utf8');
    assert.match(authModalSrc, /const inFlightRef = useRef\(false\);/);
    assert.match(authModalSrc, /if \(inFlightRef\.current \|\| submitting \|\| resending\) return;/);
    assert.match(authModalSrc, /resendCooldownServer/);
    assert.match(authModalSrc, /resendCooldownLocal/);

    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    assert.match(appSrc, /onUpdateAccountName=\{handleUpdateAccountName\}/);
    assert.ok((appSrc.match(/if \(authInFlightRef\.current\) return/g) ?? []).length >= 5);
  });

  it('8. Distinguishes HTTP 429, over_email_send_rate_limit, over_request_rate_limit, and HTTP 403 without fabricating retry seconds', () => {
    const emailLimit = mapSupabaseAuthError({
      status: 429,
      code: 'over_email_send_rate_limit',
      message: 'email rate limit exceeded',
    });
    assert.equal(emailLimit.message, 'auth_err_email_rate_limit');
    assert.equal(emailLimit.status, 429);
    assert.equal(emailLimit.supabaseCode, 'over_email_send_rate_limit');
    assert.equal(emailLimit.retryAfterSeconds, undefined);

    const securityCooldown = mapSupabaseAuthError({
      status: 429,
      message: 'For security purposes, you can only request this after 42 seconds.',
    });
    assert.equal(securityCooldown.message, 'auth_err_email_rate_limit');
    assert.equal(securityCooldown.retryAfterSeconds, 42);

    const requestLimit = mapSupabaseAuthError({
      status: 429,
      code: 'over_request_rate_limit',
      message: 'Too many requests',
    });
    assert.equal(requestLimit.message, 'auth_err_rate_limit');
    assert.equal(requestLimit.retryAfterSeconds, undefined);

    const forbidden403 = mapSupabaseAuthError({
      status: 403,
      message: 'Email sending is not permitted for this address',
    });
    assert.equal(forbidden403.message, 'auth_err_email_send_forbidden');
    assert.equal(forbidden403.status, 403);
    assert.equal(forbidden403.retryAfterSeconds, undefined);

    assert.equal(parseRetryAfterSeconds({ retryAfter: '15' }, ''), 15);
    assert.equal(parseRetryAfterSeconds({}, 'Try again later'), undefined);
  });

  it('9. Maps confirmation resend rate-limit (with wait seconds) and HTTP 403 accurately', async () => {
    const rateLimitedClient = createMockSupabaseAuthClient({
      resendError: {
        status: 429,
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 37 seconds.',
      },
    });
    await assert.rejects(
      () => resendConfirmationEmail('user@example.com', 'https://app.example.com', rateLimitedClient.client),
      (err: unknown) =>
        err instanceof AuthMappedError &&
        err.message === 'auth_err_email_rate_limit' &&
        err.status === 429 &&
        err.retryAfterSeconds === 37
    );

    const forbiddenClient = createMockSupabaseAuthClient({
      resendError: {
        status: 403,
        message: 'Forbidden',
      },
    });
    await assert.rejects(
      () => resendConfirmationEmail('user@example.com', 'https://app.example.com', forbiddenClient.client),
      (err: unknown) =>
        err instanceof AuthMappedError &&
        err.message === 'auth_err_email_send_forbidden' &&
        err.status === 403
    );
  });

  it('10. Preserves all profile preferences, scan records, and 4-locale translation key parity', async () => {
    const email = `preserve-${Date.now()}@example.com`;
    const rich = makeRichProfile('Original Name');
    const created = await registerAccount({
      name: 'Original Name',
      email,
      password: 'Password123!',
      initialProfile: rich,
    });

    const scan = createScanResult({
      rawText: 'Product: Almond Milk\nIngredients: Water, Almonds, Sugar\nBest Before: 12/2027',
      source: 'manual',
      profile: rich,
      fallbackName: 'Almond Milk',
    });
    saveAccountHistory(created.id, [scan]);

    const { client } = createMockSupabaseAuthClient({ userId: created.id, email });
    const result = await updateAccountDisplayName({
      user: created,
      name: 'Updated Name',
      currentProfile: rich,
      isOnline: true,
      clientOverride: client,
      upsertProfileOverride: async () => true,
    });

    assert.equal(result.profile.name, 'Updated Name');
    assert.deepEqual(result.profile.allergies, rich.allergies);
    assert.deepEqual(result.profile.diets, rich.diets);
    assert.deepEqual(result.profile.health, rich.health);
    assert.deepEqual(result.profile.customPreferences, rich.customPreferences);
    assert.equal(result.profile.language, rich.language);
    assert.equal(result.profile.syncConsent, rich.syncConsent);

    const historyAfter = loadAccountHistory(created.id);
    assert.equal(historyAfter.length, 1);
    assert.equal(historyAfter[0].id, scan.id);
    assert.equal(historyAfter[0].productName, scan.productName);

    const enKeys = flattenKeys(en as unknown as Record<string, unknown>);
    assert.deepEqual(flattenKeys(hi as unknown as Record<string, unknown>), enKeys);
    assert.deepEqual(flattenKeys(kn as unknown as Record<string, unknown>), enKeys);
    assert.deepEqual(flattenKeys(ta as unknown as Record<string, unknown>), enKeys);
  });
});
