# Project memory

## Product intent & audience

- **FoodSafe AI – Food Label and Allergy Assistant**: full working app (not a mockup), built for a college project demo; every button functional.
- Users capture/upload packaged-food label images, run in-browser OCR, and get personalised safety verdicts from their allergy/dietary profile, plus a safety dashboard and history.
- Target users: people with allergies (milk, soy, peanuts, gluten), dietary preferences (vegan, lactose-free, gluten-free), and health concerns (diabetes, hypertension).
- Sample label data is badged "Simulated" vs real OCR results.

## Brand personality & voice

- Professional, honest, safety-first food-tech tone.
- Results never presented as a guarantee — disclaimer on every result.
- Unconfigured services (AWS backend) honestly labelled "not connected" / "planned" — never faked; unreliable OCR results honestly reported rather than defaulted to safe/none.

## Visual design & UX direction

- Premium food-tech aesthetic: white + deep-green palette, professional cards, Lucide icons.
- Traffic-light dashboard: GREEN/SAFE-TO-REVIEW, YELLOW/CAUTION, RED/AVOID with ordered explanations and precautions; caution threshold tied to OCR confidence.
- Additives can display "Not reliably detected" (instead of "None detected") when confidence is low.
- Mobile-first: bottom nav on phones, top nav on desktop; tab badge counts (e.g. History).
- Live OCR progress feedback; image-quality checks (blur/lighting) prompt retakes (incl. <20-character result gate) before processing.

## Decisions, constraints & rationale

- Stack: Vite + React (JSX), Tailwind, lucide-react only; `@/` path alias. No backend — entire pipeline is frontend (`src/lib/ocr.ts`, `src/lib/analysis.ts`); Python/AWS backend (Lambda, Tesseract/OpenCV, DynamoDB, SNS, CloudWatch) documented in About screen as planned, not connected.
- OCR: Tesseract.js in-browser, ~2 MB worker on first scan; JS preprocessing pipeline (upscale, contrast stretch, Otsu). Runs at PSM 6 (single text block); confidence is word-level mean, not whole-page mean.
- Local storage is source of truth for profile + history (max ~20 scans, reopenable/deletable).

### OCR fixes applied (from prior diagnosis; diagnosis was read-only, fixes now implemented)

- `src/lib/ocr.ts`: PSM 6 + word-mean confidence; image preprocessing deliberately unchanged (root cause was segmentation/parsing, not the image pipeline).
- `src/lib/analysis.ts`: text-normalisation pass (O→0, l/I→1 in digit runs, €→E, "IVIar"-style month repair, "OATS" untouched); fuzzy "INGREDIENTS" header matching; section-end detection tolerant of misread stop-words; fallback path gated so manufacturer text (company, address, websites, net weight, MRP, storage lines) can't be treated as ingredients; expiry parsed first after Best before/Use by/Exp keywords, batch codes no longer false dates; damaged E-numbers (E1O2, €322) repaired before additive matching.
- `src/types.ts`: optional flag for "additives unreliable" state.
- `src/screens/ResultsScreen.tsx`: shows "Not reliably detected" for additives below 60% confidence; missing/unusable ingredient list can never yield a bare green verdict — a caution finding is always added.
- `src/screens/ScanScreen.tsx`: removed two unused variables (lint only).
- Architecture, API contracts, history, profiles, findings, precautions, nutrition signals, and milk/dairy substring detection (casein→milk etc.) all preserved.

### Test status

- 24-case parsing test suite against real parsing code: 24/24 pass; type check clean, lint clean (5 pre-existing style warnings remain), production build passes.
- Verified: milk/dairy detection (milk solids, casein→milk), sugar/sodium extraction, expiry detection, packaging-text rejection, allergen preservation, nutrition signals.
- Two early test failures were wrong test expectations (a past 2026 date correctly reads "expired"), not app bugs.
- Temp test files are removed after runs; the suite is not part of the repo.

## Open questions & assumptions

- Assumed four allergies / three dietary preferences / both health concerns are the complete profile option set.
- Sugar/sodium thresholds approximated from official guidance; exact cutoffs may need review.
- AWS integration timing, credentials, and deployment targets undefined; credentials belong in secure storage, never hardcoded.
- Real-photo OCR accuracy on poor-quality photos accepted for prototype; retake flow is the mitigation.
- Normalisation/PSM fixes now implemented and tested on parsing logic, but only manually spot-checkable on real photos — user has manual testing instructions (simulated samples, real photo, blur retake, low-confidence scan, history round-trip). Real-photo retest pending user confirmation.
- PSM 6 vs PSM 3 behaviour on varied label layouts may need tuning if new sample types behave poorly.