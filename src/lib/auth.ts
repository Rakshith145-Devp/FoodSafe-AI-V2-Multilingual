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
import { DEFAULT_PROFILE, HISTORY_LIMIT } from '@/lib/storage';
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

export async function hydrateAuthFromIdb(): Promise<{
  user: AuthUser | null;
  profile: Profile | null;
  history: ScanResult[];
}> {
  if (!hasIndexedDb()) {
    const user = loadCurrentUser();
    return {
      user,
      profile: user ? loadAccountProfile(user.id) : null,
      history: user ? loadAccountHistory(user.id) : [],
    };
  }

  const store = getVolatileStore();
  const accounts = await idbGetAccounts();
  let activeId = await idbGetMeta<string | null>('activeUserId');

  // Migrate any legacy pre-V2.1 localStorage account directory cleanly into IndexedDB,
  // then clear legacy credential/session entries from localStorage.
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
    return { user: null, profile: null, history: [] };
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
    name: input.initialProfile?.name?.trim() ? input.initialProfile.name : name,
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
  if (!match) {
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

export function loadAccountProfile(userId: string): Profile | null {
  const store = getVolatileStore();
  const cached = store.profiles.get(userId);
  if (cached) return { ...DEFAULT_PROFILE, ...cached };

  try {
    const raw = localStorage.getItem(accountProfileKey(userId));
    if (!raw) return null;
    const parsed = { ...DEFAULT_PROFILE, ...(JSON.parse(raw) as Profile) };
    store.profiles.set(userId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveAccountProfile(userId: string, profile: Profile): void {
  const store = getVolatileStore();
  store.profiles.set(userId, profile);
  if (hasIndexedDb()) {
    void idbSaveProfile(userId, profile);
  } else {
    try {
      localStorage.setItem(accountProfileKey(userId), JSON.stringify(profile));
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
