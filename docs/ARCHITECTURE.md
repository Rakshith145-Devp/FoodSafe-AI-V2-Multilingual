# FoodSafe AI V2 — System Architecture

This document provides editable Mermaid diagrams, API endpoint documentation, and database/RLS summaries reflecting the current codebase.

## 1. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Browser["Client PWA (React 18 + Vite + Workbox)"]
    Screens["Screens: Dashboard, Scan, Results,\nCompare, History, Profile, About"]
    LocalEngines["Local Engines:\nTesseract.js OCR, @zxing Barcode,\nImaging, Analysis Rules, Completeness, Compare"]
    I18N["i18next (en, kn, hi, ta)"]
    LocalStore["localStorage + IndexedDB\n(Profile, History, Consent, Offline Queue)"]
  end

  subgraph Backend["Express 5 Server (server.ts)"]
    Middleware["Security Headers, trust proxy=1,\nScoped JSON Limits (25 MB Vision / 1 MB Global),\nSliding-Window Rate Limiters"]
    Routes["REST API (/api/*)"]
    Services["server/vision.ts, explain.ts,\nopenfoodfacts.ts, profile.ts, sync.ts, supabase.ts"]
  end

  subgraph External["External & Cloud Services"]
    Gemini["Google Gemini API\n(@google/genai)"]
    OFF["Open Food Facts API v3"]
    Auth["Supabase Auth"]
    PG["Supabase PostgreSQL + RLS"]
  end

  Screens --> LocalEngines
  Screens --> I18N
  LocalEngines --> LocalStore
  Screens -->|HTTPS JSON| Middleware --> Routes --> Services
  Services --> Gemini
  Services --> OFF
  Services -->|"User JWT (RLS)"| PG
  Services -->|"SUPABASE_SECRET_KEY (L2 cache only)"| PG
  Screens <-->|"Publishable Key"| Auth
```

## 2. Label Scan & Open Food Facts Cross-Check Flow

```mermaid
sequenceDiagram
  actor User
  participant Scan as ScanScreen / ResultsScreen
  participant Local as Imaging + OCR + @zxing
  participant API as Express Backend
  participant Gemini as Gemini Vision API
  participant L1 as L1 Memory Cache (30m)
  participant L2 as L2 Supabase Cache (24h)
  participant OFF as Open Food Facts v3

  User->>Scan: Capture / upload 1–5 label photos
  Scan->>Local: Resize, compress & blur/light quality check
  alt Online & Gemini configured
    Scan->>API: POST /api/scan/vision (rate limit 10/min, 25 MB max)
    API->>Gemini: Structured JSON extraction (58 s budget, retry/fallback)
    Gemini-->>API: VisionExtractionResult (incl. transFatPer100g)
    API-->>Scan: Normalized label data
  else Offline or Vision unavailable
    Scan->>Local: Tesseract.js OCR (PSM 6, word-mean confidence)
    Local-->>Scan: Normalized OCR text + extracted fields
  end
  Scan->>Local: assess() + completeness + nutritional benefits
  opt Barcode detected or scanned
    Scan->>API: GET /api/openfoodfacts/product/:barcode
    API->>API: GTIN-8/12/13/14 check + FSSAI rejection guard
    API->>L1: Check L1 cache
    alt L1 miss
      API->>L2: Query external_food_products (secret key client)
      alt L2 miss or expired
        API->>OFF: Fetch v3 product (12 req/min cap, 8 s timeout)
        OFF-->>API: Product JSON
        API->>L2: Upsert cached row (expires_at = +24h)
      end
      API->>L1: Store product (30m TTL; 5m for 404s)
    end
    API-->>Scan: Attributed OpenFoodFactsProduct
    Scan->>Local: compareOffWithLabel() (never overwrites label fields)
  end
```

## 3. Authentication & Cloud Scan Sync Flow

```mermaid
sequenceDiagram
  actor User
  participant App as React App
  participant SupaAuth as Supabase Auth
  participant API as Express Backend (/api/sync/scans)
  participant DB as Postgres scan_records (RLS)

  User->>App: Sign in / Register
  App->>SupaAuth: Email/password auth (publishable key)
  SupaAuth-->>App: Access JWT
  Note over App: Sync runs ONLY when online,<br/>authenticated & syncConsent = true
  App->>App: toSyncSummaryPayload() (strips thumbUrl, thumbUrls, rawText, photoCount)
  App->>API: POST /api/sync/scans (Bearer JWT)
  API->>API: Verify JWT + validate/sanitize payload (https URLs, bounds)
  API->>DB: Upsert with conflict check (server_newer / duplicate skip)
  Note over API,DB: Falls back cleanly on 42703/PGRST204<br/>if migration 0004 is not yet applied
  DB-->>API: Synced timestamps
  API-->>App: acceptedIds / skippedDuplicateIds / conflicts
  App->>App: mergeScanHistories() (keeps local photos & historical findings)
```

## 4. Backend REST API Reference

| Method | Path | Auth | Body Limit | Rate Limit | Purpose |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | None | — | — | Health check & Gemini/Supabase configuration flags |
| `GET` | `/api/auth/config` | None | — | — | Public Supabase URL & publishable key for client boot |
| `GET` | `/api/auth/session` | Bearer JWT | — | — | Validate current Supabase session |
| `GET` | `/api/profile` | Bearer JWT | — | — | Fetch authenticated user's profile |
| `PUT` | `/api/profile` | Bearer JWT | `1 MB` | — | Validate & save profile (max 50 custom entries) |
| `POST` | `/api/scan/vision` | None | `25 MB` | `10 req/min/IP` (default) | Multi-photo Gemini Vision extraction |
| `POST` | `/api/scan/explain` | None | `1 MB` | `20 req/min/IP` (default) | Multilingual AI explanation generation |
| `GET` | `/api/sync/scans` | Bearer JWT | — | — | List authenticated user's cloud scan records |
| `POST` | `/api/sync/scans` | Bearer JWT | `1 MB` | — | Push sanitized scan summaries (up to 50/batch) |
| `DELETE` | `/api/sync/scans/:id` | Bearer JWT | — | — | Delete a single cloud scan record |
| `DELETE` | `/api/sync/scans` | Bearer JWT | — | — | Clear authenticated user's cloud scan records |
| `GET` | `/api/openfoodfacts/product/:barcode` | None | — | `12 req/min` upstream | GTIN/FSSAI-validated OFF v3 lookup with L1/L2 cache |

## 5. Database Tables & Row Level Security Summary

| Table | Migration | `anon` Access | `authenticated` Access | Notes |
| --- | --- | --- | --- | --- |
| `public.user_profiles` | `0001`, `0002` | None (revoked) | `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `auth.uid() = id` | `custom_preferences` JSONB validated by trigger + GIN index |
| `public.scan_records` | `0001`, `0004` (pending) | None (revoked) | `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `auth.uid() = user_id` | Stores structured `extracted`, historical `findings`, `ai_explanations`; `0004` adds nullable `open_food_facts` & `off_cross_check` |
| `public.external_food_products` | `0003` | None (revoked) | `SELECT` only (`using (true)`) | Shared reference cache written only by backend via `SUPABASE_SECRET_KEY` |

## 6. Runtime Safety Notes

- **Port resolution**: `resolveServerPort(process.env.PORT, process.argv.slice(2))` uses Render's `PORT` env var with local fallback `3000`.
- **Graceful shutdown**: `SIGTERM`/`SIGINT` stop new connections, wait for in-flight requests up to a timeout, close idle connections, and guard against duplicate execution.
- **No horizontal shared rate-limit store**: Sliding-window limiters are in-memory per Node.js process.
