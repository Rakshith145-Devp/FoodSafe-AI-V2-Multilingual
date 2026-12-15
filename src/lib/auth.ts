import type { AuthUser, Profile, ScanResult } from '@/types';
import { DEFAULT_PROFILE, HISTORY_LIMIT } from '@/lib/storage';

const ACCOUNTS_KEY = 'foodsafe.accounts';
const SESSION_KEY = 'foodsafe.session';

interface StoredAccount {
  id: string;
  name: string;
  email: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

function accountProfileKey(userId: string): string {
  return `foodsafe.account.${userId}.profile`;
}

function accountHistoryKey(userId: string): string {
  return `foodsafe.account.${userId}.history`;
}

async function hashPassword(password: string, salt: string): Promise<string> {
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

function loadAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as StoredAccount[]) : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: StoredAccount[]): void {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
}

export function loadCurrentUser(): AuthUser | null {
  try {
    const sessionId = localStorage.getItem(SESSION_KEY);
    if (!sessionId) return null;
    const acc = loadAccounts().find((a) => a.id === sessionId);
    if (!acc) return null;
    return {
      id: acc.id,
      name: acc.name,
      email: acc.email,
      createdAt: acc.createdAt,
    };
  } catch {
    return null;
  }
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

  const accounts = loadAccounts();
  if (accounts.some((a) => a.email === email)) {
    throw new Error('auth_err_exists');
  }

  const id = 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const salt = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const passwordHash = await hashPassword(password, salt);
  const createdAt = new Date().toISOString();

  const newAccount: StoredAccount = {
    id,
    name,
    email,
    salt,
    passwordHash,
    createdAt,
  };
  saveAccounts([...accounts, newAccount]);
  localStorage.setItem(SESSION_KEY, id);

  const profileToSave: Profile = {
    ...(input.initialProfile ?? DEFAULT_PROFILE),
    name: input.initialProfile?.name?.trim() ? input.initialProfile.name : name,
  };
  localStorage.setItem(accountProfileKey(id), JSON.stringify(profileToSave));
  localStorage.setItem(
    accountHistoryKey(id),
    JSON.stringify((input.initialHistory ?? []).slice(0, HISTORY_LIMIT))
  );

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

  const accounts = loadAccounts();
  const match = accounts.find((a) => a.email === email);
  if (!match) {
    throw new Error('auth_err_invalid_credentials');
  }

  const passwordHash = await hashPassword(password, match.salt);
  if (passwordHash !== match.passwordHash) {
    throw new Error('auth_err_invalid_credentials');
  }

  localStorage.setItem(SESSION_KEY, match.id);
  return {
    id: match.id,
    name: match.name,
    email: match.email,
    createdAt: match.createdAt,
  };
}

export function signOutAccount(): void {
  localStorage.removeItem(SESSION_KEY);
}

export function loadAccountProfile(userId: string): Profile | null {
  try {
    const raw = localStorage.getItem(accountProfileKey(userId));
    if (!raw) return null;
    return { ...DEFAULT_PROFILE, ...(JSON.parse(raw) as Profile) };
  } catch {
    return null;
  }
}

export function saveAccountProfile(userId: string, profile: Profile): void {
  try {
    localStorage.setItem(accountProfileKey(userId), JSON.stringify(profile));
  } catch {
    // ignore quota error
  }
}

export function loadAccountHistory(userId: string): ScanResult[] {
  try {
    const raw = localStorage.getItem(accountHistoryKey(userId));
    return raw ? (JSON.parse(raw) as ScanResult[]) : [];
  } catch {
    return [];
  }
}

export function saveAccountHistory(userId: string, items: ScanResult[]): void {
  try {
    localStorage.setItem(accountHistoryKey(userId), JSON.stringify(items.slice(0, HISTORY_LIMIT)));
  } catch {
    // ignore quota error
  }
}
