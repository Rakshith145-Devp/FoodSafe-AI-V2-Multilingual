# Feature-to-File Reference, Verification Matrix & Deployment Checklist

## 1. Feature-to-File Reference

| Feature | Frontend | Backend / DB | Tests |
| --- | --- | --- | --- |
| App shell & navigation | `src/App.tsx`, `src/screens/DashboardScreen.tsx`, `src/screens/AboutScreen.tsx`, `src/lib/ui.tsx`, `src/lib/uiUtils.ts` | `server.ts` | `server_runtime.test.ts` |
| Multi-photo capture & preprocessing | `src/screens/ScanScreen.tsx`, `src/lib/imaging.ts` | — | `vision_and_imaging.test.ts` |
| Gemini Vision extraction | `src/lib/vision.ts` | `server/vision.ts`, `server/aiProvider.ts` | `vision_and_imaging.test.ts`, `p1_security_hardening.test.ts` |
| Local Tesseract.js OCR | `src/lib/ocr.ts`, `public/tesseract/*` | — | `ocr_consistency.test.ts`, `local_mode_and_extraction.test.ts` |
| Ingredient, additive & allergen analysis | `src/lib/analysis.ts`, `src/data/ingredients.ts`, `src/data/dictionaries/*.json` | — | `analysis.test.ts`, `v2_features.test.ts`, `local_mode_and_extraction.test.ts` |
| Expiry, MFG, MRP & shelf life | `src/lib/dates.ts`, `src/lib/analysis.ts`, `src/screens/ResultsScreen.tsx` | — | `dates.test.ts`, `analysis.test.ts` |
| Nutrition & trans-fat extraction | `src/lib/analysis.ts`, `src/lib/openfoodfacts.ts`, `src/screens/ResultsScreen.tsx` | `server/vision.ts`, `server/openfoodfacts.ts`, `server/sync.ts` | `p2_data_completeness_sync.test.ts` |
| Barcode scanning & FSSAI guard | `src/components/BarcodeScannerModal.tsx`, `src/lib/barcode.ts` | `server/openfoodfacts.ts` | `p1_security_hardening.test.ts`, `v2_features.test.ts` |
| Open Food Facts v3 + L1/L2 cache | `src/lib/openfoodfacts.ts`, `src/screens/ResultsScreen.tsx` | `server/openfoodfacts.ts`, `supabase/migrations/0003_external_product_cache.sql` | `v2_features.test.ts`, `p1_security_hardening.test.ts` |
| Label completeness checker | `src/lib/completeness.ts`, `src/screens/ResultsScreen.tsx` | — | `v2_features.test.ts` |
| Compare two products | `src/lib/compare.ts`, `src/screens/CompareScreen.tsx` | — | `v2_features.test.ts` |
| Multilingual support (`en`/`kn`/`hi`/`ta`) | `src/i18n/languages.ts`, `src/i18n/locales/*.json`, `src/lib/i18nFormatters.ts` | `server/explain.ts` | `i18n_and_explain.test.ts`, `v2_features.test.ts` |
| Multilingual AI explanation | `src/lib/explain.ts`, `src/screens/ResultsScreen.tsx` | `server/explain.ts`, `server/aiProvider.ts` | `i18n_and_explain.test.ts` |
| Custom profile builder | `src/lib/profileBuilder.ts`, `src/components/ProfileBuilderSection.tsx`, `src/screens/ProfileScreen.tsx` | `server/profile.ts`, `supabase/migrations/0002_profile_builder.sql` | `profile_builder.test.ts`, `p1_security_hardening.test.ts` |
| Supabase Auth & session | `src/components/AuthModal.tsx`, `src/lib/auth.ts`, `src/lib/supabase.ts` | `server/supabase.ts`, `supabase/migrations/0001_foodsafe_initial_schema.sql` | `auth_and_storage.test.ts`, `supabase_integration.test.ts` |
| Offline storage, sync & history | `src/lib/storage.ts`, `src/lib/idb.ts`, `src/lib/sync.ts`, `src/lib/connectivity.ts`, `src/screens/HistoryScreen.tsx` | `server/sync.ts`, `supabase/migrations/0004_scan_record_enrichment.sql` (pending) | `offline_and_sync.test.ts`, `supabase_integration.test.ts`, `p2_data_completeness_sync.test.ts` |
| PWA install & service worker | `vite.config.ts`, `src/components/PWAInstallButton.tsx`, `src/hooks/usePWAInstall.ts`, `public/offline.html` | — | Verified via `npm run build` |
| Runtime safety & rate limiting | — | `server.ts`, `server/rateLimit.ts` | `server_runtime.test.ts`, `p1_security_hardening.test.ts` |
| Simulated demo labels | `src/data/samples.ts` (6 sample labels, badged simulated) | — | `v2_features.test.ts` |

## 2. Testing & Verification Summary

Latest recorded automated verification (P0 + P1 + P2 baseline; P3 is documentation-only):

- **TypeScript (`npm run typecheck`)**: Passed
- **Unit & Integration Tests (`npm test`)**: **95 / 95 passed** across **17 suites** in **14 test files**:
  - `tests/analysis.test.ts`
  - `tests/auth_and_storage.test.ts`
  - `tests/dates.test.ts`
  - `tests/i18n_and_explain.test.ts`
  - `tests/local_mode_and_extraction.test.ts`
  - `tests/ocr_consistency.test.ts`
  - `tests/offline_and_sync.test.ts`
  - `tests/p1_security_hardening.test.ts`
  - `tests/p2_data_completeness_sync.test.ts`
  - `tests/profile_builder.test.ts`
  - `tests/server_runtime.test.ts`
  - `tests/supabase_integration.test.ts`
  - `tests/v2_features.test.ts`
  - `tests/vision_and_imaging.test.ts`
- **Production Build (`npm run build`)**: Passed
- **ESLint (`npm run lint`)**: Passed (**0 errors, 0 warnings**)

**Verification boundary**: Tests covering Supabase Auth/profile/scan sync, migration `0004` fallbacks, Open Food Facts L2 cache, and Gemini Vision rely on mocked clients/responses. Live cloud connectivity and real physical-product OCR accuracy must be verified separately.

## 3. Pre-Deployment Checklist (Render + Supabase)

Do not execute until P3 review is signed off and the team is ready for final GitHub sync and deployment.

### Repository Hygiene
- [ ] Review all changed files and exclude any `.env`, secrets, API keys, or stray root files (e.g., the unrelated `ersvyjayFoodSafe-AI-V2-Multilingual...` file).
- [ ] Confirm target GitHub branch is `backup/feature-local-mode-fixes-2026-12-17`; preserve `feature/local-mode-fixes`.
- [ ] Confirm `npm run typecheck`, `npm test`, `npm run build`, and `npm run lint` pass cleanly on the final commit.

### Supabase
- [ ] Confirm migrations `0001`, `0002`, and `0003` remain intact in production.
- [ ] Manually review and execute `supabase/migrations/0004_scan_record_enrichment.sql` in Supabase SQL Editor (verify `open_food_facts` and `off_cross_check` columns and check constraints exist on `public.scan_records`).
- [ ] Confirm RLS remains enabled on all 3 tables with `anon` revoked on all tables and `authenticated` holding `SELECT` only on `external_food_products`.
- [ ] Confirm Render, preview, and localhost redirect URLs remain in the Supabase Auth redirect allow-list.

### Render Environment & Smoke Test
- [ ] Verify env vars in Render dashboard (matching `.env.example`): `GEMINI_API_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, optional `VISION_RATE_LIMIT_PER_MIN` and `EXPLAIN_RATE_LIMIT_PER_MIN`.
- [ ] Confirm Render build command (`npm install && npm run build`), start command (`npm run start`), and health check (`/api/health`).
- [ ] Post-deploy smoke test:
  - [ ] `GET /api/health` returns `ok: true` with expected configuration flags.
  - [ ] Sign in/register & confirm profile persists across reload.
  - [ ] Scan a real packaged product; verify enriched fields (including `transFatPer100g`, `mrp`, `detectedBarcode`, `openFoodFacts`, `offCrossCheck`, and `findings`) sync and reload across devices.
  - [ ] Lookup a valid retail barcode twice and confirm a row is written to `public.external_food_products`.
  - [ ] Confirm `/api/scan/vision` rate limit returns `HTTP 429` + `Retry-After` if exceeded.
  - [ ] Test offline mode & PWA install on a real mobile browser.
