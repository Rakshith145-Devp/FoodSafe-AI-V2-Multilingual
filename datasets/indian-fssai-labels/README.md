# Indian FSSAI Packaged-Food Label Dataset (Self-Captured Template)

This directory stores self-captured photographs and verified human annotations for Indian packaged-food labels following FSSAI (Food Safety and Standards Authority of India) packaging conventions.

## Policy: No Fabricated Data
- **Do not** add synthetic, AI-generated, or unverified product annotations or OCR/accuracy metrics.
- Every entry added to `annotations.json` or `annotations.csv` must come from an actual physical packaged product photographed by the project team and manually transcribed/verified from the pack.

## Directory Layout
```text
datasets/indian-fssai-labels/
├── README.md
├── schema.json                   # JSON Schema validating annotation records
├── annotations.template.json     # Empty template structure ready for real product records
├── annotations.template.csv      # Spreadsheet-friendly CSV template header
└── images/
    ├── ingredient/               # Close-ups of ingredient list & allergen declaration blocks
    ├── nutrition/                # Nutrition Facts / Nutritional Information per 100 g tables
    └── expiry/                   # Batch, Mfg, Use By / Best Before date stamps
```

## Required Annotation Fields (see `schema.json`)
- `productId`: Unique product slug or EAN-13 barcode (e.g. `8901234567890` or `prod-001`)
- `imageId`: Unique filename/identifier for the photograph (e.g. `prod-001-ing-01`)
- `imageCategory`: One of `"ingredient"`, `"nutrition"`, `"expiry"`
- `imagePath`: Relative path under `images/<category>/`
- `exactLabelText`: Exact manually transcribed text printed on that photograph
- `ingredients`: Array of ingredient tokens as printed
- `declaredAllergens`: Confirmed allergens printed or listed (e.g. `["milk", "gluten"]`)
- `possibleCrossContact`: Precautionary "May contain" / shared-equipment notices
- `additives`: INS / E-numbers printed on the pack (e.g. `["INS 322", "INS 500(ii)"]`)
- `expiryDate`: Printed expiry / best-before date string + ISO `YYYY-MM-DD` when stated (or `null`)
- `sugarPer100g`: Numeric value in grams per 100 g/ml (or `null` if absent on that photo)
- `sodiumMgPer100g`: Numeric value in mg per 100 g/ml (or `null` if absent on that photo)
- `imageQuality`: Observed photo quality (`"clear"`, `"glare"`, `"blurry"`, `"low_light"`, `"skewed"`)
- `source`: Capture source metadata (e.g. `"self_captured_mobile"`)
- `verificationStatus`: `"unverified"` | `"verified_by_human"`
