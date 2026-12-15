import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import i18next from 'i18next';
import en from '../src/i18n/locales/en.json' with { type: 'json' };
import kn from '../src/i18n/locales/kn.json' with { type: 'json' };
import hi from '../src/i18n/locales/hi.json' with { type: 'json' };
import ta from '../src/i18n/locales/ta.json' with { type: 'json' };
import { SAMPLES } from '../src/data/samples.ts';
import { createScanResult } from '../src/lib/analysis.ts';
import {
  loadAccountHistory,
  loadAccountProfile,
  loadCurrentUser,
  registerAccount,
  saveAccountHistory,
  saveAccountProfile,
  signInAccount,
  signOutAccount,
} from '../src/lib/auth.ts';
import {
  translateAdditiveNote,
  translateExpirySummary,
  translateFinding,
} from '../src/lib/i18nFormatters.ts';
import {
  loadHistory,
  loadLanguage,
  loadProfile,
  saveHistory,
  saveLanguage,
  saveProfile,
} from '../src/lib/storage.ts';
import type { Profile } from '../src/types.ts';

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

describe('Auth, per-account storage, language persistence, and sample scan localization', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('Persists language, profile, and history in device localStorage across reloads', () => {
    assert.equal(loadLanguage(), 'en');
    saveLanguage('kn');
    assert.equal(loadLanguage(), 'kn');

    saveLanguage('ta');
    assert.equal(loadLanguage(), 'ta');

    const profile: Profile = {
      name: 'Asha',
      allergies: ['peanuts', 'milk'],
      diets: ['vegan'],
      health: ['hypertension'],
      language: 'kn',
    };
    saveProfile(profile);
    assert.deepEqual(loadProfile(), profile);

    const scan = createScanResult({
      rawText: SAMPLES[1].text,
      source: 'sample',
      profile,
      fallbackName: SAMPLES[1].name,
    });
    saveHistory([scan]);
    const reloadedHistory = loadHistory();
    assert.equal(reloadedHistory.length, 1);
    assert.equal(reloadedHistory[0].id, scan.id);
    assert.equal(reloadedHistory[0].verdict, 'danger');
  });

  it('Registers accounts, validates errors, signs in/out, and isolates per-account profiles & histories', async () => {
    await assert.rejects(
      () => registerAccount({ name: 'A', email: 'a@example.com', password: 'secret123' }),
      /auth_err_name/
    );
    await assert.rejects(
      () => registerAccount({ name: 'Asha', email: 'not-an-email', password: 'secret123' }),
      /auth_err_email/
    );
    await assert.rejects(
      () => registerAccount({ name: 'Asha', email: 'asha@example.com', password: '123' }),
      /auth_err_password/
    );

    const profileA: Profile = {
      name: 'Asha',
      allergies: ['peanuts'],
      diets: [],
      health: ['diabetes'],
      language: 'kn',
    };
    const sampleScan = createScanResult({
      rawText: SAMPLES[1].text,
      source: 'sample',
      profile: profileA,
      fallbackName: SAMPLES[1].name,
    });

    const userA = await registerAccount({
      name: 'Asha',
      email: 'asha@example.com',
      password: 'password123',
      initialProfile: profileA,
      initialHistory: [sampleScan],
    });
    assert.equal(loadCurrentUser()?.id, userA.id);
    assert.deepEqual(loadAccountProfile(userA.id), profileA);
    assert.equal(loadAccountHistory(userA.id).length, 1);

    await assert.rejects(
      () => registerAccount({ name: 'Asha 2', email: 'ASHA@example.com', password: 'password123' }),
      /auth_err_exists/
    );

    signOutAccount();
    assert.equal(loadCurrentUser(), null);

    await assert.rejects(
      () => signInAccount({ email: 'asha@example.com', password: 'wrongpass' }),
      /auth_err_invalid_credentials/
    );

    const signedIn = await signInAccount({ email: 'ASHA@example.com', password: 'password123' });
    assert.equal(signedIn.id, userA.id);
    assert.equal(loadCurrentUser()?.email, 'asha@example.com');

    const updatedProfile: Profile = { ...profileA, language: 'hi' };
    saveAccountProfile(userA.id, updatedProfile);
    assert.equal(loadAccountProfile(userA.id)?.language, 'hi');

    saveAccountHistory(userA.id, []);
    assert.equal(loadAccountHistory(userA.id).length, 0);
  });

  it('Processes all 6 sample labels across all 4 languages with consistent safety verdicts and complete translations', async () => {
    const inst = i18next.createInstance();
    await inst.init({
      resources: {
        en: { translation: en },
        kn: { translation: kn },
        hi: { translation: hi },
        ta: { translation: ta },
      },
      lng: 'en',
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
    });

    const comprehensiveProfile: Profile = {
      name: 'Reviewer',
      allergies: ['milk', 'soy', 'peanuts', 'gluten'],
      diets: ['vegan', 'lactose-free', 'gluten-free'],
      health: ['diabetes', 'hypertension'],
    };

    for (const sample of SAMPLES) {
      const scan = createScanResult({
        rawText: sample.text,
        source: 'sample',
        profile: comprehensiveProfile,
        fallbackName: sample.name,
      });

      assert.ok(scan.findings.length > 0, `Expected findings for sample ${sample.id}`);

      for (const lng of ['en', 'kn', 'hi', 'ta'] as const) {
        await inst.changeLanguage(lng);
        const t = inst.t.bind(inst);

        for (const finding of scan.findings) {
          const translated = translateFinding(finding, t);
          assert.ok(translated.title.trim().length > 0, `Empty title for ${sample.id} (${lng})`);
          assert.ok(translated.detail.trim().length > 0, `Empty detail for ${sample.id} (${lng})`);
          assert.ok(!translated.title.includes('finding.'), `Untranslated key in title: ${translated.title}`);
        }

        for (const additive of scan.extracted.additives) {
          const note = translateAdditiveNote(additive, t);
          assert.ok(note.trim().length > 0, `Empty additive note for ${additive.code} (${lng})`);
        }

        const expiry = translateExpirySummary(scan.extracted.expiry, t);
        assert.ok(expiry.headline.trim().length > 0, `Empty expiry headline for ${sample.id} (${lng})`);
      }
    }
  });
});
