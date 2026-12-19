# Indian FSSAI Packaged-Food Label Dataset (Self-Captured Template)

This directory stores self-captured photographs and manually verified human annotations for real Indian packaged-food labels following FSSAI (Food Safety and Standards Authority of India) packaging conventions.

> **Current Dataset Status**: **Empty (Template Only).** No product photographs or verified annotation records have been added yet. Only `.gitkeep` placeholders exist under `images/ingredient/`, `images/nutrition/`, and `images/expiry/`.

## Policy: No Fabricated Data
- **Do not** add synthetic, AI-generated, scraped-without-consent, or unverified product records.
- **Do not** report OCR, Gemini Vision, or allergen-detection accuracy percentages until verified real records are populated and evaluated.
- Every entry in `annotations.json` or `annotations.csv` must originate from an actual physical packaged product photographed by the project team and manually transcribed/verified from the pack.

## Directory Layout (Preserved)

```text
datasets/indian-fssai-labels/
├── README.md                     # This guide
├── COLLECTION_CHECKLIST.md       # Practical team field-collection checklist
├── schema.json                   # JSON Schema (Draft 2020-12) validating annotation records
├── annotations.template.json     # Empty JSON template ready for real product records
├── annotations.template.csv      # Spreadsheet-friendly CSV template header
└── images/
    ├── ingredient/               # Close-ups of ingredient list & allergen declaration blocks
    ├── nutrition/                # Nutrition Facts / Nutritional Information per 100 g/ml tables
    └── expiry/                   # Batch, Mfg/Packed, Use By / Best Before date stamps
```

> Do not rename or alter `schema.json`, `annotations.template.json`, or `annotations.template.csv`. Copy the templates to `annotations.json` / `annotations.csv` when adding verified records so the clean templates stay intact.

---

## Systematic Capture Protocol

For each physical packaged product, aim to capture clear, readable photographs covering every key panel. Assign one consistent `productId` (prefer the valid EAN-13/GTIN barcode digits, e.g., `8901234567890`; otherwise a unique slug like `prod-001`) so multiple photos of the same pack link together.

### 1. Product Identification
- Note brand name, variant/flavour, net weight/volume, and packaging material (matte pouch, glossy wrapper, cardboard box, bottle, tin).
- Keep the FSSAI licence number **separate** from the retail barcode. Do **not** enter a 14-digit FSSAI licence number as `productId` when a valid GTIN-8/12/13/14 barcode is printed.
- Aim for diverse Indian retail categories (biscuits/snacks, dairy/beverages, instant noodles/mixes, spices/condiments, breakfast cereals, sweets/confectionery) and a mix of clean vs challenging print surfaces.

### 2. Barcode Capture
- Photograph or read the retail barcode (`EAN-13`, `EAN-8`, `UPC-A`, or `GTIN-14`) flat and unobstructed.
- Verify the check digit before using the digits as `productId`.
- If the barcode is absent, damaged, or unreadable, use a sequential slug (`prod-001`, `prod-002`, ...) and note it in your team's tracking sheet.
- Save barcode-only reference shots outside `images/{ingredient,nutrition,expiry}/` (or keep them in your local working folder) unless you extend the schema in a future version — `schema.json` currently permits only `ingredient`, `nutrition`, and `expiry` categories.

### 3. Ingredient-List Photographs (`images/ingredient/`)
- Capture the full `INGREDIENTS:` header through the end of the ingredient list, including nested parentheses (e.g., compound ingredients) and `INS` / `E-number` additive codes.
- File naming convention: `<productId>-ing-01.jpg` (increment `-02`, `-03` if split across folds or curved seams).

### 4. Allergen Declaration Photographs (`images/ingredient/`)
- Make sure `"Contains: ..."`, bolded allergens, and precautionary `"May contain ..." / "Processed in a facility that..."` statements are clearly visible in frame (either inside the ingredient photo or as a separate `<productId>-ing-02.jpg` close-up).
- Capture exact wording — do not paraphrase `"May contain"` into `"Contains"`.

### 5. Nutrition-Table Photographs (`images/nutrition/`)
- Capture the entire Nutrition Information table including column headers (`Per 100 g` / `Per 100 ml` and `Per Serve` if printed), units (`g`, `mg`, `kcal`), and serving size.
- Confirm that **Total Sugar**, **Sodium** (or Salt), **Saturated Fat**, and **Trans Fat** rows are legible and not cut off by a crease.
- File naming convention: `<productId>-nut-01.jpg`.

### 6. Manufacturing & Expiry Date Photographs (`images/expiry/`)
- Capture stamped/inkjet/embossed date blocks in full, including labels such as `MFG`, `PKD`, `USE BY`, `EXP`, `BEST BEFORE`, shelf-life wording (e.g., `"Best before 6 months from manufacture"`), and adjacent batch codes.
- Note whether the pack prints only a relative shelf life + `MFG` date or an explicit `EXP`/`BB` date.
- File naming convention: `<productId>-exp-01.jpg`.

---

## Image-Quality Guidelines

- **Resolution**: Use native mobile rear camera (avoid digital zoom or heavy messaging-app compression). Keep images upright (`0°` rotation).
- **Lighting**: Prefer diffused daylight or indirect indoor lighting. Tilt slightly away from overhead lamps to eliminate white specular glare on foil/plastic pouches.
- **Framing & Focus**: Hold the camera parallel to the label surface so text lines are horizontal; tap to focus on the smallest printed font (usually INS codes or dot-matrix expiry stamps).
- **Background**: Place flexible pouches flat on a plain surface and gently smooth creases without covering any text with fingers.
- **Quality Tagging (`imageQuality`)**: Tag honestly using one of the schema enum values:
  - `"clear"` — sharp, readable, minimal glare/skew
  - `"glare"` — reflections obscure one or more characters
  - `"blurry"` — motion blur or out-of-focus text
  - `"low_light"` — grainy, dark, or shadowed
  - `"skewed"` — angled/curved surface distorts text lines
  - Including a small, realistic subset of non-`"clear"` real photos helps evaluate robustness and retake prompts — just tag them accurately.

---

## Manual Transcription & Verification Workflow

1. **Copy templates**: Create working files `annotations.json` (copied from `annotations.template.json`) and optionally `annotations.csv` (copied from `annotations.template.csv`).
2. **Transcribe verbatim (Annotator A)**: Open each photo at 100% zoom and type the exact printed text into `exactLabelText`. Do **not** auto-correct typos on the pack or copy OCR output unedited.
3. **Populate structured fields**: Extract `ingredients`, `declaredAllergens`, `possibleCrossContact`, `additives`, `expiryDate`, `sugarPer100g`, and `sodiumMgPer100g` following the annotation rules below.
4. **Independent verification (Annotator B)**: A second team member re-checks every field against the original photograph (especially `declaredAllergens`, `INS` codes, decimal points in `sugarPer100g` / `sodiumMgPer100g`, and `expiryDate.isoDate`).
5. **Flip status**: Only change `verificationStatus` from `"unverified"` to `"verified_by_human"` after Annotator B confirms zero discrepancies.

---

## Annotation Guidelines (`schema.json` Field Reference)

All records **must** include all 15 required keys defined in `schema.json`:

| Field | Type / Format | Annotation Rule |
| --- | --- | --- |
| `productId` | Non-empty string | Valid barcode digits (e.g., `8901234567890`) or unique slug (`prod-001`) |
| `imageId` | Non-empty string | Unique ID matching filename stem (e.g., `prod-001-ing-01`) |
| `imageCategory` | `"ingredient" \| "nutrition" \| "expiry"` | Must match the subfolder in `imagePath` |
| `imagePath` | String matching `^images/(ingredient\|nutrition\|expiry)/` | Relative path inside this directory |
| `exactLabelText` | String | Verbatim human transcription of all visible label text in that photo |
| `ingredients` | `string[]` | Individual printed ingredient tokens in pack order (`[]` if not present on that photo) |
| `declaredAllergens` | Array of `"milk" \| "soy" \| "peanuts" \| "gluten"` | Confirmed allergens present in ingredients or `Contains:` block (schema enum). Record other allergens in `exactLabelText` until schema is expanded. |
| `possibleCrossContact` | `string[]` | Precautionary `"May contain"` / shared-equipment notices verbatim (separate from `declaredAllergens`) |
| `additives` | `string[]` | Printed INS/E-numbers (e.g., `"INS 322"`, `"INS 500(ii)"`, `"E330"`) |
| `expiryDate` | `{ printedText, isoDate, labelType }` or `null` | `isoDate` as `YYYY-MM-DD` (or `null` if month-only/absent); `labelType` one of `"use_by"`, `"expiry"`, `"best_before"`. Do **not** record `MFG`/`PKD` or batch codes here. |
| `sugarPer100g` | Non-negative number or `null` | Grams **per 100 g/ml** only (convert or leave `null` if only per-serve is printed without per-100 g basis). Never use `0` for missing data. |
| `sodiumMgPer100g` | Non-negative number or `null` | Milligrams **per 100 g/ml** only. Never use `0` for missing data. |
| `imageQuality` | `"clear" \| "glare" \| "blurry" \| "low_light" \| "skewed"` | Honest visual assessment of the photograph |
| `source` | String | Capture provenance (e.g., `"self_captured_mobile"`) |
| `verificationStatus` | `"unverified" \| "verified_by_human"` | `"verified_by_human"` only after two-person check against the physical photo |

> **CSV note**: When using `annotations.template.csv`, keep `declaredAllergens`, `possibleCrossContact`, `ingredients`, and `additives` semicolon-delimited (`;`) inside quoted cells so commas inside ingredient text do not break columns.

---

## Dataset Validation Instructions

Before using `annotations.json` for evaluation or committing changes, run a quick validation check with Node.js (no extra dependencies required):

```bash
node --input-type=module -e "
import fs from 'node:fs';
import path from 'node:path';

const base = 'datasets/indian-fssai-labels';
const file = path.join(base, 'annotations.json');
if (!fs.existsSync(file)) { console.log('annotations.json not created yet (template only).'); process.exit(0); }
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const required = ['productId','imageId','imageCategory','imagePath','exactLabelText','ingredients','declaredAllergens','possibleCrossContact','additives','expiryDate','sugarPer100g','sodiumMgPer100g','imageQuality','source','verificationStatus'];
const cats = new Set(['ingredient','nutrition','expiry']);
const quals = new Set(['clear','glare','blurry','low_light','skewed']);
const allergens = new Set(['milk','soy','peanuts','gluten']);
const seenIds = new Set();
let errors = 0;

for (const [i, r] of (data.records ?? []).entries()) {
  const miss = required.filter((k) => !(k in r));
  if (miss.length) { console.error('Record', i, 'missing:', miss); errors++; }
  if (seenIds.has(r.imageId)) { console.error('Duplicate imageId:', r.imageId); errors++; }
  seenIds.add(r.imageId);
  if (!cats.has(r.imageCategory)) { console.error('Invalid imageCategory:', r.imageCategory); errors++; }
  if (!new RegExp('^images/' + r.imageCategory + '/').test(r.imagePath)) { console.error('imagePath mismatch:', r.imagePath); errors++; }
  if (!fs.existsSync(path.join(base, r.imagePath))) { console.error('Missing image file:', r.imagePath); errors++; }
  if (!quals.has(r.imageQuality)) { console.error('Invalid imageQuality:', r.imageQuality); errors++; }
  if ((r.declaredAllergens ?? []).some((a) => !allergens.has(a))) { console.error('Invalid declaredAllergen:', r.declaredAllergens); errors++; }
  if (r.sugarPer100g !== null && (typeof r.sugarPer100g !== 'number' || r.sugarPer100g < 0)) { console.error('Invalid sugarPer100g:', r.sugarPer100g); errors++; }
  if (r.sodiumMgPer100g !== null && (typeof r.sodiumMgPer100g !== 'number' || r.sodiumMgPer100g < 0)) { console.error('Invalid sodiumMgPer100g:', r.sodiumMgPer100g); errors++; }
}
console.log('Checked', (data.records ?? []).length, 'records. Errors:', errors);
if (errors > 0) process.exit(1);
"
```

Verify that:
- Zero missing image files exist.
- Zero duplicate `imageId` entries exist.
- `imagePath` matches `imageCategory` and actually resolves on disk.
- All records evaluated in reports have `verificationStatus === "verified_by_human"`.

---

## Privacy & Responsible Data Handling

- **No personal data**: Ensure photographs do not show faces, hands with identifiable marks/jewelry where avoidable, home addresses, store receipts, payment cards, or phone screens with personal information.
- **No third-party copyrighted scans**: Capture your own physical product packs — do not copy images from e-commerce sites or other datasets without compatible licences.
- **Strip EXIF GPS metadata** before sharing or committing photographs publicly.
- **Keep raw photos out of the app database**: Never upload dataset images into `public.scan_records` or commit secrets alongside annotations.
- **Honest reporting**: Report dataset size, `imageQuality` distribution, and unverified/skipped entries transparently in your college report.
