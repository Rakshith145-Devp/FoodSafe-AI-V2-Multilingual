import {
  hasIndexedDb,
  idbGetAccounts,
  idbGetMeta,
  idbGetProfile,
  idbGetScans,
  idbPutAccount,
  idbReplaceScansForOwner,
  idbSaveProfile,
  idbSetMeta,
  type StoredAccountRecord,
} from '@/lib/idb';
import { mergeProfiles, normalizeProfile } from '@/lib/profileBuilder';
import {
  DEFAULT_PROFILE,
  HISTORY_LIMIT,
  hasPendingProfileSyncAsync,
  setPendingProfileSync,
} from '@/lib/storage';
import {
  fetchCloudProfile,
  fetchCloudScans,
  getSupabaseClient,
  hydrateSupabasePublicConfig,
  isSupabaseConfigured,
  mergeScanHistories,
  upsertCloudProfile,
} from '@/lib/supabase';
import { prepareScanForSave } from '@/lib/sync';
import type { AuthUser, Profile, ScanResult } from '@/types';

const LEGACY_ACCOUNTS_KEY = 'foodsafe.accounts';
const LEGACY_SESSION_KEY = 'foodsafe.session';
const SESSION_USER_KEY = 'foodsafe.active_user_id';

interface VolatileStore {
  accounts: StoredAccountRecord[];
  activeUserId: string | null;
  profiles: Map<string, Profile>;
  histories: Map<string, ScanResult[]>;
}

const memoryByStorage = new WeakMap<object, VolatileStore>();
const browserStore: VolatileStore = {
  accounts: [],
  activeUserId: null,
  profiles: new Map(),
  histories: new Map(),
};

function getVolatileStore(): VolatileStore {
  if (!hasIndexedDb() && typeof localStorage === 'object' && localStorage !== null) {
    let entry = memoryByStorage.get(localStorage);
    if (!entry) {
      entry = {
        accounts: [],
        activeUserId: null,
        profiles: new Map(),
        histories: new Map(),
      };
      memoryByStorage.set(localStorage, entry);
    }
    return entry;
  }
  return browserStore;
}

function accountProfileKey(userId: string): string {
  return `foodsafe.account.${userId}.profile`;
}

function accountHistoryKey(userId: string): string {
  return `foodsafe.account.${userId}.history`;
}

async function hashPasswordPbkdf2(password: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: enc.encode(salt),
          iterations: 100_000,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      return Array.from(new Uint8Array(bits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // fall through to SHA-256 digest if PBKDF2 is unavailable
    }
  }
  return hashPasswordLegacySha256(password, salt);
}

async function hashPasswordLegacySha256(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let acc = 2166136261;
  for (let i = 0; i < data.length; i++) {
    acc ^= data[i];
    acc = Math.imul(acc, 16777619);
  }
  return (acc >>> 0).toString(16);
}

function generateSalt(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function setActiveSessionId(userId: string | null): void {
  const store = getVolatileStore();
  store.activeUserId = userId;
  if (typeof sessionStorage !== 'undefined') {
    try {
      if (userId) sessionStorage.setItem(SESSION_USER_KEY, userId);
      else sessionStorage.removeItem(SESSION_USER_KEY);
    } catch {
      // ignore
    }
  }
  if (hasIndexedDb()) {
    void idbSetMeta('activeUserId', userId);
  }
}

export async function cacheSupabaseUserLocally(user: AuthUser): Promise<void> {
  const store = getVolatileStore();
  const existingIdx = store.accounts.findIndex((a) => a.id === user.id);
  const record: StoredAccountRecord = {
    id: user.id,
    name: user.name,
    email: user.email,
    salt: '',
    passwordHash: '',
    createdAt: user.createdAt,
  };
  if (existingIdx >= 0) {
    store.accounts[existingIdx] = record;
  } else {
    store.accounts = [...store.accounts, record];
  }
  if (hasIndexedDb()) {
    await idbPutAccount(record);
  }
  setActiveSessionId(user.id);
}

export function getAuthRedirectUrl(originOverride?: string): string | undefined {
  const candidates: string[] = [];
  if (typeof originOverride === 'string' && originOverride.trim()) {
    candidates.push(originOverride.trim());
  }
  if (typeof window !== 'undefined' && typeof window.location?.origin === 'string') {
    candidates.push(window.location.origin);
  }
  const envSiteUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (typeof import.meta.env.VITE_PUBLIC_SITE_URL === 'string' && import.meta.env.VITE_PUBLIC_SITE_URL) ||
        (typeof import.meta.env.VITE_APP_URL === 'string' && import.meta.env.VITE_APP_URL) ||
        ''
      : '';
  if (envSiteUrl.trim()) {
    candidates.push(envSiteUrl.trim());
  }

  for (const raw of candidates) {
    if (!raw || raw === 'null') continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid URL candidate
    }
  }
  return undefined;
}

export interface AuthCallbackUrlInfo {
  rawUrl: string;
  kind: 'none' | 'error' | 'token_hash' | 'code' | 'implicit';
  type: string;
  code: string;
  tokenHash: string;
  hasAccessToken: boolean;
  hasError: boolean;
  errorCode: string;
  errorDescription: string;
}

export interface AuthCallbackOutcome {
  status: 'none' | 'confirmed' | 'recovery' | 'error';
  errorCode?: string;
}

const AUTH_CALLBACK_QUERY_KEYS = [
  'code',
  'flow_id',
  'token_hash',
  'type',
  'error',
  'error_code',
  'error_description',
];

const AUTH_CALLBACK_HASH_KEYS = [
  'access_token',
  'refresh_token',
  'expires_in',
  'expires_at',
  'token_type',
  'provider_token',
  'provider_refresh_token',
  'type',
  'error',
  'error_code',
  'error_description',
];

export function inspectAuthCallbackUrl(href: string): AuthCallbackUrlInfo {
  const empty: AuthCallbackUrlInfo = {
    rawUrl: href,
    kind: 'none',
    type: '',
    code: '',
    tokenHash: '',
    hasAccessToken: false,
    hasError: false,
    errorCode: '',
    errorDescription: '',
  };
  if (!href) return empty;
  try {
    const parsed = new URL(href);
    const search = parsed.searchParams;
    const rawHash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
    const hash = new URLSearchParams(rawHash);

    const getParam = (key: string) => (search.get(key) ?? hash.get(key) ?? '').trim();

    const type = getParam('type').toLowerCase();
    const code = (search.get('code') ?? '').trim();
    const tokenHash = getParam('token_hash');
    const hasAccessToken = Boolean((hash.get('access_token') ?? '').trim());
    const errParam = getParam('error');
    const errorCode = getParam('error_code').toLowerCase();
    const errorDescription = getParam('error_description');
    const hasError = Boolean(errParam || errorCode || errorDescription);

    let kind: AuthCallbackUrlInfo['kind'] = 'none';
    if (hasError) kind = 'error';
    else if (tokenHash) kind = 'token_hash';
    else if (code) kind = 'code';
    else if (hasAccessToken) kind = 'implicit';

    return {
      rawUrl: href,
      kind,
      type,
      code,
      tokenHash,
      hasAccessToken,
      hasError,
      errorCode,
      errorDescription,
    };
  } catch {
    return empty;
  }
}

export function cleanAuthParamsFromUrl(): void {
  if (typeof window === 'undefined' || !window.location?.href || !window.history?.replaceState) {
    return;
  }
  try {
    const url = new URL(window.location.href);
    let changed = false;

    for (const key of AUTH_CALLBACK_QUERY_KEYS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }

    if (url.hash && url.hash.length > 1) {
      const hashParams = new URLSearchParams(url.hash.slice(1));
      if (AUTH_CALLBACK_HASH_KEYS.some((key) => hashParams.has(key))) {
        url.hash = '';
        changed = true;
      }
    }

    if (changed) {
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore URL cleanup failures
  }
}

function extractSupabaseErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const rec = err as {
    code?: unknown;
    error_code?: unknown;
    details?: { code?: unknown } | null;
  };
  if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim().toLowerCase();
  if (typeof rec.error_code === 'string' && rec.error_code.trim()) return rec.error_code.trim().toLowerCase();
  if (rec.details && typeof rec.details === 'object' && typeof rec.details.code === 'string' && rec.details.code.trim()) {
    return rec.details.code.trim().toLowerCase();
  }
  return '';
}

export const DEFAULT_LOCAL_EMAIL_COOLDOWN_SECONDS = 60;

export class AuthMappedError extends Error {
  status?: number;
  supabaseCode?: string;
  retryAfterSeconds?: number;

  constructor(
    code: string,
    meta?: { status?: number; supabaseCode?: string; retryAfterSeconds?: number }
  ) {
    super(code);
    this.name = 'AuthMappedError';
    this.status = meta?.status;
    this.supabaseCode = meta?.supabaseCode;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
  }
}

function extractSupabaseErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

export function parseRetryAfterSeconds(err: unknown, message = ''): number | undefined {
  if (err && typeof err === 'object') {
    const rec = err as { retry_after?: unknown; retryAfter?: unknown };
    const candidate = rec.retry_after ?? rec.retryAfter;
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return Math.ceil(candidate);
    }
    if (typeof candidate === 'string' && /^\d+$/.test(candidate.trim())) {
      const parsed = Number(candidate.trim());
      if (parsed > 0) return parsed;
    }
  }
  const match = message.match(/after\s+(\d+)\s*seconds?/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

export function mapSupabaseAuthError(err: unknown): AuthMappedError {
  const code = extractSupabaseErrorCode(err);
  const status = extractSupabaseErrorStatus(err);
  const msg =
    err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : '';
  const lower = msg.toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(err, msg);
  const meta = {
    ...(status !== undefined ? { status } : {}),
    ...(code ? { supabaseCode: code } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };

  if (
    code === 'email_not_confirmed' ||
    code === 'provider_email_needs_verification' ||
    lower.includes('email not confirmed') ||
    lower.includes('email_not_confirmed') ||
    lower.includes('confirm your email')
  ) {
    return new AuthMappedError('auth_err_email_unconfirmed', meta);
  }
  if (
    code === 'otp_expired' ||
    code === 'flow_state_expired' ||
    code === 'flow_state_not_found' ||
    code === 'pkce_code_verifier_not_found' ||
    lower.includes('otp_expired') ||
    lower.includes('email link is invalid or has expired')
  ) {
    return new AuthMappedError('auth_err_confirmation_link_invalid', meta);
  }
  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    lower.includes('already registered') ||
    lower.includes('user already exists')
  ) {
    return new AuthMappedError('auth_err_exists', meta);
  }
  if (
    code === 'invalid_credentials' ||
    lower.includes('invalid login credentials') ||
    lower.includes('invalid credentials')
  ) {
    return new AuthMappedError('auth_err_invalid_credentials', meta);
  }
  if (
    code === 'weak_password' ||
    (lower.includes('password') && (lower.includes('6') || lower.includes('weak') || lower.includes('short')))
  ) {
    return new AuthMappedError('auth_err_password', meta);
  }
  if (
    code === 'over_email_send_rate_limit' ||
    lower.includes('email rate limit') ||
    lower.includes('for security purposes, you can only request this after')
  ) {
    return new AuthMappedError('auth_err_email_rate_limit', meta);
  }
  if (
    code === 'over_request_rate_limit' ||
    status === 429 ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return new AuthMappedError('auth_err_rate_limit', meta);
  }
  if (status === 403) {
    return new AuthMappedError('auth_err_email_send_forbidden', meta);
  }
  if (lower.includes('network') || lower.includes('fetch') || lower.includes('failed to fetch')) {
    return new AuthMappedError('auth_err_offline', meta);
  }
  return new AuthMappedError('auth_err_generic', meta);
}

function mapSupabaseUser(u: {
  id: string;
  email?: string;
  created_at?: string;
  user_metadata?: Record<string, unknown>;
}): AuthUser {
  const metaName =
    typeof u.user_metadata?.full_name === 'string' && u.user_metadata.full_name.trim()
      ? u.user_metadata.full_name.trim()
      : '';
  const email = (u.email ?? '').trim().toLowerCase();
  const fallbackName = email ? email.split('@')[0] : 'FoodSafe User';
  return {
    id: u.id,
    name: metaName || fallbackName,
    email,
    createdAt: u.created_at ?? new Date().toISOString(),
  };
}

export async function hydrateAuthFromIdb(): Promise<{
  user: AuthUser | null;
  profile: Profile | null;
  history: ScanResult[];
  isSupabaseCached: boolean;
}> {
  if (!hasIndexedDb()) {
    const user = loadCurrentUser();
    const store = getVolatileStore();
    const matched = user ? store.accounts.find((a) => a.id === user.id) : undefined;
    return {
      user,
      profile: user ? loadAccountProfile(user.id) : null,
      history: user ? loadAccountHistory(user.id) : [],
      isSupabaseCached: Boolean(matched && !matched.passwordHash),
    };
  }

  const store = getVolatileStore();
  const accounts = await idbGetAccounts();
  let activeId = await idbGetMeta<string | null>('activeUserId');

  try {
    const legacyRaw = localStorage.getItem(LEGACY_ACCOUNTS_KEY);
    if (legacyRaw) {
      const legacyAccounts = JSON.parse(legacyRaw) as StoredAccountRecord[];
      for (const acc of legacyAccounts) {
        if (!accounts.some((existing) => existing.id === acc.id)) {
          const record: StoredAccountRecord = {
            ...acc,
            hashAlg: acc.hashAlg ?? 'sha256',
          };
          await idbPutAccount(record);
          accounts.push(record);
        }
        const legacyProfileRaw = localStorage.getItem(accountProfileKey(acc.id));
        if (legacyProfileRaw) {
          await idbSaveProfile(acc.id, JSON.parse(legacyProfileRaw) as Profile);
        }
        const legacyHistoryRaw = localStorage.getItem(accountHistoryKey(acc.id));
        if (legacyHistoryRaw) {
          await idbReplaceScansForOwner(acc.id, JSON.parse(legacyHistoryRaw) as ScanResult[]);
        }
      }
      localStorage.removeItem(LEGACY_ACCOUNTS_KEY);
    }
    const legacySession = localStorage.getItem(LEGACY_SESSION_KEY);
    if (legacySession && !activeId) {
      activeId = legacySession;
      await idbSetMeta('activeUserId', activeId);
    }
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // ignore migration parse failures
  }

  store.accounts = accounts;
  if (!activeId && typeof sessionStorage !== 'undefined') {
    try {
      activeId = sessionStorage.getItem(SESSION_USER_KEY);
    } catch {
      activeId = null;
    }
  }
  store.activeUserId = activeId ?? null;

  const matched = store.accounts.find((a) => a.id === store.activeUserId) ?? null;
  if (!matched) {
    return { user: null, profile: null, history: [], isSupabaseCached: false };
  }

  const [acctProfile, acctHistory] = await Promise.all([
    idbGetProfile(matched.id),
    idbGetScans(matched.id),
  ]);

  if (acctProfile) store.profiles.set(matched.id, acctProfile);
  store.histories.set(matched.id, acctHistory);

  return {
    user: {
      id: matched.id,
      name: matched.name,
      email: matched.email,
      createdAt: matched.createdAt,
    },
    profile: acctProfile,
    history: acctHistory,
    isSupabaseCached: !matched.passwordHash,
  };
}

export function loadCurrentUser(): AuthUser | null {
  const store = getVolatileStore();
  let activeId = store.activeUserId;
  if (!activeId && typeof sessionStorage !== 'undefined') {
    try {
      activeId = sessionStorage.getItem(SESSION_USER_KEY);
    } catch {
      activeId = null;
    }
  }
  if (!activeId) return null;
  const acc = store.accounts.find((a) => a.id === activeId);
  if (!acc) return null;
  return {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    createdAt: acc.createdAt,
  };
}

export async function registerAccount(input: {
  name: string;
  email: string;
  password: string;
  initialProfile?: Profile;
  initialHistory?: ScanResult[];
}): Promise<AuthUser> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (name.length < 2) {
    throw new Error('auth_err_name');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('auth_err_email');
  }
  if (password.length < 6) {
    throw new Error('auth_err_password');
  }

  const store = getVolatileStore();
  if (hasIndexedDb() && store.accounts.length === 0) {
    store.accounts = await idbGetAccounts();
  }

  if (store.accounts.some((a) => a.email === email)) {
    throw new Error('auth_err_exists');
  }

  const id = 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const salt = generateSalt();
  const passwordHash = await hashPasswordPbkdf2(password, salt);
  const createdAt = new Date().toISOString();

  const newAccount: StoredAccountRecord = {
    id,
    name,
    email,
    salt,
    passwordHash,
    hashAlg: 'pbkdf2-sha256',
    createdAt,
  };

  store.accounts = [...store.accounts, newAccount];
  if (hasIndexedDb()) {
    await idbPutAccount(newAccount);
  }
  setActiveSessionId(id);

  const profileToSave: Profile = {
    ...(input.initialProfile ?? DEFAULT_PROFILE),
    name,
  };
  saveAccountProfile(id, profileToSave);
  saveAccountHistory(id, (input.initialHistory ?? []).slice(0, HISTORY_LIMIT));

  return { id, name, email, createdAt };
}

export async function signInAccount(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (!email || !password) {
    throw new Error('auth_err_invalid_credentials');
  }

  const store = getVolatileStore();
  if (hasIndexedDb() && store.accounts.length === 0) {
    store.accounts = await idbGetAccounts();
  }

  const match = store.accounts.find((a) => a.email === email);
  if (!match || !match.passwordHash) {
    throw new Error('auth_err_invalid_credentials');
  }

  const computedHash =
    match.hashAlg === 'pbkdf2-sha256'
      ? await hashPasswordPbkdf2(password, match.salt)
      : await hashPasswordLegacySha256(password, match.salt);

  if (computedHash !== match.passwordHash) {
    throw new Error('auth_err_invalid_credentials');
  }

  setActiveSessionId(match.id);

  if (hasIndexedDb()) {
    const [acctProfile, acctHistory] = await Promise.all([
      idbGetProfile(match.id),
      idbGetScans(match.id),
    ]);
    if (acctProfile) store.profiles.set(match.id, acctProfile);
    store.histories.set(match.id, acctHistory);
  }

  return {
    id: match.id,
    name: match.name,
    email: match.email,
    createdAt: match.createdAt,
  };
}

export function signOutAccount(): void {
  setActiveSessionId(null);
}

export async function registerWithSupabase(input: {
  name: string;
  email: string;
  password: string;
  initialProfile?: Profile;
  initialHistory?: ScanResult[];
}): Promise<{ user: AuthUser | null; needsEmailConfirmation: boolean; profile: Profile; history: ScanResult[] }> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (name.length < 2) throw new Error('auth_err_name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('auth_err_email');
  if (password.length < 6) throw new Error('auth_err_password');

  await hydrateSupabasePublicConfig();
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured()) {
    const localUser = await registerAccount(input);
    return {
      user: localUser,
      needsEmailConfirmation: false,
      profile: { ...(input.initialProfile ?? DEFAULT_PROFILE), name },
      history: (input.initialHistory ?? []).slice(0, HISTORY_LIMIT),
    };
  }

  const redirectTo = getAuthRedirectUrl();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: name },
      ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
    },
  });

  if (error) {
    throw mapSupabaseAuthError(error);
  }

  if (!data.user) {
    throw new Error('auth_err_generic');
  }

  const profileToSave: Profile = {
    ...(input.initialProfile ?? DEFAULT_PROFILE),
    name,
  };

  if (!data.session) {
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('auth_err_exists');
    }
    return {
      user: null,
      needsEmailConfirmation: true,
      profile: profileToSave,
      history: input.initialHistory ?? [],
    };
  }

  const authUser = mapSupabaseUser(data.user);
  await cacheSupabaseUserLocally(authUser);

  const migratedHistory = (input.initialHistory ?? [])
    .slice(0, HISTORY_LIMIT)
    .map((item) => prepareScanForSave(item, { ownerId: authUser.id, syncConsent: Boolean(profileToSave.syncConsent) }));

  await upsertCloudProfile(authUser.id, profileToSave);
  saveAccountProfile(authUser.id, profileToSave);
  saveAccountHistory(authUser.id, migratedHistory);

  return {
    user: authUser,
    needsEmailConfirmation: false,
    profile: profileToSave,
    history: migratedHistory,
  };
}

export async function signInWithSupabase(input: {
  email: string;
  password: string;
  fallbackProfile?: Profile;
}): Promise<{ user: AuthUser; profile: Profile; history: ScanResult[] }> {
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (!email || !password) {
    throw new Error('auth_err_invalid_credentials');
  }

  await hydrateSupabasePublicConfig();
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured()) {
    const localUser = await signInAccount({ email, password });
    return {
      user: localUser,
      profile: loadAccountProfile(localUser.id) ?? input.fallbackProfile ?? { ...DEFAULT_PROFILE, name: localUser.name },
      history: loadAccountHistory(localUser.id),
    };
  }

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    throw mapSupabaseAuthError(error);
  }
  if (data.user && !data.session) {
    throw new Error('auth_err_email_unconfirmed');
  }
  if (!data.user || !data.session) {
    throw new Error('auth_err_invalid_credentials');
  }

  const authUser = mapSupabaseUser(data.user);
  await cacheSupabaseUserLocally(authUser);

  const localProfile = hasIndexedDb() ? await idbGetProfile(authUser.id) : loadAccountProfile(authUser.id);
  const localHistory = hasIndexedDb() ? await idbGetScans(authUser.id) : loadAccountHistory(authUser.id);
  const pendingLocalEdits = await hasPendingProfileSyncAsync(authUser.id);

  const cloudProfile = await fetchCloudProfile(authUser.id);
  let effectiveProfile: Profile;
  if (cloudProfile && localProfile) {
    effectiveProfile = mergeProfiles(localProfile, cloudProfile, pendingLocalEdits);
    if (!effectiveProfile.name) {
      effectiveProfile = { ...effectiveProfile, name: cloudProfile.name || authUser.name };
    }
  } else if (cloudProfile) {
    effectiveProfile = normalizeProfile({ ...DEFAULT_PROFILE, ...cloudProfile, name: cloudProfile.name || authUser.name });
  } else {
    effectiveProfile = normalizeProfile(
      localProfile ?? { ...(input.fallbackProfile ?? DEFAULT_PROFILE), name: authUser.name }
    );
  }

  if (!cloudProfile || pendingLocalEdits) {
    const ok = await upsertCloudProfile(authUser.id, effectiveProfile);
    if (ok && pendingLocalEdits) {
      setPendingProfileSync(authUser.id, false);
    }
  }

  const mergedHistory = effectiveProfile.syncConsent
    ? mergeScanHistories(
        localHistory,
        await fetchCloudScans(data.session.access_token, effectiveProfile)
      ).slice(0, HISTORY_LIMIT)
    : localHistory;

  saveAccountProfile(authUser.id, effectiveProfile);
  saveAccountHistory(authUser.id, mergedHistory);

  return {
    user: authUser,
    profile: effectiveProfile,
    history: mergedHistory,
  };
}

let cachedCallbackUrl: string | null = null;
let cachedCallbackPromise: Promise<AuthCallbackOutcome> | null = null;

export function resetAuthCallbackCacheForTest(): void {
  cachedCallbackUrl = null;
  cachedCallbackPromise = null;
}

export async function processAuthCallbackFromUrl(
  initialInfo?: AuthCallbackUrlInfo,
  clientOverride?: ReturnType<typeof getSupabaseClient>
): Promise<AuthCallbackOutcome> {
  const info =
    initialInfo ??
    (typeof window !== 'undefined' && window.location?.href
      ? inspectAuthCallbackUrl(window.location.href)
      : inspectAuthCallbackUrl(''));

  if (info.kind === 'none') {
    return { status: 'none' };
  }

  if (!clientOverride && cachedCallbackPromise && cachedCallbackUrl === info.rawUrl) {
    return cachedCallbackPromise;
  }

  const run = async (): Promise<AuthCallbackOutcome> => {
    if (!clientOverride) {
      await hydrateSupabasePublicConfig();
    }
    const client = clientOverride ?? getSupabaseClient();
    if (!client) {
      return { status: 'none' };
    }

    const { data: sessionData, error: sessionErr } = await client.auth.getSession();

    if (info.hasError) {
      cleanAuthParamsFromUrl();
      const code = mapSupabaseAuthError({
        code: info.errorCode,
        message: info.errorDescription,
      }).message;
      return {
        status: 'error',
        errorCode: code === 'auth_err_generic' ? 'auth_err_confirmation_link_invalid' : code,
      };
    }

    if (info.tokenHash) {
      if (!sessionData.session) {
        const otpType =
          info.type === 'recovery'
            ? 'recovery'
            : info.type === 'email_change'
              ? 'email_change'
              : info.type === 'magiclink'
                ? 'magiclink'
                : info.type === 'signup'
                  ? 'signup'
                  : 'email';
        const { error: otpError } = await client.auth.verifyOtp({
          token_hash: info.tokenHash,
          type: otpType,
        });
        cleanAuthParamsFromUrl();
        if (otpError) {
          const mapped = mapSupabaseAuthError(otpError).message;
          return {
            status: 'error',
            errorCode: mapped === 'auth_err_generic' ? 'auth_err_confirmation_link_invalid' : mapped,
          };
        }
      } else {
        cleanAuthParamsFromUrl();
      }
      return { status: info.type === 'recovery' ? 'recovery' : 'confirmed' };
    }

    if (info.code) {
      if (!sessionData.session) {
        const { data: exchanged, error: exchangeError } = await client.auth.exchangeCodeForSession(info.code);
        cleanAuthParamsFromUrl();
        if (exchangeError || !exchanged.session) {
          const mapped = mapSupabaseAuthError(exchangeError).message;
          return {
            status: 'error',
            errorCode: mapped === 'auth_err_generic' ? 'auth_err_confirmation_link_invalid' : mapped,
          };
        }
      } else {
        cleanAuthParamsFromUrl();
      }
      return { status: info.type === 'recovery' ? 'recovery' : 'confirmed' };
    }

    if (info.hasAccessToken) {
      cleanAuthParamsFromUrl();
      if (sessionErr) {
        const mapped = mapSupabaseAuthError(sessionErr).message;
        return {
          status: 'error',
          errorCode: mapped === 'auth_err_generic' ? 'auth_err_confirmation_link_invalid' : mapped,
        };
      }
      if (!sessionData.session) {
        return { status: 'error', errorCode: 'auth_err_confirmation_link_invalid' };
      }
      return { status: info.type === 'recovery' ? 'recovery' : 'confirmed' };
    }

    return { status: 'none' };
  };

  if (clientOverride) {
    return run();
  }

  cachedCallbackUrl = info.rawUrl;
  cachedCallbackPromise = run();
  return cachedCallbackPromise;
}

export async function resendConfirmationEmail(
  emailInput: string,
  originOverride?: string,
  clientOverride?: ReturnType<typeof getSupabaseClient>
): Promise<void> {
  const email = emailInput.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('auth_err_email');
  }
  if (!clientOverride) {
    await hydrateSupabasePublicConfig();
  }
  const client = clientOverride ?? getSupabaseClient();
  if (!client || (!clientOverride && !isSupabaseConfigured())) {
    throw new Error('auth_err_cloud_required');
  }
  const emailRedirectTo = getAuthRedirectUrl(originOverride);
  const { error } = await client.auth.resend({
    type: 'signup',
    email,
    ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
  });
  if (error) {
    throw mapSupabaseAuthError(error);
  }
}

export async function restoreSupabaseSession(fallbackProfile: Profile): Promise<{
  user: AuthUser;
  profile: Profile;
  history: ScanResult[];
  accessToken: string;
} | null> {
  await hydrateSupabasePublicConfig();
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured()) return null;

  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.user) return null;

    const authUser = mapSupabaseUser(data.session.user);
    await cacheSupabaseUserLocally(authUser);

    const localProfile = hasIndexedDb() ? await idbGetProfile(authUser.id) : loadAccountProfile(authUser.id);
    const localHistory = hasIndexedDb() ? await idbGetScans(authUser.id) : loadAccountHistory(authUser.id);

    const isNavOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const pendingLocalEdits = await hasPendingProfileSyncAsync(authUser.id);
    let effectiveProfile = normalizeProfile(
      localProfile ?? { ...fallbackProfile, name: fallbackProfile.name || authUser.name }
    );
    let mergedHistory = localHistory;

    if (isNavOnline) {
      const cloudProfile = await fetchCloudProfile(authUser.id);
      if (cloudProfile) {
        effectiveProfile = localProfile
          ? mergeProfiles(localProfile, cloudProfile, pendingLocalEdits)
          : normalizeProfile({ ...DEFAULT_PROFILE, ...cloudProfile, name: cloudProfile.name || authUser.name });
        if (!effectiveProfile.name) {
          effectiveProfile = { ...effectiveProfile, name: cloudProfile.name || authUser.name };
        }
      }
      if (pendingLocalEdits || !cloudProfile) {
        const pushed = await upsertCloudProfile(authUser.id, effectiveProfile);
        if (pushed && pendingLocalEdits) {
          setPendingProfileSync(authUser.id, false);
        }
      }
      if (effectiveProfile.syncConsent) {
        const cloudHistory = await fetchCloudScans(data.session.access_token, effectiveProfile);
        mergedHistory = mergeScanHistories(localHistory, cloudHistory).slice(0, HISTORY_LIMIT);
      }
    }

    saveAccountProfile(authUser.id, effectiveProfile);
    saveAccountHistory(authUser.id, mergedHistory);

    return {
      user: authUser,
      profile: effectiveProfile,
      history: mergedHistory,
      accessToken: data.session.access_token,
    };
  } catch {
    return null;
  }
}

export async function signOutWithSupabase(): Promise<void> {
  signOutAccount();
  const client = getSupabaseClient();
  if (client && isSupabaseConfigured()) {
    try {
      await client.auth.signOut();
    } catch {
      // still keep local session pointer cleared when offline
    }
  }
  signOutAccount();
}

export async function requestPasswordReset(emailInput: string): Promise<void> {
  const email = emailInput.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('auth_err_email');
  }
  await hydrateSupabasePublicConfig();
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured()) {
    throw new Error('auth_err_cloud_required');
  }
  const redirectTo = getAuthRedirectUrl();
  const { error } = await client.auth.resetPasswordForEmail(
    email,
    redirectTo ? { redirectTo } : undefined
  );
  if (error) {
    throw mapSupabaseAuthError(error);
  }
}

export async function updatePasswordForSession(newPassword: string): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('auth_err_password');
  }
  const client = getSupabaseClient();
  if (!client || !isSupabaseConfigured()) {
    throw new Error('auth_err_cloud_required');
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) {
    throw mapSupabaseAuthError(error);
  }
}

export interface UpdateAccountNameResult {
  user: AuthUser;
  profile: Profile;
  authMetadataSynced: boolean;
  cloudProfileSynced: boolean;
}

export async function updateAccountDisplayName(input: {
  user: AuthUser;
  name: string;
  currentProfile: Profile;
  isOnline?: boolean;
  clientOverride?: ReturnType<typeof getSupabaseClient>;
  upsertProfileOverride?: (userId: string, profile: Profile) => Promise<boolean>;
}): Promise<UpdateAccountNameResult> {
  const trimmed = input.name.trim();
  if (trimmed.length < 2) {
    throw new AuthMappedError('auth_err_name');
  }
  if (trimmed.length > 120) {
    throw new AuthMappedError('auth_err_name_too_long');
  }

  const isOnline = input.isOnline ?? (typeof navigator === 'undefined' ? true : navigator.onLine);
  const client = input.clientOverride ?? getSupabaseClient();
  const useCloud = Boolean(input.clientOverride || (client && isSupabaseConfigured()));
  const upsertFn = input.upsertProfileOverride ?? upsertCloudProfile;

  const updatedProfile: Profile = normalizeProfile({
    ...input.currentProfile,
    name: trimmed,
  });
  const updatedUser: AuthUser = {
    ...input.user,
    name: trimmed,
  };

  if (useCloud && client) {
    if (!isOnline) {
      throw new AuthMappedError('auth_err_offline');
    }
    const { data, error } = await client.auth.updateUser({
      data: { full_name: trimmed },
    });
    if (error) {
      throw mapSupabaseAuthError(error);
    }

    const syncedUser = data?.user
      ? { ...mapSupabaseUser(data.user), name: trimmed }
      : updatedUser;

    const cloudProfileSynced = await upsertFn(syncedUser.id, updatedProfile);
    setPendingProfileSync(syncedUser.id, !cloudProfileSynced);

    await cacheSupabaseUserLocally(syncedUser);
    saveAccountProfile(syncedUser.id, updatedProfile);

    return {
      user: syncedUser,
      profile: updatedProfile,
      authMetadataSynced: true,
      cloudProfileSynced,
    };
  }

  // Local-only fallback: preserve existing passwordHash / salt / hashAlg on stored account
  const store = getVolatileStore();
  if (hasIndexedDb() && store.accounts.length === 0) {
    store.accounts = await idbGetAccounts();
  }
  const existingIdx = store.accounts.findIndex((a) => a.id === input.user.id);
  if (existingIdx >= 0) {
    const updatedRecord: StoredAccountRecord = {
      ...store.accounts[existingIdx],
      name: trimmed,
    };
    const nextAccounts = [...store.accounts];
    nextAccounts[existingIdx] = updatedRecord;
    store.accounts = nextAccounts;
    if (hasIndexedDb()) {
      await idbPutAccount(updatedRecord);
    }
  }
  saveAccountProfile(input.user.id, updatedProfile);

  return {
    user: updatedUser,
    profile: updatedProfile,
    authMetadataSynced: false,
    cloudProfileSynced: false,
  };
}

export function loadAccountProfile(userId: string): Profile | null {
  const store = getVolatileStore();
  const cached = store.profiles.get(userId);
  if (cached) return normalizeProfile({ ...DEFAULT_PROFILE, ...cached });

  try {
    const raw = localStorage.getItem(accountProfileKey(userId));
    if (!raw) return null;
    const parsed = normalizeProfile({ ...DEFAULT_PROFILE, ...(JSON.parse(raw) as Profile) });
    store.profiles.set(userId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveAccountProfile(userId: string, profile: Profile): void {
  const normalized = normalizeProfile(profile);
  const store = getVolatileStore();
  store.profiles.set(userId, normalized);
  if (hasIndexedDb()) {
    void idbSaveProfile(userId, normalized);
  } else {
    try {
      localStorage.setItem(accountProfileKey(userId), JSON.stringify(normalized));
    } catch {
      // ignore quota
    }
  }
}

export function loadAccountHistory(userId: string): ScanResult[] {
  const store = getVolatileStore();
  const cached = store.histories.get(userId);
  if (cached) return cached;

  try {
    const raw = localStorage.getItem(accountHistoryKey(userId));
    const parsed = raw ? (JSON.parse(raw) as ScanResult[]) : [];
    store.histories.set(userId, parsed);
    return parsed;
  } catch {
    return [];
  }
}

export function saveAccountHistory(userId: string, items: ScanResult[]): void {
  const sliced = items.slice(0, HISTORY_LIMIT);
  const store = getVolatileStore();
  store.histories.set(userId, sliced);
  if (hasIndexedDb()) {
    void idbReplaceScansForOwner(userId, sliced);
  } else {
    try {
      localStorage.setItem(accountHistoryKey(userId), JSON.stringify(sliced));
    } catch {
      // ignore quota
    }
  }
}
