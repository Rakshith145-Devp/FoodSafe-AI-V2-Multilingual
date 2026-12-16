import {
  ALLERGEN_META,
  AMBIGUOUS,
  NON_VEGAN,
  ADDITIVE_META,
  HIGH_SUGAR_TERMS,
  SODIUM_TERMS,
  lookupAdditiveByCode,
  lookupDetailedIngredient,
  lookupIngredientReference,
} from '@/data/ingredients';
import {
  extractManufacturingDate,
  parseExpiry,
  parseMrp,
  parseShelfLife,
  resolveVisionExpiry,
} from '@/lib/dates';
import type {
  Additive,
  AllergenFlag,
  AllergenId,
  ExtractedLabel,
  Finding,
  IngredientInsight,
  Profile,
  ScanResult,
  Verdict,
  VisionExtraction,
} from '@/types';

export { parseExpiry };

const ALLERGEN_IDS: AllergenId[] = ['milk', 'soy', 'peanuts', 'gluten'];

// Manufacturer, weight, storage and packaging copy — never ingredient content.
const PACKAGING_RE = /\b(ltd|llc|inc\.?|pvt|gmbh|www\.|\.(?:com|in|uk|co)\b|net\s*(?:wt|weight|quantity)|mrp|m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price|pack(?:ed|ag(?:ed)?)\s*by|marketed\s*by|manufactur\w*|customer\s*care|toll\s*free|batch|licence|license|address|store\s*in|storage|shelf\s*life)\b/i;

// "INGREDIENTS" tolerating common OCR slips (l/I for i, 3 for e, transposed endings).
const ING_HEADER_RE = /\b[i1l]\s?ngr[e3][a-z]?d[i1l]?[e3]?n[a-z]{0,6}(?:s\b|\s*:)/i;

// Where the ingredient section ends, even if a stop word was slightly misread.
const SECTION_STOP_RE = /(?:---\s*Photo\s+\d+\s*---|\b(allerg\w*|may\s+(?:also\s+)?contain\w*|contains?|nutrition\w*|storage|store\s+in|best\s+before|expiry|exp(?:iry)?\s*\.?:|use\s+by|m\.?\s*r\.?\s*p\.?|mrp|mfg|pkd|made\s+in|packed|net\s+(?:wt|weight|quantity)|shelf\s*life)\b)/i;

// Repair OCR digit/letter confusions (O→0, l/I/|→1, €→E) only inside tokens
// that already contain a digit, so words like "OATS" are never touched.
function repairDigitTokens(text: string): string {
  return text.replace(/\S+/g, (token) => {
    if (!/\d/.test(token) && !token.includes('€')) return token;
    let t = token.replace(/€/g, 'E');
    for (let i = 0; i < 2; i++) {
      t = t
        .replace(/([0-9])[OoQ]/g, '$1' + '0')
        .replace(/[OoQ]([0-9])/g, '0' + '$1')
        .replace(/([0-9])[lI|]/g, '$1' + '1')
        .replace(/[lI|]([0-9])/g, '1' + '$1');
    }
    return t;
  });
}

const NON_SOY_OIL_RE = /\b(?:palm|palmolein|sunflower|coconut|olive|canola|rapeseed|corn|maize|cottonseed|rice\s*bran|safflower|sesame|mustard|groundnut|peanut|cocoa|shea)\b/i;
const NON_SOY_LECITHIN_RE = /\b(?:sunflower|rapeseed|canola|egg)\b/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeForAllergenMatching(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(?:gluten|dairy|lactose|milk|soy|soya|peanut)[-\s]+free\b/g, ' ')
    .replace(/\b(?:cocoa|shea|peanut|almond|cashew|coconut|mango|kokum|nut|seed)\s+butter\b/g, ' ')
    .replace(/\bbutternut\b/g, ' ')
    .replace(/\bcream\s+of\s+tartar\b/g, ' ')
    .replace(/\b(?:soy|soya)\s+(?:milk|cream|yogurt|yoghurt)\b/g, ' soy ')
    .replace(/\boat\s+(?:milk|cream|yogurt|yoghurt)\b/g, ' oat ')
    .replace(/\b(?:coconut|almond|rice|cashew|hemp|pea|plant[-\s]?based)\s+(?:milk|cream|yogurt|yoghurt)\b/g, ' ')
    .replace(/\bbuckwheat\b/g, ' ')
    .replace(/\bmaltodextrin\b/g, ' ');
}

function hasWordMatch(cleanedText: string, term: string): boolean {
  return new RegExp(`\\b${escapeRegex(term.toLowerCase())}\\b`, 'i').test(cleanedText);
}

function matchAllergen(token: string): AllergenId | null {
  const cleaned = sanitizeForAllergenMatching(token);
  for (const id of ALLERGEN_IDS) {
    if (ALLERGEN_META[id].synonyms.some((s) => hasWordMatch(cleaned, s))) return id;
  }
  return null;
}

function matchAmbiguous(token: string): { token: string; allergen: AllergenId; why: string } | null {
  const cleaned = sanitizeForAllergenMatching(token);
  for (const amb of AMBIGUOUS) {
    if (!hasWordMatch(cleaned, amb.token)) continue;
    if (
      (amb.token === 'vegetable oil' || amb.token === 'vegetable fat' || amb.token === 'shortening') &&
      NON_SOY_OIL_RE.test(cleaned)
    ) {
      continue;
    }
    if (amb.token === 'lecithin' && NON_SOY_LECITHIN_RE.test(cleaned)) {
      continue;
    }
    return amb;
  }
  return null;
}

function mapAllergensIn(text: string): AllergenId[] {
  const cleaned = sanitizeForAllergenMatching(text);
  const found: AllergenId[] = [];
  for (const id of ALLERGEN_IDS) {
    if (ALLERGEN_META[id].synonyms.some((s) => hasWordMatch(cleaned, s))) {
      found.push(id);
      continue;
    }
    if (id === 'gluten' && hasWordMatch(cleaned, 'gluten')) found.push(id);
    if (id === 'milk' && hasWordMatch(cleaned, 'dairy')) found.push(id);
  }
  return found;
}



const NUTRITION_LINE_RE = /\b(?:nutrition(?:al)?\s*(?:facts?|info(?:rmation)?|per)|energy|kcal|carbohydrat\w*|of\s+which\s+sugars?|saturated\s+fat|trans\s+fat|dietary\s+fib(?:er|re))\b/i;
const NUTRIENT_VALUE_TOKEN_RE = /^(?:energy|calories|total\s+fat|saturated\s+fat|trans\s+fat|cholesterol|carbohydrates?|of\s+which\s+sugars?|sugars?|sodium|salt|protein|fib(?:er|re))\s*:?\s*[\d.]+\s*(?:kcal|kj|mg|mcg|g|%)/i;

function extractIngredients(rawText: string): string[] {
  let section = '';
  const header = ING_HEADER_RE.exec(rawText);
  if (header) {
    const rest = rawText.slice(header.index + header[0].length);
    const stop = SECTION_STOP_RE.exec(rest);
    section = stop ? rest.slice(0, stop.index) : rest.slice(0, 900);
  } else {
    // No readable header: only keep comma-separated lines that cannot be
    // manufacturer, weight, nutrition table, or packaging copy.
    section = rawText
      .split(/\n+/)
      .filter((l) => l.split(',').length >= 2 && !PACKAGING_RE.test(l) && !NUTRITION_LINE_RE.test(l))
      .join(', ');
  }
  // Keep specified oil/fat origins attached (e.g. "Edible Vegetable Oil (Palm Oil)")
  // so palm/sunflower oils are not misread as unspecified vegetable oil.
  section = section.replace(
    /\b((?:edible\s+)?vegetable\s+(?:oil|fat)s?|shortening)\s*\(\s*([^)]{2,40})\s*\)/gi,
    (_m, head: string, origin: string) => `${head} - ${origin}`
  );
  return section
    .split(/[,;\n(]/)
    .map((s) => s.replace(/\s+/g, ' ').replace(/[.)]/g, '').trim())
    .filter(
      (s) =>
        s.length >= 2 &&
        s.length <= 56 &&
        s.split(' ').length <= 7 &&
        !/^\d+(\.\d+)?%?$/.test(s) &&
        !PACKAGING_RE.test(s) &&
        !NUTRIENT_VALUE_TOKEN_RE.test(s)
    )
    .slice(0, 45);
}

function extractAdditives(rawText: string): Additive[] {
  const text = repairDigitTokens(rawText);
  const out: Additive[] = [];
  const seen = new Set<string>();
  for (const meta of ADDITIVE_META) {
    if (meta.match.test(text)) {
      out.push({
        code: meta.code,
        ins: meta.ins,
        commonName: meta.commonName,
        name: meta.name,
        functionClass: meta.functionClass,
        source: meta.source,
        note: meta.note,
        concern: meta.concern,
        relatedAllergen: meta.relatedAllergen,
      });
      seen.add(meta.code.toLowerCase());
      seen.add(meta.name.toLowerCase());
    }
  }
  const generic = text.match(/\b(?:e|ins)\s*-?\s*(\d{3}[a-d]?)\b/gi) ?? [];
  for (const g of generic) {
    const rawNum = g.replace(/^.*?(e|ins)\s*-?\s*/i, '').toUpperCase();
    const code = 'E' + rawNum;
    if (!seen.has(code.toLowerCase()) && ![...seen].some((s) => s.includes(code.toLowerCase()))) {
      const dictEntry = lookupAdditiveByCode(code);
      if (dictEntry) {
        out.push({
          code: dictEntry.eNumber,
          ins: dictEntry.ins,
          commonName: dictEntry.commonName,
          name: `${dictEntry.eNumber} ${dictEntry.commonName}`,
          functionClass: dictEntry.function,
          source: dictEntry.source,
          note: dictEntry.note,
          concern: dictEntry.concern,
          relatedAllergen: dictEntry.relatedAllergen,
        });
      } else {
        out.push({
          code,
          ins: rawNum,
          name: `${code} (INS ${rawNum})`,
          note: 'E-number / INS additive (not in reference list)',
          concern: false,
        });
      }
      seen.add(code.toLowerCase());
    }
  }
  return out.slice(0, 14);
}

function extractNutrition(rawText: string): { sugar?: number; sodiumMg?: number } {
  let sugar: number | undefined;
  const s1 = rawText.match(/of which sugars?\s*:??\s*([\d.]+)\s*g/i);
  const s2 = rawText.match(/\bsugars?\s*:\s*([\d.]+)\s*g/i);
  const s3 = rawText.match(/\bsugars?\s+(\d+(?:\.\d+)?)\s*g/i);
  if (s1) sugar = parseFloat(s1[1]);
  else if (s2) sugar = parseFloat(s2[1]);
  else if (s3) sugar = parseFloat(s3[1]);

  let sodiumMg: number | undefined;
  const n1 = rawText.match(/sodium\s*:?\s*([\d.]+)\s*(mg|g)/i);
  const n2 = rawText.match(/\bsalt\s*:?\s*([\d.]+)\s*g/i);
  if (n1) sodiumMg = parseFloat(n1[1]) * (n1[2].toLowerCase() === 'g' ? 1000 : 1);
  else if (n2) sodiumMg = parseFloat(n2[1]) * 400;

  return { sugar, sodiumMg };
}

const NON_ALLERGEN_CONTAINS_CLAUSE_RE = /^(?:added\s+flavou?r|permitted\s+|natural\s+(?:and|or)\s+|artificial\s+flavou?r|nature\s+identical|preservative|colou?r|sweetener|caffeine|no\s+allergens?|none\b)/i;

function extractDeclaredSection(rawText: string): string {
  const withoutMay = rawText
    .replace(/may\s+(?:also\s+)?contain(?:\s+traces\s+of)?\s*[-:]?\s*[^\n.]*/gi, '')
    .replace(/\b(?:made|manufactured|processed|packed)\s+(?:in|on)\s+(?:a\s+)?(?:factory|facility|plant|equipment|lines?)\s+(?:that|which)\s+[^\n.]*/gi, '');
  const clauses: string[] = [];
  const re = /\b(?:allergen\s*(?:advice|info(?:rmation)?|declaration)?\s*:\s*|contains?\s*[-:]?\s*)([^\n.]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(withoutMay)) !== null) {
    const clause = match[1].trim();
    if (!clause || NON_ALLERGEN_CONTAINS_CLAUSE_RE.test(clause)) continue;
    clauses.push(clause);
  }
  return clauses.join(', ');
}

function extractMaySection(rawText: string): string {
  const clauses: string[] = [];
  const patterns = [
    /\bmay\s+(?:also\s+)?contain(?:\s+traces\s+of)?\s*[-:]?\s*([^\n.]+)/gi,
    /\b(?:made|manufactured|processed|packed)\s+(?:in|on)\s+(?:a\s+)?(?:factory|facility|plant|equipment|lines?)\s+(?:that|which)\s+(?:also\s+)?(?:handles?|processes?|uses?|contains?)\s*([^\n.]+)/gi,
    /\btraces\s+of\s+([^\n.]+)/gi,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(rawText)) !== null) {
      if (match[1]?.trim()) clauses.push(match[1].trim());
    }
  }
  return clauses.join(', ');
}

export function extractLabel(rawText: string, ocrConfidence?: number): ExtractedLabel {
  const lower = rawText.toLowerCase();
  const ingredients = extractIngredients(rawText);
  const normalized = repairDigitTokens(rawText);

  const declaredSection = extractDeclaredSection(rawText);
  const maySection = extractMaySection(rawText);
  const declaredContains = mapAllergensIn(declaredSection);
  const mayContain = mapAllergensIn(maySection);

  const flags: AllergenFlag[] = [];
  for (const a of declaredContains) flags.push({ allergen: a, ingredient: ALLERGEN_META[a].label, source: 'declared' });
  for (const token of ingredients) {
    const exact = matchAllergen(token);
    if (exact) {
      flags.push({ allergen: exact, ingredient: token, source: 'ingredient' });
      continue;
    }
    const amb = matchAmbiguous(token);
    if (amb) flags.push({ allergen: amb.allergen, ingredient: token, source: 'ambiguous' });
  }
  for (const a of mayContain) {
    if (!flags.some((f) => f.allergen === a)) flags.push({ allergen: a, ingredient: 'may-contain notice', source: 'traces' });
  }

  const { sugar, sodiumMg } = extractNutrition(normalized);
  const warnings: string[] = [];
  if (sugar === undefined && HIGH_SUGAR_TERMS.some((t) => lower.includes(t))) {
    warnings.push('Contains multiple sugar sources, but no clear sugar value was found on the label.');
  }
  if (sodiumMg === undefined && SODIUM_TERMS.some((t) => lower.includes(t))) {
    warnings.push('Contains salt or sodium sources, but no clear value was found on the label.');
  }

  const expiry = parseExpiry(rawText);
  const mrp = parseMrp(rawText);
  const manufacturingDate = extractManufacturingDate(expiry.candidates);
  const shelfLife = parseShelfLife(rawText);
  const additivesReliable = ocrConfidence === undefined || ocrConfidence >= 60;
  const { ingredientInsights, unknownIngredients, analysisCompleteness } = buildInsightsAndCompleteness({
    ingredients,
    flags,
    expiryStatus: expiry.status,
    additivesReliable,
    ocrConfidence,
    unreadableFields: [],
  });

  return {
    ingredients,
    declaredContains,
    mayContain,
    flags,
    additives: extractAdditives(normalized),
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    sugarPer100g: sugar,
    sodiumMgPer100g: sodiumMg,
    warnings,
    additivesReliable,
    ingredientInsights,
    unknownIngredients,
    analysisCompleteness,
  };
}

export interface OcrPhotoSegment {
  rawText: string;
  confidence?: number;
  photoIndex?: number;
}

export function extractLabelFromPhotos(
  segments: OcrPhotoSegment[],
  extraNotes: string[] = []
): ExtractedLabel {
  const usable = segments.filter((s) => s.rawText.trim().length > 0);
  if (usable.length === 0) {
    const empty = extractLabel('', undefined);
    if (extraNotes.length > 0) {
      empty.extractionNotes = [...(empty.extractionNotes ?? []), ...extraNotes];
    }
    return empty;
  }

  if (usable.length === 1 && extraNotes.length === 0) {
    return extractLabel(usable[0].rawText, usable[0].confidence);
  }

  const perPhoto = usable.map((seg) => ({
    seg,
    label: extractLabel(seg.rawText, seg.confidence),
  }));

  const ingredients = dedupePreserveOrder(perPhoto.flatMap((p) => p.label.ingredients)).slice(0, 45);
  const declaredContains = Array.from(new Set(perPhoto.flatMap((p) => p.label.declaredContains)));
  const mayContain = Array.from(new Set(perPhoto.flatMap((p) => p.label.mayContain)));

  const flagSeen = new Set<string>();
  const flags: AllergenFlag[] = [];
  for (const { label } of perPhoto) {
    for (const fl of label.flags) {
      const key = `${fl.allergen}|${fl.source}|${fl.ingredient.trim().toLowerCase()}`;
      if (flagSeen.has(key)) continue;
      flagSeen.add(key);
      flags.push(fl);
    }
  }

  const additiveSeen = new Set<string>();
  const additives: Additive[] = [];
  for (const { label } of perPhoto) {
    for (const a of label.additives) {
      const key = (a.code || a.name).trim().toLowerCase();
      if (additiveSeen.has(key)) continue;
      additiveSeen.add(key);
      additives.push(a);
    }
  }

  const detectedExpiries = perPhoto
    .map((p) => ({
      expiry: p.label.expiry,
      conf: p.seg.confidence ?? 0,
    }))
    .filter((item) => item.expiry.status !== 'unknown');

  let expiry: ExtractedLabel['expiry'] = { status: 'unknown' };
  if (detectedExpiries.length === 1) {
    expiry = detectedExpiries[0].expiry;
  } else if (detectedExpiries.length > 1) {
    const distinctIsos = new Set(
      detectedExpiries.map((d) => d.expiry.iso).filter((v): v is string => Boolean(v))
    );
    if (distinctIsos.size <= 1) {
      const statusRank: Record<ExtractedLabel['expiry']['status'], number> = {
        expired: 4,
        soon: 3,
        ok: 2,
        uncertain: 1,
        unknown: 0,
      };
      detectedExpiries.sort(
        (a, b) => statusRank[b.expiry.status] - statusRank[a.expiry.status] || b.conf - a.conf
      );
      expiry = detectedExpiries[0].expiry;
    } else {
      const texts = dedupePreserveOrder(
        detectedExpiries.map((d) => String(d.expiry.text ?? d.expiry.iso ?? '')).filter(Boolean)
      );
      expiry = {
        status: 'uncertain',
        labelType: 'conflict',
        text: texts.join(' / '),
        note: 'Different dates were read across the uploaded photos. Check the physical pack directly.',
      };
    }
  }

  const sugarPer100g = perPhoto.find((p) => p.label.sugarPer100g !== undefined)?.label.sugarPer100g;
  const sodiumMgPer100g = perPhoto.find((p) => p.label.sodiumMgPer100g !== undefined)?.label.sodiumMgPer100g;

  const warnings: string[] = [];
  const combinedRawLower = usable.map((s) => s.rawText.toLowerCase()).join('\n');
  if (sugarPer100g === undefined && HIGH_SUGAR_TERMS.some((t) => combinedRawLower.includes(t))) {
    warnings.push('Contains multiple sugar sources, but no clear sugar value was found on the label.');
  }
  if (sodiumMgPer100g === undefined && SODIUM_TERMS.some((t) => combinedRawLower.includes(t))) {
    warnings.push('Contains salt or sodium sources, but no clear value was found on the label.');
  }

  const confidences = usable
    .map((s) => s.confidence)
    .filter((c): c is number => typeof c === 'number');
  const overallConfidence =
    confidences.length > 0
      ? confidences.reduce((sum, c) => sum + c, 0) / confidences.length
      : undefined;

  const ingredientPhotoConfs = perPhoto
    .filter((p) => p.label.ingredients.length > 0 || p.label.additives.length > 0)
    .map((p) => p.seg.confidence)
    .filter((c): c is number => typeof c === 'number');
  const additivesReliable =
    ingredientPhotoConfs.length > 0
      ? ingredientPhotoConfs.every((c) => c >= 60)
      : overallConfidence === undefined || overallConfidence >= 60;

  const { ingredientInsights, unknownIngredients, analysisCompleteness } = buildInsightsAndCompleteness({
    ingredients,
    flags,
    expiryStatus: expiry.status,
    additivesReliable,
    ocrConfidence: overallConfidence,
    unreadableFields: [],
  });

  const combinedRawText = usable.map((s) => s.rawText).join('\n');
  const mrp = perPhoto.map((p) => p.label.mrp).find(Boolean) ?? parseMrp(combinedRawText);
  const manufacturingDate =
    perPhoto.map((p) => p.label.manufacturingDate).find(Boolean) ??
    extractManufacturingDate(expiry.candidates);
  const shelfLife = perPhoto.map((p) => p.label.shelfLife).find(Boolean) ?? parseShelfLife(combinedRawText);

  return {
    ingredients,
    declaredContains,
    mayContain,
    flags,
    additives: additives.slice(0, 12),
    additivesReliable,
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    sugarPer100g,
    sodiumMgPer100g,
    warnings,
    extractionNotes: extraNotes.length > 0 ? dedupePreserveOrder(extraNotes) : undefined,
    ingredientInsights,
    unknownIngredients,
    analysisCompleteness,
  };
}

function buildInsightsAndCompleteness(opts: {
  ingredients: string[];
  flags: AllergenFlag[];
  expiryStatus: ExtractedLabel['expiry']['status'];
  additivesReliable: boolean;
  ocrConfidence?: number;
  unreadableFields: string[];
}): {
  ingredientInsights: IngredientInsight[];
  unknownIngredients: string[];
  analysisCompleteness: 'complete' | 'partial' | 'insufficient';
} {
  const unknownIngredients: string[] = [];
  const scanClarity = typeof opts.ocrConfidence === 'number' ? Math.round(opts.ocrConfidence) : 95;
  const ingredientInsights: IngredientInsight[] = opts.ingredients.map((token) => {
    const exactFlag = opts.flags.find((fl) => fl.source === 'ingredient' && fl.ingredient === token);
    const ambFlag = opts.flags.find((fl) => fl.source === 'ambiguous' && fl.ingredient === token);
    const ref = lookupIngredientReference(token);
    const detailed = lookupDetailedIngredient(token);

    if (exactFlag) {
      return {
        name: token,
        status: 'confirmed_allergen',
        category: ref.recognized ? ref.category : detailed.category !== 'unknown' ? detailed.category : 'other',
        explanationKey: ref.recognized ? ref.explanationKey : 'ingredientRef.allergenMatch',
        matchedAllergen: exactFlag.allergen,
        originalTerm: token,
        commonName: detailed.commonName,
        simpleExplanation: detailed.simpleExplanation || undefined,
        allergenConnection: {
          allergen: exactFlag.allergen,
          certainty: 'confirmed',
        },
        detectionConfidence: Math.min(100, scanClarity),
      };
    }
    if (ambFlag) {
      return {
        name: token,
        status: 'possible_match',
        category: ref.recognized ? ref.category : detailed.category !== 'unknown' ? detailed.category : 'other',
        explanationKey: ref.recognized ? ref.explanationKey : 'ingredientRef.possibleMatch',
        matchedAllergen: ambFlag.allergen,
        originalTerm: token,
        commonName: detailed.commonName,
        simpleExplanation: detailed.simpleExplanation || undefined,
        allergenConnection: {
          allergen: ambFlag.allergen,
          certainty: 'possible',
        },
        detectionConfidence: Math.max(30, Math.min(85, Math.round(scanClarity * 0.8))),
      };
    }
    if (ref.recognized || detailed.matchedInDictionary) {
      return {
        name: token,
        status: 'recognized',
        category: ref.recognized ? ref.category : detailed.category,
        explanationKey: ref.recognized ? ref.explanationKey : detailed.explanationKey,
        originalTerm: token,
        commonName: detailed.commonName,
        simpleExplanation: detailed.simpleExplanation || undefined,
        allergenConnection: {
          allergen: detailed.allergen,
          certainty: detailed.allergen ? (detailed.allergenCertainty === 'ambiguous' ? 'possible' : 'confirmed') : 'none',
        },
        detectionConfidence: Math.min(100, scanClarity),
      };
    }
    unknownIngredients.push(token);
    return {
      name: token,
      status: 'unknown',
      category: 'unknown',
      explanationKey: 'ingredientRef.unknown',
      originalTerm: token,
      commonName: token,
      allergenConnection: {
        certainty: 'none',
      },
      detectionConfidence: Math.max(20, Math.round(scanClarity * 0.65)),
    };
  });

  const insufficient =
    opts.ingredients.length === 0 || (opts.ocrConfidence !== undefined && opts.ocrConfidence < 55);
  const partial =
    !insufficient &&
    (opts.unreadableFields.length > 0 ||
      opts.expiryStatus === 'unknown' ||
      opts.expiryStatus === 'uncertain' ||
      !opts.additivesReliable ||
      unknownIngredients.length > Math.ceil(opts.ingredients.length / 2));

  return {
    ingredientInsights,
    unknownIngredients,
    analysisCompleteness: insufficient ? 'insufficient' : partial ? 'partial' : 'complete',
  };
}

export type AllergenClassification = 'confirmed' | 'precautionary' | 'uncertain';

export interface AllergenSummary {
  allergen: AllergenId;
  label: string;
  classification: AllergenClassification;
  declared: string[];
  ingredients: string[];
  precautionary: string[];
  uncertain: string[];
}

function dedupePreserveOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function summarizeAllergens(label: ExtractedLabel): AllergenSummary[] {
  const order: AllergenId[] = [];
  const pushOrder = (a: AllergenId) => {
    if (!order.includes(a)) order.push(a);
  };
  for (const a of label.declaredContains) pushOrder(a);
  for (const fl of label.flags) pushOrder(fl.allergen);
  for (const a of label.mayContain) pushOrder(a);

  return order.map((allergen) => {
    const matchingFlags = label.flags.filter((fl) => fl.allergen === allergen);
    const declaredFromFlags = matchingFlags.filter((fl) => fl.source === 'declared').map((fl) => fl.ingredient);
    const declared = dedupePreserveOrder(
      declaredFromFlags.length > 0
        ? declaredFromFlags
        : label.declaredContains.includes(allergen)
          ? [ALLERGEN_META[allergen].label]
          : []
    );
    const ingredients = dedupePreserveOrder(
      matchingFlags.filter((fl) => fl.source === 'ingredient').map((fl) => fl.ingredient)
    );
    const tracesFromFlags = matchingFlags.filter((fl) => fl.source === 'traces').map((fl) => fl.ingredient);
    const precautionary = dedupePreserveOrder(
      tracesFromFlags.length > 0
        ? tracesFromFlags
        : label.mayContain.includes(allergen)
          ? ['may-contain notice']
          : []
    );
    const uncertain = dedupePreserveOrder(
      matchingFlags.filter((fl) => fl.source === 'ambiguous').map((fl) => fl.ingredient)
    );

    const classification: AllergenClassification =
      declared.length > 0 || ingredients.length > 0
        ? 'confirmed'
        : precautionary.length > 0
          ? 'precautionary'
          : 'uncertain';

    return {
      allergen,
      label: ALLERGEN_META[allergen].label,
      classification,
      declared,
      ingredients,
      precautionary,
      uncertain,
    };
  });
}

let findingSeq = 0;
function f(
  level: Verdict,
  title: string,
  detail: string,
  i18nKey?: string,
  i18nParams?: Record<string, string | number>
): Finding {
  return i18nKey
    ? { id: 'f' + ++findingSeq, level, title, detail, i18nKey, i18nParams }
    : { id: 'f' + ++findingSeq, level, title, detail };
}

export function assess(label: ExtractedLabel, profile: Profile, ocrConfidence?: number): { findings: Finding[]; verdict: Verdict } {
  const findings: Finding[] = [];
  const allergies = new Set(profile.allergies);
  const diets = new Set(profile.diets);
  const health = new Set(profile.health);

  const allergenSummaries = summarizeAllergens(label);
  for (const summary of allergenSummaries) {
    if (!allergies.has(summary.allergen)) continue;
    const labelName = summary.label;

    if (summary.declared.length > 0 || summary.ingredients.length > 0) {
      const evidenceParts: string[] = [];
      if (summary.declared.length > 0) {
        evidenceParts.push('Label declaration: "' + summary.declared.join(', ') + '"');
      }
      if (summary.ingredients.length > 0) {
        evidenceParts.push('Ingredient list: ' + summary.ingredients.join(', '));
      }
      if (summary.precautionary.length > 0) {
        evidenceParts.push('Precautionary notice: "' + summary.precautionary.join(', ') + '"');
      }

      const title =
        summary.declared.length > 0 && summary.ingredients.length > 0
          ? 'Confirmed allergen: ' + labelName + ' (' + summary.ingredients.join(', ') + ')'
          : summary.declared.length > 0
            ? 'Confirmed allergen: Label declares ' + labelName
            : 'Confirmed ingredient: ' + labelName + ' (' + summary.ingredients.join(', ') + ')';

      const i18nKey =
        summary.declared.length > 0 && summary.ingredients.length > 0
          ? 'finding.allergen_confirmed_both'
          : summary.declared.length > 0
            ? 'finding.allergen_confirmed_declared'
            : 'finding.allergen_confirmed_ingredient';

      findings.push(
        f(
          'danger',
          title,
          'Conflicts with your ' +
            labelName.toLowerCase() +
            ' allergy profile. ' +
            evidenceParts.join('. ') +
            '. Do not eat this product.',
          i18nKey,
          {
            allergen: summary.allergen,
            declared: summary.declared.join(', '),
            ingredients: summary.ingredients.join(', '),
            precautionary: summary.precautionary.join(', '),
          }
        )
      );
      continue;
    }

    if (summary.precautionary.length > 0) {
      findings.push(
        f(
          'caution',
          'Precautionary statement: May contain ' + labelName.toLowerCase(),
          'The packaging carries a precautionary notice ("' +
            summary.precautionary.join(', ') +
            '") for ' +
            labelName.toLowerCase() +
            ', which matches your allergy profile. This is not a confirmed ingredient, but cross-contamination can occur on shared lines.',
          'finding.allergen_precautionary',
          {
            allergen: summary.allergen,
            notice: summary.precautionary.join(', '),
          }
        )
      );
    }
  }

  for (const flag of label.flags) {
    if (flag.source !== 'ambiguous' || !allergies.has(flag.allergen)) continue;
    const labelName = ALLERGEN_META[flag.allergen].label;
    const ambMatch = AMBIGUOUS.find((a) => hasWordMatch(sanitizeForAllergenMatching(flag.ingredient), a.token));
    const why = ambMatch?.why;
    findings.push(
      f(
        'caution',
        'Uncertain ingredient: "' + flag.ingredient + '" may contain ' + labelName.toLowerCase(),
        (why ?? 'The source of "' + flag.ingredient + '" is unspecified, so its allergen status is unconfirmed.') +
          ' Because your allergy profile includes ' +
          labelName.toLowerCase() +
          ', verify the source before eating.',
        'finding.allergen_uncertain',
        {
          allergen: flag.allergen,
          ingredient: flag.ingredient,
          ambiguousToken: ambMatch?.token ?? '',
        }
      )
    );
  }

  const cleanedIngredientText = sanitizeForAllergenMatching(label.ingredients.join(', '));
  if (diets.has('vegan')) {
    const animal = NON_VEGAN.filter((t) => hasWordMatch(cleanedIngredientText, t));
    if (animal.length > 0) {
      const items = animal.slice(0, 4).join(', ');
      findings.push(
        f(
          'caution',
          'Dietary preference (Vegan): Animal-derived ingredient(s) — ' + items,
          'Your dietary profile is set to vegan, and the ingredient list includes animal-derived term(s): ' +
            items +
            '.',
          'finding.diet_vegan',
          { items }
        )
      );
    }
  }
  if (diets.has('lactose-free')) {
    const milkMatches = label.flags.filter((fl) => fl.allergen === 'milk' && fl.source !== 'traces');
    if (milkMatches.length > 0) {
      const reasons = milkMatches.map((m) => m.ingredient).slice(0, 3).join(', ');
      findings.push(
        f(
          'caution',
          'Dietary preference (Lactose-free): Milk-derived ingredient(s) — ' + reasons,
          'Your dietary profile is lactose-free, and this product lists milk-derived item(s): ' +
            reasons +
            '.',
          'finding.diet_lactose_free',
          { items: reasons }
        )
      );
    }
  }
  if (diets.has('gluten-free')) {
    const glutenMatches = label.flags.filter((fl) => fl.allergen === 'gluten' && fl.source !== 'traces');
    if (glutenMatches.length > 0) {
      const reasons = glutenMatches.map((m) => m.ingredient).slice(0, 3).join(', ');
      findings.push(
        f(
          'caution',
          'Dietary preference (Gluten-free): Gluten source(s) — ' + reasons,
          'Your dietary profile is gluten-free, and this product lists gluten-containing item(s): ' +
            reasons +
            '.',
          'finding.diet_gluten_free',
          { items: reasons }
        )
      );
    }
  }

  if (label.expiry.status === 'expired') {
    const dateText = String(label.expiry.text ?? label.expiry.iso ?? '');
    findings.push(
      f(
        'danger',
        'Product appears expired',
        'The label shows ' + dateText + ', which is in the past. Do not eat an expired product.',
        'finding.expiry_expired',
        { date: dateText }
      )
    );
  } else if (label.expiry.status === 'soon') {
    const dateText = String(label.expiry.text ?? label.expiry.iso ?? '');
    findings.push(
      f(
        'caution',
        'Expires within about two weeks',
        'The date ' + dateText + ' is close. Use the product quickly and check it before eating.',
        'finding.expiry_soon',
        { date: dateText }
      )
    );
  } else if (label.expiry.status === 'uncertain') {
    const dateText = String(label.expiry.text ?? label.expiry.iso ?? 'unclear text');
    findings.push(
      f(
        'caution',
        'Expiry date needs verification',
        label.expiry.note ??
          'The printed date (' + dateText + ') could not be confidently verified. Check the physical packaging before eating.',
        'finding.expiry_uncertain',
        { date: dateText }
      )
    );
  } else if (label.expiry.status === 'unknown') {
    findings.push(
      f(
        'caution',
        'No expiry date detected',
        label.expiry.note ??
          'Expiry date could not be detected. Check the physical packaging before eating — expiry cannot be confirmed from this scan.',
        'finding.expiry_unknown'
      )
    );
  }

  const sugarWarning = label.warnings.find((w) => w.toLowerCase().includes('sugar'));
  const sodiumWarning = label.warnings.find((w) => w.toLowerCase().includes('sodium') || w.toLowerCase().includes('salt'));

  if (health.has('diabetes')) {
    if (label.sugarPer100g !== undefined) {
      if (label.sugarPer100g > 22.5) {
        findings.push(
          f(
            'danger',
            'High sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'Above the 22.5 g/100 g "high sugar" threshold used on UK front-of-pack labels. A poor choice for managing diabetes.',
            'finding.sugar_high',
            { value: label.sugarPer100g }
          )
        );
      } else if (label.sugarPer100g > 5) {
        findings.push(
          f(
            'caution',
            'Moderate sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'Above 5 g/100 g. Check the serving size and how it fits into your day.',
            'finding.sugar_moderate',
            { value: label.sugarPer100g }
          )
        );
      } else {
        findings.push(
          f(
            'safe',
            'Low sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'At or below the 5 g/100 g "low sugar" level.',
            'finding.sugar_low',
            { value: label.sugarPer100g }
          )
        );
      }
    } else if (sugarWarning) {
      findings.push(f('caution', 'Sugar content unclear', sugarWarning, 'finding.sugar_unclear'));
    }
  }
  if (health.has('hypertension')) {
    if (label.sodiumMgPer100g !== undefined) {
      if (label.sodiumMgPer100g > 600) {
        findings.push(
          f(
            'danger',
            'High sodium: about ' + Math.round(label.sodiumMgPer100g) + ' mg per 100 g',
            'Above the 600 mg/100 g "high salt" threshold. A poor choice for managing blood pressure.',
            'finding.sodium_high',
            { value: Math.round(label.sodiumMgPer100g) }
          )
        );
      } else if (label.sodiumMgPer100g > 300) {
        findings.push(
          f(
            'caution',
            'Moderate sodium: about ' + Math.round(label.sodiumMgPer100g) + ' mg per 100 g',
            'Above 300 mg/100 g. Watch portion size and other salt you eat today.',
            'finding.sodium_moderate',
            { value: Math.round(label.sodiumMgPer100g) }
          )
        );
      } else {
        findings.push(
          f(
            'safe',
            'Low sodium: about ' + Math.round(label.sodiumMgPer100g) + ' mg per 100 g',
            'At or below the 300 mg/100 g "low salt" level.',
            'finding.sodium_low',
            { value: Math.round(label.sodiumMgPer100g) }
          )
        );
      }
    } else if (sodiumWarning) {
      findings.push(f('caution', 'Sodium content unclear', sodiumWarning, 'finding.sodium_unclear'));
    }
  }

  if (ocrConfidence !== undefined && ocrConfidence < 55) {
    findings.push(
      f(
        'caution',
        'Low-confidence text reading',
        'The scan only read part of the label clearly (about ' + Math.round(ocrConfidence) + '% confidence). Treat these results as incomplete and consider retaking the photo.',
        'finding.low_confidence',
        { confidence: Math.round(ocrConfidence) }
      )
    );
  }

  if (label.additivesReliable === false) {
    findings.push(
      f(
        'caution',
        'Additives could not be read reliably',
        'The scan confidence was too low to trust the additive codes (E-numbers) on this label. Treat the additives list as incomplete.',
        'finding.additives_unreliable'
      )
    );
  }
  if (label.ingredients.length === 0) {
    findings.push(
      f(
        'caution',
        'Ingredient list could not be read',
        'No usable ingredient section was found in this scan, so allergens could be hiding in ingredients that were missed. Check the physical label before eating.',
        'finding.ingredients_missing'
      )
    );
  }

  const remainingUnreadable = (label.unreadableFields ?? []).filter((field) => {
    const key = field.toLowerCase();
    if (key === 'ingredients' && label.ingredients.length === 0) return false;
    if (key === 'additives' && label.additivesReliable === false) return false;
    if (key === 'expiry' && (label.expiry.status === 'unknown' || label.expiry.status === 'uncertain')) return false;
    return key !== 'productname';
  });
  if (remainingUnreadable.length > 0) {
    findings.push(
      f(
        'caution',
        'Unreadable label fields: ' + remainingUnreadable.join(', '),
        'These sections could not be clearly read from the submitted photographs. Check the physical packaging before relying on this scan.',
        'finding.unreadable_fields',
        { fields: remainingUnreadable.join(', ') }
      )
    );
  }

  findings.push(
    f(
      'safe',
      'This check is not a guarantee',
      'Results come from the printed label only. Always read the physical pack, allergen notice and storage advice before eating.',
      'finding.not_guarantee'
    )
  );

  const verdict: Verdict = findings.some((x) => x.level === 'danger') ? 'danger' : findings.some((x) => x.level === 'caution') ? 'caution' : 'safe';
  return { findings, verdict };
}

export function buildExtractedFromVision(vision: VisionExtraction): ExtractedLabel {
  const rawText = vision.rawText.trim();
  const lower = rawText.toLowerCase();
  const normalized = repairDigitTokens(rawText);

  const seenIng = new Set<string>();
  let ingredients = vision.ingredients
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => {
      if (s.length < 2 || s.length > 64 || PACKAGING_RE.test(s)) return false;
      const key = s.toLowerCase();
      if (seenIng.has(key)) return false;
      seenIng.add(key);
      return true;
    })
    .slice(0, 45);

  if (ingredients.length === 0 && rawText.length > 0) {
    ingredients = extractIngredients(rawText);
  }

  const declaredSection = extractDeclaredSection(rawText);
  const maySection = extractMaySection(rawText);
  const declaredContains = Array.from(
    new Set([
      ...mapAllergensIn(vision.declaredContains.join(', ')),
      ...mapAllergensIn(declaredSection),
    ])
  );
  const mayContain = Array.from(
    new Set([
      ...mapAllergensIn(vision.mayContain.join(', ')),
      ...mapAllergensIn(maySection),
    ])
  );

  const flags: AllergenFlag[] = [];
  for (const a of declaredContains) {
    flags.push({ allergen: a, ingredient: ALLERGEN_META[a].label, source: 'declared' });
  }
  for (const token of ingredients) {
    const exact = matchAllergen(token);
    if (exact) {
      flags.push({ allergen: exact, ingredient: token, source: 'ingredient' });
      continue;
    }
    const amb = matchAmbiguous(token);
    if (amb) flags.push({ allergen: amb.allergen, ingredient: token, source: 'ambiguous' });
  }
  for (const a of mayContain) {
    if (!flags.some((fl) => fl.allergen === a)) {
      flags.push({ allergen: a, ingredient: 'may-contain notice', source: 'traces' });
    }
  }

  const additiveSourceText = [
    normalized,
    ingredients.join(', '),
    vision.additives.map((a) => `${a.code} ${a.name}`).join(', '),
  ]
    .filter(Boolean)
    .join('\n');
  const additives = extractAdditives(additiveSourceText);
  const seenAdditives = new Set(additives.map((a) => a.name.toLowerCase()));
  for (const va of vision.additives) {
    const label = (va.name || va.code).trim();
    const code = (va.code || va.name.split(' ')[0]).trim().toUpperCase();
    if (!label) continue;
    const alreadyPresent = [...seenAdditives].some(
      (s) => s.includes(label.toLowerCase()) || (code.length >= 3 && s.includes(code.toLowerCase()))
    );
    if (!alreadyPresent && additives.length < 14) {
      const dictEntry = lookupAdditiveByCode(code) ?? lookupAdditiveByCode(label);
      additives.push(
        dictEntry
          ? {
              code: dictEntry.eNumber,
              ins: dictEntry.ins,
              commonName: dictEntry.commonName,
              name: `${dictEntry.eNumber} ${dictEntry.commonName}`,
              functionClass: dictEntry.function,
              source: dictEntry.source,
              note: dictEntry.note,
              concern: dictEntry.concern,
              relatedAllergen: dictEntry.relatedAllergen,
            }
          : {
              code,
              name: label,
              note: 'Detected on label',
              concern: false,
            }
      );
      seenAdditives.add(label.toLowerCase());
    }
  }

  const expiry = resolveVisionExpiry({
    expiryText: vision.expiryText,
    expiryIso: vision.expiryIso,
    rawText,
  });

  const nutritionFallback = extractNutrition(normalized);
  const sugarPer100g = vision.sugarPer100g !== null ? vision.sugarPer100g : nutritionFallback.sugar;
  const sodiumMgPer100g =
    vision.sodiumMgPer100g !== null
      ? vision.sodiumMgPer100g
      : vision.saltGPer100g !== null
        ? vision.saltGPer100g * 400
        : nutritionFallback.sodiumMg;

  const warnings: string[] = [];
  if (sugarPer100g === undefined && HIGH_SUGAR_TERMS.some((t) => lower.includes(t) || ingredients.some((i) => i.toLowerCase().includes(t)))) {
    warnings.push('Contains multiple sugar sources, but no clear sugar value was found on the label.');
  }
  if (sodiumMgPer100g === undefined && SODIUM_TERMS.some((t) => lower.includes(t) || ingredients.some((i) => i.toLowerCase().includes(t)))) {
    warnings.push('Contains salt or sodium sources, but no clear value was found on the label.');
  }

  const unreadableSet = new Set(vision.unreadableFields.map((s) => s.trim()).filter(Boolean));
  if (ingredients.length === 0) unreadableSet.add('ingredients');
  if (expiry.status === 'unknown') unreadableSet.add('expiry');

  const additivesReliable = vision.confidence >= 60 && !unreadableSet.has('additives');
  const unreadableFields = Array.from(unreadableSet);
  const { ingredientInsights, unknownIngredients, analysisCompleteness } = buildInsightsAndCompleteness({
    ingredients,
    flags,
    expiryStatus: expiry.status,
    additivesReliable,
    ocrConfidence: vision.confidence,
    unreadableFields,
  });

  const mrp = parseMrp(rawText);
  const manufacturingDate = extractManufacturingDate(expiry.candidates);
  const shelfLife = parseShelfLife(rawText);

  return {
    ingredients,
    declaredContains,
    mayContain,
    flags,
    additives,
    additivesReliable,
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    sugarPer100g,
    sodiumMgPer100g,
    warnings,
    unreadableFields,
    extractionNotes: vision.notes,
    ingredientInsights,
    unknownIngredients,
    analysisCompleteness,
  };
}

export function guessProductName(rawText: string, fallback: string): string {
  const line = rawText
    .split(/\n+/)
    .map((l) => l.trim())
    .find((l) => l.length >= 3 && l.length <= 46 && !/ingredient|nutrition|allerg|net |best before|exp/i.test(l));
  return line ?? fallback;
}

export function createVisionScanResult(opts: {
  vision: VisionExtraction;
  profile: Profile;
  thumbUrls?: string[];
  photoCount?: number;
}): ScanResult {
  const extracted = buildExtractedFromVision(opts.vision);
  const { findings, verdict } = assess(extracted, opts.profile, opts.vision.confidence);
  const rawText = opts.vision.rawText.trim() || 'No readable text extracted from the submitted photographs.';
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    productName: opts.vision.productName ?? guessProductName(rawText, 'Scanned product'),
    source: 'gemini',
    ocrConfidence: opts.vision.confidence,
    rawText,
    extracted,
    findings,
    verdict,
    thumbUrl: opts.thumbUrls?.[0],
    thumbUrls: opts.thumbUrls,
    photoCount: opts.photoCount ?? opts.thumbUrls?.length ?? 1,
    fallbackUsed: false,
    engineLabel: 'Gemini Vision',
  };
}

export function createScanResult(opts: {
  rawText: string;
  source: 'ocr' | 'sample';
  confidence?: number;
  photoSegments?: OcrPhotoSegment[];
  extractionNotes?: string[];
  thumbUrl?: string;
  thumbUrls?: string[];
  photoCount?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  profile: Profile;
  fallbackName?: string;
}): ScanResult {
  const extracted =
    opts.photoSegments && opts.photoSegments.length > 0
      ? extractLabelFromPhotos(opts.photoSegments, opts.extractionNotes)
      : extractLabel(opts.rawText, opts.source === 'ocr' ? opts.confidence : undefined);
  if (opts.source === 'ocr') {
    if (opts.extractionNotes && opts.extractionNotes.length > 0 && (!extracted.extractionNotes || extracted.extractionNotes.length === 0)) {
      extracted.extractionNotes = dedupePreserveOrder(opts.extractionNotes);
    }
    const missing: string[] = [];
    if (extracted.ingredients.length === 0) missing.push('ingredients');
    if (extracted.expiry.status === 'unknown') missing.push('expiry');
    if (extracted.sugarPer100g === undefined && extracted.sodiumMgPer100g === undefined) missing.push('nutrition');
    if (extracted.additivesReliable === false) missing.push('additives');
    extracted.unreadableFields = missing;
    if (extracted.analysisCompleteness === 'complete' && missing.length > 0) {
      extracted.analysisCompleteness = 'partial';
    }
  }
  const { findings, verdict } = assess(extracted, opts.profile, opts.source === 'ocr' ? opts.confidence : undefined);
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    productName: guessProductName(opts.rawText, opts.fallbackName ?? 'Scanned product'),
    source: opts.source,
    ocrConfidence: opts.confidence,
    rawText: opts.rawText,
    extracted,
    findings,
    verdict,
    thumbUrl: opts.thumbUrl ?? opts.thumbUrls?.[0],
    thumbUrls: opts.thumbUrls,
    photoCount: opts.photoCount ?? (opts.thumbUrls?.length || (opts.thumbUrl ? 1 : undefined)),
    fallbackUsed: opts.fallbackUsed,
    fallbackReason: opts.fallbackReason,
    engineLabel:
      opts.source === 'sample'
        ? 'Simulated sample'
        : opts.fallbackUsed
          ? 'Tesseract OCR (fallback)'
          : 'Tesseract OCR',
  };
}
