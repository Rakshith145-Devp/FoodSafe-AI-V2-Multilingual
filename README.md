# FoodSafe AI V2 — Multilingual

**Hybrid online/offline packaged-food label analyzer, allergen & dietary checker, and nutrition assistant built for Indian packaged-food labels (FSSAI conventions) and global barcodes.**

FoodSafe AI helps consumers scan packaged-food labels using a phone camera or uploaded photos, extract ingredients, additives (INS/E-numbers), nutrition facts, allergens, and expiry dates, and evaluate every item against a personalized allergy, dietary, and health profile — in **English, Kannada, Hindi, and Tamil**.

> **Safety Disclaimer**: FoodSafe AI is an informational screening tool, not medical advice. Automated OCR and AI extraction can misread curved, glossy, or damaged packaging. Always verify physical product packaging before consuming, especially for severe allergies or medical conditions.

---

## Table of Contents

1. [Problem Statement & Objectives](#problem-statement--objectives)
2. [Intended Users](#intended-users)
3. [Key & Unique Features](#key--unique-features)
4. [System Architecture](#system-architecture)
5. [Technology Stack](#technology-stack)
6. [Multilingual Support](#multilingual-support)
7. [Analysis Pipelines](#analysis-pipelines)
8. [Data Caching (L1 Memory + L2 Supabase)](#data-caching-l1-memory--l2-supabase)
9. [Supabase Auth, Cloud Sync & RLS](#supabase-auth-cloud-sync--rls)
10. [Offline Mode & PWA](#offline-mode--pwa)
11. [Project Directory Structure](#project-directory-structure)
12. [Local Installation & Running](#local-installation--running)
13. [Environment Variables](#environment-variables)
14. [Database Migrations](#database-migrations)
15. [Render Deployment](#render-deployment)
16. [Testing & Verification Status](#testing--verification-status)
17. [Security & Privacy Considerations](#security--privacy-considerations)
18. [Current Limitations & Future Improvements](#current-limitations--future-improvements)
19. [Additional Documentation](#additional-documentation)

---

## Problem Statement & Objectives

Packaged-food labels are dense, written in small print, filled with technical ingredient synonyms (e.g., *casein*, *whey*, *lecithin*) and numeric additive codes (e.g., *INS 322*, *E621*), and rarely localized into regional Indian languages. Consumers managing allergies, dietary restrictions, or chronic health conditions face high cognitive load when checking products at the point of purchase — often in stores with unreliable mobile connectivity.

**Objectives**
- Extract structured label information from one or more photos (ingredients, declared & precautionary allergens, INS/E-number additives, expiry/manufacturing dates, MRP, shelf life, nutrition per 100 g/ml including trans fat).
- Provide transparent, rule-backed traffic-light verdicts (**Avoid / Caution / Safe to Review**) tied to each user's profile and OCR confidence.
- Work both **online** (Gemini Vision + Open Food Facts v3 + Supabase cloud sync) and **offline** (in-browser Tesseract.js OCR + local dictionaries + IndexedDB/localStorage + installable PWA).
- Lower language barriers via full UI and explanation support in **English, Kannada, Hindi, and Tamil**.
- Preserve user privacy by never uploading raw label photographs to cloud database tables.

---

## Intended Users

- **People with food allergies**: Screening for milk, soy, peanuts, gluten, and extended/custom allergens, including hidden derivatives and `"May contain"` cross-contact warnings.
- **Consumers with dietary preferences**: Vegan, lactose-free, gluten-free, and custom user-defined dietary rules.
- **Health-focused shoppers**: Diabetes, hypertension, heart-health / trans-fat monitoring, and custom nutrient thresholds or health conditions.
- **Multilingual households in India**: Shoppers who prefer reading safety verdicts and explanations in Kannada, Hindi, Tamil, or English.

---

## Key & Unique Features

### Core Capabilities
- **Multi-photo food-label scanning**: Capture or upload up to 5 photos per scan (front, ingredients, nutrition table, expiry/batch, barcode) with client-side resizing, compression, and blur/lighting quality gates (`src/lib/imaging.ts`, `src/screens/ScanScreen.tsx`).
- **Dual-path label extraction**: Server-side Gemini Vision structured extraction when online, with automatic fallback to local in-browser Tesseract.js OCR (`src/lib/ocr.ts`, `server/vision.ts`).
- **Additive & allergen identification**: Curated dictionaries (`src/data/dictionaries/additives.json` with 43 additive entries, `src/data/dictionaries/ingredients.json` with 30 ingredient entries) plus fuzzy header/code repair (`E1O2` → `E102`, `€322` → `E322`) and milk/soy/peanut/gluten derivative detection (`src/lib/analysis.ts`).
- **Expiry, manufacturing date & MRP detection**: Distinguishes `Use by`, `Expiry`, and `Best before` from `MFG`/`Packed` and batch codes, supports day/month precision, and parses MRP and shelf life (`src/lib/dates.ts`, `src/lib/analysis.ts`).
- **Nutrition analysis**: Extracts per-100 g/ml values including sugar, sodium, saturated fat, **trans fat (`transFatPer100g`)**, cholesterol, calories, protein, fibre, calcium, iron, potassium, and serving size. Missing/invalid values stay `null`/`undefined` rather than defaulting to `0`, while explicit printed `0` is preserved.
- **Barcode scanning & Open Food Facts v3**: Live camera/image barcode scanning (`@zxing/browser`, `@zxing/library`) with GTIN-8/12/13/14 check-digit validation and OCR **FSSAI licence-number false-positive protection** (`src/lib/barcode.ts`, `server/openfoodfacts.ts`).

### Unique Features
- **Smart Label Completeness Checker** (`src/lib/completeness.ts`): Distinguishes fields that are genuinely absent from fields that were unreadable due to low confidence, preventing bare green verdicts on incomplete scans.
- **Compare Two Products** (`src/lib/compare.ts`, `src/screens/CompareScreen.tsx`): Side-by-side comparison of two scanned products with incomplete-data safety invariants.
- **Custom Profile Builder** (`src/lib/profileBuilder.ts`, `src/components/ProfileBuilderSection.tsx`): Supports built-in profiles plus extended allergies/diets/health conditions and up to `MAX_CUSTOM_PROFILE_ENTRIES = 50` user-defined custom rules/entries synchronized to Supabase.
- **Open Food Facts Cross-Check** (`src/lib/openfoodfacts.ts`): Compares scanned physical label data against external Open Food Facts v3 records (including `trans_fat` comparison) while keeping physical-label and external data strictly separated and never overwriting the label.
- **Historical Findings Preservation**: Synced scan records store the verdict and `findings` snapshot recorded at scan time so later profile edits do not silently rewrite past scan history.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite PWA (Browser / Mobile)"]
    UI["Screens & Components\n(en / kn / hi / ta)"]
    OCR["In-Browser Tesseract.js\n+ @zxing Barcode"]
    Rules["Deterministic Analysis Engine\n(Allergens, Expiry, Nutrition)"]
    Local["localStorage & IndexedDB\n(Offline History & Profile)"]
  end

  subgraph Server["Express 5 Backend (server.ts)"]
    RL["Rate Limiters & Security Headers\n(10/min Vision, 20/min Explain)"]
    Vision["Gemini Vision Proxy\n(server/vision.ts)"]
    Explain["AI Explanation Proxy\n(server/explain.ts)"]
    OFF["Open Food Facts v3 Proxy\n(L1 Memory + L2 Adapter)"]
    Sync["Auth, Profile & Scan Sync\n(server/supabase.ts, profile.ts, sync.ts)"]
  end

  subgraph External["Cloud & External Services"]
    Gemini["Google Gemini API"]
    OFFApi["Open Food Facts API v3"]
    SupaAuth["Supabase Auth"]
    SupaDB["Supabase Postgres + RLS\n(user_profiles, scan_records,\nexternal_food_products)"]
  end

  UI --> OCR --> Rules --> Local
  UI -->|"/api/scan/vision"| RL --> Vision --> Gemini
  UI -->|"/api/scan/explain"| RL --> Explain --> Gemini
  UI -->|"/api/openfoodfacts/product/:barcode"| OFF --> OFFApi
  OFF <-->|"SUPABASE_SECRET_KEY (L2 cache)"| SupaDB
  UI <-->|"Supabase JS (Publishable Key)"| SupaAuth
  UI -->|"/api/profile, /api/sync/scans\n(Bearer JWT)"| Sync <-->|"User-scoped JWT + RLS"| SupaDB
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for detailed sequence diagrams, API routes, and database table documentation.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript 5.5, Vite 7, Tailwind CSS 3, Lucide React |
| **Internationalization** | `i18next`, `react-i18next` (`en`, `kn`, `hi`, `ta`) |
| **Offline / OCR / Barcode** | `vite-plugin-pwa` (Workbox), `tesseract.js` 5, `@zxing/browser`, `@zxing/library`, IndexedDB + `localStorage` |
| **Backend** | Node.js (ESM), Express 5, `tsx` (dev runner) |
| **AI Services** | `@google/genai` (server-side proxy only) |
| **Database & Auth** | Supabase Postgres with Row Level Security (RLS), `@supabase/supabase-js` 2 |
| **External Food Data** | Open Food Facts API v3 (ODbL / CC-BY-SA attribution) |
| **Testing & Quality** | Node built-in test runner (`node:test` via `tsx`), `tsc --noEmit`, ESLint 9 (`react-hooks`, `react-refresh`) |

---

## Multilingual Support

Full interface localization across 4 languages (`src/i18n/locales/`):
- **English (`en`)**
- **Kannada (`kn`)**
- **Hindi (`hi`)**
- **Tamil (`ta`)**

Translations cover navigation, scan workflows, verdicts, findings, completeness checks, product comparison, custom profile builder, auth/sync banners, Open Food Facts nutrition metrics (including `trans_fat`), and localized AI explanation output. i18n parity across all four locales is verified by automated tests (`tests/i18n_and_explain.test.ts` and `tests/v2_features.test.ts`).

---

## Analysis Pipelines

### 1. Gemini Vision Pipeline (`server/vision.ts`)
- Accepts 1–5 validated base64 images (`image/jpeg`, `image/png`, `image/webp`) with per-image (~4.5 MB decoded) and total (~12 MB decoded) size caps on a route-scoped `25 MB` JSON parser.
- Uses structured JSON schemas (including `transFatPer100g: number | null`) with per-attempt timeouts, bounded total budget (`58 s`), and automatic model/surface fallback on transient `503` errors while preserving client aborts and auth errors.
- Normalizes confidence scores, nullable strings, ISO dates, and non-negative numeric nutrition fields.

### 2. Local In-Browser OCR Pipeline (`src/lib/ocr.ts`, `src/lib/analysis.ts`)
- Runs Tesseract.js locally (PSM 6, word-level mean confidence) using cached `/tesseract/*` assets for offline readiness.
- Applies OCR text normalization (`O`→`0`, `l`/`I`→`1` in numeric runs, `€`→`E`), fuzzy `INGREDIENTS` header matching, packaging/address noise filtering, and damaged E/INS code repair.
- When OCR confidence is low, additives display as *not reliably detected* and missing/unusable ingredient lists trigger a `caution` finding instead of a false `safe` verdict.

### 3. Barcode & Open Food Facts Pipeline (`src/lib/barcode.ts`, `server/openfoodfacts.ts`, `src/lib/openfoodfacts.ts`)
- Validates GTIN-8, GTIN-12, GTIN-13, and GTIN-14 check digits.
- Explicitly guards against OCR confusing 14-digit **FSSAI licence numbers** with retail barcodes.
- Fetches Open Food Facts API v3 with an 8 s timeout, explicit attribution (`ODbL` / `CC-BY-SA`), HTTPS-only image/product URLs, and 12 requests/min per-process upstream rate limiting.

---

## Data Caching (L1 Memory + L2 Supabase)

Open Food Facts product lookups use a two-tier cache in `server/openfoodfacts.ts`:
1. **L1 In-Memory Cache**: 30-minute TTL for found products; 5-minute negative cache TTL for `404` responses.
2. **L2 Supabase Cache** (`public.external_food_products`, migration `0003`): 24-hour freshness window storing shared, license-attributed product reference data only (no private user data).
   - Backend reads and writes L2 using `SUPABASE_URL` + `SUPABASE_SECRET_KEY` (never forwarding a user JWT to the shared cache client and never exposing the secret key to the browser).
   - Fails open cleanly to live Open Food Facts requests if L2 is unconfigured or unreachable, with redacted diagnostics that never log secret values.

---

## Supabase Auth, Cloud Sync & RLS

- **Authentication**: Email/password sign-in, registration, password reset, email confirmation resend, and session validation (`src/components/AuthModal.tsx`, `src/lib/auth.ts`, `server/supabase.ts`).
- **Local-First & Consent**: The app remains usable without signing in (local-only mode). Cloud sync only runs when authenticated, online, and `syncConsent` is enabled (`src/lib/sync.ts`).
- **Enriched Cloud Scan Sync** (`server/sync.ts`, `src/lib/sync.ts`, `src/lib/supabase.ts`):
  - Preserves physical-label `extracted` fields (`detectedBarcode`, `mrp`, `manufacturingDate`, `shelfLife`, `transFatPer100g`, rich additive metadata, expiry candidates/precision/labelType, warnings, unreadable fields, raw allergen terms), historical `findings`, `openFoodFacts`, `offCrossCheck`, and `aiExplanations`.
  - Excludes raw photos/thumbnails (`thumbUrl`, `thumbUrls`, `photoCount`) and `rawText` dumps.
  - Handles duplicate skipping, `server_newer` conflict reporting, deletion tombstones, and non-destructive local/cloud merge.
  - Gracefully falls back when `open_food_facts`/`off_cross_check` columns are not yet present in Postgres (`42703` / `PGRST204`).
- **Row Level Security (RLS)**: Enabled on all 3 tables (`user_profiles`, `scan_records`, `external_food_products`). Anonymous (`anon`) access is revoked across all tables. Users can only access their own profile and scan rows (`auth.uid() = id` / `auth.uid() = user_id`), and authenticated users have read-only access to the shared `external_food_products` cache.

---

## Offline Mode & PWA

Configured in `vite.config.ts` via `vite-plugin-pwa` (Workbox):
- Standalone installable manifest (`FoodSafe AI – Food Label & Allergy Assistant`) with maskable/standard icons and iOS install instructions (`src/components/PWAInstallButton.tsx`, `src/hooks/usePWAInstall.ts`).
- Precaches app shell, offline fallback (`public/offline.html`), and bundled Tesseract worker/WASM/`eng.traineddata.gz` assets.
- Uses `NetworkOnly` for `/api/*`, `CacheFirst` for `/tesseract/*` and Google Fonts, and `StaleWhileRevalidate` for same-origin shell assets.
- Scan history, profile, and preferences persist locally via `localStorage`/IndexedDB (`src/lib/storage.ts`, `src/lib/idb.ts`).

---

## Project Directory Structure

```text
.
├── server.ts                         # Express 5 entry point (PORT, rate limiters, body limits, graceful shutdown)
├── server/
│   ├── aiProvider.ts                 # Gemini SDK initialization & health status
│   ├── explain.ts                    # Multilingual AI explanation generator
│   ├── openfoodfacts.ts              # OFF v3 proxy, GTIN/FSSAI validation, L1/L2 cache adapter
│   ├── profile.ts                    # Server-side profile validation & Supabase sync
│   ├── rateLimit.ts                  # Bounded sliding-window per-IP rate limiter
│   ├── supabase.ts                   # Server Supabase client & JWT auth verification
│   ├── sync.ts                       # Scan record validation, conflict handling & Supabase sync (incl. V1 fallback)
│   └── vision.ts                     # Gemini Vision extraction, schemas, timeouts & fallback
├── src/
│   ├── App.tsx                       # App shell, navigation, auth/sync orchestration
│   ├── types.ts                      # Shared TypeScript interfaces
│   ├── components/                   # AuthModal, BarcodeScannerModal, ConnectionBanner, ProfileBuilderSection, PWAInstallButton
│   ├── data/
│   │   ├── dictionaries/             # additives.json (43), ingredients.json (30)
│   │   ├── ingredients.ts            # Dictionary lookup helpers
│   │   └── samples.ts                # 6 simulated sample labels (badged as simulated)
│   ├── hooks/                        # usePWAInstall.ts
│   ├── i18n/                         # languages.ts & locales/{en,kn,hi,ta}.json
│   ├── lib/                          # analysis, auth, barcode, compare, completeness, connectivity, dates,
│   │                                 # explain, i18nFormatters, idb, imaging, ocr, openfoodfacts, profileBuilder,
│   │                                 # storage, supabase, sync, ui, uiUtils, vision
│   └── screens/                      # Dashboard, Scan, Results, Compare, History, Profile, About
├── supabase/
│   └── migrations/
│       ├── 0001_foodsafe_initial_schema.sql
│       ├── 0002_profile_builder.sql
│       ├── 0003_external_product_cache.sql
│       └── 0004_scan_record_enrichment.sql   # Created — NOT yet applied to production
├── datasets/
│   └── indian-fssai-labels/          # Self-captured dataset template (no fabricated records)
├── docs/                             # Architecture, college PPT mapping, feature reference & deployment checklist
├── tests/                            # 14 automated test files (95 tests / 17 suites)
├── .env.example                      # Environment variable reference (no secrets)
├── vite.config.ts                    # Vite + PWA Workbox config
└── package.json                      # Scripts & dependencies
```

---

## Local Installation & Running

**Prerequisites**: Node.js 20+ (tested on Node.js 22) and `npm`.

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template and populate needed values
cp .env.example .env

# 3. Start development server (Express + Vite middleware on http://localhost:3000)
npm run dev
```

Available scripts (`package.json`):

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server (`tsx server.ts`) on `PORT` (default `3000`) |
| `npm run build` | Production frontend bundle (`vite build` → `dist/`) |
| `npm run start` | Start production server (`NODE_ENV=production node server.ts`) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit -p tsconfig.app.json`) |
| `npm run lint` | Run ESLint across the workspace (`eslint .`) |
| `npm test` | Run automated test suite (`tsx --tsconfig tsconfig.app.json --test tests/*.test.ts`) |

Local-only features (sample labels, in-browser OCR, profile builder, comparison, history) work even without `GEMINI_API_KEY` or Supabase credentials configured.

---

## Environment Variables

Source of truth: [`.env.example`](.env.example). Never commit `.env` or secret keys.

| Variable | Scope | Required? | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Server only | Optional (for AI) | Enables `/api/scan/vision` and `/api/scan/explain` |
| `VITE_SUPABASE_URL` | Browser bundle | Optional | Supabase project URL for client Auth |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser bundle | Optional | Public Supabase anon/publishable key for client Auth |
| `SUPABASE_URL` | Server only | Optional | Supabase project URL for backend Auth verification, sync, and L2 cache |
| `SUPABASE_PUBLISHABLE_KEY` | Server only | Optional | Backend publishable key for user-scoped JWT verification and RLS queries |
| `SUPABASE_SECRET_KEY` | Server only | Optional (for L2) | Service/secret key used **exclusively** by the backend for `external_food_products` L2 cache writes; never prefix with `VITE_` |
| `VISION_RATE_LIMIT_PER_MIN` | Server only | Optional | Per-IP limit for `POST /api/scan/vision` (default `10`) |
| `EXPLAIN_RATE_LIMIT_PER_MIN` | Server only | Optional | Per-IP limit for `POST /api/scan/explain` (default `20`) |
| `PORT` | Server only | Optional | HTTP listening port (injected by Render; defaults to `3000`) |

---

## Database Migrations

Located in `supabase/migrations/`:

| Migration | Purpose | Production Status |
| --- | --- | --- |
| `0001_foodsafe_initial_schema.sql` | Creates `set_updated_at()`, `user_profiles`, `scan_records`, auth signup trigger, indexes, RLS policies, and `anon`/`authenticated` grants | Applied |
| `0002_profile_builder.sql` | Adds `custom_preferences` object constraint, GIN index, and `validate_user_profile_input()` trigger | Applied |
| `0003_external_product_cache.sql` | Creates `external_food_products` shared Open Food Facts L2 cache table, indexes, RLS (authenticated `SELECT` only; `anon` = 0 grants) | Applied (verified by project owner) |
| `0004_scan_record_enrichment.sql` | Adds nullable `open_food_facts jsonb` and `off_cross_check jsonb` columns with `jsonb_typeof(...) = 'object'` checks on `scan_records` | **Created — NOT yet applied to production** |

> Until `0004` is executed manually in Supabase SQL Editor (or via `supabase db push`), the backend automatically falls back on `42703`/`PGRST204` errors so core sync, enriched `extracted` fields, and `findings` continue to work safely.

---

## Render Deployment

Based on the actual repository configuration (`package.json`, `server.ts`, `.env.example`):

- **Runtime**: Node.js Web Service (single Express server serving both `/api/*` and the built `dist/` SPA).
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm run start` (`NODE_ENV=production node server.ts`; listens on `Number(process.env.PORT) || 3000` with graceful `SIGTERM`/`SIGINT` shutdown).
- **Health Check Path**: `/api/health`
- **Environment Variables**: Configure `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and optionally `VISION_RATE_LIMIT_PER_MIN` / `EXPLAIN_RATE_LIMIT_PER_MIN`.
- **Reverse Proxy**: `app.set('trust proxy', 1)` is configured so Express `req.ip` resolves accurately behind Render's proxy without trusting arbitrary client headers.
- **Supabase Auth Redirects**: Ensure the deployed Render URL is listed in the Supabase Auth redirect allow-list (do not overwrite existing preview/localhost entries).

> Note: There is no `render.yaml` committed in this repository; configure the service directly in the Render dashboard.

---

## Testing & Verification Status

Latest local verification results (P0 + P1 + P2 baseline, no code changes in P3):

| Check | Command | Status |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | Passed |
| Automated Tests | `npm test` | **95 / 95 passed** (17 suites across 14 files) |
| Production Build | `npm run build` | Passed |
| Linting | `npm run lint` | Passed (**0 errors, 0 warnings**) |

**Important honesty note**: Automated Supabase, sync, L2 cache, and Gemini Vision tests use **mocked** clients/responses. They verify logic, validation, error handling, and fallbacks, **not** live cloud database connectivity, live Gemini latency, or real-world mobile OCR accuracy.

---

## Security & Privacy Considerations

- **No raw photo cloud storage**: `scan_records` stores structured summaries only (`thumbUrl`, `thumbUrls`, `rawText`, and `photoCount` are stripped before upload).
- **Secret isolation**: `GEMINI_API_KEY` and `SUPABASE_SECRET_KEY` are strictly server-side; the browser receives only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (and `/api/auth/config` exposes only public values).
- **Strict RLS**: `anon` has zero grants on all database tables. User tables enforce `auth.uid()` ownership; the shared product cache grants authenticated `SELECT` only while backend writes use `SUPABASE_SECRET_KEY`.
- **Rate limiting & payload bounds**: Per-IP bounded sliding-window rate limiters protect `/api/scan/vision` (`10/min` default) and `/api/scan/explain` (`20/min` default), with `HTTP 429` + `Retry-After`. JSON body limits are scoped to `25 MB` on `/api/scan/vision` and `1 MB` globally.
- **Headers & input validation**: `X-Powered-By` disabled, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `https:`-only enforcement for external product URLs, GTIN/FSSAI validation, and `MAX_CUSTOM_PROFILE_ENTRIES = 50`.

---

## Current Limitations & Future Improvements

- **Migration `0004` pending**: Not yet executed in production Supabase; `open_food_facts` and `off_cross_check` columns remain local-only until applied.
- **Live cloud & device verification pending**: End-to-end verification of Render + live Supabase Auth/sync/L2 cache writes and physical mobile camera/OCR tests across varied lighting conditions remain outstanding.
- **Self-captured Indian FSSAI dataset unpopulated**: `datasets/indian-fssai-labels/` contains the schema, templates, and collection guide, but **no real product photographs or verified annotations yet**.
- **Original PPT file unavailable in repo**: The college presentation slide deck is not stored in this repository; see [`docs/COLLEGE_REQUIREMENTS.md`](docs/COLLEGE_REQUIREMENTS.md) for the transparent requirement mapping and gaps.
- **Future improvements**: Populate and verify the Indian FSSAI label dataset, measure real-world OCR/Vision extraction accuracy on physical packs, add distributed rate limiting if horizontally scaling beyond a single Node instance, and run live load/monitoring checks on Render.

---

## Additional Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Editable Mermaid diagrams, API route reference, and database/RLS summary
- [`docs/COLLEGE_REQUIREMENTS.md`](docs/COLLEGE_REQUIREMENTS.md) — Requirement-to-implementation mapping & missing presentation evidence
- [`docs/FEATURE_REFERENCE.md`](docs/FEATURE_REFERENCE.md) — Feature-to-file reference, test matrix & deployment checklist
- [`datasets/indian-fssai-labels/README.md`](datasets/indian-fssai-labels/README.md) — Self-captured dataset capture guide, schema & validation workflow
- [`datasets/indian-fssai-labels/COLLECTION_CHECKLIST.md`](datasets/indian-fssai-labels/COLLECTION_CHECKLIST.md) — Practical field collection checklist for the project team
