# Indian FSSAI Label Dataset — Team Collection Checklist

Use one copy of this checklist per packaged food product collected. Keep all records grounded in **actual physical products** — never invent entries or fill missing values with guesses.

> **Status**: Unpopulated template. Track real completed packs below only after both capture and two-person verification are done.

## Per-Product Field Checklist

- [ ] **Product logged**: Unique `productId` assigned (valid GTIN barcode digits preferred; otherwise sequential slug `prod-XXX`).
- [ ] **FSSAI vs barcode checked**: Confirmed `productId` is the retail barcode (NOT a 14-digit FSSAI licence number).
- [ ] **Ingredient list photo saved** in `images/ingredient/<productId>-ing-01.jpg`:
  - [ ] `INGREDIENTS:` header through end of list readable
  - [ ] INS / E-number additive codes legible
  - [ ] Compound/nested ingredients legible
- [ ] **Allergen declaration check**:
  - [ ] `"Contains: ..."` statement legible (same photo or `<productId>-ing-02.jpg`)
  - [ ] Precautionary `"May contain ..."` / shared-equipment notice legible (if printed)
- [ ] **Nutrition table photo saved** in `images/nutrition/<productId>-nut-01.jpg`:
  - [ ] `Per 100 g` / `Per 100 ml` column header legible
  - [ ] Sugar, Sodium (or Salt), Saturated Fat, and Trans Fat rows legible
  - [ ] Units (`g`, `mg`, `kcal`) and serving size visible
- [ ] **Date block photo saved** in `images/expiry/<productId>-exp-01.jpg`:
  - [ ] `USE BY` / `EXP` / `BEST BEFORE` text and stamped date legible
  - [ ] `MFG` / `PKD` and batch code distinguishable from expiry date
- [ ] **Privacy & quality checked**:
  - [ ] No faces, receipts, store info, or personal data in frame
  - [ ] EXIF GPS metadata stripped before sharing/committing
  - [ ] Honest `imageQuality` tag chosen (`clear`, `glare`, `blurry`, `low_light`, or `skewed`)
- [ ] **Human transcription & verification**:
  - [ ] Annotator A typed `exactLabelText` verbatim and filled all 15 required `schema.json` fields (`null` for missing nutrition/date values, never `0`)
  - [ ] Annotator B independently re-checked every field against the original photos
  - [ ] `verificationStatus` updated to `"verified_by_human"`
- [ ] **Validation script passed** (see `datasets/indian-fssai-labels/README.md`) with `0` errors.

## Suggested Category Coverage (Target Guide)

Aim for varied real Indian retail packs across categories before calculating any evaluation metrics:

- [ ] Biscuits, cookies & wafers (typically milk/gluten/soy lecithin, sugar, trans fat)
- [ ] Salty snacks & namkeen (typically high sodium, peanuts/spices, INS codes)
- [ ] Dairy & plant-based beverages (milk/lactose/soy, `USE BY` vs `BEST BEFORE`)
- [ ] Instant noodles / ready-to-cook mixes (compound ingredients, MSG/INS 621/635, sodium)
- [ ] Breakfast cereals / oats / spreads (added sugar, peanuts, fibre/protein)
- [ ] Confectionery, chocolates & sweets (soy lecithin, milk solids, preservatives/colours)

## Team Batch Progress Log

| `productId` | Category | Photos (`ing`/`nut`/`exp`) | Annotator A | Annotator B | Status |
| --- | --- | --- | --- | --- | --- |
| *(no real products collected yet)* | — | — | — | — | Pending |
