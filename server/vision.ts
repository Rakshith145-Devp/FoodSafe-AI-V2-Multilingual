import { GoogleGenAI, Type } from '@google/genai';

export interface VisionImageInput {
  mimeType: string;
  data: string;
}

export interface VisionAdditive {
  code: string;
  name: string;
}

export interface VisionNutritionRow {
  label: string;
  unit?: string | null;
  per100g?: number | null;
  perServing?: number | null;
  percentRda?: number | null;
  sourceColumn?: 'per_100g' | 'per_serving' | 'percent_rda' | 'unknown';
}

export interface VisionExtractionResult {
  productName: string | null;
  rawText: string;
  ingredients: string[];
  declaredContains: string[];
  mayContain: string[];
  additives: VisionAdditive[];
  expiryText: string | null;
  expiryIso: string | null;
  mrpText: string | null;
  mrpAmount: number | null;
  manufacturingDateText: string | null;
  manufacturingDateIso: string | null;
  manufacturingDateKind: 'mfg' | 'packed' | null;
  shelfLifeText: string | null;
  productCategory: string | null;
  sugarPer100g: number | null;
  totalSugarPer100g: number | null;
  addedSugarPer100g: number | null;
  sodiumMgPer100g: number | null;
  saltGPer100g: number | null;
  nutritionBasis: 'per_100g' | 'per_serving' | 'unknown' | null;
  nutritionBasisNote: string | null;
  nutritionColumns?: string[];
  nutritionRows?: VisionNutritionRow[];
  saturatedFatPer100g: number | null;
  transFatPer100g: number | null;
  cholesterolMgPer100g: number | null;
  caloriesKcalPer100g: number | null;
  proteinPer100g: number | null;
  fibrePer100g: number | null;
  calciumMgPer100g: number | null;
  ironMgPer100g: number | null;
  potassiumMgPer100g: number | null;
  servingSizeText: string | null;
  detectedBarcode: string | null;
  confidence: number;
  unreadableFields: string[];
  notes: string[];
}

export class VisionServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MAX_VISION_IMAGES = 5;
export const MAX_IMAGE_BASE64_LENGTH = 6 * 1024 * 1024; // ~4.5 MB decoded per image
export const MAX_TOTAL_BASE64_LENGTH = 16 * 1024 * 1024; // ~12 MB decoded total across all photos
export const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const PRIMARY_VISION_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_VISION_MODEL = 'gemini-4-hydrogen';

export const PRIMARY_ATTEMPT_TIMEOUT_MS = 35000;
export const SECONDARY_ATTEMPT_TIMEOUT_MS = 24000;
export const FALLBACK_ATTEMPT_TIMEOUT_MS = 28000;
export const MAX_TOTAL_VISION_BUDGET_MS = 58000;
const MIN_ATTEMPT_WINDOW_MS = 8000;

export const EXTRACTION_PROMPT = [
  'You are a precision optical extraction engine for packaged food labels.',
  'Analyze ALL provided photographs together as parts of the SAME food product (for example: front label, ingredient list, allergen notice, nutrition facts table, and expiry/best-before stamp).',
  'Merge findings from every photo into one unified JSON object (e.g. ingredients from one photo, expiry date from another, nutrition facts from another).',
  'Rules:',
  '1. Transcribe only text and values actually visible in the photographs. NEVER guess, infer, extrapolate, or invent missing ingredients, allergens, dates, or nutrition figures.',
  '2. Return null (scalar) or [] (array) when a field is not visible. Add a category to unreadableFields ("productName", "ingredients", "allergens", "additives", "expiry", "manufacturingDate", "shelfLife", "mrp", "nutrition") ONLY when that text IS present in the photo but is blurry, cropped, glared, or obscured. Do NOT add "mrp", "manufacturingDate", or "shelfLife" to unreadableFields merely because that panel or phrase is not printed on the pack.',
  '3. Put all readable text from all images in rawText (preserving all printed dates, MFG/MFD/PKD/Use By/Expiry/Best Before labels, shelf-life statements, MRP price lines, and Nutrition Facts rows with column headers verbatim using " | " between columns on the same row).',
  '4. Extract ingredients as an ordered list of individual ingredient strings.',
  '5. Extract declaredContains from explicit "Contains:" / allergen statements, and mayContain from "May contain" / "Made in a facility" / "Traces" statements.',
  '6. Extract additives and E-numbers (e.g. code "E322", name "E322 Soya Lecithin" or "Sodium Benzoate").',
  '7. Carefully distinguish Manufacturing Date (MFG/MFD/D.O.M.), Packed On (PKD/PKG/PCKD/D.O.P.), and Batch/Lot numbers from Use By, Expiry Date (EXP), and Best Before (BB). IGNORE "Manufactured by", "Packed by", "Marketed by", "Distributed by", company addresses, plot/survey numbers, FSSAI/licence/GST/registration/reference numbers, batch/lot codes, FY codes, copyright years, and "Est./Since" years. On Indian/FSSAI labels, numeric dates like 05/07/2027 follow DD/MM/YYYY (day first, then month). NEVER return a manufacturing, packing, or batch date in expiryText or expiryIso. Extract expiryText verbatim including its label if legible (e.g. "EXP 14/05/2027" or "Use By November 2027"). Set expiryIso to YYYY-MM-DD when a day is printed, or YYYY-MM when ONLY month and year are printed (NEVER invent day 01). Set both to null if no expiry/use-by/best-before date is legible. Extract manufacturingDateText, manufacturingDateIso (YYYY-MM-DD or YYYY-MM, never inventing day 01), and manufacturingDateKind ("mfg" or "packed") ONLY when explicitly printed; if uncertain, return null. Never fabricate an expiry date from manufacturing date + shelf life.',
  '8. Extract shelfLifeText verbatim if a duration statement is printed (e.g. "Best before 12 months from manufacture", "Shelf life: 1 yr", "Consume within 3 days of opening"); otherwise null. Do not calculate or fabricate a missing shelf-life text.',
  '9. Extract mrpText verbatim (e.g. "MRP ₹125.00 incl. of all taxes") and numeric mrpAmount (e.g. 125) ONLY when clearly legible; otherwise null. Never guess or infer price.',
  '10. If a concise product category or food type is clearly visible on the pack (e.g. "Mixed Vegetable Pickle", "Instant Noodles", "Mango Juice"), put the category phrase in productCategory (e.g. "Pickle", "Instant Noodles"); otherwise null.',
  '11. For the Nutrition Facts table, FIRST list exact column headers in nutritionColumns (e.g. ["Per 100 g", "Per serve (15 g)", "% RDA"]) and transcribe each visible row into nutritionRows with { label, unit, per100g, perServing, percentRda, sourceColumn }. Read every row horizontally staying strictly inside each column. NEVER put "% RDA" / "% DV" numbers into grams, mg, or kcal fields. NEVER put "Per serve" / "Per serving" values into "per_100g" / "*Per100g" fields! If a table has ONLY per-serving values (no Per 100 g/ml column), set nutritionBasis to "per_serving", put those numbers ONLY in nutritionRows[].perServing (NOT *Per100g), and set *Per100g scalar fields to null. If column alignment is unclear, set nutritionBasis to "unknown" and return null for uncertain values. Populate *Per100g scalar fields ONLY from the verified "Per 100 g / Per 100 ml" column (nutritionBasis = "per_100g"). Set nutritionBasisNote to the exact printed table header text. CRITICAL: Keep "Total Sugars" (totalSugarPer100g AND sugarPer100g) strictly separate from "Added Sugars" (addedSugarPer100g); NEVER put Added Sugars into totalSugarPer100g or sugarPer100g. Keep "Sodium" (sodiumMgPer100g, in mg — convert g to mg if printed in g) strictly separate from "Salt" (saltGPer100g, in g); NEVER invent sodium from salt or vice versa. Extract saturatedFatPer100g (g), transFatPer100g (g), cholesterolMgPer100g (mg), caloriesKcalPer100g (kcal), proteinPer100g (g), fibrePer100g (g), calciumMgPer100g (mg), ironMgPer100g (mg), and potassiumMgPer100g (mg), plus servingSizeText (exact printed serving size like "30 g" or "250 ml") when clearly readable; otherwise null.',
  '12. If an EAN-8, UPC-A, or EAN-13 product barcode number (8-13 digits under barcode bars—never an FSSAI license or batch number) is clearly legible, return digits only in detectedBarcode; otherwise null.',
  '13. Report confidence honestly from 0 to 100 reflecting overall legibility and completeness of the label photos.',
].join('\n');

export const VISION_INTERACTION_SCHEMA = {
  type: 'object',
  properties: {
    productName: {
      type: ['string', 'null'],
      description: 'Product name visible on the packaging, or null if not visible/readable.',
    },
    rawText: {
      type: 'string',
      description: 'Verbatim readable text transcribed across all provided label photographs, using " | " between table columns.',
    },
    ingredients: {
      type: 'array',
      items: { type: 'string' },
      description: 'Individual ingredients in label order, or empty array if unreadable.',
    },
    declaredContains: {
      type: 'array',
      items: { type: 'string' },
      description: 'Explicitly declared allergens from Contains/Allergen statements.',
    },
    mayContain: {
      type: 'array',
      items: { type: 'string' },
      description: 'Cross-contamination allergens from May Contain / facility warnings.',
    },
    additives: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['code', 'name'],
      },
      description: 'Visible E-numbers and food additives.',
    },
    expiryText: {
      type: ['string', 'null'],
      description: 'Exact printed Use By, Expiry, or Best Before text (never MFG/PKD/Batch/Address), or null if not readable.',
    },
    expiryIso: {
      type: ['string', 'null'],
      description: 'ISO date YYYY-MM-DD if day is printed, or YYYY-MM if only month and year are printed (do not invent day 01), otherwise null.',
    },
    mrpText: {
      type: ['string', 'null'],
      description: 'Exact printed MRP price line (e.g. "MRP ₹125.00 incl. of all taxes"), or null if absent/unreadable.',
    },
    mrpAmount: {
      type: ['number', 'null'],
      description: 'Numeric MRP amount if clearly readable (e.g. 125), otherwise null.',
    },
    manufacturingDateText: {
      type: ['string', 'null'],
      description: 'Exact printed Manufacturing (MFG/MFD) or Packed On (PKD/PKG) text (never "Manufactured by", address, batch, or licence), or null.',
    },
    manufacturingDateIso: {
      type: ['string', 'null'],
      description: 'ISO date YYYY-MM-DD or YYYY-MM for MFG/PKD (do not invent day 01), otherwise null.',
    },
    manufacturingDateKind: {
      type: ['string', 'null'],
      description: '"mfg" for manufacturing date, "packed" for packed/packaging date, or null.',
    },
    shelfLifeText: {
      type: ['string', 'null'],
      description: 'Exact printed shelf-life statement (e.g. "Best before 12 months from mfg"), or null if absent.',
    },
    productCategory: {
      type: ['string', 'null'],
      description: 'Concise food category printed or plainly indicated on the pack (e.g. "Pickle", "Biscuits"), or null.',
    },
    nutritionColumns: {
      type: 'array',
      items: { type: 'string' },
      description: 'Exact column headers in left-to-right order (e.g. ["Per serve (15 g)", "Per 100 g", "% RDA"]).',
    },
    nutritionRows: {
      type: 'array',
      description: 'Row-by-row nutrition table keeping per100g, perServing, and percentRda strictly separated.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Nutrient row label verbatim (e.g. "Protein", "Total Sugars", "Sodium").' },
          unit: { type: ['string', 'null'], description: 'Printed unit ("g", "mg", "kcal", etc.) or null.' },
          per100g: { type: ['number', 'null'], description: 'Numeric value ONLY from the Per 100 g / Per 100 ml column, or null.' },
          perServing: { type: ['number', 'null'], description: 'Numeric value ONLY from the Per serve / Per serving column, or null.' },
          percentRda: { type: ['number', 'null'], description: 'Numeric % RDA / % DV value ONLY from the percentage column, or null.' },
          sourceColumn: { type: ['string', 'null'], description: '"per_100g", "per_serving", "percent_rda", or "unknown".' },
        },
        required: ['label'],
      },
    },
    sugarPer100g: {
      type: ['number', 'null'],
      description: 'Total sugars (never Added Sugars, never per-serving, never %RDA) in grams per 100g/100ml, or null.',
    },
    totalSugarPer100g: {
      type: ['number', 'null'],
      description: 'Explicit "Total Sugars" row in grams per 100g/100ml (never Added Sugars, never per-serving, never %RDA), or null.',
    },
    addedSugarPer100g: {
      type: ['number', 'null'],
      description: 'Explicit "Added Sugars" row in grams per 100g/100ml (never Total Sugars, never per-serving, never %RDA), or null.',
    },
    sodiumMgPer100g: {
      type: ['number', 'null'],
      description: 'Explicit "Sodium" row per 100g/100ml converted to mg (never Salt, never per-serving, never %RDA), or null.',
    },
    saltGPer100g: {
      type: ['number', 'null'],
      description: 'Explicit "Salt" row per 100g/100ml in grams (never Sodium, never per-serving, never %RDA), or null.',
    },
    nutritionBasis: {
      type: ['string', 'null'],
      description: '"per_100g" ONLY if *Per100g values come from Per 100 g/ml column; "per_serving" if table is serving-only; otherwise "unknown".',
    },
    nutritionBasisNote: {
      type: ['string', 'null'],
      description: 'Exact printed table header (e.g. "Per 100 g | Per serve (15 g) | % RDA"), or null.',
    },
    saturatedFatPer100g: {
      type: ['number', 'null'],
      description: 'Saturated fat in grams per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    transFatPer100g: {
      type: ['number', 'null'],
      description: 'Trans fat in grams per 100g/100ml (never per-serving, never %RDA). Do not return 0 when missing.',
    },
    cholesterolMgPer100g: {
      type: ['number', 'null'],
      description: 'Cholesterol in mg per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    caloriesKcalPer100g: {
      type: ['number', 'null'],
      description: 'Energy/calories in kcal per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    proteinPer100g: {
      type: ['number', 'null'],
      description: 'Protein in grams per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    fibrePer100g: {
      type: ['number', 'null'],
      description: 'Dietary fibre/fiber in grams per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    calciumMgPer100g: {
      type: ['number', 'null'],
      description: 'Calcium in mg per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    ironMgPer100g: {
      type: ['number', 'null'],
      description: 'Iron in mg per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    potassiumMgPer100g: {
      type: ['number', 'null'],
      description: 'Potassium in mg per 100g/100ml (never per-serving, never %RDA), or null.',
    },
    servingSizeText: {
      type: ['string', 'null'],
      description: 'Printed serving size text (e.g. "30 g", "1 cup (240 ml)"), or null if not stated.',
    },
    detectedBarcode: {
      type: ['string', 'null'],
      description: 'Digits-only EAN/UPC barcode number if clearly readable under a barcode, otherwise null.',
    },
    confidence: {
      type: 'number',
      description: 'Overall extraction confidence percentage as an integer from 0 to 100 (e.g. 92 for sharp text, not 0-1).',
    },
    unreadableFields: {
      type: 'array',
      items: { type: 'string' },
      description: 'Field categories that are present in the photo but blurry, cropped, or obscured.',
    },
    notes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Factual notes about image legibility or missing label panels.',
    },
  },
  required: [
    'rawText',
    'ingredients',
    'declaredContains',
    'mayContain',
    'additives',
    'confidence',
    'unreadableFields',
    'notes',
  ],
};

export const VISION_GENERATE_CONTENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    productName: { type: Type.STRING, nullable: true, description: 'Product name visible on the packaging, or null if not visible/readable.' },
    rawText: { type: Type.STRING, description: 'Verbatim readable text transcribed across all provided label photographs, using " | " between table columns.' },
    ingredients: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Individual ingredients in label order, or empty array if unreadable.' },
    declaredContains: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Explicitly declared allergens from Contains/Allergen statements.' },
    mayContain: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Cross-contamination allergens from May Contain / facility warnings.' },
    additives: {
      type: Type.ARRAY,
      description: 'Visible E-numbers and food additives.',
      items: {
        type: Type.OBJECT,
        properties: { code: { type: Type.STRING }, name: { type: Type.STRING } },
        required: ['code', 'name'],
      },
    },
    expiryText: { type: Type.STRING, nullable: true, description: 'Exact printed Use By, Expiry, or Best Before text (never MFG/PKD/Batch/Address), or null if not readable.' },
    expiryIso: { type: Type.STRING, nullable: true, description: 'ISO date YYYY-MM-DD if day is printed, or YYYY-MM if only month and year are printed (do not invent day 01), otherwise null.' },
    mrpText: { type: Type.STRING, nullable: true, description: 'Exact printed MRP price line (e.g. "MRP ₹125.00 incl. of all taxes"), or null if absent/unreadable.' },
    mrpAmount: { type: Type.NUMBER, nullable: true, description: 'Numeric MRP amount if clearly readable (e.g. 125), otherwise null.' },
    manufacturingDateText: { type: Type.STRING, nullable: true, description: 'Exact printed Manufacturing (MFG/MFD) or Packed On (PKD/PKG) text (never "Manufactured by", address, batch, or licence), or null.' },
    manufacturingDateIso: { type: Type.STRING, nullable: true, description: 'ISO date YYYY-MM-DD or YYYY-MM for MFG/PKD (do not invent day 01), otherwise null.' },
    manufacturingDateKind: { type: Type.STRING, nullable: true, description: '"mfg" for manufacturing date, "packed" for packed/packaging date, or null.' },
    shelfLifeText: { type: Type.STRING, nullable: true, description: 'Exact printed shelf-life statement (e.g. "Best before 12 months from mfg"), or null if absent.' },
    productCategory: { type: Type.STRING, nullable: true, description: 'Concise food category printed or plainly indicated on the pack (e.g. "Pickle", "Biscuits"), or null.' },
    nutritionColumns: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exact column headers in left-to-right order (e.g. ["Per serve (15 g)", "Per 100 g", "% RDA"]).',
    },
    nutritionRows: {
      type: Type.ARRAY,
      description: 'Row-by-row nutrition table keeping per100g, perServing, and percentRda strictly separated.',
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING, description: 'Nutrient row label verbatim.' },
          unit: { type: Type.STRING, nullable: true, description: 'Printed unit ("g", "mg", "kcal", etc.) or null.' },
          per100g: { type: Type.NUMBER, nullable: true, description: 'Numeric value ONLY from Per 100 g / Per 100 ml column, or null.' },
          perServing: { type: Type.NUMBER, nullable: true, description: 'Numeric value ONLY from Per serve / Per serving column, or null.' },
          percentRda: { type: Type.NUMBER, nullable: true, description: 'Numeric % RDA / % DV value ONLY from percentage column, or null.' },
          sourceColumn: { type: Type.STRING, nullable: true, description: '"per_100g", "per_serving", "percent_rda", or "unknown".' },
        },
        required: ['label'],
      },
    },
    sugarPer100g: { type: Type.NUMBER, nullable: true, description: 'Total sugars (never Added Sugars, never per-serving, never %RDA) in grams per 100g/100ml, or null.' },
    totalSugarPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Total Sugars" row in grams per 100g/100ml (never Added Sugars, never per-serving, never %RDA), or null.' },
    addedSugarPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Added Sugars" row in grams per 100g/100ml (never Total Sugars, never per-serving, never %RDA), or null.' },
    sodiumMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Sodium" row per 100g/100ml converted to mg (never Salt, never per-serving, never %RDA), or null.' },
    saltGPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Salt" row per 100g/100ml in grams (never Sodium, never per-serving, never %RDA), or null.' },
    nutritionBasis: { type: Type.STRING, nullable: true, description: '"per_100g" ONLY if *Per100g values come from Per 100 g/ml column; "per_serving" if table is serving-only; otherwise "unknown".' },
    nutritionBasisNote: { type: Type.STRING, nullable: true, description: 'Exact printed table header (e.g. "Per 100 g | Per serve (15 g) | % RDA"), or null.' },
    saturatedFatPer100g: { type: Type.NUMBER, nullable: true, description: 'Saturated fat in grams per 100g/100ml (never per-serving, never %RDA), or null.' },
    transFatPer100g: { type: Type.NUMBER, nullable: true, description: 'Trans fat in grams per 100g/100ml (never per-serving, never %RDA). Do not return 0 when missing.' },
    cholesterolMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Cholesterol in mg per 100g/100ml (never per-serving, never %RDA), or null.' },
    caloriesKcalPer100g: { type: Type.NUMBER, nullable: true, description: 'Energy/calories in kcal per 100g/100ml (never per-serving, never %RDA), or null.' },
    proteinPer100g: { type: Type.NUMBER, nullable: true, description: 'Protein in grams per 100g/100ml (never per-serving, never %RDA), or null.' },
    fibrePer100g: { type: Type.NUMBER, nullable: true, description: 'Dietary fibre/fiber in grams per 100g/100ml (never per-serving, never %RDA), or null.' },
    calciumMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Calcium in mg per 100g/100ml (never per-serving, never %RDA), or null.' },
    ironMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Iron in mg per 100g/100ml (never per-serving, never %RDA), or null.' },
    potassiumMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Potassium in mg per 100g/100ml (never per-serving, never %RDA), or null.' },
    servingSizeText: { type: Type.STRING, nullable: true, description: 'Printed serving size text (e.g. "30 g", "1 cup (240 ml)"), or null if not stated.' },
    detectedBarcode: { type: Type.STRING, nullable: true, description: 'Digits-only EAN/UPC barcode number if clearly readable under a barcode, otherwise null.' },
    confidence: {
      type: Type.NUMBER,
      description: 'Overall extraction confidence percentage as an integer from 0 to 100 (e.g. 92 for sharp text, not 0-1).',
    },
    unreadableFields: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Field categories that are present in the photo but blurry, cropped, or obscured.' },
    notes: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Factual notes about image legibility or missing label panels.' },
  },
  required: [
    'rawText',
    'ingredients',
    'declaredContains',
    'mayContain',
    'additives',
    'confidence',
    'unreadableFields',
    'notes',
  ],
};

export function validateVisionImages(body: unknown): VisionImageInput[] {
  if (!body || typeof body !== 'object') {
    throw new VisionServiceError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  const images = (body as { images?: unknown }).images;
  if (!Array.isArray(images) || images.length === 0) {
    throw new VisionServiceError(400, 'NO_IMAGES', 'Provide at least one food-label photograph.');
  }
  if (images.length > MAX_VISION_IMAGES) {
    throw new VisionServiceError(
      400,
      'TOO_MANY_IMAGES',
      `Up to ${MAX_VISION_IMAGES} photographs can be analysed per scan.`
    );
  }

  let totalLength = 0;
  return images.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new VisionServiceError(400, 'INVALID_IMAGE', `Image at index ${idx} is invalid.`);
    }
    const { mimeType, data } = item as { mimeType?: unknown; data?: unknown };
    if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new VisionServiceError(
        400,
        'UNSUPPORTED_MIME',
        `Unsupported image type at index ${idx}. Use JPEG, PNG, or WebP.`
      );
    }
    if (typeof data !== 'string' || data.length === 0) {
      throw new VisionServiceError(400, 'EMPTY_IMAGE', `Image data at index ${idx} is empty.`);
    }
    if (data.length > MAX_IMAGE_BASE64_LENGTH) {
      throw new VisionServiceError(
        400,
        'IMAGE_TOO_LARGE',
        `Image at index ${idx} exceeds the maximum allowed size.`
      );
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) {
      throw new VisionServiceError(400, 'INVALID_BASE64', `Image at index ${idx} is not valid base64.`);
    }
    const compact = data.replace(/\s+/g, '');
    totalLength += compact.length;
    if (totalLength > MAX_TOTAL_BASE64_LENGTH) {
      throw new VisionServiceError(
        400,
        'IMAGES_PAYLOAD_TOO_LARGE',
        'Combined size of the selected photographs is too large. Try fewer photos or lower resolution.'
      );
    }
    return { mimeType, data: compact };
  });
}

function cleanStringArray(val: unknown, max = 60): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0 && !/^(null|none|n\/a|not detected|unknown)$/i.test(v))
    .slice(0, max);
}

function cleanNullableString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || /^(null|none|n\/a|not detected|unknown)$/i.test(trimmed)) return null;
  return trimmed;
}

function cleanNullableNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return val;
}

export function normalizeVisionPayload(raw: unknown): VisionExtractionResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const additivesRaw = Array.isArray(obj.additives) ? obj.additives : [];
  const additives: VisionAdditive[] = additivesRaw
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      code: typeof a.code === 'string' ? a.code.trim() : '',
      name: typeof a.name === 'string' ? a.name.trim() : '',
    }))
    .filter((a) => a.code.length > 0 || a.name.length > 0)
    .slice(0, 20);

  const rawTextTrimmed = typeof obj.rawText === 'string' ? obj.rawText.trim() : '';
  let rawConf = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence) ? obj.confidence : 0;
  if (rawConf > 0 && rawConf <= 1 && (rawConf < 1 || rawTextTrimmed.length > 0)) {
    rawConf = rawConf * 100;
  }
  const confidence = Math.max(0, Math.min(100, Math.round(rawConf)));

  const expiryIsoRaw = cleanNullableString(obj.expiryIso);
  const expiryIso = expiryIsoRaw && /^\d{4}-\d{2}(?:-\d{2})?$/.test(expiryIsoRaw) ? expiryIsoRaw : null;

  const mfgIsoRaw = cleanNullableString(obj.manufacturingDateIso);
  const manufacturingDateIso = mfgIsoRaw && /^\d{4}-\d{2}(?:-\d{2})?$/.test(mfgIsoRaw) ? mfgIsoRaw : null;
  const mfgKindRaw = cleanNullableString(obj.manufacturingDateKind)?.toLowerCase() ?? null;
  const manufacturingDateKind: 'mfg' | 'packed' | null =
    mfgKindRaw === 'mfg' || mfgKindRaw === 'packed' ? mfgKindRaw : null;
  const mrpAmountRaw = cleanNullableNumber(obj.mrpAmount);
  const mrpAmount = mrpAmountRaw !== null && mrpAmountRaw > 0 && mrpAmountRaw <= 50000 ? mrpAmountRaw : null;

  const rawBarcode = cleanNullableString(obj.detectedBarcode)?.replace(/[\s-]/g, '') ?? null;
  let detectedBarcode: string | null = null;
  if (rawBarcode && /^\d{8,13}$/.test(rawBarcode) && [8, 12, 13].includes(rawBarcode.length)) {
    const nums = rawBarcode.split('').map(Number);
    const checkDigit = nums[nums.length - 1];
    let sum = 0;
    for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
      sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
    }
    const validCheckDigit = (10 - (sum % 10)) % 10 === checkDigit;

    let matchesNonBarcodeContext = false;
    if (validCheckDigit && rawTextTrimmed) {
      const nonBarcodeRe =
        /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*(?:no\.?|number|#)?|reg(?:istration)?\.?\s*(?:no\.?|#)|batch(?:\s*(?:no\.?|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|#))?|l\.?\s*no\.?|customer\s*care|toll\s*free|helpline|iso\s*\d+)\b/gi;
      let m: RegExpExecArray | null;
      while ((m = nonBarcodeRe.exec(rawTextTrimmed)) !== null) {
        const afterKeyword = rawTextTrimmed.slice(m.index + m[0].length, m.index + m[0].length + 48);
        const lineEnd = afterKeyword.search(/[\r\n]/);
        const sameLine = lineEnd === -1 ? afterKeyword : afterKeyword.slice(0, lineEnd);
        const nextLine = lineEnd === -1 ? '' : afterKeyword.slice(lineEnd + 1).replace(/^\s+/, '');
        const snippet = /\d/.test(sameLine)
          ? sameLine
          : /^\d[\d\s-]{6,18}\d/.test(nextLine)
            ? nextLine.split(/[\r\n]/)[0]
            : '';
        if (snippet.replace(/[\s-]/g, '').includes(rawBarcode)) {
          matchesNonBarcodeContext = true;
          break;
        }
      }
    }

    if (validCheckDigit && !matchesNonBarcodeContext) {
      detectedBarcode = rawBarcode;
    }
  }

  return {
    productName: cleanNullableString(obj.productName),
    rawText: rawTextTrimmed,
    ingredients: cleanStringArray(obj.ingredients, 60),
    declaredContains: cleanStringArray(obj.declaredContains, 20),
    mayContain: cleanStringArray(obj.mayContain, 20),
    additives,
    expiryText: cleanNullableString(obj.expiryText),
    expiryIso,
    mrpText: cleanNullableString(obj.mrpText),
    mrpAmount,
    manufacturingDateText: cleanNullableString(obj.manufacturingDateText),
    manufacturingDateIso,
    manufacturingDateKind,
    shelfLifeText: cleanNullableString(obj.shelfLifeText),
    productCategory: cleanNullableString(obj.productCategory),
    sugarPer100g: cleanNullableNumber(obj.totalSugarPer100g) ?? cleanNullableNumber(obj.sugarPer100g),
    totalSugarPer100g: cleanNullableNumber(obj.totalSugarPer100g),
    addedSugarPer100g: cleanNullableNumber(obj.addedSugarPer100g),
    sodiumMgPer100g: cleanNullableNumber(obj.sodiumMgPer100g),
    saltGPer100g: cleanNullableNumber(obj.saltGPer100g),
    nutritionBasis: (() => {
      const b = cleanNullableString(obj.nutritionBasis)?.toLowerCase() ?? null;
      return b === 'per_100g' || b === 'per_serving' || b === 'unknown' ? b : null;
    })(),
    nutritionBasisNote: cleanNullableString(obj.nutritionBasisNote),
    ...(Array.isArray(obj.nutritionColumns)
      ? { nutritionColumns: cleanStringArray(obj.nutritionColumns, 8) }
      : {}),
    ...(Array.isArray(obj.nutritionRows)
      ? {
          nutritionRows: obj.nutritionRows
            .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
            .map((r) => {
              const label = cleanNullableString(r.label);
              if (!label) return null;
              const srcRaw = cleanNullableString(r.sourceColumn)?.toLowerCase();
              const sourceColumn: VisionNutritionRow['sourceColumn'] =
                srcRaw === 'per_100g' || srcRaw === 'per_serving' || srcRaw === 'percent_rda' || srcRaw === 'unknown'
                  ? srcRaw
                  : 'unknown';
              return {
                label,
                unit: cleanNullableString(r.unit),
                per100g: cleanNullableNumber(r.per100g),
                perServing: cleanNullableNumber(r.perServing),
                percentRda: cleanNullableNumber(r.percentRda),
                sourceColumn,
              } satisfies VisionNutritionRow;
            })
            .filter((r): r is NonNullable<typeof r> => r !== null)
            .slice(0, 30),
        }
      : {}),
    saturatedFatPer100g: cleanNullableNumber(obj.saturatedFatPer100g),
    transFatPer100g: cleanNullableNumber(obj.transFatPer100g),
    cholesterolMgPer100g: cleanNullableNumber(obj.cholesterolMgPer100g),
    caloriesKcalPer100g: cleanNullableNumber(obj.caloriesKcalPer100g),
    proteinPer100g: cleanNullableNumber(obj.proteinPer100g),
    fibrePer100g: cleanNullableNumber(obj.fibrePer100g),
    calciumMgPer100g: cleanNullableNumber(obj.calciumMgPer100g),
    ironMgPer100g: cleanNullableNumber(obj.ironMgPer100g),
    potassiumMgPer100g: cleanNullableNumber(obj.potassiumMgPer100g),
    servingSizeText: cleanNullableString(obj.servingSizeText),
    detectedBarcode,
    confidence,
    unreadableFields: cleanStringArray(obj.unreadableFields, 15),
    notes: cleanStringArray(obj.notes, 10),
  };
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export function isTimeoutOrAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
  if (status === 504 || status === 408) return true;
  if (
    err.name === 'AbortError' ||
    err.name === 'APIUserAbortError' ||
    err.name === 'APIConnectionTimeoutError'
  ) {
    return true;
  }
  return /aborted|timeout|timed out|DEADLINE_EXCEEDED|UND_ERR_HEADERS_TIMEOUT|ETIMEDOUT/i.test(err.message);
}

export function mapGeminiError(err: unknown): VisionServiceError {
  if (err instanceof VisionServiceError) return err;
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 502;
  const name = err instanceof Error ? err.name : 'UnknownError';
  const msg = err instanceof Error ? err.message : 'Gemini Vision request failed.';

  console.error('[Gemini Vision Error]', { name, status, message: msg.slice(0, 300) });

  if (status === 400 || status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return new VisionServiceError(
      status === 403 ? 403 : 400,
      'GEMINI_AUTH_ERROR',
      'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return new VisionServiceError(
      429,
      'GEMINI_QUOTA_EXCEEDED',
      'Gemini Vision rate limit or quota reached right now.'
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) {
    return new VisionServiceError(502, 'GEMINI_MODEL_ERROR', 'Configured Gemini Vision model was not found.');
  }
  if (status === 503 || /UNAVAILABLE|overloaded|high demand/i.test(msg)) {
    return new VisionServiceError(
      503,
      'GEMINI_TEMPORARILY_UNAVAILABLE',
      'Gemini Vision is temporarily busy (503). Try again in a moment.'
    );
  }
  if (isTimeoutOrAbortError(err)) {
    return new VisionServiceError(
      504,
      'GEMINI_TIMEOUT',
      'Gemini Vision timed out while reading the uploaded photographs. Try clearer or fewer photos.'
    );
  }
  if (err instanceof SyntaxError) {
    return new VisionServiceError(
      502,
      'GEMINI_INVALID_JSON_RESPONSE',
      'Gemini Vision returned a malformed response that could not be parsed.'
    );
  }
  return new VisionServiceError(
    502,
    'GEMINI_UPSTREAM_ERROR',
    `Gemini Vision could not process the image (${name}${status ? ` ${status}` : ''}).`
  );
}

type AttemptSurface = 'interactions' | 'generateContent';

export interface VisionAttemptSpec {
  surface: AttemptSurface;
  model: string;
  timeoutMs: number;
  delayMs: number;
  thinkingLevel?: 'low';
}

export const DEFAULT_VISION_ATTEMPTS: VisionAttemptSpec[] = [
  {
    surface: 'interactions',
    model: PRIMARY_VISION_MODEL,
    timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS,
    delayMs: 0,
  },
  {
    surface: 'generateContent',
    model: PRIMARY_VISION_MODEL,
    timeoutMs: SECONDARY_ATTEMPT_TIMEOUT_MS,
    delayMs: 500,
  },
  {
    surface: 'interactions',
    model: FALLBACK_VISION_MODEL,
    timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS,
    delayMs: 400,
    thinkingLevel: 'low',
  },
];

function createLinkedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; wasExternalAbort: () => boolean } {
  const controller = new AbortController();
  let externalAborted = Boolean(externalSignal?.aborted);
  const onExternalAbort = () => {
    externalAborted = true;
    controller.abort();
  };
  if (externalAborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    wasExternalAbort: () => externalAborted,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function classifyRetryability(err: unknown): {
  isQuota429: boolean;
  isOverloadOrTimeout: boolean;
  isSpecificUpstreamError: boolean;
} {
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
  const msg = err instanceof Error ? err.message : '';
  const isTimeout = isTimeoutOrAbortError(err);
  const isQuota429 = status === 429 || /RESOURCE_EXHAUSTED/i.test(msg);
  const isOverload = status === 503 || status === 500 || status === 502 || /UNAVAILABLE|overloaded|high demand|fetch failed|ECONNRESET/i.test(msg);
  const isSpecificUpstreamError = !isTimeout || status === 504;
  return {
    isQuota429,
    isOverloadOrTimeout: isTimeout || isOverload,
    isSpecificUpstreamError: isSpecificUpstreamError && (status > 0 || err instanceof SyntaxError),
  };
}

export type VisionAttemptExecutor = (
  attempt: VisionAttemptSpec,
  images: VisionImageInput[],
  signal: AbortSignal,
  timeoutMs: number
) => Promise<VisionExtractionResult>;

export function buildGenerateContentConfig(abortSignal?: AbortSignal) {
  return {
    systemInstruction: EXTRACTION_PROMPT,
    responseMimeType: 'application/json' as const,
    responseSchema: VISION_GENERATE_CONTENT_SCHEMA,
    ...(abortSignal ? { abortSignal } : {}),
  };
}

function createSdkExecutor(apiKey: string): VisionAttemptExecutor {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  return async (attempt, images, signal, timeoutMs) => {
    const userCountNote = `Number of label photographs attached: ${images.length}.`;

    if (attempt.surface === 'interactions') {
      const interaction = await ai.interactions.create(
        {
          model: attempt.model,
          system_instruction: EXTRACTION_PROMPT,
          input: [
            ...images.map((img) => ({
              type: 'image' as const,
              mime_type: img.mimeType,
              data: img.data,
            })),
            {
              type: 'text' as const,
              text: `${userCountNote} Extract all readable label fields into JSON.`,
            },
          ],
          ...(attempt.thinkingLevel
            ? { generation_config: { thinking_level: attempt.thinkingLevel } }
            : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VISION_INTERACTION_SCHEMA,
          },
          store: false,
        },
        { signal, timeout: timeoutMs }
      );

      const text = stripJsonFences(interaction.output_text ?? '');
      if (!text) {
        throw new VisionServiceError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini Vision returned an empty response.');
      }
      const parsed = JSON.parse(text) as unknown;
      return normalizeVisionPayload(parsed);
    }

    const parts = [
      ...images.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      })),
      {
        text: `${userCountNote} Extract all readable label fields into JSON.`,
      },
    ];

    const response = await ai.models.generateContent({
      model: attempt.model,
      contents: { parts },
      config: buildGenerateContentConfig(signal),
    });

    const text = stripJsonFences(response.text ?? '');
    if (!text) {
      throw new VisionServiceError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini Vision returned an empty response.');
    }
    const parsed = JSON.parse(text) as unknown;
    return normalizeVisionPayload(parsed);
  };
}

export async function runVisionAttempts(opts: {
  images: VisionImageInput[];
  executeAttempt: VisionAttemptExecutor;
  attempts?: VisionAttemptSpec[];
  totalBudgetMs?: number;
  minAttemptWindowMs?: number;
  externalSignal?: AbortSignal;
}): Promise<{ extraction: VisionExtractionResult; model: string }> {
  const {
    images,
    executeAttempt,
    attempts = DEFAULT_VISION_ATTEMPTS,
    totalBudgetMs = MAX_TOTAL_VISION_BUDGET_MS,
    minAttemptWindowMs = MIN_ATTEMPT_WINDOW_MS,
    externalSignal,
  } = opts;

  const totalBytesKb = Math.round(images.reduce((acc, i) => acc + i.data.length, 0) / 1024);
  const startedAt = Date.now();
  const quotaExhaustedModels = new Set<string>();
  let lastError: unknown;
  let lastWasSpecificUpstream = false;

  for (const attempt of attempts) {
    if (externalSignal?.aborted) {
      throw new VisionServiceError(499, 'CLIENT_CANCELLED', 'Scan request was cancelled before completion.');
    }
    if (quotaExhaustedModels.has(attempt.model)) continue;

    const remainingBeforeDelay = totalBudgetMs - (Date.now() - startedAt);
    if (remainingBeforeDelay < minAttemptWindowMs) break;

    if (attempt.delayMs > 0) {
      const waitMs = Math.min(attempt.delayMs, Math.max(0, remainingBeforeDelay - minAttemptWindowMs));
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

    const effectiveTimeout = Math.min(attempt.timeoutMs, totalBudgetMs - (Date.now() - startedAt));
    if (effectiveTimeout < minAttemptWindowMs) break;

    const attemptStart = Date.now();
    const { signal, cleanup, wasExternalAbort } = createLinkedSignal(effectiveTimeout, externalSignal);

    try {
      const extraction = await executeAttempt(attempt, images, signal, effectiveTimeout);
      cleanup();
      console.info(
        `[Gemini Vision] OK model=${attempt.model} surface=${attempt.surface} images=${images.length} payloadKb=${totalBytesKb} durationMs=${Date.now() - attemptStart}`
      );
      return { extraction, model: attempt.model };
    } catch (err) {
      cleanup();
      const elapsedMs = Date.now() - attemptStart;
      if (wasExternalAbort() || externalSignal?.aborted) {
        throw new VisionServiceError(499, 'CLIENT_CANCELLED', 'Scan request was cancelled before completion.');
      }

      const { isQuota429, isOverloadOrTimeout, isSpecificUpstreamError } = classifyRetryability(err);
      const errStatus = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : undefined;
      console.warn(
        `[Gemini Vision] Attempt failed model=${attempt.model} surface=${attempt.surface} images=${images.length} payloadKb=${totalBytesKb} durationMs=${elapsedMs} status=${errStatus ?? 'timeout/error'}`
      );

      if (isQuota429) {
        quotaExhaustedModels.add(attempt.model);
      }

      // Never let a short trailing timeout overwrite a concrete upstream error (such as 503 UNAVAILABLE or 429)
      if (!lastError || isSpecificUpstreamError || !lastWasSpecificUpstream) {
        if (!(attempt.model === FALLBACK_VISION_MODEL && isQuota429 && lastError)) {
          lastError = err;
          lastWasSpecificUpstream = isSpecificUpstreamError;
        }
      }

      if (!isQuota429 && !isOverloadOrTimeout) {
        break;
      }
    }
  }

  throw mapGeminiError(lastError);
}

export async function analyzeLabelWithGeminiMeta(
  images: VisionImageInput[],
  apiKey: string | undefined = process.env.GEMINI_API_KEY,
  externalSignal?: AbortSignal
): Promise<{ extraction: VisionExtractionResult; model: string }> {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new VisionServiceError(
      503,
      'GEMINI_NOT_CONFIGURED',
      'Gemini Vision API key is not configured on the server.'
    );
  }

  return runVisionAttempts({
    images,
    executeAttempt: createSdkExecutor(apiKey.trim()),
    externalSignal,
  });
}

export async function analyzeLabelWithGemini(
  images: VisionImageInput[],
  apiKey: string | undefined = process.env.GEMINI_API_KEY
): Promise<VisionExtractionResult> {
  const { extraction } = await analyzeLabelWithGeminiMeta(images, apiKey);
  return extraction;
}
