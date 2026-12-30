import type { Profile, ScanResult } from '@/types';

const DB_NAME = 'foodsafe-ai-db';
const DB_VERSION = 1;

export interface StoredAccountRecord {
  id: string;
  name: string;
  email: string;
  salt: string;
  passwordHash: string;
  hashAlg?: 'pbkdf2-sha256' | 'sha256';
  createdAt: string;
}

interface StoredProfileRecord {
  ownerId: string;
  profile: Profile;
  updatedAt: string;
}

interface StoredMetaRecord {
  key: string;
  value: unknown;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('scans')) {
          const scanStore = db.createObjectStore('scans', { keyPath: 'id' });
          scanStore.createIndex('ownerId', 'ownerId', { unique: false });
          scanStore.createIndex('createdAt', 'createdAt', { unique: false });
          scanStore.createIndex('syncStatus', 'syncStatus', { unique: false });
        }
        if (!db.objectStoreNames.contains('profiles')) {
          db.createObjectStore('profiles', { keyPath: 'ownerId' });
        }
        if (!db.objectStoreNames.contains('accounts')) {
          db.createObjectStore('accounts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function txDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function idbGetScans(ownerId: string): Promise<ScanResult[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction('scans', 'readonly');
    const store = tx.objectStore('scans');
    const all = (await txDone(store.getAll())) as ScanResult[];
    return all
      .filter((s) => (s.ownerId ?? 'device') === ownerId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return [];
  }
}

export async function idbReplaceScansForOwner(ownerId: string, items: ScanResult[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction('scans', 'readwrite');
    const store = tx.objectStore('scans');
    const existing = (await txDone(store.getAll())) as ScanResult[];
    for (const item of existing) {
      if ((item.ownerId ?? 'device') === ownerId) {
        store.delete(item.id);
      }
    }
    for (const item of items) {
      store.put({ ...item, ownerId });
    }
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore storage errors
  }
}

export async function idbPutScan(scan: ScanResult, ownerId = 'device'): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction('scans', 'readwrite');
    tx.objectStore('scans').put({ ...scan, ownerId: scan.ownerId ?? ownerId });
  } catch {
    // ignore
  }
}

export async function idbGetProfile(ownerId: string): Promise<Profile | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction('profiles', 'readonly');
    const rec = (await txDone(tx.objectStore('profiles').get(ownerId))) as StoredProfileRecord | undefined;
    return rec?.profile ?? null;
  } catch {
    return null;
  }
}

export async function idbSaveProfile(ownerId: string, profile: Profile): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction('profiles', 'readwrite');
    const rec: StoredProfileRecord = {
      ownerId,
      profile,
      updatedAt: new Date().toISOString(),
    };
    tx.objectStore('profiles').put(rec);
  } catch {
    // ignore
  }
}

export async function idbGetAccounts(): Promise<StoredAccountRecord[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction('accounts', 'readonly');
    return (await txDone(tx.objectStore('accounts').getAll())) as StoredAccountRecord[];
  } catch {
    return [];
  }
}

export async function idbPutAccount(account: StoredAccountRecord): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction('accounts', 'readwrite');
    tx.objectStore('accounts').put(account);
  } catch {
    // ignore
  }
}

export async function idbGetMeta<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction('meta', 'readonly');
    const rec = (await txDone(tx.objectStore('meta').get(key))) as StoredMetaRecord | undefined;
    return rec ? (rec.value as T) : null;
  } catch {
    return null;
  }
}

export async function idbSetMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, value } satisfies StoredMetaRecord);
  } catch {
    // ignore
  }
}
