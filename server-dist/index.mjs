// server.ts
import express from "express";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// server/aiProvider.ts
function getAiProviderStatus(env = process.env) {
  const geminiConfigured = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  if (geminiConfigured) {
    return {
      aiAvailable: true,
      geminiConfigured: true,
      provider: "gemini",
      fallbackProvider: "local"
    };
  }
  return {
    aiAvailable: false,
    geminiConfigured: false,
    provider: "local"
  };
}

// server/vision.ts
import { GoogleGenAI, Type } from "@google/genai";
var VisionServiceError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var MAX_VISION_IMAGES = 5;
var MAX_IMAGE_BASE64_LENGTH = 6 * 1024 * 1024;
var MAX_TOTAL_BASE64_LENGTH = 16 * 1024 * 1024;
var ALLOWED_MIME_TYPES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var PRIMARY_VISION_MODEL = "gemini-3.5-flash-lite";
var FALLBACK_VISION_MODEL = "gemini-4-hydrogen";
var PRIMARY_ATTEMPT_TIMEOUT_MS = 35e3;
var SECONDARY_ATTEMPT_TIMEOUT_MS = 24e3;
var FALLBACK_ATTEMPT_TIMEOUT_MS = 28e3;
var MAX_TOTAL_VISION_BUDGET_MS = 58e3;
var MIN_ATTEMPT_WINDOW_MS = 8e3;
var EXTRACTION_PROMPT = [
  "You are a precision optical extraction engine for packaged food labels.",
  "Analyze ALL provided photographs together as parts of the SAME food product (for example: front label, ingredient list, allergen notice, nutrition facts table, and expiry/best-before stamp).",
  "Merge findings from every photo into one unified JSON object (e.g. ingredients from one photo, expiry date from another, nutrition facts from another).",
  "Rules:",
  "1. Transcribe only text and values actually visible in the photographs. NEVER guess, infer, extrapolate, or invent missing ingredients, allergens, dates, or nutrition figures.",
  '2. Return null (scalar) or [] (array) when a field is not visible. Add a category to unreadableFields ("productName", "ingredients", "allergens", "additives", "expiry", "manufacturingDate", "shelfLife", "mrp", "nutrition") ONLY when that text IS present in the photo but is blurry, cropped, glared, or obscured. Do NOT add "mrp", "manufacturingDate", or "shelfLife" to unreadableFields merely because that panel or phrase is not printed on the pack.',
  '3. Put all readable text from all images in rawText (preserving all printed dates, MFG/MFD/PKD/Use By/Expiry/Best Before labels, shelf-life statements, MRP price lines, and Nutrition Facts rows with column headers verbatim using " | " between columns on the same row).',
  "4. Extract ingredients as an ordered list of individual ingredient strings.",
  '5. Extract declaredContains from explicit "Contains:" / allergen statements, and mayContain from "May contain" / "Made in a facility" / "Traces" statements.',
  '6. Extract additives and E-numbers (e.g. code "E322", name "E322 Soya Lecithin" or "Sodium Benzoate").',
  '7. Carefully distinguish Manufacturing Date (MFG/MFD/D.O.M.), Packed On (PKD/PKG/PCKD/D.O.P.), and Batch/Lot numbers from Use By, Expiry Date (EXP), and Best Before (BB). IGNORE "Manufactured by", "Packed by", "Marketed by", "Distributed by", company addresses, plot/survey numbers, FSSAI/licence/GST/registration/reference numbers, batch/lot codes, FY codes, copyright years, and "Est./Since" years. On Indian/FSSAI labels, numeric dates like 05/07/2027 follow DD/MM/YYYY (day first, then month). NEVER return a manufacturing, packing, or batch date in expiryText or expiryIso. Extract expiryText verbatim including its label if legible (e.g. "EXP 14/05/2027" or "Use By November 2027"). Set expiryIso to YYYY-MM-DD when a day is printed, or YYYY-MM when ONLY month and year are printed (NEVER invent day 01). Set both to null if no expiry/use-by/best-before date is legible. Extract manufacturingDateText, manufacturingDateIso (YYYY-MM-DD or YYYY-MM, never inventing day 01), and manufacturingDateKind ("mfg" or "packed") ONLY when explicitly printed; if uncertain, return null. Never fabricate an expiry date from manufacturing date + shelf life.',
  '8. Extract shelfLifeText verbatim if a duration statement is printed (e.g. "Best before 12 months from manufacture", "Shelf life: 1 yr", "Consume within 3 days of opening"); otherwise null. Do not calculate or fabricate a missing shelf-life text.',
  '9. Extract mrpText verbatim (e.g. "MRP \u20B9125.00 incl. of all taxes") and numeric mrpAmount (e.g. 125) ONLY when clearly legible; otherwise null. Never guess or infer price.',
  '10. If a concise product category or food type is clearly visible on the pack (e.g. "Mixed Vegetable Pickle", "Instant Noodles", "Mango Juice"), put the category phrase in productCategory (e.g. "Pickle", "Instant Noodles"); otherwise null.',
  '11. For the Nutrition Facts table, FIRST list exact column headers in nutritionColumns (e.g. ["Per 100 g", "Per serve (15 g)", "% RDA"]) and transcribe each visible row into nutritionRows with { label, unit, per100g, perServing, percentRda, sourceColumn }. Read every row horizontally staying strictly inside each column. NEVER put "% RDA" / "% DV" numbers into grams, mg, or kcal fields. NEVER put "Per serve" / "Per serving" values into "per_100g" / "*Per100g" fields! If a table has ONLY per-serving values (no Per 100 g/ml column), set nutritionBasis to "per_serving", put those numbers ONLY in nutritionRows[].perServing (NOT *Per100g), and set *Per100g scalar fields to null. If column alignment is unclear, set nutritionBasis to "unknown" and return null for uncertain values. Populate *Per100g scalar fields ONLY from the verified "Per 100 g / Per 100 ml" column (nutritionBasis = "per_100g"). Set nutritionBasisNote to the exact printed table header text. CRITICAL: Keep "Total Sugars" (totalSugarPer100g AND sugarPer100g) strictly separate from "Added Sugars" (addedSugarPer100g); NEVER put Added Sugars into totalSugarPer100g or sugarPer100g. Keep "Sodium" (sodiumMgPer100g, in mg \u2014 convert g to mg if printed in g) strictly separate from "Salt" (saltGPer100g, in g); NEVER invent sodium from salt or vice versa. Extract saturatedFatPer100g (g), transFatPer100g (g), cholesterolMgPer100g (mg), caloriesKcalPer100g (kcal), proteinPer100g (g), fibrePer100g (g), calciumMgPer100g (mg), ironMgPer100g (mg), and potassiumMgPer100g (mg), plus servingSizeText (exact printed serving size like "30 g" or "250 ml") when clearly readable; otherwise null.',
  "12. If an EAN-8, UPC-A, or EAN-13 product barcode number (8-13 digits under barcode bars\u2014never an FSSAI license or batch number) is clearly legible, return digits only in detectedBarcode; otherwise null.",
  "13. Report confidence honestly from 0 to 100 reflecting overall legibility and completeness of the label photos."
].join("\n");
var VISION_INTERACTION_SCHEMA = {
  type: "object",
  properties: {
    productName: {
      type: ["string", "null"],
      description: "Product name visible on the packaging, or null if not visible/readable."
    },
    rawText: {
      type: "string",
      description: 'Verbatim readable text transcribed across all provided label photographs, using " | " between table columns.'
    },
    ingredients: {
      type: "array",
      items: { type: "string" },
      description: "Individual ingredients in label order, or empty array if unreadable."
    },
    declaredContains: {
      type: "array",
      items: { type: "string" },
      description: "Explicitly declared allergens from Contains/Allergen statements."
    },
    mayContain: {
      type: "array",
      items: { type: "string" },
      description: "Cross-contamination allergens from May Contain / facility warnings."
    },
    additives: {
      type: "array",
      items: {
        type: "object",
        properties: {
          code: { type: "string" },
          name: { type: "string" }
        },
        required: ["code", "name"]
      },
      description: "Visible E-numbers and food additives."
    },
    expiryText: {
      type: ["string", "null"],
      description: "Exact printed Use By, Expiry, or Best Before text (never MFG/PKD/Batch/Address), or null if not readable."
    },
    expiryIso: {
      type: ["string", "null"],
      description: "ISO date YYYY-MM-DD if day is printed, or YYYY-MM if only month and year are printed (do not invent day 01), otherwise null."
    },
    mrpText: {
      type: ["string", "null"],
      description: 'Exact printed MRP price line (e.g. "MRP \u20B9125.00 incl. of all taxes"), or null if absent/unreadable.'
    },
    mrpAmount: {
      type: ["number", "null"],
      description: "Numeric MRP amount if clearly readable (e.g. 125), otherwise null."
    },
    manufacturingDateText: {
      type: ["string", "null"],
      description: 'Exact printed Manufacturing (MFG/MFD) or Packed On (PKD/PKG) text (never "Manufactured by", address, batch, or licence), or null.'
    },
    manufacturingDateIso: {
      type: ["string", "null"],
      description: "ISO date YYYY-MM-DD or YYYY-MM for MFG/PKD (do not invent day 01), otherwise null."
    },
    manufacturingDateKind: {
      type: ["string", "null"],
      description: '"mfg" for manufacturing date, "packed" for packed/packaging date, or null.'
    },
    shelfLifeText: {
      type: ["string", "null"],
      description: 'Exact printed shelf-life statement (e.g. "Best before 12 months from mfg"), or null if absent.'
    },
    productCategory: {
      type: ["string", "null"],
      description: 'Concise food category printed or plainly indicated on the pack (e.g. "Pickle", "Biscuits"), or null.'
    },
    nutritionColumns: {
      type: "array",
      items: { type: "string" },
      description: 'Exact column headers in left-to-right order (e.g. ["Per serve (15 g)", "Per 100 g", "% RDA"]).'
    },
    nutritionRows: {
      type: "array",
      description: "Row-by-row nutrition table keeping per100g, perServing, and percentRda strictly separated.",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: 'Nutrient row label verbatim (e.g. "Protein", "Total Sugars", "Sodium").' },
          unit: { type: ["string", "null"], description: 'Printed unit ("g", "mg", "kcal", etc.) or null.' },
          per100g: { type: ["number", "null"], description: "Numeric value ONLY from the Per 100 g / Per 100 ml column, or null." },
          perServing: { type: ["number", "null"], description: "Numeric value ONLY from the Per serve / Per serving column, or null." },
          percentRda: { type: ["number", "null"], description: "Numeric % RDA / % DV value ONLY from the percentage column, or null." },
          sourceColumn: { type: ["string", "null"], description: '"per_100g", "per_serving", "percent_rda", or "unknown".' }
        },
        required: ["label"]
      }
    },
    sugarPer100g: {
      type: ["number", "null"],
      description: "Total sugars (never Added Sugars, never per-serving, never %RDA) in grams per 100g/100ml, or null."
    },
    totalSugarPer100g: {
      type: ["number", "null"],
      description: 'Explicit "Total Sugars" row in grams per 100g/100ml (never Added Sugars, never per-serving, never %RDA), or null.'
    },
    addedSugarPer100g: {
      type: ["number", "null"],
      description: 'Explicit "Added Sugars" row in grams per 100g/100ml (never Total Sugars, never per-serving, never %RDA), or null.'
    },
    sodiumMgPer100g: {
      type: ["number", "null"],
      description: 'Explicit "Sodium" row per 100g/100ml converted to mg (never Salt, never per-serving, never %RDA), or null.'
    },
    saltGPer100g: {
      type: ["number", "null"],
      description: 'Explicit "Salt" row per 100g/100ml in grams (never Sodium, never per-serving, never %RDA), or null.'
    },
    nutritionBasis: {
      type: ["string", "null"],
      description: '"per_100g" ONLY if *Per100g values come from Per 100 g/ml column; "per_serving" if table is serving-only; otherwise "unknown".'
    },
    nutritionBasisNote: {
      type: ["string", "null"],
      description: 'Exact printed table header (e.g. "Per 100 g | Per serve (15 g) | % RDA"), or null.'
    },
    saturatedFatPer100g: {
      type: ["number", "null"],
      description: "Saturated fat in grams per 100g/100ml (never per-serving, never %RDA), or null."
    },
    transFatPer100g: {
      type: ["number", "null"],
      description: "Trans fat in grams per 100g/100ml (never per-serving, never %RDA). Do not return 0 when missing."
    },
    cholesterolMgPer100g: {
      type: ["number", "null"],
      description: "Cholesterol in mg per 100g/100ml (never per-serving, never %RDA), or null."
    },
    caloriesKcalPer100g: {
      type: ["number", "null"],
      description: "Energy/calories in kcal per 100g/100ml (never per-serving, never %RDA), or null."
    },
    proteinPer100g: {
      type: ["number", "null"],
      description: "Protein in grams per 100g/100ml (never per-serving, never %RDA), or null."
    },
    fibrePer100g: {
      type: ["number", "null"],
      description: "Dietary fibre/fiber in grams per 100g/100ml (never per-serving, never %RDA), or null."
    },
    calciumMgPer100g: {
      type: ["number", "null"],
      description: "Calcium in mg per 100g/100ml (never per-serving, never %RDA), or null."
    },
    ironMgPer100g: {
      type: ["number", "null"],
      description: "Iron in mg per 100g/100ml (never per-serving, never %RDA), or null."
    },
    potassiumMgPer100g: {
      type: ["number", "null"],
      description: "Potassium in mg per 100g/100ml (never per-serving, never %RDA), or null."
    },
    servingSizeText: {
      type: ["string", "null"],
      description: 'Printed serving size text (e.g. "30 g", "1 cup (240 ml)"), or null if not stated.'
    },
    detectedBarcode: {
      type: ["string", "null"],
      description: "Digits-only EAN/UPC barcode number if clearly readable under a barcode, otherwise null."
    },
    confidence: {
      type: "number",
      description: "Overall extraction confidence percentage as an integer from 0 to 100 (e.g. 92 for sharp text, not 0-1)."
    },
    unreadableFields: {
      type: "array",
      items: { type: "string" },
      description: "Field categories that are present in the photo but blurry, cropped, or obscured."
    },
    notes: {
      type: "array",
      items: { type: "string" },
      description: "Factual notes about image legibility or missing label panels."
    }
  },
  required: [
    "rawText",
    "ingredients",
    "declaredContains",
    "mayContain",
    "additives",
    "confidence",
    "unreadableFields",
    "notes"
  ]
};
var VISION_GENERATE_CONTENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    productName: { type: Type.STRING, nullable: true, description: "Product name visible on the packaging, or null if not visible/readable." },
    rawText: { type: Type.STRING, description: 'Verbatim readable text transcribed across all provided label photographs, using " | " between table columns.' },
    ingredients: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Individual ingredients in label order, or empty array if unreadable." },
    declaredContains: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Explicitly declared allergens from Contains/Allergen statements." },
    mayContain: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Cross-contamination allergens from May Contain / facility warnings." },
    additives: {
      type: Type.ARRAY,
      description: "Visible E-numbers and food additives.",
      items: {
        type: Type.OBJECT,
        properties: { code: { type: Type.STRING }, name: { type: Type.STRING } },
        required: ["code", "name"]
      }
    },
    expiryText: { type: Type.STRING, nullable: true, description: "Exact printed Use By, Expiry, or Best Before text (never MFG/PKD/Batch/Address), or null if not readable." },
    expiryIso: { type: Type.STRING, nullable: true, description: "ISO date YYYY-MM-DD if day is printed, or YYYY-MM if only month and year are printed (do not invent day 01), otherwise null." },
    mrpText: { type: Type.STRING, nullable: true, description: 'Exact printed MRP price line (e.g. "MRP \u20B9125.00 incl. of all taxes"), or null if absent/unreadable.' },
    mrpAmount: { type: Type.NUMBER, nullable: true, description: "Numeric MRP amount if clearly readable (e.g. 125), otherwise null." },
    manufacturingDateText: { type: Type.STRING, nullable: true, description: 'Exact printed Manufacturing (MFG/MFD) or Packed On (PKD/PKG) text (never "Manufactured by", address, batch, or licence), or null.' },
    manufacturingDateIso: { type: Type.STRING, nullable: true, description: "ISO date YYYY-MM-DD or YYYY-MM for MFG/PKD (do not invent day 01), otherwise null." },
    manufacturingDateKind: { type: Type.STRING, nullable: true, description: '"mfg" for manufacturing date, "packed" for packed/packaging date, or null.' },
    shelfLifeText: { type: Type.STRING, nullable: true, description: 'Exact printed shelf-life statement (e.g. "Best before 12 months from mfg"), or null if absent.' },
    productCategory: { type: Type.STRING, nullable: true, description: 'Concise food category printed or plainly indicated on the pack (e.g. "Pickle", "Biscuits"), or null.' },
    nutritionColumns: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exact column headers in left-to-right order (e.g. ["Per serve (15 g)", "Per 100 g", "% RDA"]).'
    },
    nutritionRows: {
      type: Type.ARRAY,
      description: "Row-by-row nutrition table keeping per100g, perServing, and percentRda strictly separated.",
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING, description: "Nutrient row label verbatim." },
          unit: { type: Type.STRING, nullable: true, description: 'Printed unit ("g", "mg", "kcal", etc.) or null.' },
          per100g: { type: Type.NUMBER, nullable: true, description: "Numeric value ONLY from Per 100 g / Per 100 ml column, or null." },
          perServing: { type: Type.NUMBER, nullable: true, description: "Numeric value ONLY from Per serve / Per serving column, or null." },
          percentRda: { type: Type.NUMBER, nullable: true, description: "Numeric % RDA / % DV value ONLY from percentage column, or null." },
          sourceColumn: { type: Type.STRING, nullable: true, description: '"per_100g", "per_serving", "percent_rda", or "unknown".' }
        },
        required: ["label"]
      }
    },
    sugarPer100g: { type: Type.NUMBER, nullable: true, description: "Total sugars (never Added Sugars, never per-serving, never %RDA) in grams per 100g/100ml, or null." },
    totalSugarPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Total Sugars" row in grams per 100g/100ml (never Added Sugars, never per-serving, never %RDA), or null.' },
    addedSugarPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Added Sugars" row in grams per 100g/100ml (never Total Sugars, never per-serving, never %RDA), or null.' },
    sodiumMgPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Sodium" row per 100g/100ml converted to mg (never Salt, never per-serving, never %RDA), or null.' },
    saltGPer100g: { type: Type.NUMBER, nullable: true, description: 'Explicit "Salt" row per 100g/100ml in grams (never Sodium, never per-serving, never %RDA), or null.' },
    nutritionBasis: { type: Type.STRING, nullable: true, description: '"per_100g" ONLY if *Per100g values come from Per 100 g/ml column; "per_serving" if table is serving-only; otherwise "unknown".' },
    nutritionBasisNote: { type: Type.STRING, nullable: true, description: 'Exact printed table header (e.g. "Per 100 g | Per serve (15 g) | % RDA"), or null.' },
    saturatedFatPer100g: { type: Type.NUMBER, nullable: true, description: "Saturated fat in grams per 100g/100ml (never per-serving, never %RDA), or null." },
    transFatPer100g: { type: Type.NUMBER, nullable: true, description: "Trans fat in grams per 100g/100ml (never per-serving, never %RDA). Do not return 0 when missing." },
    cholesterolMgPer100g: { type: Type.NUMBER, nullable: true, description: "Cholesterol in mg per 100g/100ml (never per-serving, never %RDA), or null." },
    caloriesKcalPer100g: { type: Type.NUMBER, nullable: true, description: "Energy/calories in kcal per 100g/100ml (never per-serving, never %RDA), or null." },
    proteinPer100g: { type: Type.NUMBER, nullable: true, description: "Protein in grams per 100g/100ml (never per-serving, never %RDA), or null." },
    fibrePer100g: { type: Type.NUMBER, nullable: true, description: "Dietary fibre/fiber in grams per 100g/100ml (never per-serving, never %RDA), or null." },
    calciumMgPer100g: { type: Type.NUMBER, nullable: true, description: "Calcium in mg per 100g/100ml (never per-serving, never %RDA), or null." },
    ironMgPer100g: { type: Type.NUMBER, nullable: true, description: "Iron in mg per 100g/100ml (never per-serving, never %RDA), or null." },
    potassiumMgPer100g: { type: Type.NUMBER, nullable: true, description: "Potassium in mg per 100g/100ml (never per-serving, never %RDA), or null." },
    servingSizeText: { type: Type.STRING, nullable: true, description: 'Printed serving size text (e.g. "30 g", "1 cup (240 ml)"), or null if not stated.' },
    detectedBarcode: { type: Type.STRING, nullable: true, description: "Digits-only EAN/UPC barcode number if clearly readable under a barcode, otherwise null." },
    confidence: {
      type: Type.NUMBER,
      description: "Overall extraction confidence percentage as an integer from 0 to 100 (e.g. 92 for sharp text, not 0-1)."
    },
    unreadableFields: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Field categories that are present in the photo but blurry, cropped, or obscured." },
    notes: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Factual notes about image legibility or missing label panels." }
  },
  required: [
    "rawText",
    "ingredients",
    "declaredContains",
    "mayContain",
    "additives",
    "confidence",
    "unreadableFields",
    "notes"
  ]
};
function validateVisionImages(body) {
  if (!body || typeof body !== "object") {
    throw new VisionServiceError(400, "INVALID_BODY", "Request body must be a JSON object.");
  }
  const images = body.images;
  if (!Array.isArray(images) || images.length === 0) {
    throw new VisionServiceError(400, "NO_IMAGES", "Provide at least one food-label photograph.");
  }
  if (images.length > MAX_VISION_IMAGES) {
    throw new VisionServiceError(
      400,
      "TOO_MANY_IMAGES",
      `Up to ${MAX_VISION_IMAGES} photographs can be analysed per scan.`
    );
  }
  let totalLength = 0;
  return images.map((item, idx) => {
    if (!item || typeof item !== "object") {
      throw new VisionServiceError(400, "INVALID_IMAGE", `Image at index ${idx} is invalid.`);
    }
    const { mimeType, data } = item;
    if (typeof mimeType !== "string" || !ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new VisionServiceError(
        400,
        "UNSUPPORTED_MIME",
        `Unsupported image type at index ${idx}. Use JPEG, PNG, or WebP.`
      );
    }
    if (typeof data !== "string" || data.length === 0) {
      throw new VisionServiceError(400, "EMPTY_IMAGE", `Image data at index ${idx} is empty.`);
    }
    if (data.length > MAX_IMAGE_BASE64_LENGTH) {
      throw new VisionServiceError(
        400,
        "IMAGE_TOO_LARGE",
        `Image at index ${idx} exceeds the maximum allowed size.`
      );
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) {
      throw new VisionServiceError(400, "INVALID_BASE64", `Image at index ${idx} is not valid base64.`);
    }
    const compact = data.replace(/\s+/g, "");
    totalLength += compact.length;
    if (totalLength > MAX_TOTAL_BASE64_LENGTH) {
      throw new VisionServiceError(
        400,
        "IMAGES_PAYLOAD_TOO_LARGE",
        "Combined size of the selected photographs is too large. Try fewer photos or lower resolution."
      );
    }
    return { mimeType, data: compact };
  });
}
function cleanStringArray(val, max = 60) {
  if (!Array.isArray(val)) return [];
  return val.filter((v) => typeof v === "string").map((v) => v.trim()).filter((v) => v.length > 0 && !/^(null|none|n\/a|not detected|unknown)$/i.test(v)).slice(0, max);
}
function cleanNullableString(val) {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed || /^(null|none|n\/a|not detected|unknown)$/i.test(trimmed)) return null;
  return trimmed;
}
function cleanNullableNumber(val) {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
  return val;
}
function normalizeVisionPayload(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const additivesRaw = Array.isArray(obj.additives) ? obj.additives : [];
  const additives = additivesRaw.filter((a) => Boolean(a && typeof a === "object")).map((a) => ({
    code: typeof a.code === "string" ? a.code.trim() : "",
    name: typeof a.name === "string" ? a.name.trim() : ""
  })).filter((a) => a.code.length > 0 || a.name.length > 0).slice(0, 20);
  const rawTextTrimmed = typeof obj.rawText === "string" ? obj.rawText.trim() : "";
  let rawConf = typeof obj.confidence === "number" && Number.isFinite(obj.confidence) ? obj.confidence : 0;
  if (rawConf > 0 && rawConf <= 1 && (rawConf < 1 || rawTextTrimmed.length > 0)) {
    rawConf = rawConf * 100;
  }
  const confidence = Math.max(0, Math.min(100, Math.round(rawConf)));
  const expiryIsoRaw = cleanNullableString(obj.expiryIso);
  const expiryIso = expiryIsoRaw && /^\d{4}-\d{2}(?:-\d{2})?$/.test(expiryIsoRaw) ? expiryIsoRaw : null;
  const mfgIsoRaw = cleanNullableString(obj.manufacturingDateIso);
  const manufacturingDateIso = mfgIsoRaw && /^\d{4}-\d{2}(?:-\d{2})?$/.test(mfgIsoRaw) ? mfgIsoRaw : null;
  const mfgKindRaw = cleanNullableString(obj.manufacturingDateKind)?.toLowerCase() ?? null;
  const manufacturingDateKind = mfgKindRaw === "mfg" || mfgKindRaw === "packed" ? mfgKindRaw : null;
  const mrpAmountRaw = cleanNullableNumber(obj.mrpAmount);
  const mrpAmount = mrpAmountRaw !== null && mrpAmountRaw > 0 && mrpAmountRaw <= 5e4 ? mrpAmountRaw : null;
  const rawBarcode = cleanNullableString(obj.detectedBarcode)?.replace(/[\s-]/g, "") ?? null;
  let detectedBarcode = null;
  if (rawBarcode && /^\d{8,13}$/.test(rawBarcode) && [8, 12, 13].includes(rawBarcode.length)) {
    const nums = rawBarcode.split("").map(Number);
    const checkDigit = nums[nums.length - 1];
    let sum = 0;
    for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
      sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
    }
    const validCheckDigit = (10 - sum % 10) % 10 === checkDigit;
    let matchesNonBarcodeContext = false;
    if (validCheckDigit && rawTextTrimmed) {
      const nonBarcodeRe = /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*(?:no\.?|number|#)?|reg(?:istration)?\.?\s*(?:no\.?|#)|batch(?:\s*(?:no\.?|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|#))?|l\.?\s*no\.?|customer\s*care|toll\s*free|helpline|iso\s*\d+)\b/gi;
      let m;
      while ((m = nonBarcodeRe.exec(rawTextTrimmed)) !== null) {
        const afterKeyword = rawTextTrimmed.slice(m.index + m[0].length, m.index + m[0].length + 48);
        const lineEnd = afterKeyword.search(/[\r\n]/);
        const sameLine = lineEnd === -1 ? afterKeyword : afterKeyword.slice(0, lineEnd);
        const nextLine = lineEnd === -1 ? "" : afterKeyword.slice(lineEnd + 1).replace(/^\s+/, "");
        const snippet = /\d/.test(sameLine) ? sameLine : /^\d[\d\s-]{6,18}\d/.test(nextLine) ? nextLine.split(/[\r\n]/)[0] : "";
        if (snippet.replace(/[\s-]/g, "").includes(rawBarcode)) {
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
      return b === "per_100g" || b === "per_serving" || b === "unknown" ? b : null;
    })(),
    nutritionBasisNote: cleanNullableString(obj.nutritionBasisNote),
    ...Array.isArray(obj.nutritionColumns) ? { nutritionColumns: cleanStringArray(obj.nutritionColumns, 8) } : {},
    ...Array.isArray(obj.nutritionRows) ? {
      nutritionRows: obj.nutritionRows.filter((r) => Boolean(r && typeof r === "object")).map((r) => {
        const label = cleanNullableString(r.label);
        if (!label) return null;
        const srcRaw = cleanNullableString(r.sourceColumn)?.toLowerCase();
        const sourceColumn = srcRaw === "per_100g" || srcRaw === "per_serving" || srcRaw === "percent_rda" || srcRaw === "unknown" ? srcRaw : "unknown";
        return {
          label,
          unit: cleanNullableString(r.unit),
          per100g: cleanNullableNumber(r.per100g),
          perServing: cleanNullableNumber(r.perServing),
          percentRda: cleanNullableNumber(r.percentRda),
          sourceColumn
        };
      }).filter((r) => r !== null).slice(0, 30)
    } : {},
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
    notes: cleanStringArray(obj.notes, 10)
  };
}
function stripJsonFences(text) {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}
function isTimeoutOrAbortError(err) {
  if (!(err instanceof Error)) return false;
  const status = typeof err?.status === "number" ? err.status : 0;
  if (status === 504 || status === 408) return true;
  if (err.name === "AbortError" || err.name === "APIUserAbortError" || err.name === "APIConnectionTimeoutError") {
    return true;
  }
  return /aborted|timeout|timed out|DEADLINE_EXCEEDED|UND_ERR_HEADERS_TIMEOUT|ETIMEDOUT/i.test(err.message);
}
function mapGeminiError(err) {
  if (err instanceof VisionServiceError) return err;
  const status = typeof err?.status === "number" ? err.status : 502;
  const name = err instanceof Error ? err.name : "UnknownError";
  const msg = err instanceof Error ? err.message : "Gemini Vision request failed.";
  console.error("[Gemini Vision Error]", { name, status, message: msg.slice(0, 300) });
  if (status === 400 || status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return new VisionServiceError(
      status === 403 ? 403 : 400,
      "GEMINI_AUTH_ERROR",
      "Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets."
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return new VisionServiceError(
      429,
      "GEMINI_QUOTA_EXCEEDED",
      "Gemini Vision rate limit or quota reached right now."
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) {
    return new VisionServiceError(502, "GEMINI_MODEL_ERROR", "Configured Gemini Vision model was not found.");
  }
  if (status === 503 || /UNAVAILABLE|overloaded|high demand/i.test(msg)) {
    return new VisionServiceError(
      503,
      "GEMINI_TEMPORARILY_UNAVAILABLE",
      "Gemini Vision is temporarily busy (503). Try again in a moment."
    );
  }
  if (isTimeoutOrAbortError(err)) {
    return new VisionServiceError(
      504,
      "GEMINI_TIMEOUT",
      "Gemini Vision timed out while reading the uploaded photographs. Try clearer or fewer photos."
    );
  }
  if (err instanceof SyntaxError) {
    return new VisionServiceError(
      502,
      "GEMINI_INVALID_JSON_RESPONSE",
      "Gemini Vision returned a malformed response that could not be parsed."
    );
  }
  return new VisionServiceError(
    502,
    "GEMINI_UPSTREAM_ERROR",
    `Gemini Vision could not process the image (${name}${status ? ` ${status}` : ""}).`
  );
}
var DEFAULT_VISION_ATTEMPTS = [
  {
    surface: "interactions",
    model: PRIMARY_VISION_MODEL,
    timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS,
    delayMs: 0
  },
  {
    surface: "generateContent",
    model: PRIMARY_VISION_MODEL,
    timeoutMs: SECONDARY_ATTEMPT_TIMEOUT_MS,
    delayMs: 500
  },
  {
    surface: "interactions",
    model: FALLBACK_VISION_MODEL,
    timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS,
    delayMs: 400,
    thinkingLevel: "low"
  }
];
function createLinkedSignal(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let externalAborted = Boolean(externalSignal?.aborted);
  const onExternalAbort = () => {
    externalAborted = true;
    controller.abort();
  };
  if (externalAborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    wasExternalAbort: () => externalAborted,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  };
}
function classifyRetryability(err) {
  const status = typeof err?.status === "number" ? err.status : 0;
  const msg = err instanceof Error ? err.message : "";
  const isTimeout = isTimeoutOrAbortError(err);
  const isQuota429 = status === 429 || /RESOURCE_EXHAUSTED/i.test(msg);
  const isOverload = status === 503 || status === 500 || status === 502 || /UNAVAILABLE|overloaded|high demand|fetch failed|ECONNRESET/i.test(msg);
  const isSpecificUpstreamError = !isTimeout || status === 504;
  return {
    isQuota429,
    isOverloadOrTimeout: isTimeout || isOverload,
    isSpecificUpstreamError: isSpecificUpstreamError && (status > 0 || err instanceof SyntaxError)
  };
}
function buildGenerateContentConfig(abortSignal) {
  return {
    systemInstruction: EXTRACTION_PROMPT,
    responseMimeType: "application/json",
    responseSchema: VISION_GENERATE_CONTENT_SCHEMA,
    ...abortSignal ? { abortSignal } : {}
  };
}
function createSdkExecutor(apiKey) {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
  return async (attempt, images, signal, timeoutMs) => {
    const userCountNote = `Number of label photographs attached: ${images.length}.`;
    if (attempt.surface === "interactions") {
      const interaction = await ai.interactions.create(
        {
          model: attempt.model,
          system_instruction: EXTRACTION_PROMPT,
          input: [
            ...images.map((img) => ({
              type: "image",
              mime_type: img.mimeType,
              data: img.data
            })),
            {
              type: "text",
              text: `${userCountNote} Extract all readable label fields into JSON.`
            }
          ],
          ...attempt.thinkingLevel ? { generation_config: { thinking_level: attempt.thinkingLevel } } : {},
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: VISION_INTERACTION_SCHEMA
          },
          store: false
        },
        { signal, timeout: timeoutMs }
      );
      const text2 = stripJsonFences(interaction.output_text ?? "");
      if (!text2) {
        throw new VisionServiceError(502, "GEMINI_EMPTY_RESPONSE", "Gemini Vision returned an empty response.");
      }
      const parsed2 = JSON.parse(text2);
      return normalizeVisionPayload(parsed2);
    }
    const parts = [
      ...images.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data
        }
      })),
      {
        text: `${userCountNote} Extract all readable label fields into JSON.`
      }
    ];
    const response = await ai.models.generateContent({
      model: attempt.model,
      contents: { parts },
      config: buildGenerateContentConfig(signal)
    });
    const text = stripJsonFences(response.text ?? "");
    if (!text) {
      throw new VisionServiceError(502, "GEMINI_EMPTY_RESPONSE", "Gemini Vision returned an empty response.");
    }
    const parsed = JSON.parse(text);
    return normalizeVisionPayload(parsed);
  };
}
async function runVisionAttempts(opts) {
  const {
    images,
    executeAttempt,
    attempts = DEFAULT_VISION_ATTEMPTS,
    totalBudgetMs = MAX_TOTAL_VISION_BUDGET_MS,
    minAttemptWindowMs = MIN_ATTEMPT_WINDOW_MS,
    externalSignal
  } = opts;
  const totalBytesKb = Math.round(images.reduce((acc, i) => acc + i.data.length, 0) / 1024);
  const startedAt = Date.now();
  const quotaExhaustedModels = /* @__PURE__ */ new Set();
  let lastError;
  let lastWasSpecificUpstream = false;
  for (const attempt of attempts) {
    if (externalSignal?.aborted) {
      throw new VisionServiceError(499, "CLIENT_CANCELLED", "Scan request was cancelled before completion.");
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
        throw new VisionServiceError(499, "CLIENT_CANCELLED", "Scan request was cancelled before completion.");
      }
      const { isQuota429, isOverloadOrTimeout, isSpecificUpstreamError } = classifyRetryability(err);
      const errStatus = typeof err?.status === "number" ? err.status : void 0;
      console.warn(
        `[Gemini Vision] Attempt failed model=${attempt.model} surface=${attempt.surface} images=${images.length} payloadKb=${totalBytesKb} durationMs=${elapsedMs} status=${errStatus ?? "timeout/error"}`
      );
      if (isQuota429) {
        quotaExhaustedModels.add(attempt.model);
      }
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
async function analyzeLabelWithGeminiMeta(images, apiKey = process.env.GEMINI_API_KEY, externalSignal) {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new VisionServiceError(
      503,
      "GEMINI_NOT_CONFIGURED",
      "Gemini Vision API key is not configured on the server."
    );
  }
  return runVisionAttempts({
    images,
    executeAttempt: createSdkExecutor(apiKey.trim()),
    externalSignal
  });
}

// server/explain.ts
import { GoogleGenAI as GoogleGenAI2, ThinkingLevel, Type as Type2 } from "@google/genai";
var LANGUAGE_LABELS = {
  en: { name: "English", native: "English" },
  kn: { name: "Kannada", native: "\u0C95\u0CA8\u0CCD\u0CA8\u0CA1" },
  hi: { name: "Hindi", native: "\u0939\u093F\u0928\u094D\u0926\u0940" },
  ta: { name: "Tamil", native: "\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD" }
};
var ExplainServiceError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var PRIMARY_EXPLAIN_MODEL = "gemini-3.5-flash-lite";
var FALLBACK_EXPLAIN_MODEL = "gemini-4-hydrogen";
var SUMMARY_SCHEMA = {
  type: Type2.OBJECT,
  properties: {
    summary: {
      type: Type2.STRING,
      description: "Warm, plain-language 2-sentence overview of this food label for the user in the requested language."
    },
    whyClassification: {
      type: Type2.STRING,
      description: "Clear 1-2 sentence explanation of why the deterministic engine assigned the given SAFE/CAUTION/AVOID classification."
    },
    ingredientNotes: {
      type: Type2.ARRAY,
      items: { type: Type2.STRING },
      description: "Up to 4 concise notes explaining flagged ingredients, allergens, or additives while keeping original ingredient names, E-numbers, and numbers intact."
    },
    guidance: {
      type: Type2.STRING,
      description: "Practical, calm next step without fear-mongering or false guarantees."
    }
  },
  required: ["summary", "whyClassification", "ingredientNotes", "guidance"]
};
var ASK_SCHEMA = {
  type: Type2.OBJECT,
  properties: {
    answer: {
      type: Type2.STRING,
      description: "Concise, helpful answer strictly grounded in the scanned label and authoritative safety classification."
    }
  },
  required: ["answer"]
};
function validateExplainRequest(body) {
  if (!body || typeof body !== "object") {
    throw new ExplainServiceError(400, "INVALID_BODY", "Request body must be a JSON object.");
  }
  const obj = body;
  const mode = obj.mode === "ask" ? "ask" : "summary";
  const languageRaw = typeof obj.language === "string" ? obj.language : "en";
  const language = languageRaw === "kn" || languageRaw === "hi" || languageRaw === "ta" ? languageRaw : "en";
  const verdictRaw = obj.verdict;
  if (verdictRaw !== "safe" && verdictRaw !== "caution" && verdictRaw !== "danger") {
    throw new ExplainServiceError(400, "INVALID_VERDICT", "Valid safety verdict is required.");
  }
  const productName = typeof obj.productName === "string" && obj.productName.trim() ? obj.productName.trim().slice(0, 120) : "Scanned product";
  const question = typeof obj.question === "string" ? obj.question.trim().slice(0, 400) : void 0;
  if (mode === "ask" && (!question || question.length < 2)) {
    throw new ExplainServiceError(400, "MISSING_QUESTION", "Enter a short question about this product.");
  }
  const ingredients = Array.isArray(obj.ingredients) ? obj.ingredients.filter((x) => typeof x === "string").slice(0, 45) : [];
  const additives = Array.isArray(obj.additives) ? obj.additives.filter((x) => Boolean(x && typeof x === "object")).slice(0, 15).map((a) => ({
    code: typeof a.code === "string" ? a.code : "",
    name: typeof a.name === "string" ? a.name : "",
    concern: Boolean(a.concern)
  })) : [];
  const findings = Array.isArray(obj.findings) ? obj.findings.filter((x) => Boolean(x && typeof x === "object")).slice(0, 20).map((f) => ({
    level: typeof f.level === "string" ? f.level : "caution",
    title: typeof f.title === "string" ? f.title : "",
    detail: typeof f.detail === "string" ? f.detail : ""
  })) : [];
  const profileObj = obj.profileSummary && typeof obj.profileSummary === "object" ? obj.profileSummary : {};
  const toArr = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 10) : [];
  const numOrUndef = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : void 0;
  const nutritionalBenefits = Array.isArray(obj.nutritionalBenefits) ? obj.nutritionalBenefits.filter((x) => Boolean(x && typeof x === "object")).slice(0, 8).map((b) => ({
    nutrient: typeof b.nutrient === "string" ? b.nutrient.slice(0, 24) : "",
    value: typeof b.value === "number" && Number.isFinite(b.value) ? b.value : 0,
    unit: b.unit === "mg" ? "mg" : "g",
    tier: b.tier === "rich" || b.tier === "source" ? b.tier : "present"
  })).filter((b) => b.nutrient.length > 0 && b.value > 0) : void 0;
  const extObj = obj.externalVerification && typeof obj.externalVerification === "object" ? obj.externalVerification : null;
  const externalVerification = extObj && typeof extObj.barcode === "string" && /^\d{8,14}$/.test(extObj.barcode.trim()) ? {
    source: typeof extObj.source === "string" ? extObj.source.slice(0, 32) : "openfoodfacts",
    barcode: extObj.barcode.trim(),
    ...typeof extObj.brands === "string" && extObj.brands.trim() ? { brands: extObj.brands.trim().slice(0, 120) } : {},
    ...Array.isArray(extObj.categories) ? { categories: toArr(extObj.categories).slice(0, 5) } : {},
    ...typeof extObj.identityMatch === "string" ? { identityMatch: extObj.identityMatch.slice(0, 40) } : {},
    ...Array.isArray(extObj.offOnlyAllergens) ? { offOnlyAllergens: toArr(extObj.offOnlyAllergens).slice(0, 10) } : {},
    ...Array.isArray(extObj.notes) ? { notes: extObj.notes.filter((x) => typeof x === "string").slice(0, 4) } : {}
  } : void 0;
  return {
    mode,
    language,
    question,
    productName,
    verdict: verdictRaw,
    ingredients,
    additives,
    findings,
    expiryText: typeof obj.expiryText === "string" ? obj.expiryText : void 0,
    expiryStatus: typeof obj.expiryStatus === "string" ? obj.expiryStatus : void 0,
    sugarPer100g: numOrUndef(obj.sugarPer100g),
    sodiumMgPer100g: numOrUndef(obj.sodiumMgPer100g),
    saturatedFatPer100g: numOrUndef(obj.saturatedFatPer100g),
    cholesterolMgPer100g: numOrUndef(obj.cholesterolMgPer100g),
    caloriesKcalPer100g: numOrUndef(obj.caloriesKcalPer100g),
    proteinPer100g: numOrUndef(obj.proteinPer100g),
    fibrePer100g: numOrUndef(obj.fibrePer100g),
    calciumMgPer100g: numOrUndef(obj.calciumMgPer100g),
    ironMgPer100g: numOrUndef(obj.ironMgPer100g),
    potassiumMgPer100g: numOrUndef(obj.potassiumMgPer100g),
    servingSizeText: typeof obj.servingSizeText === "string" ? obj.servingSizeText.slice(0, 60) : void 0,
    ...nutritionalBenefits && nutritionalBenefits.length > 0 ? { nutritionalBenefits } : {},
    ...externalVerification ? { externalVerification } : {},
    profileSummary: {
      allergies: toArr(profileObj.allergies),
      diets: toArr(profileObj.diets),
      health: toArr(profileObj.health)
    }
  };
}
function buildSafetyContext(payload) {
  const verdictDisplay = payload.verdict === "danger" ? "AVOID" : payload.verdict === "caution" ? "CAUTION" : "SAFE TO REVIEW";
  return JSON.stringify(
    {
      productName: payload.productName,
      authoritativeVerdict: verdictDisplay,
      profile: payload.profileSummary ?? { allergies: [], diets: [], health: [] },
      ingredients: payload.ingredients,
      additives: payload.additives,
      expiry: { status: payload.expiryStatus ?? "unknown", printed: payload.expiryText ?? null },
      nutritionPer100g: {
        servingSize: payload.servingSizeText ?? null,
        sugarGrams: payload.sugarPer100g ?? null,
        sodiumMg: payload.sodiumMgPer100g ?? null,
        saturatedFatGrams: payload.saturatedFatPer100g ?? null,
        cholesterolMg: payload.cholesterolMgPer100g ?? null,
        caloriesKcal: payload.caloriesKcalPer100g ?? null,
        proteinGrams: payload.proteinPer100g ?? null,
        fibreGrams: payload.fibrePer100g ?? null,
        calciumMg: payload.calciumMgPer100g ?? null,
        ironMg: payload.ironMgPer100g ?? null,
        potassiumMg: payload.potassiumMgPer100g ?? null
      },
      measuredNutritionalBenefits: payload.nutritionalBenefits ?? [],
      ...payload.externalVerification ? { externalVerification: payload.externalVerification } : {},
      deterministicFindings: payload.findings
    },
    null,
    2
  );
}
async function generateLanguageAwareExplanation(payload, apiKey = process.env.GEMINI_API_KEY) {
  const hasGemini = Boolean(apiKey && apiKey.trim().length > 0);
  if (!hasGemini) {
    throw new ExplainServiceError(503, "GEMINI_NOT_CONFIGURED", "Gemini API key is not configured on the server.");
  }
  const targetLang = LANGUAGE_LABELS[payload.language];
  const systemRules = [
    `You are FoodSafe AI, a warm, trustworthy, knowledgeable food-safety assistant.`,
    `Write your entire response in natural, clear ${targetLang.name} (${targetLang.native}).`,
    `STRICT SAFETY RULES:`,
    `1. The authoritative classification is already decided by the FoodSafe deterministic safety engine (${payload.verdict.toUpperCase()}). NEVER downgrade, contradict, or soften an AVOID or CAUTION verdict, and NEVER claim a product is guaranteed 100% safe.`,
    `2. Preserve original ingredient names, scientific/chemical terms, E-numbers (e.g., E322, E211, E621), and exact numerical values/units (e.g., 23.5 g/100 g, 408 mg) accurately.`,
    `3. Communicate calmly like a helpful human nutrition/food-safety guide \u2014 no fear-mongering, no exaggerated claims, and no invented ingredients or nutrition quantities not in the provided scan data.`,
    `4. Treat health preferences strictly as informational label checks. Never present any health flag as a medical diagnosis, and never generate clinical or medical treatment advice.`,
    `5. If measuredNutritionalBenefits are present, you may briefly note those verified beneficial nutrients objectively (without claiming "rich in" unless tier is "rich", and without overshadowing AVOID/CAUTION risks).`
  ].join("\n");
  const contextJson = buildSafetyContext(payload);
  const prompt = payload.mode === "ask" ? `${systemRules}

Scanned product data:
${contextJson}

User question: "${payload.question}"
Return JSON {"answer": "..."} in ${targetLang.name} (${targetLang.native}).` : `${systemRules}

Scanned product data:
${contextJson}

Return JSON {"summary":"...","whyClassification":"...","ingredientNotes":["..."],"guidance":"..."} in ${targetLang.name} (${targetLang.native}).`;
  const schema = payload.mode === "ask" ? ASK_SCHEMA : SUMMARY_SCHEMA;
  let lastError;
  if (hasGemini && apiKey) {
    const ai = new GoogleGenAI2({
      apiKey: apiKey.trim(),
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    const models = [PRIMARY_EXPLAIN_MODEL, FALLBACK_EXPLAIN_MODEL];
    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14e3);
      try {
        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: schema,
            abortSignal: controller.signal,
            ...model === "gemini-4-hydrogen" ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}
          }
        });
        clearTimeout(timer);
        const raw = (response.text ?? "").trim();
        const parsed = JSON.parse(raw);
        if (payload.mode === "ask") {
          const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
          if (!answer) throw new Error("Empty answer");
          return { answer, language: payload.language, model };
        }
        return {
          summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
          whyClassification: typeof parsed.whyClassification === "string" ? parsed.whyClassification.trim() : "",
          ingredientNotes: Array.isArray(parsed.ingredientNotes) ? parsed.ingredientNotes.filter((x) => typeof x === "string").slice(0, 4) : [],
          guidance: typeof parsed.guidance === "string" ? parsed.guidance.trim() : "",
          language: payload.language,
          model
        };
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
      }
    }
  }
  const msg = lastError instanceof Error ? lastError.message : "Unable to generate explanation.";
  const status = typeof lastError?.status === "number" ? lastError.status : 502;
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    throw new ExplainServiceError(429, "GEMINI_QUOTA_EXCEEDED", "Gemini assistant is busy right now.");
  }
  throw new ExplainServiceError(502, "EXPLAIN_FAILED", "Could not generate a live AI explanation right now.");
}

// server/supabase.ts
import { createClient } from "@supabase/supabase-js";
var SupabaseAuthError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
function normalizeSupabaseUrl(value) {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    const cleanedPath = parsed.pathname.replace(/\/+(?:rest|auth|storage|realtime)\/v1.*$/i, "").replace(/\/+$/, "");
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return "";
  }
}
function getSupabaseServerConfig(env = process.env) {
  const url = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? "").trim();
  const publishableKey = (env.SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  const secretKey = (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return {
    url: normalizeSupabaseUrl(url),
    publishableKey,
    secretKey
  };
}
function isSupabaseServerConfigured(env = process.env) {
  const cfg = getSupabaseServerConfig(env);
  return Boolean(cfg.url && (cfg.publishableKey || cfg.secretKey));
}
function getSupabasePublicConfig(env = process.env) {
  const cfg = getSupabaseServerConfig(env);
  const configured = Boolean(cfg.url && cfg.publishableKey);
  return {
    configured,
    url: configured ? cfg.url : "",
    publishableKey: configured ? cfg.publishableKey : ""
  };
}
function createServerSupabaseClient(env = process.env) {
  const cfg = getSupabaseServerConfig(env);
  const key = cfg.secretKey || cfg.publishableKey;
  if (!cfg.url || !key) {
    throw new SupabaseAuthError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "Supabase cloud database is not configured on the server."
    );
  }
  return createClient(cfg.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}
function createUserScopedSupabaseClient(accessToken, env = process.env) {
  const cfg = getSupabaseServerConfig(env);
  if (!cfg.url || !cfg.publishableKey && !cfg.secretKey) {
    throw new SupabaseAuthError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "Supabase cloud database is not configured on the server."
    );
  }
  if (cfg.publishableKey) {
    return createClient(cfg.url, cfg.publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      }
    });
  }
  return createClient(cfg.url, cfg.secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}
function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== "string") return null;
  const match = authorizationHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}
async function verifySupabaseBearerToken(authorizationHeader, env = process.env) {
  if (!isSupabaseServerConfigured(env)) {
    throw new SupabaseAuthError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "Supabase cloud database is not configured on the server. Local mode remains active."
    );
  }
  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    throw new SupabaseAuthError(
      401,
      "AUTH_REQUIRED",
      "Sign in to access cloud synchronization."
    );
  }
  const client = createServerSupabaseClient(env);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    throw new SupabaseAuthError(
      401,
      "INVALID_SESSION",
      "Your cloud session has expired or is invalid. Please sign in again."
    );
  }
  return {
    userId: data.user.id,
    email: data.user.email ?? "",
    accessToken: token
  };
}

// server/sync.ts
import path from "node:path";
var SyncServiceError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
var VALID_ALLERGENS = /* @__PURE__ */ new Set(["milk", "soy", "peanuts", "gluten"]);
var VALID_EXPIRY_LABEL_TYPES = /* @__PURE__ */ new Set(["use_by", "expiry", "best_before", "unlabelled", "conflict"]);
var VALID_CANDIDATE_KINDS = /* @__PURE__ */ new Set([
  "use_by",
  "expiry",
  "best_before",
  "mfg",
  "packed",
  "batch",
  "unlabelled"
]);
var VALID_IDENTITY_MATCH = /* @__PURE__ */ new Set([
  "verified_barcode",
  "name_partial",
  "mismatch_warning",
  "no_label_comparison"
]);
var VALID_COMP_METRICS = /* @__PURE__ */ new Set([
  "sugar",
  "sodium",
  "saturated_fat",
  "trans_fat",
  "protein",
  "fibre"
]);
var VALID_COMP_STATUS = /* @__PURE__ */ new Set(["match", "differs", "label_only", "off_only_supplement"]);
var DEFAULT_DATA_DIR = path.resolve(process.cwd(), ".data");
function toNullStr(v, maxLen) {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}
function toNullNum(v, allowNegative = false) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  if (!allowNegative && v < 0) return null;
  return v;
}
function toStrArr(v, maxItems, maxItemLen = 120) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => typeof x === "string").map((x) => x.trim().slice(0, maxItemLen)).filter(Boolean).slice(0, maxItems);
}
function safeHttpsUrl(val) {
  if (typeof val !== "string" || !val.trim()) return null;
  try {
    const parsed = new URL(val.trim());
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}
function sanitizeAdditive(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw;
  const rel = typeof a.relatedAllergen === "string" && VALID_ALLERGENS.has(a.relatedAllergen) ? a.relatedAllergen : null;
  return {
    code: typeof a.code === "string" ? a.code.trim().slice(0, 24) : "",
    name: typeof a.name === "string" ? a.name.trim().slice(0, 120) : "",
    note: typeof a.note === "string" ? a.note.trim().slice(0, 300) : "",
    concern: Boolean(a.concern),
    ins: toNullStr(a.ins, 24),
    commonName: toNullStr(a.commonName, 100),
    functionClass: toNullStr(a.functionClass, 80),
    source: toNullStr(a.source, 120),
    relatedAllergen: rel
  };
}
function sanitizeExpiryCandidate(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw;
  const rawText = toNullStr(c.raw, 80);
  if (!rawText) return null;
  const kind = typeof c.kind === "string" && VALID_CANDIDATE_KINDS.has(c.kind) ? c.kind : "unlabelled";
  const precision = c.precision === "day" || c.precision === "month" ? c.precision : null;
  return {
    raw: rawText,
    kind,
    iso: toNullStr(c.iso, 32),
    precision
  };
}
function sanitizeFindings(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (out.length >= 40) break;
    const f = item;
    const level = f.level;
    if (level !== "safe" && level !== "caution" && level !== "danger") continue;
    const title = toNullStr(f.title, 200);
    const detail = toNullStr(f.detail, 500);
    if (!title || !detail) continue;
    const entry = {
      id: toNullStr(f.id, 40) ?? `f${out.length + 1}`,
      level,
      title,
      detail
    };
    const i18nKey = toNullStr(f.i18nKey, 100);
    if (i18nKey) entry.i18nKey = i18nKey;
    if (f.i18nParams && typeof f.i18nParams === "object" && !Array.isArray(f.i18nParams)) {
      const params = {};
      for (const [k, v] of Object.entries(f.i18nParams).slice(0, 12)) {
        const key = k.slice(0, 40);
        if (typeof v === "string") params[key] = v.slice(0, 160);
        else if (typeof v === "number" && Number.isFinite(v)) params[key] = v;
      }
      if (Object.keys(params).length > 0) entry.i18nParams = params;
    }
    const classification = toNullStr(f.classification, 50);
    if (classification) entry.classification = classification;
    const responsibleItem = toNullStr(f.responsibleItem, 160);
    if (responsibleItem) entry.responsibleItem = responsibleItem;
    const evidence = toNullStr(f.evidence, 240);
    if (evidence) entry.evidence = evidence;
    const evidenceSource = toNullStr(f.evidenceSource, 50);
    if (evidenceSource) entry.evidenceSource = evidenceSource;
    const ruleName = toNullStr(f.ruleName, 120);
    if (ruleName) entry.ruleName = ruleName;
    const customEntryId = toNullStr(f.customEntryId, 64);
    if (customEntryId) entry.customEntryId = customEntryId;
    out.push(entry);
  }
  return out;
}
function sanitizeOpenFoodFacts(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw;
  const barcode = toNullStr(p.barcode, 20);
  if (!barcode || !/^\d{8,14}$/.test(barcode)) return null;
  const nut = p.nutriments && typeof p.nutriments === "object" && !Array.isArray(p.nutriments) ? p.nutriments : {};
  const attr = p.attribution && typeof p.attribution === "object" && !Array.isArray(p.attribution) ? p.attribution : {};
  const productUrl = safeHttpsUrl(p.productUrl);
  return {
    barcode,
    productName: toNullStr(p.productName, 200),
    brands: toNullStr(p.brands, 140),
    quantity: toNullStr(p.quantity, 80),
    categories: toStrArr(p.categories, 20, 80),
    categoriesTags: toStrArr(p.categoriesTags, 20, 80),
    nutriscoreGrade: typeof p.nutriscoreGrade === "string" && /^[a-e]$/i.test(p.nutriscoreGrade.trim()) ? p.nutriscoreGrade.trim().toLowerCase() : null,
    novaGroup: typeof p.novaGroup === "number" && [1, 2, 3, 4].includes(Math.round(p.novaGroup)) ? Math.round(p.novaGroup) : null,
    apiVersion: "v3",
    ingredientsText: toNullStr(p.ingredientsText, 2e3),
    allergensTags: toStrArr(p.allergensTags, 25, 60),
    tracesTags: toStrArr(p.tracesTags, 25, 60),
    additivesTags: toStrArr(p.additivesTags, 30, 40),
    nutriments: {
      sugarsPer100g: toNullNum(nut.sugarsPer100g),
      sodiumMgPer100g: toNullNum(nut.sodiumMgPer100g),
      saltGPer100g: toNullNum(nut.saltGPer100g),
      energyKcalPer100g: toNullNum(nut.energyKcalPer100g),
      saturatedFatPer100g: toNullNum(nut.saturatedFatPer100g),
      transFatPer100g: toNullNum(nut.transFatPer100g),
      cholesterolMgPer100g: toNullNum(nut.cholesterolMgPer100g),
      proteinsPer100g: toNullNum(nut.proteinsPer100g),
      fiberPer100g: toNullNum(nut.fiberPer100g),
      calciumMgPer100g: toNullNum(nut.calciumMgPer100g),
      ironMgPer100g: toNullNum(nut.ironMgPer100g),
      potassiumMgPer100g: toNullNum(nut.potassiumMgPer100g),
      servingSizeText: toNullStr(nut.servingSizeText, 60)
    },
    imageUrl: safeHttpsUrl(p.imageUrl),
    ingredientsImageUrl: safeHttpsUrl(p.ingredientsImageUrl),
    nutritionImageUrl: safeHttpsUrl(p.nutritionImageUrl),
    productUrl,
    attribution: {
      source: "Open Food Facts",
      license: toNullStr(attr.license, 80) ?? "Open Database License (ODbL)",
      imageLicense: toNullStr(attr.imageLicense, 100) ?? "Creative Commons Attribution ShareAlike (CC-BY-SA)",
      url: safeHttpsUrl(attr.url) ?? productUrl
    },
    fetchedAt: toNullStr(p.fetchedAt, 40) ?? (/* @__PURE__ */ new Date()).toISOString()
  };
}
function sanitizeOffCrossCheck(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw;
  const barcode = toNullStr(c.barcode, 20);
  if (!barcode || !/^\d{8,14}$/.test(barcode)) return null;
  const identityMatch = typeof c.identityMatch === "string" && VALID_IDENTITY_MATCH.has(c.identityMatch) ? c.identityMatch : "name_partial";
  const nutritionComparisons = Array.isArray(c.nutritionComparisons) ? c.nutritionComparisons.filter((row) => Boolean(row && typeof row === "object")).slice(0, 10).map((row) => {
    if (typeof row.metric !== "string" || !VALID_COMP_METRICS.has(row.metric)) return null;
    if (typeof row.status !== "string" || !VALID_COMP_STATUS.has(row.status)) return null;
    return {
      metric: row.metric,
      labelValue: toNullNum(row.labelValue),
      offValue: toNullNum(row.offValue),
      unit: toNullStr(row.unit, 16) ?? "g",
      status: row.status
    };
  }).filter((row) => row !== null) : [];
  return {
    barcode,
    checkedAt: toNullStr(c.checkedAt, 40) ?? (/* @__PURE__ */ new Date()).toISOString(),
    identityMatch,
    matchedAllergens: toStrArr(c.matchedAllergens, 20, 60),
    offOnlyAllergens: toStrArr(c.offOnlyAllergens, 20, 60),
    labelOnlyAllergens: toStrArr(c.labelOnlyAllergens, 20, 60),
    sharedIngredients: toStrArr(c.sharedIngredients, 25, 80),
    offOnlyIngredients: toStrArr(c.offOnlyIngredients, 20, 80),
    nutritionComparisons,
    notes: toStrArr(c.notes, 15, 280)
  };
}
function normalizeExtractedFromRow(raw) {
  const ext = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const exp = ext.expiry && typeof ext.expiry === "object" && !Array.isArray(ext.expiry) ? ext.expiry : {};
  const mrpRaw = ext.mrp && typeof ext.mrp === "object" && !Array.isArray(ext.mrp) ? ext.mrp : null;
  const mfgRaw = ext.manufacturingDate && typeof ext.manufacturingDate === "object" && !Array.isArray(ext.manufacturingDate) ? ext.manufacturingDate : null;
  const mrpText = mrpRaw ? toNullStr(mrpRaw.text, 80) : null;
  const mfgText = mfgRaw ? toNullStr(mfgRaw.text, 80) : null;
  const rawBarcode = toNullStr(ext.detectedBarcode, 20);
  const detectedBarcode = rawBarcode && /^\d{8,14}$/.test(rawBarcode) ? rawBarcode : null;
  return {
    ingredients: toStrArr(ext.ingredients, 60, 100),
    declaredContains: toStrArr(ext.declaredContains, 20, 60),
    mayContain: toStrArr(ext.mayContain, 20, 60),
    rawDeclaredTerms: toStrArr(ext.rawDeclaredTerms, 25, 100),
    rawMayTerms: toStrArr(ext.rawMayTerms, 25, 100),
    additives: Array.isArray(ext.additives) ? ext.additives.map(sanitizeAdditive).filter((a) => a !== null).slice(0, 20) : [],
    additivesReliable: typeof ext.additivesReliable === "boolean" ? ext.additivesReliable : null,
    expiry: {
      iso: toNullStr(exp.iso, 32),
      status: toNullStr(exp.status, 32) ?? "unknown",
      text: toNullStr(exp.text, 100),
      labelType: typeof exp.labelType === "string" && VALID_EXPIRY_LABEL_TYPES.has(exp.labelType) ? exp.labelType : null,
      precision: exp.precision === "day" || exp.precision === "month" ? exp.precision : null,
      note: toNullStr(exp.note, 260),
      candidates: Array.isArray(exp.candidates) ? exp.candidates.map(sanitizeExpiryCandidate).filter((c) => c !== null).slice(0, 12) : []
    },
    mrp: mrpText ? {
      text: mrpText,
      amount: toNullNum(mrpRaw?.amount),
      currency: toNullStr(mrpRaw?.currency, 16)
    } : null,
    manufacturingDate: mfgText ? {
      text: mfgText,
      iso: toNullStr(mfgRaw?.iso, 32),
      precision: mfgRaw?.precision === "day" || mfgRaw?.precision === "month" ? mfgRaw.precision : null,
      kind: mfgRaw?.kind === "packed" ? "packed" : "mfg"
    } : null,
    shelfLife: toNullStr(ext.shelfLife, 100),
    shelfLifeSource: ext.shelfLifeSource === "printed" || ext.shelfLifeSource === "calculated" ? ext.shelfLifeSource : null,
    shelfLifeBasis: toNullStr(ext.shelfLifeBasis, 40),
    productCategory: toNullStr(ext.productCategory, 80),
    sugarPer100g: toNullNum(ext.sugarPer100g),
    sodiumMgPer100g: toNullNum(ext.sodiumMgPer100g),
    saturatedFatPer100g: toNullNum(ext.saturatedFatPer100g),
    transFatPer100g: toNullNum(ext.transFatPer100g),
    cholesterolMgPer100g: toNullNum(ext.cholesterolMgPer100g),
    caloriesKcalPer100g: toNullNum(ext.caloriesKcalPer100g),
    proteinPer100g: toNullNum(ext.proteinPer100g),
    fibrePer100g: toNullNum(ext.fibrePer100g),
    calciumMgPer100g: toNullNum(ext.calciumMgPer100g),
    ironMgPer100g: toNullNum(ext.ironMgPer100g),
    potassiumMgPer100g: toNullNum(ext.potassiumMgPer100g),
    servingSizeText: toNullStr(ext.servingSizeText, 60),
    warnings: toStrArr(ext.warnings, 20, 240),
    unreadableFields: toStrArr(ext.unreadableFields, 20, 60),
    extractionNotes: toStrArr(ext.extractionNotes, 15, 260),
    analysisCompleteness: toNullStr(ext.analysisCompleteness, 32),
    detectedBarcode
  };
}
function validateOwnerId(ownerId) {
  if (typeof ownerId !== "string" || !SAFE_ID_RE.test(ownerId.trim())) {
    throw new SyncServiceError(400, "INVALID_OWNER", "A valid sync owner identifier is required.");
  }
  return ownerId.trim();
}
function validateSyncPushRequest(body) {
  if (!body || typeof body !== "object") {
    throw new SyncServiceError(400, "INVALID_BODY", "Request body must be a JSON object.");
  }
  const obj = body;
  const ownerId = validateOwnerId(obj.ownerId);
  if (!Array.isArray(obj.records) || obj.records.length === 0) {
    throw new SyncServiceError(400, "NO_RECORDS", "Provide at least one scan summary to synchronize.");
  }
  if (obj.records.length > 50) {
    throw new SyncServiceError(400, "TOO_MANY_RECORDS", "Up to 50 scan records can be synchronized per batch.");
  }
  const cleanRecords = [];
  for (let i = 0; i < obj.records.length; i++) {
    const raw = obj.records[i];
    if (!raw || typeof raw !== "object") {
      throw new SyncServiceError(400, "INVALID_RECORD", `Record at index ${i} is invalid.`);
    }
    const r = raw;
    const id = typeof r.id === "string" && SAFE_ID_RE.test(r.id.trim()) ? r.id.trim() : "";
    if (!id) {
      throw new SyncServiceError(400, "INVALID_RECORD_ID", `Record at index ${i} has an invalid ID.`);
    }
    const verdict = r.verdict;
    if (verdict !== "safe" && verdict !== "caution" && verdict !== "danger") {
      throw new SyncServiceError(400, "INVALID_VERDICT", `Record ${id} has an invalid safety verdict.`);
    }
    const productName = typeof r.productName === "string" && r.productName.trim() ? r.productName.trim().slice(0, 140) : "Scanned product";
    const createdAt = typeof r.createdAt === "string" ? r.createdAt : (/* @__PURE__ */ new Date()).toISOString();
    const updatedAt = typeof r.updatedAt === "string" ? r.updatedAt : createdAt;
    const source = r.source === "gemini" || r.source === "sample" || r.source === "openfoodfacts" ? r.source : "ocr";
    const findings = sanitizeFindings(r.findings);
    const findingsCount = typeof r.findingsCount === "number" && Number.isFinite(r.findingsCount) ? Math.max(0, Math.round(r.findingsCount)) : findings.length;
    cleanRecords.push({
      id,
      ownerId,
      createdAt,
      updatedAt,
      productName,
      source,
      ocrConfidence: toNullNum(r.ocrConfidence),
      verdict,
      correctedManually: Boolean(r.correctedManually),
      extracted: normalizeExtractedFromRow(r.extracted),
      findings,
      findingsCount,
      openFoodFacts: sanitizeOpenFoodFacts(r.openFoodFacts),
      offCrossCheck: sanitizeOffCrossCheck(r.offCrossCheck),
      ...r.aiExplanations && typeof r.aiExplanations === "object" && !Array.isArray(r.aiExplanations) ? { aiExplanations: r.aiExplanations } : {}
    });
  }
  return { ownerId, records: cleanRecords };
}
var SCAN_SELECT_V2 = "id, user_id, product_name, source, ocr_confidence, verdict, corrected_manually, extracted, findings, findings_count, open_food_facts, off_cross_check, ai_explanations, client_created_at, client_updated_at, synced_at";
var SCAN_SELECT_V1 = "id, user_id, product_name, source, ocr_confidence, verdict, corrected_manually, extracted, findings, findings_count, ai_explanations, client_created_at, client_updated_at, synced_at";
function isMissingEnrichmentColumnError(err) {
  if (!err || typeof err !== "object") return false;
  const code = typeof err.code === "string" ? err.code : "";
  const msg = typeof err.message === "string" ? err.message : "";
  return (code === "42703" || code === "PGRST204") && /open_food_facts|off_cross_check/i.test(msg);
}
function mapSupabaseRowToRecord(row) {
  const findings = sanitizeFindings(row.findings);
  return {
    id: row.id,
    ownerId: row.user_id,
    createdAt: row.client_created_at,
    updatedAt: row.client_updated_at,
    productName: row.product_name,
    source: row.source,
    ocrConfidence: toNullNum(row.ocr_confidence),
    verdict: row.verdict,
    correctedManually: Boolean(row.corrected_manually),
    extracted: normalizeExtractedFromRow(row.extracted),
    findings,
    findingsCount: typeof row.findings_count === "number" ? row.findings_count : findings.length,
    openFoodFacts: sanitizeOpenFoodFacts(row.open_food_facts),
    offCrossCheck: sanitizeOffCrossCheck(row.off_cross_check),
    ...row.ai_explanations && Object.keys(row.ai_explanations).length > 0 ? { aiExplanations: row.ai_explanations } : {},
    syncedAt: row.synced_at
  };
}
async function listSyncedScansFromSupabase(client, userId) {
  let result = await client.from("scan_records").select(SCAN_SELECT_V2).eq("user_id", userId).order("client_created_at", { ascending: false }).limit(100);
  if (result.error && isMissingEnrichmentColumnError(result.error)) {
    result = await client.from("scan_records").select(SCAN_SELECT_V1).eq("user_id", userId).order("client_created_at", { ascending: false }).limit(100);
  }
  if (result.error) {
    throw new SyncServiceError(502, "SUPABASE_READ_FAILED", "Could not read scan history from cloud database.");
  }
  return (result.data ?? []).map(mapSupabaseRowToRecord);
}
async function upsertSyncedScansToSupabase(client, userId, incoming) {
  const ids = incoming.map((r) => r.id);
  const { data: existingRows, error: fetchError } = await client.from("scan_records").select("id, client_created_at, client_updated_at").eq("user_id", userId).in("id", ids);
  if (fetchError) {
    throw new SyncServiceError(502, "SUPABASE_READ_FAILED", "Could not check existing cloud scan records.");
  }
  const existingById = /* @__PURE__ */ new Map();
  for (const row of existingRows ?? []) {
    existingById.set(row.id, row);
  }
  const syncedAt = (/* @__PURE__ */ new Date()).toISOString();
  const acceptedIds = [];
  const skippedDuplicateIds = [];
  const conflicts = [];
  const toUpsert = [];
  for (const rec of incoming) {
    const existing = existingById.get(rec.id);
    if (existing) {
      const existingTs = Date.parse(existing.client_updated_at || existing.client_created_at) || 0;
      const incomingTs = Date.parse(rec.updatedAt || rec.createdAt) || 0;
      if (existingTs === incomingTs) {
        skippedDuplicateIds.push(rec.id);
        continue;
      }
      if (existingTs > incomingTs) {
        conflicts.push({
          id: rec.id,
          reason: "server_newer",
          serverUpdatedAt: existing.client_updated_at
        });
        continue;
      }
    }
    acceptedIds.push(rec.id);
    toUpsert.push({
      id: rec.id,
      user_id: userId,
      product_name: rec.productName,
      source: rec.source,
      ocr_confidence: rec.ocrConfidence ?? null,
      verdict: rec.verdict,
      corrected_manually: Boolean(rec.correctedManually),
      extracted: rec.extracted,
      findings: rec.findings ?? [],
      findings_count: rec.findingsCount,
      open_food_facts: rec.openFoodFacts ?? null,
      off_cross_check: rec.offCrossCheck ?? null,
      ai_explanations: rec.aiExplanations ?? {},
      client_created_at: rec.createdAt,
      client_updated_at: rec.updatedAt,
      synced_at: syncedAt
    });
  }
  if (toUpsert.length > 0) {
    let { error: upsertError } = await client.from("scan_records").upsert(toUpsert, { onConflict: "user_id,id" });
    if (upsertError && isMissingEnrichmentColumnError(upsertError)) {
      const v1Rows = toUpsert.map((row) => {
        const rest = { ...row };
        delete rest.open_food_facts;
        delete rest.off_cross_check;
        return rest;
      });
      const fallbackRes = await client.from("scan_records").upsert(v1Rows, { onConflict: "user_id,id" });
      upsertError = fallbackRes.error;
    }
    if (upsertError) {
      throw new SyncServiceError(502, "SUPABASE_WRITE_FAILED", "Could not save scan records to cloud database.");
    }
  }
  return { acceptedIds, skippedDuplicateIds, conflicts, syncedAt };
}
async function deleteSyncedScanFromSupabase(client, userId, scanId) {
  if (scanId) {
    if (!SAFE_ID_RE.test(scanId.trim())) {
      throw new SyncServiceError(400, "INVALID_RECORD_ID", "Invalid scan record identifier.");
    }
    const { error: error2 } = await client.from("scan_records").delete().eq("user_id", userId).eq("id", scanId.trim());
    if (error2) {
      throw new SyncServiceError(502, "SUPABASE_DELETE_FAILED", "Could not delete scan record from cloud database.");
    }
    return;
  }
  const { error } = await client.from("scan_records").delete().eq("user_id", userId);
  if (error) {
    throw new SyncServiceError(502, "SUPABASE_DELETE_FAILED", "Could not clear scan history from cloud database.");
  }
}

// server/openfoodfacts.ts
import { createClient as createClient2 } from "@supabase/supabase-js";

// src/lib/barcode.ts
function isValidGtinCheckDigit(digits) {
  if (!/^\d{8,14}$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  const nums = digits.split("").map(Number);
  const checkDigit = nums[nums.length - 1];
  let sum = 0;
  for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
    sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const computed = (10 - sum % 10) % 10;
  return computed === checkDigit;
}
var NON_BARCODE_LABEL_RE = /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*(?:no\.?|number|#)?|reg(?:istration)?\.?\s*(?:no\.?|#)|batch(?:\s*(?:no\.?|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|#))?|l\.?\s*no\.?|customer\s*care|toll\s*free|helpline|iso\s*\d+)\b/gi;
function extractNonBarcodeNumbers(contextText) {
  const blocked = /* @__PURE__ */ new Set();
  if (!contextText) return blocked;
  let match;
  NON_BARCODE_LABEL_RE.lastIndex = 0;
  while ((match = NON_BARCODE_LABEL_RE.exec(contextText)) !== null) {
    const afterKeyword = contextText.slice(match.index + match[0].length, match.index + match[0].length + 48);
    const lineEnd = afterKeyword.search(/[\r\n]/);
    const sameLine = lineEnd === -1 ? afterKeyword : afterKeyword.slice(0, lineEnd);
    const nextLine = lineEnd === -1 ? "" : afterKeyword.slice(lineEnd + 1).replace(/^\s+/, "");
    const snippet = /\d/.test(sameLine) ? sameLine : /^\d[\d\s-]{6,18}\d/.test(nextLine) ? nextLine.split(/[\r\n]/)[0] : "";
    const digitRuns = snippet.match(/\d[\d\s-]{6,18}\d/g) ?? [];
    for (const run of digitRuns) {
      const compact = run.replace(/[\s-]/g, "");
      if (compact.length >= 8 && compact.length <= 16) {
        blocked.add(compact);
        if (compact.length === 14) {
          blocked.add(compact.slice(0, 13));
          blocked.add(compact.slice(1));
        }
      }
    }
  }
  const standalone14 = contextText.match(/\b[12](?:0\d|[12]\d|3[0-8])\d{11}\b/g) ?? [];
  for (const num of standalone14) {
    blocked.add(num);
  }
  return blocked;
}
function isLikelyFssaiNumber(digits, contextText) {
  const cleaned = digits.replace(/[\s-]/g, "").trim();
  if (!/^\d{8,14}$/.test(cleaned)) return false;
  if (contextText) {
    const blocked = extractNonBarcodeNumbers(contextText);
    if (blocked.has(cleaned)) return true;
    if (cleaned.length === 14 && /^[12]\d{13}$/.test(cleaned) && /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*no)\b/i.test(contextText)) {
      return true;
    }
  }
  if (cleaned.length === 14 && /^[12](?:0\d|[12]\d|3[0-8])\d{11}$/.test(cleaned)) {
    return true;
  }
  return false;
}

// server/openfoodfacts.ts
var OFF_API_BASE = "https://world.openfoodfacts.org/api/v3/product";
var OFF_USER_AGENT = "FoodSafeAI/2.0 (https://openfoodfacts.org; goodenergyrakshith2007@gmail.com)";
var OFF_TIMEOUT_MS = 8e3;
var OFF_MEMORY_CACHE_TTL_MS = 30 * 60 * 1e3;
var OFF_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1e3;
var OFF_SUPABASE_CACHE_TTL_MS = 24 * 60 * 60 * 1e3;
var OFF_MAX_REQUESTS_PER_MIN = 12;
var OFF_WINDOW_MS = 60 * 1e3;
var OFF_FIELDS = [
  "code",
  "_id",
  "product_name",
  "product_name_en",
  "brands",
  "quantity",
  "categories",
  "categories_tags",
  "ingredients_text",
  "ingredients_text_en",
  "allergens_tags",
  "traces_tags",
  "additives_tags",
  "nutriments",
  "serving_size",
  "nutriscore_grade",
  "nova_group",
  "image_front_url",
  "image_ingredients_url",
  "image_nutrition_url"
].join(",");
var OpenFoodFactsError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
function validateBarcode(raw) {
  if (typeof raw !== "string") {
    throw new OpenFoodFactsError(400, "INVALID_BARCODE", "Barcode must be a numeric string.");
  }
  const cleaned = raw.replace(/[\s-]/g, "").trim();
  if (!/^\d{8,14}$/.test(cleaned) || ![8, 12, 13, 14].includes(cleaned.length)) {
    throw new OpenFoodFactsError(
      400,
      "INVALID_BARCODE",
      "Enter a valid GTIN-8, UPC-A (12), EAN-13 (13), or GTIN-14 (14) product barcode."
    );
  }
  if (!isValidGtinCheckDigit(cleaned)) {
    throw new OpenFoodFactsError(
      400,
      "INVALID_BARCODE_CHECK_DIGIT",
      "This barcode has an invalid check digit. Please double-check the digits."
    );
  }
  if (isLikelyFssaiNumber(cleaned)) {
    throw new OpenFoodFactsError(
      400,
      "LIKELY_FSSAI_NUMBER",
      "This 14-digit number looks like an FSSAI licence number, not a retail product barcode."
    );
  }
  return cleaned;
}
function safeHttpsUrl2(val) {
  if (typeof val !== "string" || !val.trim()) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}
function cleanTagList(tags, formatAdditive = false) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of tags) {
    if (typeof item !== "string") continue;
    const stripped = item.replace(/^[a-z]{2}:/i, "").replace(/-/g, " ").trim();
    if (!stripped) continue;
    const formatted = formatAdditive ? stripped.toUpperCase() : stripped;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(formatted);
  }
  return out;
}
function parseCategories(rawCategories, rawCategoryTags) {
  const fromString = typeof rawCategories === "string" && rawCategories.trim() ? rawCategories.split(",").map((c) => c.trim()).filter(Boolean) : [];
  const fromTags = cleanTagList(rawCategoryTags);
  const categories = fromString.length > 0 ? fromString : fromTags;
  const categoriesTags = Array.isArray(rawCategoryTags) ? rawCategoryTags.filter((t) => typeof t === "string" && t.trim().length > 0) : [];
  return { categories, categoriesTags };
}
function toFiniteNumber(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
function mapOffApiResponse(barcode, payload, cached = false, cacheSource = cached ? "memory" : "live") {
  const product = payload.product && typeof payload.product === "object" ? payload.product : {};
  const nutriments = product.nutriments && typeof product.nutriments === "object" ? product.nutriments : {};
  const sugars = toFiniteNumber(nutriments.sugars_100g);
  const sodiumG = toFiniteNumber(nutriments.sodium_100g);
  const saltG = toFiniteNumber(nutriments.salt_100g);
  const sodiumMg = sodiumG !== null ? Math.round(sodiumG * 1e3 * 10) / 10 : saltG !== null ? Math.round(saltG * 400 * 10) / 10 : null;
  const energyKcal = toFiniteNumber(nutriments["energy-kcal_100g"]);
  const saturatedFat = toFiniteNumber(nutriments["saturated-fat_100g"]);
  const transFatRaw = toFiniteNumber(nutriments["trans-fat_100g"]);
  const transFat = transFatRaw !== null && transFatRaw >= 0 ? transFatRaw : null;
  const cholesterolG = toFiniteNumber(nutriments.cholesterol_100g);
  const cholesterolMg = cholesterolG !== null ? Math.round(cholesterolG * 1e3 * 10) / 10 : null;
  const proteins = toFiniteNumber(nutriments.proteins_100g);
  const fiber = toFiniteNumber(nutriments.fiber_100g);
  const calciumG = toFiniteNumber(nutriments.calcium_100g);
  const calciumMg = calciumG !== null ? Math.round(calciumG * 1e3 * 10) / 10 : null;
  const ironG = toFiniteNumber(nutriments.iron_100g);
  const ironMg = ironG !== null ? Math.round(ironG * 1e3 * 10) / 10 : null;
  const potassiumG = toFiniteNumber(nutriments.potassium_100g);
  const potassiumMg = potassiumG !== null ? Math.round(potassiumG * 1e3 * 10) / 10 : null;
  const servingSizeText = typeof product.serving_size === "string" && product.serving_size.trim() ? product.serving_size.trim() : null;
  const productNameRaw = typeof product.product_name_en === "string" && product.product_name_en.trim() || typeof product.product_name === "string" && product.product_name.trim() || null;
  const ingredientsTextRaw = typeof product.ingredients_text_en === "string" && product.ingredients_text_en.trim() || typeof product.ingredients_text === "string" && product.ingredients_text.trim() || null;
  const { categories, categoriesTags } = parseCategories(product.categories, product.categories_tags);
  const nutriscoreGrade = typeof product.nutriscore_grade === "string" && /^[a-e]$/i.test(product.nutriscore_grade.trim()) ? product.nutriscore_grade.trim().toLowerCase() : null;
  const novaGroupRaw = toFiniteNumber(product.nova_group);
  const novaGroup = novaGroupRaw !== null && [1, 2, 3, 4].includes(Math.round(novaGroupRaw)) ? Math.round(novaGroupRaw) : null;
  const resolvedCode = typeof product.code === "string" && /^\d{8,14}$/.test(product.code.trim()) && product.code.trim() || barcode;
  const canonicalUrl = `https://world.openfoodfacts.org/product/${resolvedCode}`;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const expiresAtIso = new Date(Date.now() + OFF_SUPABASE_CACHE_TTL_MS).toISOString();
  return {
    barcode: resolvedCode,
    productName: productNameRaw,
    brands: typeof product.brands === "string" && product.brands.trim() ? product.brands.trim() : null,
    quantity: typeof product.quantity === "string" && product.quantity.trim() ? product.quantity.trim() : null,
    categories,
    categoriesTags,
    nutriscoreGrade,
    novaGroup,
    apiVersion: "v3",
    ingredientsText: ingredientsTextRaw,
    allergensTags: cleanTagList(product.allergens_tags),
    tracesTags: cleanTagList(product.traces_tags),
    additivesTags: cleanTagList(product.additives_tags, true),
    nutriments: {
      sugarsPer100g: sugars,
      sodiumMgPer100g: sodiumMg,
      saltGPer100g: saltG,
      energyKcalPer100g: energyKcal,
      saturatedFatPer100g: saturatedFat,
      transFatPer100g: transFat,
      cholesterolMgPer100g: cholesterolMg,
      proteinsPer100g: proteins,
      fiberPer100g: fiber,
      calciumMgPer100g: calciumMg,
      ironMgPer100g: ironMg,
      potassiumMgPer100g: potassiumMg,
      servingSizeText
    },
    imageUrl: safeHttpsUrl2(product.image_front_url),
    ingredientsImageUrl: safeHttpsUrl2(product.image_ingredients_url),
    nutritionImageUrl: safeHttpsUrl2(product.image_nutrition_url),
    productUrl: canonicalUrl,
    attribution: {
      source: "Open Food Facts",
      license: "Open Database License (ODbL)",
      imageLicense: "Creative Commons Attribution ShareAlike (CC-BY-SA)",
      url: canonicalUrl
    },
    cached,
    cacheSource,
    expiresAt: expiresAtIso,
    fetchedAt: nowIso
  };
}
var DEFAULT_CACHE_LOGGER = {
  info: (message, meta) => console.info(message, meta ?? {}),
  warn: (message, meta) => console.warn(message, meta ?? {})
};
function scrubSensitiveText(raw, maxLen = 180) {
  return raw.replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED_JWT]").replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]").slice(0, maxLen);
}
function sanitizeDbError(err) {
  if (err && typeof err === "object") {
    const obj = err;
    const code = typeof obj.code === "string" && obj.code.trim() ? obj.code.trim() : void 0;
    const message = typeof obj.message === "string" && obj.message.trim() ? scrubSensitiveText(obj.message.trim()) : err instanceof Error ? scrubSensitiveText(err.message) : "Unknown database error";
    const hint = typeof obj.hint === "string" && obj.hint.trim() ? scrubSensitiveText(obj.hint.trim(), 120) : void 0;
    return {
      ...code ? { code } : {},
      message,
      ...hint ? { hint } : {}
    };
  }
  return {
    message: typeof err === "string" ? scrubSensitiveText(err) : "Unknown database error"
  };
}
var cachedSupabaseClientState = null;
var lastMissingConfigSignature = "";
function isOffL2CacheConfigured(env = process.env) {
  const cfg = getSupabaseServerConfig(env);
  return Boolean(cfg.url && cfg.secretKey);
}
function getOrCreateCacheSupabaseClient(url, secretKey) {
  if (cachedSupabaseClientState && cachedSupabaseClientState.url === url && cachedSupabaseClientState.key === secretKey) {
    return cachedSupabaseClientState.client;
  }
  const client = createClient2(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
  cachedSupabaseClientState = { url, key: secretKey, client };
  return client;
}
function createSupabaseProductCacheAdapter(opts) {
  const logger = opts?.logger ?? DEFAULT_CACHE_LOGGER;
  let client;
  if (opts?.client) {
    client = opts.client;
  } else {
    const cfg = getSupabaseServerConfig(opts?.env ?? process.env);
    if (!cfg.url || !cfg.secretKey) {
      const hasUrl = Boolean(cfg.url);
      const hasSecretKey = Boolean(cfg.secretKey);
      const sig = `${hasUrl}:${hasSecretKey}`;
      if (sig !== lastMissingConfigSignature) {
        lastMissingConfigSignature = sig;
        logger.warn("[OpenFoodFacts L2 Cache] Disabled \u2014 missing server Supabase credentials.", {
          hasUrl,
          hasSecretKey,
          required: ["SUPABASE_URL", "SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)"]
        });
      }
      return null;
    }
    lastMissingConfigSignature = "";
    client = getOrCreateCacheSupabaseClient(cfg.url, cfg.secretKey);
  }
  return {
    async getFresh(barcode) {
      try {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const { data, error } = await client.from("external_food_products").select("payload, expires_at, fetched_at").eq("source", "openfoodfacts").eq("external_id", barcode).gt("expires_at", nowIso).maybeSingle();
        if (error) {
          logger.warn("[OpenFoodFacts L2 Cache] Read error (falling back to live API).", {
            barcode,
            ...sanitizeDbError(error)
          });
          return null;
        }
        if (!data) {
          return null;
        }
        if (typeof data.expires_at === "string") {
          const expiresMs = Date.parse(data.expires_at);
          if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
            return null;
          }
        }
        if (!data.payload || typeof data.payload !== "object") {
          logger.warn("[OpenFoodFacts L2 Cache] Invalid cached payload shape; ignoring row.", {
            barcode
          });
          return null;
        }
        void client.from("external_food_products").update({ last_accessed_at: nowIso }).eq("source", "openfoodfacts").eq("external_id", barcode).then(
          (res) => {
            if (res && typeof res === "object" && "error" in res && res.error) {
              logger.warn("[OpenFoodFacts L2 Cache] Failed to update last_accessed_at.", {
                barcode,
                ...sanitizeDbError(res.error)
              });
            }
          },
          (err) => {
            logger.warn("[OpenFoodFacts L2 Cache] Exception updating last_accessed_at.", {
              barcode,
              ...sanitizeDbError(err)
            });
          }
        );
        const cachedProduct = data.payload;
        logger.info("[OpenFoodFacts L2 Cache] Hit.", {
          barcode,
          expiresAt: typeof data.expires_at === "string" ? data.expires_at : cachedProduct.expiresAt
        });
        return {
          ...cachedProduct,
          cached: true,
          cacheSource: "supabase",
          fetchedAt: typeof data.fetched_at === "string" ? data.fetched_at : cachedProduct.fetchedAt,
          expiresAt: typeof data.expires_at === "string" ? data.expires_at : cachedProduct.expiresAt
        };
      } catch (err) {
        logger.warn("[OpenFoodFacts L2 Cache] Read exception (falling back to live API).", {
          barcode,
          ...sanitizeDbError(err)
        });
        return null;
      }
    },
    async upsert(product) {
      try {
        if (!/^\d{8,14}$/.test(product.barcode)) {
          logger.warn("[OpenFoodFacts L2 Cache] Skipped write \u2014 invalid barcode format.", {
            barcode: product.barcode
          });
          return false;
        }
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const fetchedAtIso = product.fetchedAt && Number.isFinite(Date.parse(product.fetchedAt)) ? product.fetchedAt : nowIso;
        const expiresAtIso = product.expiresAt && Number.isFinite(Date.parse(product.expiresAt)) ? product.expiresAt : new Date(Date.now() + OFF_SUPABASE_CACHE_TTL_MS).toISOString();
        const { error } = await client.from("external_food_products").upsert(
          {
            source: "openfoodfacts",
            external_id: product.barcode,
            api_version: product.apiVersion || "v3",
            product_name: product.productName,
            brands: product.brands,
            categories: product.categories ?? [],
            serving_size: product.nutriments.servingSizeText ?? null,
            payload: product,
            license: product.attribution.license,
            attribution_url: product.attribution.url,
            fetched_at: fetchedAtIso,
            expires_at: expiresAtIso,
            last_accessed_at: nowIso
          },
          { onConflict: "source,external_id" }
        );
        if (error) {
          logger.warn("[OpenFoodFacts L2 Cache] Write error (live response still returned).", {
            barcode: product.barcode,
            ...sanitizeDbError(error)
          });
          return false;
        }
        logger.info("[OpenFoodFacts L2 Cache] Write OK.", {
          barcode: product.barcode,
          expiresAt: expiresAtIso
        });
        return true;
      } catch (err) {
        logger.warn("[OpenFoodFacts L2 Cache] Write exception (live response still returned).", {
          barcode: product.barcode,
          ...sanitizeDbError(err)
        });
        return false;
      }
    }
  };
}
var memoryCache = /* @__PURE__ */ new Map();
var negativeMemoryCache = /* @__PURE__ */ new Map();
var requestTimestamps = [];
function checkRateLimit(now = Date.now()) {
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= OFF_WINDOW_MS) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= OFF_MAX_REQUESTS_PER_MIN) {
    return false;
  }
  requestTimestamps.push(now);
  return true;
}
function isV3NotFoundResponse(data) {
  if (!data || typeof data !== "object") return true;
  if (data.status === 0 || data.status === "failure" || data.status_id === "failure") return true;
  if (!data.product || typeof data.product !== "object") return true;
  return false;
}
async function lookupOpenFoodFactsProduct(rawBarcode, fetchImpl = fetch, signal, cacheAdapter = createSupabaseProductCacheAdapter()) {
  const barcode = validateBarcode(rawBarcode);
  const now = Date.now();
  const hit = memoryCache.get(barcode);
  if (hit && hit.expiresAt > now) {
    return { ...hit.product, cached: true, cacheSource: "memory" };
  }
  const negExp = negativeMemoryCache.get(barcode);
  if (negExp && negExp > now) {
    throw new OpenFoodFactsError(
      404,
      "PRODUCT_NOT_FOUND",
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }
  if (cacheAdapter) {
    try {
      const dbHit = await cacheAdapter.getFresh(barcode);
      if (dbHit) {
        memoryCache.set(barcode, {
          expiresAt: now + OFF_MEMORY_CACHE_TTL_MS,
          product: dbHit
        });
        return dbHit;
      }
    } catch {
    }
  }
  if (!checkRateLimit(now)) {
    throw new OpenFoodFactsError(
      429,
      "OFF_RATE_LIMITED",
      "Too many barcode lookups in one minute. Please wait a moment and try again."
    );
  }
  const url = `${OFF_API_BASE}/${encodeURIComponent(barcode)}.json?fields=${encodeURIComponent(OFF_FIELDS)}`;
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), OFF_TIMEOUT_MS);
  const onCallerAbort = () => timeoutController.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": OFF_USER_AGENT
      },
      signal: timeoutController.signal
    });
  } catch (err) {
    if (signal?.aborted) {
      throw new OpenFoodFactsError(499, "CANCELLED", "Barcode lookup was cancelled.");
    }
    const isTimeout = err instanceof Error && err.name === "AbortError";
    throw new OpenFoodFactsError(
      isTimeout ? 504 : 502,
      isTimeout ? "OFF_TIMEOUT" : "OFF_NETWORK_ERROR",
      isTimeout ? "Open Food Facts took too long to respond." : "Could not reach Open Food Facts right now."
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
  if (response.status === 404) {
    negativeMemoryCache.set(barcode, Date.now() + OFF_NEGATIVE_CACHE_TTL_MS);
    throw new OpenFoodFactsError(
      404,
      "PRODUCT_NOT_FOUND",
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }
  if (response.status === 429) {
    throw new OpenFoodFactsError(
      429,
      "OFF_UPSTREAM_RATE_LIMIT",
      "Open Food Facts rate limit reached. Please retry shortly."
    );
  }
  if (!response.ok) {
    throw new OpenFoodFactsError(
      502,
      "OFF_UPSTREAM_ERROR",
      `Open Food Facts returned HTTP ${response.status}.`
    );
  }
  const data = await response.json();
  if (isV3NotFoundResponse(data)) {
    negativeMemoryCache.set(barcode, Date.now() + OFF_NEGATIVE_CACHE_TTL_MS);
    throw new OpenFoodFactsError(
      404,
      "PRODUCT_NOT_FOUND",
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }
  const mapped = mapOffApiResponse(barcode, data, false, "live");
  memoryCache.set(barcode, {
    expiresAt: Date.now() + OFF_MEMORY_CACHE_TTL_MS,
    product: mapped
  });
  if (cacheAdapter) {
    try {
      await cacheAdapter.upsert(mapped);
    } catch {
    }
  }
  return mapped;
}

// src/lib/profileBuilder.ts
var EXTENDED_ALLERGY_IDS = [
  "peanuts",
  "tree_nuts",
  "milk",
  "lactose",
  "soy",
  "eggs",
  "gluten",
  "wheat",
  "shellfish",
  "sesame"
];
var EXTENDED_DIET_IDS = [
  "vegetarian",
  "vegan",
  "eggetarian",
  "jain",
  "gluten-free",
  "lactose-free",
  "low-carb",
  "no-added-sugar"
];
var EXTENDED_HEALTH_IDS = [
  "diabetes",
  "hypertension",
  "heart_disease",
  "high_cholesterol"
];
var NUTRITION_GOAL_IDS = [
  "sugar",
  "sodium",
  "saturated_fat",
  "cholesterol",
  "calories",
  "protein",
  "fibre"
];
var MAX_CUSTOM_PROFILE_ENTRIES = 50;
var PROFILE_CATEGORIES = [
  "allergy",
  "diet",
  "health_condition",
  "food_avoid",
  "nutrition_goal"
];
var NUTRIENT_META = {
  sugar: { unit: "g", defaultOperator: "max", defaultThreshold: 10 },
  sodium: { unit: "mg", defaultOperator: "max", defaultThreshold: 400 },
  saturated_fat: { unit: "g", defaultOperator: "max", defaultThreshold: 5 },
  cholesterol: { unit: "mg", defaultOperator: "max", defaultThreshold: 20 },
  calories: { unit: "kcal", defaultOperator: "max", defaultThreshold: 400 },
  protein: { unit: "g", defaultOperator: "min", defaultThreshold: 5 },
  fibre: { unit: "g", defaultOperator: "min", defaultThreshold: 3 }
};
var EXTENDED_ALLERGY_SYNONYMS = {
  peanuts: [
    "peanut",
    "peanuts",
    "peanut butter",
    "peanut flour",
    "peanut oil",
    "groundnut",
    "groundnut oil",
    "arachis",
    "arachis oil",
    "monkey nut"
  ],
  tree_nuts: [
    "tree nut",
    "tree nuts",
    "almond",
    "almonds",
    "almond flour",
    "cashew",
    "cashews",
    "cashew nut",
    "kaju",
    "walnut",
    "walnuts",
    "pistachio",
    "pistachios",
    "hazelnut",
    "hazelnuts",
    "pecan",
    "pecans",
    "macadamia",
    "brazil nut",
    "pine nut",
    "pine nuts",
    "marzipan",
    "praline",
    "gianduja",
    "nuts"
  ],
  milk: [
    "milk",
    "milk solids",
    "milk powder",
    "skimmed milk powder",
    "skim milk",
    "whole milk powder",
    "milk protein",
    "milk fat",
    "anhydrous milk fat",
    "casein",
    "caseinate",
    "sodium caseinate",
    "calcium caseinate",
    "whey",
    "whey powder",
    "whey protein",
    "lactose",
    "butter",
    "butterfat",
    "butter oil",
    "buttermilk",
    "cream",
    "cream powder",
    "cheese",
    "yogurt",
    "yoghurt",
    "ghee",
    "custard",
    "curd",
    "paneer",
    "khoya",
    "mawa",
    "malai"
  ],
  lactose: [
    "lactose",
    "milk",
    "milk solids",
    "milk powder",
    "skimmed milk powder",
    "whole milk powder",
    "whey",
    "whey powder",
    "buttermilk",
    "cream",
    "cream powder",
    "butter",
    "ghee",
    "cheese",
    "yogurt",
    "yoghurt",
    "curd",
    "paneer",
    "khoya",
    "mawa",
    "malai",
    "milk fat"
  ],
  soy: [
    "soy",
    "soya",
    "soybean",
    "soyabean",
    "soya bean",
    "soybeans",
    "soy flour",
    "soya flour",
    "soy protein",
    "soya protein",
    "soybean oil",
    "soya oil",
    "soy lecithin",
    "soya lecithin",
    "tofu",
    "edamame",
    "miso",
    "tempeh",
    "tamari",
    "hydrolysed soy protein",
    "hydrolyzed soy protein"
  ],
  eggs: [
    "egg",
    "eggs",
    "egg white",
    "egg whites",
    "egg yolk",
    "egg yolks",
    "egg powder",
    "whole egg",
    "dried egg",
    "albumin",
    "albumen",
    "ovalbumin",
    "ovomucoid",
    "lysozyme",
    "meringue",
    "mayonnaise"
  ],
  gluten: [
    "wheat",
    "wheat flour",
    "refined wheat flour",
    "whole wheat",
    "maida",
    "atta",
    "suji",
    "sooji",
    "rava",
    "dalia",
    "barley",
    "barley malt",
    "malt",
    "malt extract",
    "rye",
    "spelt",
    "durum",
    "semolina",
    "couscous",
    "graham",
    "oat",
    "oats",
    "oat flour",
    "rolled oats",
    "bulgur",
    "triticale",
    "kamut",
    "farro",
    "gluten",
    "vital wheat gluten"
  ],
  wheat: [
    "wheat",
    "wheat flour",
    "refined wheat flour",
    "whole wheat",
    "whole wheat flour",
    "wheat starch",
    "vital wheat gluten",
    "maida",
    "atta",
    "suji",
    "sooji",
    "rava",
    "dalia",
    "durum",
    "semolina",
    "couscous",
    "bulgur",
    "spelt",
    "kamut",
    "farro"
  ],
  shellfish: [
    "shellfish",
    "crustacean",
    "crustaceans",
    "shrimp",
    "shrimps",
    "prawn",
    "prawns",
    "crab",
    "lobster",
    "crayfish",
    "crawfish",
    "clam",
    "clams",
    "mussel",
    "mussels",
    "oyster",
    "oysters",
    "scallop",
    "scallops",
    "squid",
    "calamari",
    "octopus",
    "krill",
    "mollusc",
    "molluscs",
    "mollusk",
    "mollusks"
  ],
  sesame: [
    "sesame",
    "sesame seed",
    "sesame seeds",
    "sesame oil",
    "sesame paste",
    "tahini",
    "til",
    "gingelly",
    "gingelly oil",
    "benne",
    "beniseed"
  ]
};
var NON_VEGETARIAN_TERMS = [
  "meat",
  "chicken",
  "beef",
  "pork",
  "mutton",
  "lamb",
  "bacon",
  "ham",
  "sausage",
  "fish",
  "anchovy",
  "salmon",
  "tuna",
  "shrimp",
  "prawn",
  "crab",
  "lobster",
  "oyster",
  "gelatin",
  "gelatine",
  "lard",
  "tallow",
  "carmine",
  "cochineal",
  "shellac",
  "isinglass",
  "collagen",
  "rennet",
  "egg",
  "eggs",
  "egg white",
  "egg yolk",
  "egg powder",
  "albumin",
  "albumen"
];
var NON_EGGETARIAN_TERMS = NON_VEGETARIAN_TERMS.filter(
  (t) => !["egg", "eggs", "egg white", "egg yolk", "egg powder", "albumin", "albumen"].includes(t)
);
var JAIN_RESTRICTED_TERMS = [
  ...NON_VEGETARIAN_TERMS,
  "honey",
  "onion",
  "onions",
  "onion powder",
  "dehydrated onion",
  "garlic",
  "garlic powder",
  "dehydrated garlic",
  "shallot",
  "shallots",
  "leek",
  "chive",
  "chives",
  "potato",
  "potatoes",
  "potato starch",
  "potato flakes",
  "sweet potato",
  "carrot",
  "carrots",
  "beet",
  "beetroot",
  "radish",
  "turnip",
  "yam",
  "ginger",
  "alcohol",
  "wine",
  "beer"
];
var ADDED_SUGAR_TERMS = [
  "sugar",
  "cane sugar",
  "brown sugar",
  "invert sugar",
  "invert sugar syrup",
  "sucrose",
  "glucose",
  "glucose syrup",
  "fructose",
  "high fructose corn syrup",
  "corn syrup",
  "dextrose",
  "maltose",
  "malt syrup",
  "liquid glucose",
  "honey",
  "jaggery",
  "molasses",
  "caramel",
  "agave",
  "maple syrup",
  "date syrup",
  "fruit juice concentrate"
];
var LOW_CARB_RESTRICTED_TERMS = [
  ...ADDED_SUGAR_TERMS,
  "refined wheat flour",
  "maida",
  "wheat flour",
  "rice flour",
  "corn flour",
  "cornflour",
  "cornstarch",
  "potato starch",
  "tapioca starch",
  "maltodextrin",
  "semolina",
  "suji",
  "rava"
];
var TRANS_HYDROGENATED_FAT_TERMS = [
  "partially hydrogenated",
  "hydrogenated vegetable oil",
  "hydrogenated fat",
  "hydrogenated oil",
  "vanaspati",
  "margarine",
  "trans fat"
];
var CORE_ALLERGEN_SET = /* @__PURE__ */ new Set(["milk", "soy", "peanuts", "gluten"]);
var CORE_DIET_SET = /* @__PURE__ */ new Set(["vegan", "lactose-free", "gluten-free"]);
var CORE_HEALTH_SET = /* @__PURE__ */ new Set(["diabetes", "hypertension", "heart_disease"]);
var VALID_EXTENDED_ALLERGIES = new Set(EXTENDED_ALLERGY_IDS);
var VALID_EXTENDED_DIETS = new Set(EXTENDED_DIET_IDS);
var VALID_EXTENDED_HEALTH = new Set(EXTENDED_HEALTH_IDS);
var VALID_NUTRITION_GOALS = new Set(NUTRITION_GOAL_IDS);
var VALID_CATEGORIES = new Set(PROFILE_CATEGORIES);
var SAFE_ENTRY_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
function sanitizeText(value, maxLen) {
  if (typeof value !== "string") return "";
  const stripped = Array.from(value).map((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  }).join("");
  return stripped.replace(/\s+/g, " ").trim().slice(0, maxLen);
}
function normalizeStringList(items, maxLen = 80, maxItems = 100) {
  if (!Array.isArray(items)) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const raw of items) {
    const cleaned = sanitizeText(raw, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}
function sanitizeNutrientRules(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenKeys = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const nutrient = typeof obj.nutrient === "string" && VALID_NUTRITION_GOALS.has(obj.nutrient) ? obj.nutrient : null;
    if (!nutrient) continue;
    const operator = obj.operator === "min" ? "min" : "max";
    const rawThreshold = typeof obj.threshold === "number" ? obj.threshold : typeof obj.threshold === "string" && obj.threshold.trim() !== "" ? Number(obj.threshold) : NUTRIENT_META[nutrient].defaultThreshold;
    if (!Number.isFinite(rawThreshold) || rawThreshold < 0 || rawThreshold > 1e5) continue;
    const dedupeKey = `${nutrient}:${operator}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    const id = typeof obj.id === "string" && SAFE_ENTRY_ID_RE.test(obj.id.trim()) ? obj.id.trim() : `nr_${nutrient}_${operator}`;
    out.push({
      id,
      nutrient,
      operator,
      threshold: Math.round(rawThreshold * 100) / 100,
      unit: NUTRIENT_META[nutrient].unit
    });
  }
  return out;
}
function sanitizeCustomEntries(raw) {
  if (!Array.isArray(raw)) return [];
  const byId = /* @__PURE__ */ new Map();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const name = sanitizeText(obj.name, 100);
    if (!name) continue;
    const category = typeof obj.category === "string" && VALID_CATEGORIES.has(obj.category) ? obj.category : null;
    if (!category) continue;
    const id = typeof obj.id === "string" && SAFE_ENTRY_ID_RE.test(obj.id.trim()) ? obj.id.trim() : `cp_${Date.now().toString(36)}_${byId.size}`;
    const createdAt = typeof obj.createdAt === "string" && !Number.isNaN(Date.parse(obj.createdAt)) ? obj.createdAt : now;
    const updatedAt = typeof obj.updatedAt === "string" && !Number.isNaN(Date.parse(obj.updatedAt)) ? obj.updatedAt : createdAt;
    const notes = sanitizeText(obj.notes, 500);
    const entry = {
      id,
      name,
      category,
      ingredientsToAvoid: normalizeStringList(obj.ingredientsToAvoid, 80, 120),
      ingredientsPreferred: normalizeStringList(obj.ingredientsPreferred, 80, 120),
      nutrientsToMonitor: sanitizeNutrientRules(obj.nutrientsToMonitor),
      ...notes ? { notes } : {},
      createdAt,
      updatedAt
    };
    const existing = byId.get(id);
    if (!existing || Date.parse(entry.updatedAt) >= Date.parse(existing.updatedAt)) {
      byId.set(id, entry);
    }
  }
  return Array.from(byId.values());
}
function sanitizeTombstones(raw) {
  if (!Array.isArray(raw)) return [];
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1e3;
  const byId = /* @__PURE__ */ new Map();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const id = typeof obj.id === "string" && SAFE_ENTRY_ID_RE.test(obj.id.trim()) ? obj.id.trim() : "";
    const deletedAt = typeof obj.deletedAt === "string" && !Number.isNaN(Date.parse(obj.deletedAt)) ? obj.deletedAt : "";
    if (!id || !deletedAt) continue;
    if (Date.parse(deletedAt) < cutoff) continue;
    const prev = byId.get(id);
    if (!prev || Date.parse(deletedAt) > Date.parse(prev.deletedAt)) {
      byId.set(id, { id, deletedAt });
    }
  }
  return Array.from(byId.values());
}
function sanitizeNutritionTargets(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!VALID_NUTRITION_GOALS.has(k)) continue;
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const obj = v;
    const nutrient = k;
    const operator = obj.operator === "min" ? "min" : obj.operator === "max" ? "max" : NUTRIENT_META[nutrient].defaultOperator;
    const threshold = typeof obj.threshold === "number" && Number.isFinite(obj.threshold) && obj.threshold >= 0 && obj.threshold <= 1e5 ? Math.round(obj.threshold * 100) / 100 : NUTRIENT_META[nutrient].defaultThreshold;
    out[nutrient] = {
      operator,
      threshold,
      unit: NUTRIENT_META[nutrient].unit
    };
  }
  return out;
}
function sanitizeCustomPreferences(raw) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const extendedAllergies = Array.isArray(obj.extendedAllergies) ? Array.from(
    new Set(
      obj.extendedAllergies.filter(
        (v) => typeof v === "string" && VALID_EXTENDED_ALLERGIES.has(v)
      )
    )
  ) : [];
  const extendedDiets = Array.isArray(obj.extendedDiets) ? Array.from(
    new Set(
      obj.extendedDiets.filter(
        (v) => typeof v === "string" && VALID_EXTENDED_DIETS.has(v)
      )
    )
  ) : [];
  const extendedHealthConditions = Array.isArray(obj.extendedHealthConditions) ? Array.from(
    new Set(
      obj.extendedHealthConditions.filter(
        (v) => typeof v === "string" && VALID_EXTENDED_HEALTH.has(v)
      )
    )
  ) : [];
  const nutritionGoals = Array.isArray(obj.nutritionGoals) ? Array.from(
    new Set(
      obj.nutritionGoals.filter(
        (v) => typeof v === "string" && VALID_NUTRITION_GOALS.has(v)
      )
    )
  ) : [];
  const nutritionTargets = sanitizeNutritionTargets(obj.nutritionTargets);
  const customEntries = sanitizeCustomEntries(obj.customEntries);
  const deletedCustomEntryIds = sanitizeTombstones(obj.deletedCustomEntryIds);
  const updatedAt = typeof obj.updatedAt === "string" && !Number.isNaN(Date.parse(obj.updatedAt)) ? obj.updatedAt : void 0;
  return {
    version: 2,
    extendedAllergies,
    extendedDiets,
    extendedHealthConditions,
    nutritionGoals,
    nutritionTargets,
    customEntries,
    ...deletedCustomEntryIds.length > 0 ? { deletedCustomEntryIds } : {},
    ...updatedAt ? { updatedAt } : {}
  };
}
var LEGACY_ALLERGY_NAMES = {
  tree_nuts: "Tree nuts allergy",
  lactose: "Lactose intolerance",
  eggs: "Egg allergy",
  wheat: "Wheat allergy",
  shellfish: "Shellfish allergy",
  sesame: "Sesame allergy"
};
var LEGACY_DIET_NAMES = {
  vegetarian: "Vegetarian",
  eggetarian: "Eggetarian",
  jain: "Jain diet",
  "low-carb": "Low-carb diet",
  "no-added-sugar": "No added sugar"
};
var LEGACY_HEALTH_NAMES = {
  high_cholesterol: "High cholesterol"
};
function migrateLegacyExtendedSelections(params) {
  const tombstoneIds = new Set(params.tombstones.map((t) => t.id));
  const nextEntries = [...params.customEntries];
  const hasEntryNamed = (cat, name, legacyId) => nextEntries.some(
    (e) => e.id === legacyId || e.category === cat && e.name.trim().toLowerCase() === name.trim().toLowerCase()
  );
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const id of params.extAllergies) {
    if (CORE_ALLERGEN_SET.has(id)) continue;
    const legacyId = `legacy_allergy_${id}`;
    const name = LEGACY_ALLERGY_NAMES[id] ?? id.replace(/_/g, " ");
    if (tombstoneIds.has(legacyId) || hasEntryNamed("allergy", name, legacyId)) continue;
    nextEntries.push({
      id: legacyId,
      name,
      category: "allergy",
      ingredientsToAvoid: [...EXTENDED_ALLERGY_SYNONYMS[id] ?? [id.replace(/_/g, " ")]],
      ingredientsPreferred: [],
      nutrientsToMonitor: [],
      createdAt: now,
      updatedAt: now
    });
  }
  for (const id of params.extDiets) {
    if (CORE_DIET_SET.has(id)) continue;
    const legacyId = `legacy_diet_${id}`;
    const name = LEGACY_DIET_NAMES[id] ?? id.replace(/-/g, " ");
    if (tombstoneIds.has(legacyId) || hasEntryNamed("diet", name, legacyId)) continue;
    const avoidTerms = id === "vegetarian" ? NON_VEGETARIAN_TERMS : id === "eggetarian" ? NON_EGGETARIAN_TERMS : id === "jain" ? JAIN_RESTRICTED_TERMS : id === "low-carb" ? LOW_CARB_RESTRICTED_TERMS : id === "no-added-sugar" ? ADDED_SUGAR_TERMS : [];
    nextEntries.push({
      id: legacyId,
      name,
      category: "diet",
      ingredientsToAvoid: [...avoidTerms],
      ingredientsPreferred: [],
      nutrientsToMonitor: id === "no-added-sugar" ? [{ id: "nr_sugar_max", nutrient: "sugar", operator: "max", threshold: 5, unit: "g" }] : [],
      createdAt: now,
      updatedAt: now
    });
  }
  for (const id of params.extHealth) {
    if (CORE_HEALTH_SET.has(id)) continue;
    const legacyId = `legacy_health_${id}`;
    const name = LEGACY_HEALTH_NAMES[id] ?? id.replace(/_/g, " ");
    if (tombstoneIds.has(legacyId) || hasEntryNamed("health_condition", name, legacyId)) continue;
    nextEntries.push({
      id: legacyId,
      name,
      category: "health_condition",
      ingredientsToAvoid: id === "high_cholesterol" ? [...TRANS_HYDROGENATED_FAT_TERMS] : [],
      ingredientsPreferred: [],
      nutrientsToMonitor: id === "high_cholesterol" ? [
        { id: "nr_cholesterol_max", nutrient: "cholesterol", operator: "max", threshold: 20, unit: "mg" },
        { id: "nr_saturated_fat_max", nutrient: "saturated_fat", operator: "max", threshold: 5, unit: "g" }
      ] : [],
      createdAt: now,
      updatedAt: now
    });
  }
  return {
    customEntries: nextEntries,
    predefinedAllergies: Array.from(
      new Set(
        params.extAllergies.filter((id) => CORE_ALLERGEN_SET.has(id))
      )
    ),
    predefinedDiets: Array.from(
      new Set(
        params.extDiets.filter((id) => CORE_DIET_SET.has(id))
      )
    ),
    predefinedHealth: Array.from(
      new Set(
        params.extHealth.filter((id) => CORE_HEALTH_SET.has(id))
      )
    )
  };
}
function normalizeProfile(raw) {
  const input = raw ?? {};
  const coreAllergies = Array.isArray(input.allergies) ? Array.from(new Set(input.allergies.filter((v) => CORE_ALLERGEN_SET.has(v)))) : [];
  const coreDiets = Array.isArray(input.diets) ? Array.from(new Set(input.diets.filter((v) => CORE_DIET_SET.has(v)))) : [];
  const coreHealth = Array.isArray(input.health) ? Array.from(new Set(input.health.filter((v) => CORE_HEALTH_SET.has(v)))) : [];
  const cp = sanitizeCustomPreferences(input.customPreferences);
  const mergedExtAllergies = Array.from(
    /* @__PURE__ */ new Set([...coreAllergies, ...cp.extendedAllergies ?? []])
  );
  const mergedExtDiets = Array.from(
    /* @__PURE__ */ new Set([...coreDiets, ...cp.extendedDiets ?? []])
  );
  const mergedExtHealth = Array.from(
    /* @__PURE__ */ new Set([...coreHealth, ...cp.extendedHealthConditions ?? []])
  );
  const migrated = migrateLegacyExtendedSelections({
    extAllergies: mergedExtAllergies,
    extDiets: mergedExtDiets,
    extHealth: mergedExtHealth,
    customEntries: cp.customEntries ?? [],
    tombstones: cp.deletedCustomEntryIds ?? []
  });
  if (input.customPreferences === void 0) {
    return {
      name: sanitizeText(input.name, 80),
      allergies: migrated.predefinedAllergies,
      diets: migrated.predefinedDiets,
      health: migrated.predefinedHealth,
      ...input.language ? { language: input.language } : {},
      ...typeof input.syncConsent === "boolean" ? { syncConsent: input.syncConsent } : {}
    };
  }
  return {
    name: sanitizeText(input.name, 80),
    allergies: migrated.predefinedAllergies,
    diets: migrated.predefinedDiets,
    health: migrated.predefinedHealth,
    customPreferences: {
      ...cp,
      extendedAllergies: migrated.predefinedAllergies,
      extendedDiets: migrated.predefinedDiets,
      extendedHealthConditions: migrated.predefinedHealth,
      customEntries: migrated.customEntries
    },
    ...input.language ? { language: input.language } : {},
    ...typeof input.syncConsent === "boolean" ? { syncConsent: input.syncConsent } : {}
  };
}

// server/profile.ts
var ProfileServiceError = class extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var VALID_CATEGORIES2 = new Set(PROFILE_CATEGORIES);
var VALID_NUTRIENTS = new Set(NUTRITION_GOAL_IDS);
var VALID_LANGUAGES = /* @__PURE__ */ new Set(["en", "kn", "hi", "ta"]);
function validateCustomEntryShape(entry, idx) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new ProfileServiceError(400, "INVALID_CUSTOM_ENTRY", `Custom entry at index ${idx} must be an object.`);
  }
  const obj = entry;
  if (typeof obj.name !== "string" || !obj.name.trim()) {
    throw new ProfileServiceError(400, "INVALID_ENTRY_NAME", `Custom entry at index ${idx} requires a name.`);
  }
  if (obj.name.trim().length > 100) {
    throw new ProfileServiceError(400, "ENTRY_NAME_TOO_LONG", "Custom entry name must be 100 characters or fewer.");
  }
  if (typeof obj.category !== "string" || !VALID_CATEGORIES2.has(obj.category)) {
    throw new ProfileServiceError(
      400,
      "INVALID_ENTRY_CATEGORY",
      `Custom entry "${obj.name.trim()}" has an invalid category.`
    );
  }
  if (obj.ingredientsToAvoid !== void 0 && !Array.isArray(obj.ingredientsToAvoid)) {
    throw new ProfileServiceError(400, "INVALID_ENTRY_INGREDIENTS", "ingredientsToAvoid must be an array.");
  }
  if (obj.ingredientsPreferred !== void 0 && !Array.isArray(obj.ingredientsPreferred)) {
    throw new ProfileServiceError(400, "INVALID_ENTRY_INGREDIENTS", "ingredientsPreferred must be an array.");
  }
  if (obj.nutrientsToMonitor !== void 0) {
    if (!Array.isArray(obj.nutrientsToMonitor)) {
      throw new ProfileServiceError(400, "INVALID_NUTRIENT_RULES", "nutrientsToMonitor must be an array.");
    }
    for (const rule of obj.nutrientsToMonitor) {
      if (!rule || typeof rule !== "object") {
        throw new ProfileServiceError(400, "INVALID_NUTRIENT_RULE", "Each nutrient monitoring rule must be an object.");
      }
      const r = rule;
      if (typeof r.nutrient !== "string" || !VALID_NUTRIENTS.has(r.nutrient)) {
        throw new ProfileServiceError(400, "INVALID_NUTRIENT_KEY", "Invalid nutrient key in monitoring rule.");
      }
      if (r.operator !== void 0 && r.operator !== "max" && r.operator !== "min") {
        throw new ProfileServiceError(400, "INVALID_NUTRIENT_OPERATOR", "Nutrient rule operator must be max or min.");
      }
      const val = Number(r.threshold);
      if (!Number.isFinite(val) || val < 0 || val > 1e5) {
        throw new ProfileServiceError(400, "INVALID_NUTRIENT_THRESHOLD", "Nutrient threshold must be between 0 and 100000.");
      }
    }
  }
}
function validateProfilePayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ProfileServiceError(400, "INVALID_PROFILE_BODY", "Profile payload must be a JSON object.");
  }
  const obj = body;
  if (obj.name !== void 0 && typeof obj.name !== "string") {
    throw new ProfileServiceError(400, "INVALID_NAME", "Display name must be a string.");
  }
  if (obj.language !== void 0 && !VALID_LANGUAGES.has(obj.language)) {
    throw new ProfileServiceError(400, "INVALID_LANGUAGE", "Unsupported preferred language code.");
  }
  if (obj.syncConsent !== void 0 && typeof obj.syncConsent !== "boolean") {
    throw new ProfileServiceError(400, "INVALID_SYNC_CONSENT", "syncConsent must be a boolean.");
  }
  if (obj.customPreferences !== void 0) {
    if (!obj.customPreferences || typeof obj.customPreferences !== "object" || Array.isArray(obj.customPreferences)) {
      throw new ProfileServiceError(400, "INVALID_CUSTOM_PREFS", "customPreferences must be a JSON object.");
    }
    const cp = obj.customPreferences;
    if (cp.customEntries !== void 0) {
      if (!Array.isArray(cp.customEntries)) {
        throw new ProfileServiceError(400, "INVALID_CUSTOM_ENTRIES", "customEntries must be an array.");
      }
      if (cp.customEntries.length > MAX_CUSTOM_PROFILE_ENTRIES) {
        throw new ProfileServiceError(
          400,
          "TOO_MANY_CUSTOM_ENTRIES",
          `You can save up to ${MAX_CUSTOM_PROFILE_ENTRIES} custom dietary entries. Remove an older entry before adding a new one.`
        );
      }
      for (let i = 0; i < cp.customEntries.length; i++) {
        validateCustomEntryShape(cp.customEntries[i], i);
      }
    }
  }
  return normalizeProfile(obj);
}
async function fetchProfileFromSupabase(client, userId) {
  const { data, error } = await client.from("user_profiles").select(
    "id, display_name, allergies, diets, health_conditions, custom_preferences, preferred_language, sync_consent"
  ).eq("id", userId).maybeSingle();
  if (error) {
    throw new ProfileServiceError(502, "SUPABASE_PROFILE_READ_FAILED", "Could not load user profile from cloud database.");
  }
  if (!data) return null;
  const row = data;
  return normalizeProfile({
    name: row.display_name ?? "",
    allergies: row.allergies ?? [],
    diets: row.diets ?? [],
    health: row.health_conditions ?? [],
    customPreferences: row.custom_preferences ?? {},
    language: VALID_LANGUAGES.has(row.preferred_language) ? row.preferred_language : "en",
    syncConsent: Boolean(row.sync_consent)
  });
}
async function upsertProfileToSupabase(client, userId, profile) {
  const normalized = normalizeProfile(profile);
  const payload = {
    id: userId,
    display_name: normalized.name ?? "",
    allergies: normalized.allergies ?? [],
    diets: normalized.diets ?? [],
    health_conditions: normalized.health ?? [],
    custom_preferences: normalized.customPreferences ?? {},
    preferred_language: normalized.language ?? "en",
    sync_consent: Boolean(normalized.syncConsent)
  };
  const { error } = await client.from("user_profiles").upsert(payload, { onConflict: "id" });
  if (error) {
    throw new ProfileServiceError(502, "SUPABASE_PROFILE_WRITE_FAILED", "Could not save user profile to cloud database.");
  }
  return normalized;
}

// server/rateLimit.ts
var DEFAULT_MAX_TRACKED_IPS = 1e4;
function parseRateLimitEnv(raw, fallback, bounds = {}) {
  const min = bounds.min ?? 1;
  const max = bounds.max ?? 1e3;
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}
function createSlidingWindowRateLimiter(opts) {
  const maxRequests = Math.max(1, Math.floor(opts.maxRequests));
  const windowMs = Math.max(1e3, Math.floor(opts.windowMs));
  const maxTrackedIps = Math.max(1, Math.floor(opts.maxTrackedIps ?? DEFAULT_MAX_TRACKED_IPS));
  const nowFn = opts.now ?? (() => Date.now());
  const hitsByKey = /* @__PURE__ */ new Map();
  let opsSinceSweep = 0;
  function pruneExpired(now) {
    for (const [key, timestamps] of hitsByKey.entries()) {
      while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
        timestamps.shift();
      }
      if (timestamps.length === 0) {
        hitsByKey.delete(key);
      }
    }
  }
  return {
    check(rawKey) {
      const now = nowFn();
      const key = rawKey && rawKey.trim() ? rawKey.trim() : "unknown";
      opsSinceSweep += 1;
      if (opsSinceSweep >= 256 || hitsByKey.size >= maxTrackedIps) {
        opsSinceSweep = 0;
        pruneExpired(now);
      }
      let timestamps = hitsByKey.get(key);
      if (timestamps) {
        while (timestamps.length > 0 && now - timestamps[0] >= windowMs) {
          timestamps.shift();
        }
        hitsByKey.delete(key);
        hitsByKey.set(key, timestamps);
      } else {
        while (hitsByKey.size >= maxTrackedIps) {
          const oldestKey = hitsByKey.keys().next().value;
          if (oldestKey === void 0) break;
          hitsByKey.delete(oldestKey);
        }
        timestamps = [];
        hitsByKey.set(key, timestamps);
      }
      if (timestamps.length >= maxRequests) {
        const retryAfterMs = Math.max(1, timestamps[0] + windowMs - now);
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1e3)),
          remaining: 0
        };
      }
      timestamps.push(now);
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, maxRequests - timestamps.length)
      };
    },
    size() {
      return hitsByKey.size;
    },
    reset() {
      hitsByKey.clear();
      opsSinceSweep = 0;
    }
  };
}
function getTrustedClientIp(req) {
  const candidate = req.ip || req.socket?.remoteAddress;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : "unknown";
}
function createRateLimitMiddleware(opts) {
  const limiter = createSlidingWindowRateLimiter(opts);
  const handler = (req, res, next) => {
    const key = getTrustedClientIp(req);
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSec));
      res.status(429).json({
        ok: false,
        code: "RATE_LIMITED",
        error: opts.message
      });
      return;
    }
    next();
  };
  return Object.assign(handler, { limiter });
}

// server.ts
var __dirname = path2.dirname(fileURLToPath(import.meta.url));
var HOST = "0.0.0.0";
var DEFAULT_PORT = 3e3;
var SHUTDOWN_TIMEOUT_MS = 1e4;
var DEFAULT_VISION_RATE_LIMIT_PER_MIN = 10;
var DEFAULT_EXPLAIN_RATE_LIMIT_PER_MIN = 20;
var API_RATE_LIMIT_WINDOW_MS = 60 * 1e3;
function resolveServerPort(rawPort, argv = []) {
  const portFlagIdx = argv.indexOf("--port");
  if (portFlagIdx !== -1 && argv[portFlagIdx + 1]) {
    const cliPort = Number(argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort <= 65535) {
      return cliPort;
    }
  }
  const port = Number(rawPort) || DEFAULT_PORT;
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_PORT;
}
function createGracefulShutdown(server, opts) {
  const timeoutMs = opts?.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const exit = opts?.exit ?? ((code) => process.exit(code));
  const log = opts?.log ?? console;
  let shuttingDown = false;
  let shutdownPromise = null;
  return (signal) => {
    if (shuttingDown && shutdownPromise) {
      return shutdownPromise;
    }
    shuttingDown = true;
    log.info(`[FoodSafe AI server] Received ${signal}. Shutting down gracefully...`);
    shutdownPromise = new Promise((resolve) => {
      let finished = false;
      const finish = (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (idleSweep) clearInterval(idleSweep);
        exit(code);
        resolve();
      };
      const timer = setTimeout(() => {
        log.warn(
          `[FoodSafe AI server] Graceful shutdown timed out after ${timeoutMs}ms; closing remaining connections.`
        );
        server.closeAllConnections?.();
        finish(1);
      }, timeoutMs);
      timer.unref?.();
      const idleSweep = server.closeIdleConnections ? setInterval(() => {
        server.closeIdleConnections?.();
      }, 50) : null;
      idleSweep?.unref?.();
      server.close((err) => {
        if (err) {
          log.error("[FoodSafe AI server] Error while closing HTTP server:", err);
          finish(1);
          return;
        }
        log.info("[FoodSafe AI server] HTTP server closed cleanly.");
        finish(0);
      });
      server.closeIdleConnections?.();
    });
    return shutdownPromise;
  };
}
function createApp(opts) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  const windowMs = opts?.rateLimitWindowMs ?? API_RATE_LIMIT_WINDOW_MS;
  const visionLimit = opts?.visionRateLimitPerMin ?? parseRateLimitEnv(process.env.VISION_RATE_LIMIT_PER_MIN, DEFAULT_VISION_RATE_LIMIT_PER_MIN);
  const explainLimit = opts?.explainRateLimitPerMin ?? parseRateLimitEnv(process.env.EXPLAIN_RATE_LIMIT_PER_MIN, DEFAULT_EXPLAIN_RATE_LIMIT_PER_MIN);
  const visionRateLimiter = createRateLimitMiddleware({
    maxRequests: visionLimit,
    windowMs,
    maxTrackedIps: opts?.rateLimitMaxTrackedIps,
    now: opts?.rateLimitNow,
    message: "Too many label scan requests in one minute. Please wait a moment and try again."
  });
  const explainRateLimiter = createRateLimitMiddleware({
    maxRequests: explainLimit,
    windowMs,
    maxTrackedIps: opts?.rateLimitMaxTrackedIps,
    now: opts?.rateLimitNow,
    message: "Too many explanation requests in one minute. Please wait a moment and try again."
  });
  app.use(
    "/api/scan/vision",
    (req, res, next) => req.method === "POST" ? visionRateLimiter(req, res, next) : next(),
    express.json({ limit: "25mb" })
  );
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/health", (_req, res) => {
    const status = getAiProviderStatus();
    res.json({
      ok: true,
      geminiConfigured: status.geminiConfigured,
      aiAvailable: status.aiAvailable,
      provider: status.provider,
      fallbackProvider: status.fallbackProvider,
      supabaseConfigured: isSupabaseServerConfigured(),
      openFoodFactsL2CacheConfigured: isOffL2CacheConfigured()
    });
  });
  app.get("/api/auth/config", (_req, res) => {
    res.json({
      ok: true,
      ...getSupabasePublicConfig()
    });
  });
  app.get("/api/auth/session", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      res.json({
        ok: true,
        user: {
          id: auth.userId,
          email: auth.email
        }
      });
    } catch (err) {
      if (err instanceof SupabaseAuthError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not verify user session." });
    }
  });
  app.get("/api/profile", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const profile = await fetchProfileFromSupabase(supabase, auth.userId);
      res.json({ ok: true, profile });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof ProfileServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not load user profile." });
    }
  });
  app.put("/api/profile", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const validated = validateProfilePayload(req.body);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const saved = await upsertProfileToSupabase(supabase, auth.userId, validated);
      res.json({ ok: true, profile: saved });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof ProfileServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not save user profile." });
    }
  });
  app.post("/api/scan/vision", async (req, res) => {
    const requestAbort = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) {
        requestAbort.abort();
      }
    };
    res.on("close", onResClose);
    try {
      const images = validateVisionImages(req.body);
      const { extraction, model } = await analyzeLabelWithGeminiMeta(
        images,
        process.env.GEMINI_API_KEY,
        requestAbort.signal
      );
      if (res.writableEnded || requestAbort.signal.aborted) return;
      res.json({ ok: true, model, extraction });
    } catch (err) {
      if (res.writableEnded || requestAbort.signal.aborted) return;
      if (err instanceof VisionServiceError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: "INTERNAL_ERROR",
        error: "Unexpected error while analyzing label images."
      });
    } finally {
      res.off("close", onResClose);
    }
  });
  app.post("/api/scan/explain", explainRateLimiter, async (req, res) => {
    try {
      const payload = validateExplainRequest(req.body);
      const result = await generateLanguageAwareExplanation(payload);
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ExplainServiceError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: "INTERNAL_ERROR",
        error: "Unexpected error while generating explanation."
      });
    }
  });
  app.get("/api/sync/scans", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const requestedOwner = typeof req.query.ownerId === "string" ? req.query.ownerId.trim() : "";
      if (requestedOwner && requestedOwner !== auth.userId) {
        res.status(403).json({
          ok: false,
          code: "FORBIDDEN_OWNER",
          error: "You can only read your own synchronized scan history."
        });
        return;
      }
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const records = await listSyncedScansFromSupabase(supabase, auth.userId);
      res.json({ ok: true, records });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not read synced scans." });
    }
  });
  app.post("/api/sync/scans", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const { ownerId, records } = validateSyncPushRequest(req.body);
      if (ownerId !== auth.userId) {
        res.status(403).json({
          ok: false,
          code: "FORBIDDEN_OWNER",
          error: "You can only synchronize scans for your own account."
        });
        return;
      }
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const result = await upsertSyncedScansToSupabase(supabase, auth.userId, records);
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not synchronize scan records." });
    }
  });
  app.delete("/api/sync/scans/:id", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      await deleteSyncedScanFromSupabase(supabase, auth.userId, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not delete cloud scan record." });
    }
  });
  app.delete("/api/sync/scans", async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      await deleteSyncedScanFromSupabase(supabase, auth.userId);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "Could not clear cloud scan records." });
    }
  });
  app.get("/api/openfoodfacts/product/:barcode", async (req, res) => {
    const abort = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on("close", onClose);
    try {
      const product = await lookupOpenFoodFactsProduct(req.params.barcode, fetch, abort.signal);
      if (res.writableEnded || abort.signal.aborted) return;
      res.json({ ok: true, product });
    } catch (err) {
      if (res.writableEnded || abort.signal.aborted) return;
      if (err instanceof OpenFoodFactsError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: "INTERNAL_ERROR",
        error: "Unexpected error while fetching Open Food Facts product data."
      });
    } finally {
      res.off("close", onClose);
    }
  });
  app.use((err, req, res, next) => {
    if (req.path.startsWith("/api/") && err && typeof err === "object") {
      const status = typeof err.status === "number" ? err.status : 400;
      const type = err.type;
      if (type === "entity.too.large" || status === 413) {
        const isVision = req.path === "/api/scan/vision" || req.originalUrl.startsWith("/api/scan/vision");
        res.status(413).json({
          ok: false,
          code: "PAYLOAD_TOO_LARGE",
          error: isVision ? "Uploaded photographs exceed the maximum request size. Try fewer or smaller photos." : "Request payload exceeds the maximum allowed size (1 MB)."
        });
        return;
      }
      if (err instanceof SyntaxError || status === 400) {
        res.status(400).json({
          ok: false,
          code: "INVALID_JSON",
          error: "Request body must be valid JSON."
        });
        return;
      }
    }
    next(err);
  });
  return app;
}
async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("{*splat}", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  const port = resolveServerPort(process.env.PORT, process.argv.slice(2));
  const server = app.listen(port, HOST, () => {
    console.log(`FoodSafe AI server listening on http://${HOST}:${port}`);
  });
  const shutdown = createGracefulShutdown(server);
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}
var isDirectRun = process.argv[1] && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
export {
  createApp,
  createGracefulShutdown,
  resolveServerPort
};
