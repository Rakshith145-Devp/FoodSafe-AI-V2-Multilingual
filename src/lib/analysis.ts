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
  areExpiryIsosCompatible,
  calculateShelfLifeFromDates,
  extractManufacturingDate,
  extractManufacturingDateFromText,
  parseExpiry,
  parseMrp,
  parseShelfLife,
  resolveVisionExpiry,
  resolveVisionManufacturingDate,
} from '@/lib/dates';
import {
  TRANS_HYDROGENATED_FAT_TERMS,
  getCustomProfileEntries,
  getEffectiveDiets,
  getEffectiveHealthConditions,
  inferCustomEntryRules,
  singularizeFoodWord,
} from '@/lib/profileBuilder';
import type {
  Additive,
  AllergenFlag,
  AllergenId,
  ExtendedDietId,
  ExtractedLabel,
  Finding,
  FindingClassification,
  FindingEvidenceSource,
  IngredientInsight,
  NutrientMetricKey,
  NutritionalBenefitItem,
  NutritionalBenefitsReport,
  NutritionalBenefitTier,
  NutritionTableRow,
  NutritionValuesSnapshot,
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

function extractCanonicalAdditiveNumber(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const prefixed = trimmed.match(/\b(?:e|ins)\s*-?\s*(\d{3}[a-d]?)\b/i);
  if (prefixed) return prefixed[1].toLowerCase();
  const bare = trimmed.match(/^(\d{3}[a-d]?)$/i);
  if (bare) return bare[1].toLowerCase();
  return null;
}

function canonicalAdditiveKey(a: { code?: string; ins?: string; name?: string }): string {
  const num =
    extractCanonicalAdditiveNumber(a.ins) ??
    extractCanonicalAdditiveNumber(a.code) ??
    extractCanonicalAdditiveNumber(a.name);
  if (num) return `code:${num}`;
  const dict =
    (a.code ? lookupAdditiveByCode(a.code) : null) ??
    (a.name ? lookupAdditiveByCode(a.name) : null);
  if (dict?.ins) return `code:${dict.ins.toLowerCase()}`;
  return `name:${(a.name || a.code || '').replace(/\s+/g, ' ').trim().toLowerCase()}`;
}

export function dedupeAdditives(additives: Additive[]): Additive[] {
  const seen = new Set<string>();
  const out: Additive[] = [];
  for (const item of additives) {
    const key = canonicalAdditiveKey(item);
    if (!key || key === 'name:' || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function extractAdditives(rawText: string): Additive[] {
  const text = repairDigitTokens(rawText);
  const out: Additive[] = [];
  const seen = new Set<string>();
  for (const meta of ADDITIVE_META) {
    if (meta.match.test(text)) {
      const candidate: Additive = {
        code: meta.code,
        ins: meta.ins,
        commonName: meta.commonName,
        name: meta.name,
        functionClass: meta.functionClass,
        source: meta.source,
        note: meta.note,
        concern: meta.concern,
        relatedAllergen: meta.relatedAllergen,
      };
      const key = canonicalAdditiveKey(candidate);
      if (!seen.has(key)) {
        out.push(candidate);
        seen.add(key);
      }
    }
  }
  const generic = text.match(/\b(?:e|ins)\s*-?\s*(\d{3}(?:\s*[a-d])?)\b/gi) ?? [];
  for (const g of generic) {
    const rawNum = g.replace(/^.*?(?:e|ins)\s*-?\s*/i, '').replace(/\s+/g, '').toUpperCase();
    const normNum = rawNum.toLowerCase();
    const code = 'E' + rawNum;
    const key = `code:${normNum}`;
    const hasSpecificVariant =
      /^\d{3}$/.test(normNum) &&
      [...seen].some((k) => k.startsWith(`code:${normNum}`) && k.length > key.length);
    if (!seen.has(key) && !hasSpecificVariant) {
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
          name: code,
          note: 'E-number / INS additive (not in reference list)',
          concern: false,
        });
      }
      seen.add(key);
    }
  }
  return dedupeAdditives(out).slice(0, 14);
}

const SALT_TO_SODIUM_MG = 393.4;

function parseNutrientNumber(raw: string): number {
  return parseFloat(raw.replace(/,/g, ''));
}

function isolateNutritionText(rawText: string): string {
  const headerRe = /\b(?:nutritional?\s+(?:information|facts|value|panel)|nutrition\s+(?:facts|information|table|panel)|approximate\s+composition)\b/i;
  const headerMatch = headerRe.exec(rawText);
  if (headerMatch) {
    const afterHeader = rawText.slice(headerMatch.index);
    // Stop at a subsequent clearly non-nutrition section header (skip first 24 chars of header itself)
    const rest = afterHeader.slice(24);
    const stopRe = /\n\s*(?:ingredients?|allergen\s*(?:info|information|advice|declaration)|storage\s*(?:instructions?|conditions?)?|directions?\s+for\s+use|manufactured\s+by|packed\s+by|marketed\s+by)\s*[:.-]/i;
    const stopMatch = stopRe.exec(rest);
    return stopMatch ? afterHeader.slice(0, 24 + stopMatch.index) : afterHeader;
  }

  // No explicit Nutrition Facts header: strip explicit ingredient/allergen declaration lines
  // so ingredient-list "Salt 2 g" or "sugar 10%" is never mistaken for a nutrition row.
  const lines = rawText.split(/\r?\n/);
  const filtered: string[] = [];
  let inIngredientBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:ingredients?|allergen\s*(?:info|information|advice|declaration)?|contains?|may\s+contain)\s*[:.-]/i.test(trimmed)) {
      inIngredientBlock = true;
      continue;
    }
    if (inIngredientBlock) {
      if (!trimmed || /\b(?:per\s*100|energy|calories|protein|carbohydrate|sugars?|sodium|cholesterol|saturated|trans[-\s]?fat|dietary\s+fib(?:re|er)|nutrition|serving\s*size|mfg|mfd|pkd|exp|best\s*before|use\s*by|mrp)\b/i.test(trimmed)) {
        inIngredientBlock = false;
      } else {
        continue;
      }
    }
    filtered.push(line);
  }
  return filtered.join('\n');
}

type NutritionColumnKind = 'per_100g' | 'per_serving' | 'percent_rda';

function detectNutritionBasis(
  nutritionText: string
): { nutritionBasis: 'per_100g' | 'per_serving' | 'unknown'; nutritionBasisNote?: string } {
  const per100Re = /\bper\s*100\s*(?:g|gm|gms|grams?|ml|l)\b|\/\s*100\s*(?:g|ml)\b|\b100\s*(?:g|ml)\s*(?:\||:)/i;
  const perServingRe = /\bper\s*(?:serv(?:e|ing)|pack|pouch|sachet|biscuit|piece|unit|cup|bar|bottle|can)\b/i;

  if (per100Re.test(nutritionText)) return { nutritionBasis: 'per_100g' };
  if (perServingRe.test(nutritionText)) {
    return {
      nutritionBasis: 'per_serving',
      nutritionBasisNote: 'Label nutrition values appear to be stated per serving rather than per 100 g.',
    };
  }
  return { nutritionBasis: 'unknown' };
}

function hasSnapshotValues(snap?: NutritionValuesSnapshot): boolean {
  if (!snap) return false;
  return Object.values(snap).some((v) => typeof v === 'number' && Number.isFinite(v));
}

function mapNutrientLabelToKey(label: string): keyof NutritionValuesSnapshot | null {
  const cleaned = label.replace(/\(\s*(?:kcal|kj|mcg|mg|g|%)\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/\badded\s+sugars?\b/i.test(cleaned)) return 'addedSugar';
  if (/\btotal\s+sugars?\b|\bof\s+which\s+sugars?\b/i.test(cleaned)) return 'totalSugar';
  if (/\bsugars?\b/i.test(cleaned) && !/\badded\b/i.test(cleaned)) return 'totalSugar';
  if (/\bsodium\b/i.test(cleaned)) return 'sodiumMg';
  if (/\bsalt\b/i.test(cleaned)) return 'saltG';
  if (/\bsaturated\s*(?:fat(?:ty\s*acids?)?)?\b|\bsaturates\b/i.test(cleaned)) return 'saturatedFat';
  if (/\btrans[-\s]*fat(?:ty\s*acids?)?\b/i.test(cleaned)) return 'transFat';
  if (/\bcholesterol\b/i.test(cleaned)) return 'cholesterolMg';
  if (/\benergy\b|\bcalories\b/i.test(cleaned)) return 'caloriesKcal';
  if (/\bproteins?\b/i.test(cleaned)) return 'protein';
  if (/\b(?:dietary\s+)?fib(?:re|er)s?\b/i.test(cleaned)) return 'fibre';
  if (/\bcalcium\b/i.test(cleaned)) return 'calciumMg';
  if (/\biron\b/i.test(cleaned)) return 'ironMg';
  if (/\bpotassium\b/i.test(cleaned)) return 'potassiumMg';
  return null;
}

function isKnownNutrientRowLabel(line: string): boolean {
  if (/\d/.test(line.replace(/\(\s*(?:g|mg|mcg|kcal|kj|%)\s*\)/gi, ''))) return false;
  return (
    mapNutrientLabelToKey(line) !== null ||
    /^(?:total\s+)?(?:carbohydrate|carbs?|fat|lipids?|dietary\s+fib(?:re|er)|mufa|pufa|vitamins?|minerals?)\b/i.test(
      line.trim()
    )
  );
}

function classifyColumnHeaderCell(cell: string): NutritionColumnKind | null {
  const c = cell.trim();
  if (!c) return null;
  if (/%\s*(?:rda|dv|daily\s*value)\b|\brda\s*%|\b%\s*daily\b|\bdaily\s*value\s*%/i.test(c)) {
    return 'percent_rda';
  }
  if (/\bper\s*(?:serv(?:e|ing)|pack|pouch|sachet|biscuit|piece|unit|cup|bar|bottle|can)\b|\bserv(?:e|ing)\s*\(/i.test(c)) {
    return 'per_serving';
  }
  if (/\bper\s*100\s*(?:g|gm|gms|grams?|ml|l)\b|\/\s*100\s*(?:g|ml)\b|\b100\s*(?:g|ml)\b/i.test(c)) {
    return 'per_100g';
  }
  return null;
}

function splitTableLine(line: string): { cells: string[]; delimited: boolean } {
  if (line.includes('|')) {
    const raw = line.split('|').map((c) => c.trim());
    while (raw.length > 0 && raw[0] === '') raw.shift();
    while (raw.length > 0 && raw[raw.length - 1] === '') raw.pop();
    return { cells: raw, delimited: true };
  }
  if (line.includes('\t')) {
    return {
      cells: line
        .split(/\t+/)
        .map((c) => c.trim())
        .filter(Boolean),
      delimited: true,
    };
  }
  if (/\s{2,}/.test(line.trim())) {
    return {
      cells: line
        .trim()
        .split(/\s{2,}/)
        .map((c) => c.trim())
        .filter(Boolean),
      delimited: true,
    };
  }
  return { cells: [line.trim()], delimited: false };
}

function parseColumnHeaderLine(
  line: string
): { cols: NutritionColumnKind[]; labels: string[] } | null {
  const { cells, delimited } = splitTableLine(line);
  if (delimited && cells.length >= 2) {
    const found: Array<{ kind: NutritionColumnKind; label: string }> = [];
    for (const cell of cells) {
      const kind = classifyColumnHeaderCell(cell);
      if (kind) found.push({ kind, label: cell });
    }
    if (found.length >= 2) {
      return {
        cols: found.map((f) => f.kind),
        labels: found.map((f) => f.label),
      };
    }
  }

  // Handle single-space header rows such as "Nutrient Per Serve Per 100 g %RDA"
  const tokenRe =
    /%\s*(?:rda|dv|daily\s*value)\b|\brda\s*%|\bper\s*(?:serv(?:e|ing)|pack|pouch|sachet|biscuit|piece|unit|cup|bar|bottle|can)(?:\s*\([^)]{1,20}\))?|\bper\s*100\s*(?:g|gm|gms|grams?|ml|l)\b|\/\s*100\s*(?:g|ml)\b/gi;
  const matches: Array<{ index: number; end: number; kind: NutritionColumnKind; label: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    const kind = classifyColumnHeaderCell(m[0]);
    if (!kind) continue;
    const prev = matches[matches.length - 1];
    if (prev && m.index < prev.end) continue;
    matches.push({ index: m.index, end: m.index + m[0].length, kind, label: m[0].trim() });
  }
  if (matches.length >= 2) {
    return {
      cols: matches.map((f) => f.kind),
      labels: matches.map((f) => f.label),
    };
  }
  return null;
}

function detectColumnMajorNutrition(nutritionText: string): boolean {
  const lines = nutritionText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 6) return false;

  let labelOnlyLines = 0;
  let numericOnlyLines = 0;
  let alignedDataLines = 0;

  for (const line of lines) {
    if (/^(?:nutritional?\s+(?:information|facts|value|panel)|nutrition\s+(?:facts|information|table|panel)|approximate\s+composition)\b/i.test(line)) {
      continue;
    }
    if (parseColumnHeaderLine(line)) continue;
    if (/^(?:serving\s*size|servings?\s+per)\b/i.test(line)) continue;
    if (/^\*?\s*(?:%?\s*rda|based\s+on|reference\s+intake)/i.test(line)) continue;
    // Skip single-line header words like "Per 100 g" or "%RDA"
    if (classifyColumnHeaderCell(line) && !/^(?:energy|calories|protein|sugar|sodium|salt|fat|fibre|fiber|calcium|iron|potassium)\b/i.test(line)) {
      continue;
    }

    if (/^(?:<\s*)?[\d,]+(?:\.\d+)?\s*(?:%|kcal|kj|mcg|mg|g)?$/i.test(line)) {
      numericOnlyLines++;
    } else if (isKnownNutrientRowLabel(line)) {
      labelOnlyLines++;
    } else {
      const hasNutrient = mapNutrientLabelToKey(line) !== null || /\b(?:total\s+)?(?:carbohydrate|carbs?|total\s+fat)\b/i.test(line);
      const hasVal = /\d+(?:\.\d+)?/.test(line);
      if (hasNutrient && hasVal) alignedDataLines++;
    }
  }

  return labelOnlyLines >= 3 && numericOnlyLines >= 3 && alignedDataLines <= 1;
}

function parseCellQuantity(
  rawCell: string,
  nutrientKey: keyof NutritionValuesSnapshot | null,
  labelUnit?: string | null
): { value?: number; isPercent: boolean; isEmpty: boolean; unit?: string } {
  const cell = rawCell.trim();
  if (!cell || /^(?:-|–|—|nd|n\/a|nil|tr|trace|negligible)$/i.test(cell)) {
    return { isPercent: false, isEmpty: true };
  }
  if (/%/.test(cell)) {
    const pct = cell.match(/([\d,]+(?:\.\d+)?)\s*%/);
    return {
      value: pct ? parseNutrientNumber(pct[1]) : undefined,
      isPercent: true,
      isEmpty: !pct,
      unit: '%',
    };
  }
  // Handle "450 kcal / 1882 kJ" slash pairs on Energy rows
  if (nutrientKey === 'caloriesKcal') {
    const kcalMatch = cell.match(/([\d,]+(?:\.\d+)?)\s*kcal\b/i);
    if (kcalMatch) {
      return { value: parseNutrientNumber(kcalMatch[1]), isPercent: false, isEmpty: false, unit: 'kcal' };
    }
    if (/\bkj\b/i.test(cell) && !/\bkcal\b/i.test(cell)) {
      return { isPercent: false, isEmpty: true, unit: 'kJ' };
    }
  }

  const m = cell.match(/^(?:<\s*)?([\d,]+(?:\.\d+)?)\s*(kcal|kj|mcg|mg|g)?$/i);
  if (!m) {
    return { isPercent: false, isEmpty: true };
  }
  let val = parseNutrientNumber(m[1]);
  if (!Number.isFinite(val) || val < 0) return { isPercent: false, isEmpty: true };
  const unit = (m[2] ?? labelUnit ?? '').toLowerCase();

  if (nutrientKey === 'sodiumMg' || nutrientKey === 'cholesterolMg' || nutrientKey === 'calciumMg' || nutrientKey === 'potassiumMg') {
    if (unit === 'g') val *= 1000;
  } else if (nutrientKey === 'ironMg') {
    if (unit === 'g') val *= 1000;
    else if (unit === 'mcg') val *= 0.001;
  }
  return { value: val, isPercent: false, isEmpty: false, unit: unit || undefined };
}

function extractUnitFromRowLabel(label: string): string | undefined {
  const m = label.match(/\(\s*(kcal|kj|mcg|mg|g|%)\s*\)/i);
  return m ? m[1].toLowerCase() : undefined;
}

function extractValueTokensFromUnalignedRow(
  tail: string
): string[] {
  const tokens: string[] = [];
  const re =
    /(?:<\s*)?[\d,]+(?:\.\d+)?\s*(?:kcal|kj|mcg|mg|g|%)(?:\s*\/\s*[\d,]+(?:\.\d+)?\s*kj)?|(?:<\s*)?[\d,]+(?:\.\d+)?(?=\s|$)|(?<=^|\s)(?:-|–|—|ND|Nil)(?=\s|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tail)) !== null) {
    const t = m[0].trim();
    if (t) tokens.push(t);
  }
  return tokens;
}

function sanitizeSnapshot(snap: NutritionValuesSnapshot): {
  snapshot: NutritionValuesSnapshot;
  sugarMismatch: boolean;
  sodiumSource?: 'printed' | 'derived_from_salt';
} {
  const out: NutritionValuesSnapshot = { ...snap };
  let sugarMismatch = false;
  if (
    out.totalSugar !== undefined &&
    out.addedSugar !== undefined &&
    Number.isFinite(out.totalSugar) &&
    Number.isFinite(out.addedSugar) &&
    out.addedSugar > out.totalSugar
  ) {
    out.totalSugar = undefined;
    out.addedSugar = undefined;
    sugarMismatch = true;
  }
  let sodiumSource: 'printed' | 'derived_from_salt' | undefined;
  if (out.sodiumMg !== undefined && Number.isFinite(out.sodiumMg)) {
    sodiumSource = 'printed';
  } else if (out.saltG !== undefined && Number.isFinite(out.saltG)) {
    out.sodiumMg = Math.round(out.saltG * SALT_TO_SODIUM_MG * 10) / 10;
    sodiumSource = 'derived_from_salt';
  }
  return { snapshot: out, sugarMismatch, sodiumSource };
}

interface ParsedMultiColumnTable {
  detected: boolean;
  columns: string[];
  rows: NutritionTableRow[];
  per100g: NutritionValuesSnapshot;
  perServing: NutritionValuesSnapshot;
  percentRda: Record<string, number>;
  hasPer100gCol: boolean;
  hasPerServingCol: boolean;
  hasAmbiguousAlignment: boolean;
}

function parseMultiColumnNutritionTable(nutritionText: string): ParsedMultiColumnTable {
  const empty: ParsedMultiColumnTable = {
    detected: false,
    columns: [],
    rows: [],
    per100g: {},
    perServing: {},
    percentRda: {},
    hasPer100gCol: false,
    hasPerServingCol: false,
    hasAmbiguousAlignment: false,
  };

  const lines = nutritionText.split(/\r?\n/);
  let headerIdx = -1;
  let header: { cols: NutritionColumnKind[]; labels: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const candidate = parseColumnHeaderLine(trimmed);
    if (candidate) {
      headerIdx = i;
      header = candidate;
      break;
    }
  }
  if (!header || headerIdx < 0) return empty;

  const per100g: NutritionValuesSnapshot = {};
  const perServing: NutritionValuesSnapshot = {};
  const percentRda: Record<string, number> = {};
  const rows: NutritionTableRow[] = [];
  let hasAmbiguousAlignment = false;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (/^\*?\s*(?:%?\s*rda\s+(?:values?|based|calculated)|based\s+on\s+a?\s*2000)/i.test(trimmed)) break;
    if (/^(?:ingredients?|allergen|storage|manufactured|packed|marketed|best\s+before|use\s+by|exp|mfg|mfd)\b/i.test(trimmed)) break;
    if (/^(?:serving\s*size|servings?\s+per)\b/i.test(trimmed)) continue;

    const { cells, delimited } = splitTableLine(trimmed);
    let label = '';
    let valueCells: string[] = [];

    if (delimited && cells.length >= 2) {
      label = cells[0];
      valueCells = cells.slice(1);
    } else {
      const labelMatch = trimmed.match(/^([A-Za-z][A-Za-z\s(),/-]{1,40}?)(?=\s+(?:<\s*)?[\d-]|$)/);
      if (!labelMatch) continue;
      label = labelMatch[1].trim();
      const tail = trimmed.slice(labelMatch[0].length).trim();
      if (!tail) continue;
      valueCells = extractValueTokensFromUnalignedRow(tail);
    }

    const nutrientKey = mapNutrientLabelToKey(label);
    const labelUnit = extractUnitFromRowLabel(label);

    if (valueCells.length !== header.cols.length) {
      // Never guess which column a number belongs to when cell count disagrees with header count.
      hasAmbiguousAlignment = true;
      rows.push({
        label,
        unit: labelUnit ?? null,
        per100g: null,
        perServing: null,
        percentRda: null,
        sourceColumn: 'unknown',
      });
      continue;
    }

    const row: NutritionTableRow = {
      label,
      unit: labelUnit ?? null,
      per100g: null,
      perServing: null,
      percentRda: null,
      sourceColumn: header.cols.includes('per_100g')
        ? 'per_100g'
        : header.cols.includes('per_serving')
          ? 'per_serving'
          : header.cols.includes('percent_rda')
            ? 'percent_rda'
            : 'unknown',
    };

    for (let c = 0; c < header.cols.length; c++) {
      const colKind = header.cols[c];
      const parsed = parseCellQuantity(valueCells[c], nutrientKey, labelUnit);
      if (colKind === 'percent_rda' || parsed.isPercent) {
        if (parsed.value !== undefined && Number.isFinite(parsed.value)) {
          row.percentRda = parsed.value;
          const rdaKey = nutrientKey ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
          if (rdaKey) percentRda[rdaKey] = parsed.value;
        }
        continue;
      }
      if (parsed.isEmpty || parsed.value === undefined || !Number.isFinite(parsed.value)) continue;
      if (colKind === 'per_100g') {
        row.per100g = parsed.value;
        if (nutrientKey && parsed.unit !== '%') {
          per100g[nutrientKey] = parsed.value;
        }
      } else if (colKind === 'per_serving') {
        row.perServing = parsed.value;
        if (nutrientKey && parsed.unit !== '%') {
          perServing[nutrientKey] = parsed.value;
        }
      }
    }

    rows.push(row);
  }

  return {
    detected: true,
    columns: header.labels,
    rows,
    per100g,
    perServing,
    percentRda,
    hasPer100gCol: header.cols.includes('per_100g'),
    hasPerServingCol: header.cols.includes('per_serving'),
    hasAmbiguousAlignment,
  };
}

function extractFlatNutritionValues(nutritionText: string): {
  snapshot: NutritionValuesSnapshot;
  sugarMismatch: boolean;
  sodiumSource?: 'printed' | 'derived_from_salt';
} {
  let addedSugar: number | undefined;
  const added1 = nutritionText.match(/\badded\s+sugars?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const added2 = nutritionText.match(/\badded\s+sugars?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (added1) addedSugar = parseNutrientNumber(added1[1]);
  else if (added2) addedSugar = parseNutrientNumber(added2[1]);

  let totalSugar: number | undefined;
  const ts1 = nutritionText.match(/\btotal\s+sugars?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const ts2 = nutritionText.match(/\btotal\s+sugars?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  const ts3 = nutritionText.match(/\bof\s+which\s+sugars?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const withoutAddedSugar = nutritionText.replace(
    /\badded\s+sugars?\s*(?:\(\s*g\s*\))?\s*:?\s*[\d,]+(?:\.\d+)?\s*g?\b(?!\s*%)/gi,
    ' '
  );
  const ts4 = withoutAddedSugar.match(/\bsugars?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  const ts5 = withoutAddedSugar.match(/\bsugars?\s*:\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const ts6 = withoutAddedSugar.match(/\bsugars?\s+([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  if (ts1) totalSugar = parseNutrientNumber(ts1[1]);
  else if (ts2) totalSugar = parseNutrientNumber(ts2[1]);
  else if (ts3) totalSugar = parseNutrientNumber(ts3[1]);
  else if (ts4) totalSugar = parseNutrientNumber(ts4[1]);
  else if (ts5) totalSugar = parseNutrientNumber(ts5[1]);
  else if (ts6) totalSugar = parseNutrientNumber(ts6[1]);

  let sodiumMg: number | undefined;
  const nUnitAfter = nutritionText.match(/\bsodium\s*:?\s*([\d,]+(?:\.\d+)?)\s*(mg|g)\b(?!\s*%)/i);
  const nUnitHeader = nutritionText.match(/\bsodium\s*\(\s*(mg|g)\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (nUnitAfter) {
    sodiumMg = parseNutrientNumber(nUnitAfter[1]) * (nUnitAfter[2].toLowerCase() === 'g' ? 1000 : 1);
  } else if (nUnitHeader) {
    sodiumMg = parseNutrientNumber(nUnitHeader[2]) * (nUnitHeader[1].toLowerCase() === 'g' ? 1000 : 1);
  }

  let saltG: number | undefined;
  const saltAfter = nutritionText.match(/\bsalt\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const saltHeader = nutritionText.match(/\bsalt\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (saltAfter) saltG = parseNutrientNumber(saltAfter[1]);
  else if (saltHeader) saltG = parseNutrientNumber(saltHeader[1]);

  let saturatedFat: number | undefined;
  const sfStrict = nutritionText.match(/(?:saturated\s*(?:fat(?:ty\s*acids?)?)?|saturates)\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const sfHeader = nutritionText.match(/(?:saturated\s*(?:fat(?:ty\s*acids?)?)?|saturates)\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (sfStrict) saturatedFat = parseNutrientNumber(sfStrict[1]);
  else if (sfHeader) saturatedFat = parseNutrientNumber(sfHeader[1]);

  let transFat: number | undefined;
  const tf1 = nutritionText.match(/\btrans[-\s]+fat(?:ty\s*acids?)?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const tfHeader = nutritionText.match(/\btrans[-\s]+fat(?:ty\s*acids?)?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  const tfMatch = tf1 ?? tfHeader;
  if (tfMatch) {
    const parsedTf = parseNutrientNumber(tfMatch[1]);
    if (Number.isFinite(parsedTf) && parsedTf >= 0) transFat = parsedTf;
  }

  let cholesterolMg: number | undefined;
  const ch1 = nutritionText.match(/cholesterol\s*:?\s*([\d,]+(?:\.\d+)?)\s*(mg|g)\b(?!\s*%)/i);
  const chHeader = nutritionText.match(/cholesterol\s*\(\s*(mg|g)\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (ch1) cholesterolMg = parseNutrientNumber(ch1[1]) * (ch1[2].toLowerCase() === 'g' ? 1000 : 1);
  else if (chHeader) cholesterolMg = parseNutrientNumber(chHeader[2]) * (chHeader[1].toLowerCase() === 'g' ? 1000 : 1);

  let caloriesKcal: number | undefined;
  const cal1 = nutritionText.match(/(?:energy|calories)\s*(?:\(\s*kcal\s*\))?\s*:?\s*([\d,]+(?:\.\d+)?)\s*kcal\b(?!\s*%)/i);
  const calHeader = nutritionText.match(/(?:energy|calories)\s*\(\s*kcal\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (cal1) caloriesKcal = parseNutrientNumber(cal1[1]);
  else if (calHeader) caloriesKcal = parseNutrientNumber(calHeader[1]);

  let protein: number | undefined;
  const pr1 = nutritionText.match(/\bproteins?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const prHeader = nutritionText.match(/\bproteins?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (pr1) protein = parseNutrientNumber(pr1[1]);
  else if (prHeader) protein = parseNutrientNumber(prHeader[1]);

  let fibre: number | undefined;
  const fb1 = nutritionText.match(/(?:dietary\s+)?fib(?:re|er)s?\s*:?\s*([\d,]+(?:\.\d+)?)\s*g\b(?!\s*%)/i);
  const fbHeader = nutritionText.match(/(?:dietary\s+)?fib(?:re|er)s?\s*\(\s*g\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (fb1) fibre = parseNutrientNumber(fb1[1]);
  else if (fbHeader) fibre = parseNutrientNumber(fbHeader[1]);

  let calciumMg: number | undefined;
  const ca1 = nutritionText.match(/\bcalcium\s*:?\s*([\d,]+(?:\.\d+)?)\s*(mg|g)\b(?!\s*%)/i);
  const caHeader = nutritionText.match(/\bcalcium\s*\(\s*(mg|g)\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (ca1) calciumMg = parseNutrientNumber(ca1[1]) * (ca1[2].toLowerCase() === 'g' ? 1000 : 1);
  else if (caHeader) calciumMg = parseNutrientNumber(caHeader[2]) * (caHeader[1].toLowerCase() === 'g' ? 1000 : 1);

  let ironMg: number | undefined;
  const fe1 = nutritionText.match(/\biron\s*:?\s*([\d,]+(?:\.\d+)?)\s*(mg|mcg|g)\b(?!\s*%)/i);
  if (fe1) {
    const unit = fe1[2].toLowerCase();
    ironMg = parseNutrientNumber(fe1[1]) * (unit === 'g' ? 1000 : unit === 'mcg' ? 0.001 : 1);
  }

  let potassiumMg: number | undefined;
  const k1 = nutritionText.match(/\bpotassium\s*:?\s*([\d,]+(?:\.\d+)?)\s*(mg|g)\b(?!\s*%)/i);
  const kHeader = nutritionText.match(/\bpotassium\s*\(\s*(mg|g)\s*\)\s*:?\s*([\d,]+(?:\.\d+)?)\b(?!\s*%)(?!\s*(?:rda|dv)\b)/i);
  if (k1) potassiumMg = parseNutrientNumber(k1[1]) * (k1[2].toLowerCase() === 'g' ? 1000 : 1);
  else if (kHeader) potassiumMg = parseNutrientNumber(kHeader[2]) * (kHeader[1].toLowerCase() === 'g' ? 1000 : 1);

  return sanitizeSnapshot({
    totalSugar,
    addedSugar,
    sodiumMg,
    saltG,
    saturatedFat,
    transFat,
    cholesterolMg,
    caloriesKcal,
    protein,
    fibre,
    calciumMg,
    ironMg,
    potassiumMg,
  });
}

interface ParsedNutrition {
  sugar?: number;
  totalSugar?: number;
  addedSugar?: number;
  sugarMismatch?: boolean;
  sodiumMg?: number;
  saltG?: number;
  sodiumSource?: 'printed' | 'derived_from_salt';
  nutritionBasis: 'per_100g' | 'per_serving' | 'unknown';
  nutritionBasisNote?: string;
  nutritionColumns?: string[];
  nutritionRows?: NutritionTableRow[];
  nutritionPerServing?: NutritionValuesSnapshot;
  nutritionPercentRda?: Record<string, number>;
  columnMajor?: boolean;
  tableAmbiguous?: boolean;
  saturatedFat?: number;
  transFat?: number;
  cholesterolMg?: number;
  caloriesKcal?: number;
  protein?: number;
  fibre?: number;
  calciumMg?: number;
  ironMg?: number;
  potassiumMg?: number;
  servingSizeText?: string;
}

function extractNutrition(rawText: string): ParsedNutrition {
  const nutritionText = isolateNutritionText(rawText);
  let servingSizeText: string | undefined;
  const srv1 = nutritionText.match(/\bserving\s*size\s*:?\s*([^\n,;]{2,40})/i) ?? rawText.match(/\bserving\s*size\s*:?\s*([^\n,;]{2,40})/i);
  if (srv1) servingSizeText = srv1[1].trim();

  // 1. Reject misaligned column-major OCR rather than guessing column assignments.
  if (detectColumnMajorNutrition(nutritionText)) {
    return {
      nutritionBasis: 'unknown',
      nutritionBasisNote:
        'Nutrition table layout appears misaligned (column-major OCR); verify values directly on the physical pack.',
      columnMajor: true,
      tableAmbiguous: true,
      servingSizeText,
    };
  }

  // 2. Column-aware multi-column table parsing (handles any column order).
  const table = parseMultiColumnNutritionTable(nutritionText);
  if (table.detected) {
    const clean100 = sanitizeSnapshot(table.per100g);
    const cleanSrv = sanitizeSnapshot(table.perServing);
    const has100 = hasSnapshotValues(clean100.snapshot);
    const hasSrv = hasSnapshotValues(cleanSrv.snapshot);
    const nutritionBasis: ParsedNutrition['nutritionBasis'] =
      has100 || (table.hasPer100gCol && !hasSrv)
        ? 'per_100g'
        : hasSrv
          ? 'per_serving'
          : 'unknown';
    const nutritionBasisNote =
      table.hasAmbiguousAlignment
        ? 'One or more nutrition table rows had unclear column alignment and were left blank.'
        : nutritionBasis === 'per_serving'
          ? 'Label nutrition values appear to be stated per serving rather than per 100 g.'
          : nutritionBasis === 'unknown'
            ? 'Nutrition column basis could not be verified from the table header.'
            : undefined;

    return {
      sugar: clean100.snapshot.totalSugar,
      totalSugar: clean100.snapshot.totalSugar,
      addedSugar: clean100.snapshot.addedSugar,
      sugarMismatch: clean100.sugarMismatch || cleanSrv.sugarMismatch,
      sodiumMg: clean100.snapshot.sodiumMg,
      saltG: clean100.snapshot.saltG,
      sodiumSource: clean100.sodiumSource,
      nutritionBasis,
      nutritionBasisNote,
      nutritionColumns: table.columns,
      nutritionRows: table.rows,
      ...(hasSrv ? { nutritionPerServing: cleanSrv.snapshot } : {}),
      ...(Object.keys(table.percentRda).length > 0 ? { nutritionPercentRda: table.percentRda } : {}),
      tableAmbiguous: table.hasAmbiguousAlignment,
      saturatedFat: clean100.snapshot.saturatedFat,
      transFat: clean100.snapshot.transFat,
      cholesterolMg: clean100.snapshot.cholesterolMg,
      caloriesKcal: clean100.snapshot.caloriesKcal,
      protein: clean100.snapshot.protein,
      fibre: clean100.snapshot.fibre,
      calciumMg: clean100.snapshot.calciumMg,
      ironMg: clean100.snapshot.ironMg,
      potassiumMg: clean100.snapshot.potassiumMg,
      servingSizeText,
    };
  }

  // 3. Single-column table fallback (never infers basis from unrelated fullText).
  const { nutritionBasis, nutritionBasisNote } = detectNutritionBasis(nutritionText);
  const flat = extractFlatNutritionValues(nutritionText);

  if (nutritionBasis === 'per_serving') {
    const hasSrv = hasSnapshotValues(flat.snapshot);
    return {
      sugarMismatch: flat.sugarMismatch,
      nutritionBasis,
      nutritionBasisNote,
      ...(hasSrv ? { nutritionPerServing: flat.snapshot } : {}),
      servingSizeText,
    };
  }

  return {
    sugar: flat.snapshot.totalSugar,
    totalSugar: flat.snapshot.totalSugar,
    addedSugar: flat.snapshot.addedSugar,
    sugarMismatch: flat.sugarMismatch,
    sodiumMg: flat.snapshot.sodiumMg,
    saltG: flat.snapshot.saltG,
    sodiumSource: flat.sodiumSource,
    nutritionBasis,
    nutritionBasisNote,
    saturatedFat: flat.snapshot.saturatedFat,
    transFat: flat.snapshot.transFat,
    cholesterolMg: flat.snapshot.cholesterolMg,
    caloriesKcal: flat.snapshot.caloriesKcal,
    protein: flat.snapshot.protein,
    fibre: flat.snapshot.fibre,
    calciumMg: flat.snapshot.calciumMg,
    ironMg: flat.snapshot.ironMg,
    potassiumMg: flat.snapshot.potassiumMg,
    servingSizeText,
  };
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

  const {
    sugar,
    totalSugar,
    addedSugar,
    sugarMismatch,
    sodiumMg,
    saltG,
    sodiumSource,
    nutritionBasis,
    nutritionBasisNote,
    nutritionColumns,
    nutritionRows,
    nutritionPerServing,
    nutritionPercentRda,
    saturatedFat,
    transFat,
    cholesterolMg,
    caloriesKcal,
    protein,
    fibre,
    calciumMg,
    ironMg,
    potassiumMg,
    servingSizeText,
  } = extractNutrition(normalized);
  const rawDeclaredTerms = declaredSection
    ? declaredSection.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean)
    : [];
  const rawMayTerms = maySection
    ? maySection.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean)
    : [];
  const warnings: string[] = [];
  if (sugarMismatch) {
    warnings.push('Added sugars exceeded total sugars on the label; verify the nutrition table on the physical pack.');
  } else if (sugar === undefined && nutritionBasis !== 'per_serving' && HIGH_SUGAR_TERMS.some((t) => lower.includes(t))) {
    warnings.push('Contains multiple sugar sources, but no clear sugar value was found on the label.');
  }
  if (sodiumMg === undefined && nutritionBasis !== 'per_serving' && SODIUM_TERMS.some((t) => lower.includes(t))) {
    warnings.push('Contains salt or sodium sources, but no clear value was found on the label.');
  }

  const expiry = parseExpiry(rawText);
  const mrp = parseMrp(rawText);
  const manufacturingDate =
    extractManufacturingDate(expiry.candidates) ?? extractManufacturingDateFromText(rawText);
  const printedShelfLife = parseShelfLife(rawText);
  const calcShelfLife = printedShelfLife
    ? undefined
    : calculateShelfLifeFromDates(manufacturingDate, expiry);
  const shelfLife = printedShelfLife ?? calcShelfLife?.text;
  const shelfLifeSource: ExtractedLabel['shelfLifeSource'] = printedShelfLife
    ? 'printed'
    : calcShelfLife
      ? 'calculated'
      : undefined;
  const shelfLifeBasis = calcShelfLife?.basis;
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
    rawDeclaredTerms,
    rawMayTerms,
    flags,
    additives: extractAdditives(normalized),
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    ...(shelfLifeSource ? { shelfLifeSource } : {}),
    ...(shelfLifeBasis ? { shelfLifeBasis } : {}),
    sugarPer100g: sugar,
    ...(totalSugar !== undefined ? { totalSugarPer100g: totalSugar } : {}),
    ...(addedSugar !== undefined ? { addedSugarPer100g: addedSugar } : {}),
    sodiumMgPer100g: sodiumMg,
    ...(saltG !== undefined ? { saltGPer100g: saltG } : {}),
    ...(sodiumSource ? { sodiumSource } : {}),
    ...(nutritionBasis !== 'unknown' ? { nutritionBasis } : {}),
    ...(nutritionBasisNote ? { nutritionBasisNote } : {}),
    ...(nutritionColumns && nutritionColumns.length > 0 ? { nutritionColumns } : {}),
    ...(nutritionRows && nutritionRows.length > 0 ? { nutritionRows } : {}),
    ...(nutritionPerServing ? { nutritionPerServing } : {}),
    ...(nutritionPercentRda ? { nutritionPercentRda } : {}),
    saturatedFatPer100g: saturatedFat,
    transFatPer100g: transFat,
    cholesterolMgPer100g: cholesterolMg,
    caloriesKcalPer100g: caloriesKcal,
    proteinPer100g: protein,
    fibrePer100g: fibre,
    calciumMgPer100g: calciumMg,
    ironMgPer100g: ironMg,
    potassiumMgPer100g: potassiumMg,
    servingSizeText,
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

  const additives = dedupeAdditives(perPhoto.flatMap((p) => p.label.additives)).slice(0, 14);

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
    const withIsos = detectedExpiries.map((d) => d.expiry.iso).filter((v): v is string => Boolean(v));
    const hasIsoConflict =
      withIsos.length > 1 && withIsos.some((iso) => !areExpiryIsosCompatible(withIsos[0], iso));
    const anyUncertain = detectedExpiries.some((d) => d.expiry.status === 'uncertain');

    if (hasIsoConflict) {
      const texts = dedupePreserveOrder(
        detectedExpiries.map((d) => String(d.expiry.text ?? d.expiry.iso ?? '')).filter(Boolean)
      );
      expiry = {
        status: 'uncertain',
        labelType: 'conflict',
        text: texts.join(' / '),
        note: 'Different dates were read across the uploaded photos. Check the physical pack directly.',
      };
    } else if (anyUncertain) {
      // Never let another photo's "expired" verdict silence an uncertain/ambiguous date reading.
      const uncertainItem =
        detectedExpiries
          .filter((d) => d.expiry.status === 'uncertain')
          .sort((a, b) => b.conf - a.conf)[0];
      expiry = uncertainItem.expiry;
    } else {
      const statusRank: Record<ExtractedLabel['expiry']['status'], number> = {
        expired: 4,
        soon: 3,
        ok: 2,
        uncertain: 1,
        unknown: 0,
      };
      detectedExpiries.sort(
        (a, b) =>
          (b.expiry.precision === 'day' ? 1 : 0) - (a.expiry.precision === 'day' ? 1 : 0) ||
          statusRank[b.expiry.status] - statusRank[a.expiry.status] ||
          b.conf - a.conf
      );
      expiry = detectedExpiries[0].expiry;
    }
  }

  const rawDeclaredTerms = dedupePreserveOrder(perPhoto.flatMap((p) => p.label.rawDeclaredTerms ?? []));
  const rawMayTerms = dedupePreserveOrder(perPhoto.flatMap((p) => p.label.rawMayTerms ?? []));
  const per100gPhotos = perPhoto.filter((p) => p.label.nutritionBasis === 'per_100g');
  const unknownBasisPhotos = perPhoto.filter(
    (p) => !p.label.nutritionBasis || p.label.nutritionBasis === 'unknown'
  );
  // Prefer verified per_100g photos; never mix per_serving values into per_100g slots.
  const nutritionSourcePhotos =
    per100gPhotos.length > 0 ? per100gPhotos : unknownBasisPhotos;
  const sugarPer100g = nutritionSourcePhotos.find((p) => p.label.sugarPer100g !== undefined)?.label.sugarPer100g;
  const totalSugarPer100g = nutritionSourcePhotos.find((p) => p.label.totalSugarPer100g !== undefined)?.label.totalSugarPer100g;
  const addedSugarPer100g = nutritionSourcePhotos.find((p) => p.label.addedSugarPer100g !== undefined)?.label.addedSugarPer100g;
  const sodiumSourceEntry = nutritionSourcePhotos.find((p) => p.label.sodiumMgPer100g !== undefined);
  const sodiumMgPer100g = sodiumSourceEntry?.label.sodiumMgPer100g;
  const sodiumSource = sodiumSourceEntry?.label.sodiumSource;
  const saltGPer100g = nutritionSourcePhotos.find((p) => p.label.saltGPer100g !== undefined)?.label.saltGPer100g;
  const basisEntry =
    per100gPhotos[0] ?? perPhoto.find((p) => p.label.nutritionBasis && p.label.nutritionBasis !== 'unknown');
  const nutritionBasis = basisEntry?.label.nutritionBasis;
  const nutritionBasisNote = basisEntry?.label.nutritionBasisNote;
  const tableEntry = perPhoto.find((p) => p.label.nutritionRows && p.label.nutritionRows.length > 0);
  const nutritionColumns = tableEntry?.label.nutritionColumns;
  const nutritionRows = tableEntry?.label.nutritionRows;
  const nutritionPerServing = perPhoto.find((p) => p.label.nutritionPerServing)?.label.nutritionPerServing;
  const nutritionPercentRda = perPhoto.find((p) => p.label.nutritionPercentRda)?.label.nutritionPercentRda;
  const saturatedFatPer100g = nutritionSourcePhotos.find((p) => p.label.saturatedFatPer100g !== undefined)?.label.saturatedFatPer100g;
  const transFatPer100g = nutritionSourcePhotos.find((p) => p.label.transFatPer100g !== undefined)?.label.transFatPer100g;
  const cholesterolMgPer100g = nutritionSourcePhotos.find((p) => p.label.cholesterolMgPer100g !== undefined)?.label.cholesterolMgPer100g;
  const caloriesKcalPer100g = nutritionSourcePhotos.find((p) => p.label.caloriesKcalPer100g !== undefined)?.label.caloriesKcalPer100g;
  const proteinPer100g = nutritionSourcePhotos.find((p) => p.label.proteinPer100g !== undefined)?.label.proteinPer100g;
  const fibrePer100g = nutritionSourcePhotos.find((p) => p.label.fibrePer100g !== undefined)?.label.fibrePer100g;
  const calciumMgPer100g = nutritionSourcePhotos.find((p) => p.label.calciumMgPer100g !== undefined)?.label.calciumMgPer100g;
  const ironMgPer100g = nutritionSourcePhotos.find((p) => p.label.ironMgPer100g !== undefined)?.label.ironMgPer100g;
  const potassiumMgPer100g = nutritionSourcePhotos.find((p) => p.label.potassiumMgPer100g !== undefined)?.label.potassiumMgPer100g;
  const servingSizeText = perPhoto.find((p) => p.label.servingSizeText !== undefined)?.label.servingSizeText;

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
    extractManufacturingDate(expiry.candidates) ??
    extractManufacturingDateFromText(combinedRawText);
  const printedShelfLife =
    perPhoto
      .filter((p) => p.label.shelfLifeSource === 'printed' && p.label.shelfLife)
      .map((p) => p.label.shelfLife)[0] ?? parseShelfLife(combinedRawText);
  const calcShelfLife = printedShelfLife
    ? undefined
    : calculateShelfLifeFromDates(manufacturingDate, expiry);
  const shelfLife = printedShelfLife ?? calcShelfLife?.text;
  const shelfLifeSource: ExtractedLabel['shelfLifeSource'] = printedShelfLife
    ? 'printed'
    : calcShelfLife
      ? 'calculated'
      : undefined;
  const shelfLifeBasis = calcShelfLife?.basis;

  return {
    ingredients,
    declaredContains,
    mayContain,
    rawDeclaredTerms,
    rawMayTerms,
    flags,
    additives: additives.slice(0, 12),
    additivesReliable,
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    ...(shelfLifeSource ? { shelfLifeSource } : {}),
    ...(shelfLifeBasis ? { shelfLifeBasis } : {}),
    sugarPer100g,
    ...(totalSugarPer100g !== undefined ? { totalSugarPer100g } : {}),
    ...(addedSugarPer100g !== undefined ? { addedSugarPer100g } : {}),
    sodiumMgPer100g,
    ...(saltGPer100g !== undefined ? { saltGPer100g } : {}),
    ...(sodiumSource ? { sodiumSource } : {}),
    ...(nutritionBasis ? { nutritionBasis } : {}),
    ...(nutritionBasisNote ? { nutritionBasisNote } : {}),
    ...(nutritionColumns && nutritionColumns.length > 0 ? { nutritionColumns } : {}),
    ...(nutritionRows && nutritionRows.length > 0 ? { nutritionRows } : {}),
    ...(nutritionPerServing ? { nutritionPerServing } : {}),
    ...(nutritionPercentRda ? { nutritionPercentRda } : {}),
    saturatedFatPer100g,
    transFatPer100g,
    cholesterolMgPer100g,
    caloriesKcalPer100g,
    proteinPer100g,
    fibrePer100g,
    calciumMgPer100g,
    ironMgPer100g,
    potassiumMgPer100g,
    servingSizeText,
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
  i18nParams?: Record<string, string | number>,
  meta?: {
    classification?: FindingClassification;
    responsibleItem?: string;
    evidence?: string;
    evidenceSource?: FindingEvidenceSource;
    ruleName?: string;
    customEntryId?: string;
  }
): Finding {
  return {
    id: 'f' + ++findingSeq,
    level,
    title,
    detail,
    ...(i18nKey ? { i18nKey, i18nParams } : {}),
    ...(meta ?? {}),
  };
}

function sanitizeForExtendedRuleMatching(text: string, mode: 'eggs' | 'tree_nuts' | 'general'): string {
  let cleaned = sanitizeForAllergenMatching(text);
  if (mode === 'eggs') {
    cleaned = cleaned.replace(/\b(?:eggplant|eggetarian|eggless|egg[-\s]+free)\b/g, ' ');
  } else if (mode === 'tree_nuts') {
    cleaned = cleaned
      .replace(/\b(?:coconut|nutmeg|butternut|doughnut|donut|water\s+chestnut|peanut|peanuts|groundnut|nut[-\s]+free)\b/g, ' ');
  } else {
    cleaned = cleaned.replace(/\b(?:eggplant|nutmeg|butternut)\b/g, ' ');
  }
  return cleaned;
}

function hasTermMatchWithInflection(cleanedText: string, term: string): boolean {
  const lower = term.trim().toLowerCase();
  if (!lower) return false;
  if (hasWordMatch(cleanedText, lower)) return true;
  if (!lower.includes(' ') && lower.length >= 4) {
    const termSing = singularizeFoodWord(lower);
    if (termSing !== lower && hasWordMatch(cleanedText, termSing)) return true;
    const words = cleanedText.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
    for (const w of words) {
      if (singularizeFoodWord(w) === termSing) return true;
    }
  }
  return false;
}

function findMatchingTokens(
  tokens: string[],
  terms: string[],
  mode: 'eggs' | 'tree_nuts' | 'general' = 'general',
  allowInflection = false
): string[] {
  const matched: string[] = [];
  for (const token of tokens) {
    const cleaned = sanitizeForExtendedRuleMatching(token, mode);
    if (
      terms.some((term) =>
        allowInflection ? hasTermMatchWithInflection(cleaned, term) : hasWordMatch(cleaned, term)
      )
    ) {
      matched.push(token);
    }
  }
  return dedupePreserveOrder(matched);
}

function inferProductCategoryTags(
  productName?: string,
  productCategories?: string[],
  offCategories?: string[]
): string[] {
  const tags: string[] = [];
  const pushClean = (raw: string) => {
    const cleaned = raw.replace(/^[a-z]{2}:/i, '').replace(/[-_]+/g, ' ').trim();
    if (cleaned.length >= 2) tags.push(cleaned);
  };
  for (const c of productCategories ?? []) pushClean(c);
  for (const c of offCategories ?? []) pushClean(c);

  const nameLower = (productName ?? '').toLowerCase();
  if (/\b(?:pickles?|pickled|achaar|achar|uppinakayi|oorugai)\b/i.test(nameLower)) {
    tags.push('Pickle');
  }
  return dedupePreserveOrder(tags);
}

function findFirstTermMatch(
  text: string,
  terms: string[],
  mode: 'eggs' | 'tree_nuts' | 'general' = 'general'
): string | null {
  const cleaned = sanitizeForExtendedRuleMatching(text, mode);
  for (const term of terms) {
    if (hasTermMatchWithInflection(cleaned, term)) return term;
  }
  return null;
}

function getLabelNutrientValue(label: ExtractedLabel, nutrient: NutrientMetricKey): number | undefined {
  switch (nutrient) {
    case 'sugar':
      return label.sugarPer100g;
    case 'sodium':
      return label.sodiumMgPer100g;
    case 'saturated_fat':
      return label.saturatedFatPer100g;
    case 'cholesterol':
      return label.cholesterolMgPer100g;
    case 'calories':
      return label.caloriesKcalPer100g;
    case 'protein':
      return label.proteinPer100g;
    case 'fibre':
      return label.fibrePer100g;
  }
}

export function evaluateNutritionalBenefits(
  label: ExtractedLabel,
  ocrConfidence?: number
): NutritionalBenefitsReport {
  const dataReliable = ocrConfidence === undefined || ocrConfidence >= 55;
  const basis: 'per_100g' | 'per_serving' | 'unknown' = label.nutritionBasis ?? 'unknown';
  const items: NutritionalBenefitItem[] = [];

  // Never apply per-100g benefit thresholds to per-serving or unverified-basis values.
  if (basis !== 'per_100g') {
    const missingOrUnreliableNoteKey = !dataReliable
      ? 'results.nutritionalBenefits.lowClarityLimitation'
      : basis === 'per_serving'
        ? 'results.nutritionalBenefits.perServingNotScored'
        : 'results.nutritionalBenefits.basisUnclearLimitation';
    return {
      items: [],
      basis,
      ...(label.servingSizeText ? { servingSizeText: label.servingSizeText } : {}),
      dataReliable,
      missingOrUnreliableNoteKey,
    };
  }

  const classifyTier = (val: number, richThreshold: number, sourceThreshold: number): NutritionalBenefitTier =>
    val >= richThreshold ? 'rich' : val >= sourceThreshold ? 'source' : 'present';

  if (typeof label.proteinPer100g === 'number' && label.proteinPer100g > 0) {
    items.push({
      nutrient: 'protein',
      value: Math.round(label.proteinPer100g * 10) / 10,
      unit: 'g',
      basis: 'per_100g',
      tier: classifyTier(label.proteinPer100g, 10, 5),
      roleKey: 'results.nutritionalBenefits.roles.protein',
    });
  }

  if (typeof label.fibrePer100g === 'number' && label.fibrePer100g > 0) {
    items.push({
      nutrient: 'fibre',
      value: Math.round(label.fibrePer100g * 10) / 10,
      unit: 'g',
      basis: 'per_100g',
      tier: classifyTier(label.fibrePer100g, 6, 3),
      roleKey: 'results.nutritionalBenefits.roles.fibre',
    });
  }

  if (typeof label.calciumMgPer100g === 'number' && label.calciumMgPer100g > 0) {
    items.push({
      nutrient: 'calcium',
      value: Math.round(label.calciumMgPer100g * 10) / 10,
      unit: 'mg',
      basis: 'per_100g',
      tier: classifyTier(label.calciumMgPer100g, 240, 120),
      roleKey: 'results.nutritionalBenefits.roles.calcium',
    });
  }

  if (typeof label.ironMgPer100g === 'number' && label.ironMgPer100g > 0) {
    items.push({
      nutrient: 'iron',
      value: Math.round(label.ironMgPer100g * 10) / 10,
      unit: 'mg',
      basis: 'per_100g',
      tier: classifyTier(label.ironMgPer100g, 4.2, 2.1),
      roleKey: 'results.nutritionalBenefits.roles.iron',
    });
  }

  if (typeof label.potassiumMgPer100g === 'number' && label.potassiumMgPer100g > 0) {
    items.push({
      nutrient: 'potassium',
      value: Math.round(label.potassiumMgPer100g * 10) / 10,
      unit: 'mg',
      basis: 'per_100g',
      tier: classifyTier(label.potassiumMgPer100g, 600, 300),
      roleKey: 'results.nutritionalBenefits.roles.potassium',
    });
  }

  const missingOrUnreliableNoteKey = !dataReliable
    ? 'results.nutritionalBenefits.lowClarityLimitation'
    : items.length === 0
      ? 'results.nutritionalBenefits.missingDataLimitation'
      : undefined;

  return {
    items,
    basis,
    ...(label.servingSizeText ? { servingSizeText: label.servingSizeText } : {}),
    dataReliable,
    ...(missingOrUnreliableNoteKey ? { missingOrUnreliableNoteKey } : {}),
  };
}

export interface AssessContext {
  productName?: string;
  productCategories?: string[];
  offCategories?: string[];
}

export function assess(
  label: ExtractedLabel,
  profile: Profile,
  ocrConfidence?: number,
  context?: AssessContext
): { findings: Finding[]; verdict: Verdict } {
  const findings: Finding[] = [];
  const effectiveDiets = getEffectiveDiets(profile);
  const effectiveHealth = getEffectiveHealthConditions(profile);
  const customEntries = getCustomProfileEntries(profile);

  const allergies = new Set(profile.allergies);
  const diets = new Set<ExtendedDietId>(effectiveDiets);
  const health = new Set(effectiveHealth);
  const reportedMissingNutrients = new Set<NutrientMetricKey>();

  const declaredTokens = dedupePreserveOrder([
    ...(label.rawDeclaredTerms ?? []),
    ...label.flags.filter((fl) => fl.source === 'declared').map((fl) => fl.ingredient),
  ]);
  const mayTokens = dedupePreserveOrder([
    ...(label.rawMayTerms ?? []),
    ...label.flags.filter((fl) => fl.source === 'traces').map((fl) => fl.ingredient),
  ]);

  // 1. Predefined 4 Allergies (Milk, Soy, Peanuts, Gluten)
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

      const responsible =
        summary.ingredients.length > 0
          ? summary.ingredients.join(', ')
          : summary.declared.join(', ');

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
          },
          {
            classification: 'allergy_match',
            responsibleItem: responsible,
            evidence: evidenceParts.join('. '),
            evidenceSource: summary.declared.length > 0 ? 'declared_notice' : 'ingredient_list',
            ruleName: labelName,
          }
        )
      );
      continue;
    }

    if (summary.precautionary.length > 0) {
      const notice = summary.precautionary.join(', ');
      findings.push(
        f(
          'caution',
          'Precautionary statement: May contain ' + labelName.toLowerCase(),
          'The packaging carries a precautionary notice ("' +
            notice +
            '") for ' +
            labelName.toLowerCase() +
            ', which matches your allergy profile. This is not a confirmed ingredient, but cross-contamination can occur on shared lines.',
          'finding.allergen_precautionary',
          {
            allergen: summary.allergen,
            notice,
          },
          {
            classification: 'allergy_match',
            responsibleItem: labelName,
            evidence: notice,
            evidenceSource: 'may_contain_notice',
            ruleName: labelName,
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
        },
        {
          classification: 'allergy_match',
          responsibleItem: flag.ingredient,
          evidence: flag.ingredient,
          evidenceSource: 'ingredient_list',
          ruleName: labelName,
        }
      )
    );
  }

  // 2. Predefined 3 Dietary Preferences (Vegan, Lactose-free, Gluten-free)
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
          { items },
          {
            classification: 'dietary_conflict',
            responsibleItem: items,
            evidence: items,
            evidenceSource: 'ingredient_list',
            ruleName: 'Vegan',
          }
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
          { items: reasons },
          {
            classification: 'dietary_conflict',
            responsibleItem: reasons,
            evidence: reasons,
            evidenceSource: 'ingredient_list',
            ruleName: 'Lactose-free',
          }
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
          { items: reasons },
          {
            classification: 'dietary_conflict',
            responsibleItem: reasons,
            evidence: reasons,
            evidenceSource: 'ingredient_list',
            ruleName: 'Gluten-free',
          }
        )
      );
    }
  }

  // 3. Expiry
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
        'finding.expiry_unknown',
        undefined,
        {
          classification: 'insufficient_info',
          evidenceSource: 'missing_data',
        }
      )
    );
  }

  // 4. Predefined 3 Health Focus Conditions (Diabetes, Hypertension, Heart disease) — non-diagnostic
  const sugarWarning = label.warnings.find((w) => w.toLowerCase().includes('sugar'));
  const sodiumWarning = label.warnings.find((w) => w.toLowerCase().includes('sodium') || w.toLowerCase().includes('salt'));

  if (health.has('diabetes')) {
    if (label.sugarPer100g !== undefined) {
      if (label.sugarPer100g > 22.5) {
        findings.push(
          f(
            'danger',
            'High sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'Above the 22.5 g/100 g "high sugar" threshold used on UK front-of-pack labels. Consider limiting or avoiding for blood-sugar monitoring.',
            'finding.sugar_high',
            { value: label.sugarPer100g },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: 'Sugar',
              evidence: `${label.sugarPer100g} g / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Diabetes',
            }
          )
        );
      } else if (label.sugarPer100g > 5) {
        findings.push(
          f(
            'caution',
            'Moderate sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'Above 5 g/100 g. Check the serving size and how it fits into your day.',
            'finding.sugar_moderate',
            { value: label.sugarPer100g },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: 'Sugar',
              evidence: `${label.sugarPer100g} g / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Diabetes',
            }
          )
        );
      } else {
        findings.push(
          f(
            'safe',
            'Low sugar: about ' + label.sugarPer100g + ' g per 100 g',
            'At or below the 5 g/100 g "low sugar" level.',
            'finding.sugar_low',
            { value: label.sugarPer100g },
            {
              classification: 'no_conflict',
              responsibleItem: 'Sugar',
              evidence: `${label.sugarPer100g} g / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Diabetes',
            }
          )
        );
      }
    } else if (sugarWarning) {
      reportedMissingNutrients.add('sugar');
      findings.push(
        f('caution', 'Sugar content unclear', sugarWarning, 'finding.sugar_unclear', undefined, {
          classification: 'insufficient_info',
          responsibleItem: 'Sugar',
          evidenceSource: 'missing_data',
          ruleName: 'Diabetes',
        })
      );
    } else {
      reportedMissingNutrients.add('sugar');
      findings.push(
        f(
          'caution',
          'Sugar value missing for diabetes monitoring',
          'No per-100g sugar value was detected on this scan. Missing nutritional data does not mean this product is low in sugar.',
          'finding.missing_nutrient',
          { nutrient: 'sugar', rule: 'Diabetes' },
          {
            classification: 'insufficient_info',
            responsibleItem: 'Sugar',
            evidenceSource: 'missing_data',
            ruleName: 'Diabetes',
          }
        )
      );
    }
  }

  if (health.has('hypertension')) {
    if (label.sodiumMgPer100g !== undefined) {
      const rounded = Math.round(label.sodiumMgPer100g);
      if (label.sodiumMgPer100g > 600) {
        findings.push(
          f(
            'danger',
            'High sodium: about ' + rounded + ' mg per 100 g',
            'Above the 600 mg/100 g "high salt" threshold. Consider limiting or avoiding for blood-pressure monitoring.',
            'finding.sodium_high',
            { value: rounded },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: 'Sodium',
              evidence: `${rounded} mg / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Hypertension',
            }
          )
        );
      } else if (label.sodiumMgPer100g > 300) {
        findings.push(
          f(
            'caution',
            'Moderate sodium: about ' + rounded + ' mg per 100 g',
            'Above 300 mg/100 g. Watch portion size and other salt you eat today.',
            'finding.sodium_moderate',
            { value: rounded },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: 'Sodium',
              evidence: `${rounded} mg / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Hypertension',
            }
          )
        );
      } else {
        findings.push(
          f(
            'safe',
            'Low sodium: about ' + rounded + ' mg per 100 g',
            'At or below the 300 mg/100 g "low salt" level.',
            'finding.sodium_low',
            { value: rounded },
            {
              classification: 'no_conflict',
              responsibleItem: 'Sodium',
              evidence: `${rounded} mg / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Hypertension',
            }
          )
        );
      }
    } else if (sodiumWarning) {
      reportedMissingNutrients.add('sodium');
      findings.push(
        f('caution', 'Sodium content unclear', sodiumWarning, 'finding.sodium_unclear', undefined, {
          classification: 'insufficient_info',
          responsibleItem: 'Sodium',
          evidenceSource: 'missing_data',
          ruleName: 'Hypertension',
        })
      );
    } else {
      reportedMissingNutrients.add('sodium');
      findings.push(
        f(
          'caution',
          'Sodium value missing for blood pressure monitoring',
          'No per-100g sodium value was detected on this scan. Missing nutritional data does not mean this product is low in sodium.',
          'finding.missing_nutrient',
          { nutrient: 'sodium', rule: 'Hypertension' },
          {
            classification: 'insufficient_info',
            responsibleItem: 'Sodium',
            evidenceSource: 'missing_data',
            ruleName: 'Hypertension',
          }
        )
      );
    }
  }

  if (health.has('heart_disease')) {
    const transMatches = findMatchingTokens(label.ingredients, TRANS_HYDROGENATED_FAT_TERMS, 'general');
    if (transMatches.length > 0) {
      const items = transMatches.slice(0, 3).join(', ');
      findings.push(
        f(
          'caution',
          `Heart health watch: Hydrogenated/trans-fat source (${items})`,
          `Listed ingredient "${items}" may contribute saturated or trans fats relevant to your heart-health monitoring preferences (informational check, not a medical diagnosis).`,
          'finding.health_trans_fat',
          { items },
          {
            classification: 'health_nutrition_concern',
            responsibleItem: items,
            evidence: items,
            evidenceSource: 'ingredient_list',
            ruleName: 'Heart disease',
          }
        )
      );
    }
    if (label.saturatedFatPer100g !== undefined) {
      if (label.saturatedFatPer100g > 5) {
        findings.push(
          f(
            'caution',
            `High saturated fat: ${label.saturatedFatPer100g} g per 100 g`,
            `Exceeds 5 g/100 g reference threshold for saturated fat under your heart-health monitoring preferences.`,
            'finding.health_sat_fat_high',
            { value: label.saturatedFatPer100g },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: 'Saturated fat',
              evidence: `${label.saturatedFatPer100g} g / 100 g`,
              evidenceSource: 'nutrition_table',
              ruleName: 'Heart disease',
            }
          )
        );
      }
    } else if (!reportedMissingNutrients.has('saturated_fat')) {
      reportedMissingNutrients.add('saturated_fat');
      findings.push(
        f(
          'caution',
          'Saturated fat missing for heart-health monitoring',
          'No saturated fat per 100 g was found on the scan. Check the physical nutrition table; missing values do not confirm suitability.',
          'finding.missing_nutrient',
          { nutrient: 'saturated_fat', rule: 'Heart health' },
          {
            classification: 'insufficient_info',
            responsibleItem: 'Saturated fat',
            evidenceSource: 'missing_data',
            ruleName: 'Heart disease',
          }
        )
      );
    }
    if (label.cholesterolMgPer100g !== undefined && label.cholesterolMgPer100g > 20) {
      findings.push(
        f(
          'caution',
          `Elevated cholesterol: ${label.cholesterolMgPer100g} mg per 100 g`,
          `Exceeds 20 mg/100 g reference level for cholesterol under your heart-health monitoring preferences (informational check, not medical advice).`,
          'finding.health_cholesterol_high',
          { value: label.cholesterolMgPer100g },
          {
            classification: 'health_nutrition_concern',
            responsibleItem: 'Cholesterol',
            evidence: `${label.cholesterolMgPer100g} mg / 100 g`,
            evidenceSource: 'nutrition_table',
            ruleName: 'Heart disease',
          }
        )
      );
    }
  }

  // 5. Unlimited Custom Profile Entries (Allergies, Diets, Foods to avoid, Health Focus)
  const effectiveProductName = context?.productName?.trim() || '';
  const effectiveCategoryTags = inferProductCategoryTags(
    effectiveProductName,
    [
      ...(context?.productCategories ?? []),
      ...(label.productCategory ? [label.productCategory] : []),
    ],
    context?.offCategories
  );

  for (const entry of customEntries) {
    const inferred = inferCustomEntryRules(entry);
    const isAllergyCategory = entry.category === 'allergy';
    const classificationForEntry: FindingClassification =
      entry.category === 'allergy'
        ? 'allergy_match'
        : entry.category === 'diet' || entry.category === 'food_avoid'
          ? 'dietary_conflict'
          : 'health_nutrition_concern';

    if (inferred.avoidTerms.length > 0) {
      const avoidDeclared = findMatchingTokens(declaredTokens, inferred.avoidTerms, inferred.matchMode, true);
      const avoidIngredients = findMatchingTokens(label.ingredients, inferred.avoidTerms, inferred.matchMode, true);
      const avoidMay = findMatchingTokens(mayTokens, inferred.avoidTerms, inferred.matchMode, true);

      if (avoidDeclared.length > 0 || avoidIngredients.length > 0) {
        const matchedItems = dedupePreserveOrder([...avoidDeclared, ...avoidIngredients]).slice(0, 5).join(', ');
        const evSource: FindingEvidenceSource = avoidDeclared.length > 0 ? 'declared_notice' : 'ingredient_list';
        const level: Verdict = isAllergyCategory ? 'danger' : 'caution';
        const detail = inferred.isLactoseIntolerance
          ? `Your custom rule "${entry.name}" flags "${matchedItems}" as a potential lactose source (separate from a milk protein allergy).`
          : `Your custom rule "${entry.name}" flags "${matchedItems}" for avoidance.`;
        findings.push(
          f(
            level,
            `${entry.name}: matched avoided ingredient (${matchedItems})`,
            detail,
            'finding.custom_avoid_match',
            { name: entry.name, items: matchedItems, category: entry.category },
            {
              classification: classificationForEntry,
              responsibleItem: matchedItems,
              evidence: matchedItems,
              evidenceSource: evSource,
              ruleName: entry.name,
              customEntryId: entry.id,
            }
          )
        );
      } else if (avoidMay.length > 0) {
        const notice = avoidMay.slice(0, 4).join(', ');
        findings.push(
          f(
            'caution',
            `${entry.name}: precautionary notice (${notice})`,
            `Packaging mentions possible traces ("${notice}") matching your custom rule "${entry.name}".`,
            'finding.custom_may_contain_match',
            { name: entry.name, notice, category: entry.category },
            {
              classification: classificationForEntry,
              responsibleItem: notice,
              evidence: notice,
              evidenceSource: 'may_contain_notice',
              ruleName: entry.name,
              customEntryId: entry.id,
            }
          )
        );
      } else {
        // Independently evaluate product name and category against custom food restrictions
        // (distinct from ingredient-confirmed medical allergen matches).
        const nameMatchTerm = effectiveProductName
          ? findFirstTermMatch(effectiveProductName, inferred.avoidTerms, inferred.matchMode)
          : null;
        const matchedCategoryTag = !nameMatchTerm
          ? effectiveCategoryTags.find((tag) => findFirstTermMatch(tag, inferred.avoidTerms, inferred.matchMode) !== null)
          : undefined;
        const categoryMatchTerm = matchedCategoryTag
          ? findFirstTermMatch(matchedCategoryTag, inferred.avoidTerms, inferred.matchMode)
          : null;

        if (nameMatchTerm || categoryMatchTerm) {
          const evSource: FindingEvidenceSource = nameMatchTerm ? 'product_name' : 'product_category';
          const matchedText = nameMatchTerm ? effectiveProductName : (matchedCategoryTag ?? '');
          const matchedTerm = nameMatchTerm ?? categoryMatchTerm ?? '';
          const sourceLabel = evSource === 'product_name' ? 'product name' : 'product category';
          findings.push(
            f(
              'caution',
              `${entry.name}: matched ${sourceLabel} (${matchedText})`,
              `This ${sourceLabel} ("${matchedText}") matches your custom preference "${entry.name}" (term: "${matchedTerm}"). Individual ingredients were not flagged as allergens.`,
              'finding.custom_product_match',
              {
                name: entry.name,
                match: matchedTerm,
                matchedText,
                source: evSource,
                category: entry.category,
              },
              {
                classification: 'dietary_conflict',
                responsibleItem: matchedText,
                evidence: matchedText,
                evidenceSource: evSource,
                ruleName: entry.name,
                customEntryId: entry.id,
              }
            )
          );
        }
      }
    }

    for (const rule of inferred.nutrientRules) {
      const val = getLabelNutrientValue(label, rule.nutrient);
      if (val === undefined) {
        findings.push(
          f(
            'caution',
            `${entry.name}: ${rule.nutrient.replace(/_/g, ' ')} value missing`,
            `Your custom rule "${entry.name}" monitors ${rule.nutrient.replace(/_/g, ' ')}, which was not found on the label. Missing data does not confirm suitability.`,
            'finding.missing_nutrient',
            { nutrient: rule.nutrient, rule: entry.name },
            {
              classification: 'insufficient_info',
              responsibleItem: rule.nutrient.replace(/_/g, ' '),
              evidenceSource: 'missing_data',
              ruleName: entry.name,
              customEntryId: entry.id,
            }
          )
        );
        continue;
      }

      const failed = rule.operator === 'max' ? val > rule.threshold : val < rule.threshold;
      if (failed) {
        findings.push(
          f(
            'caution',
            `${entry.name}: ${rule.nutrient.replace(/_/g, ' ')} is ${val} ${rule.unit}/100 g`,
            `Your custom monitoring rule "${entry.name}" sets ${rule.operator === 'max' ? 'a max of' : 'a min of'} ${rule.threshold} ${rule.unit}/100 g; label shows ${val} ${rule.unit}/100 g.`,
            'finding.custom_nutrient_match',
            {
              name: entry.name,
              nutrient: rule.nutrient,
              value: val,
              operator: rule.operator,
              threshold: rule.threshold,
              unit: rule.unit,
            },
            {
              classification: 'health_nutrition_concern',
              responsibleItem: rule.nutrient.replace(/_/g, ' '),
              evidence: `${val} ${rule.unit} / 100 g (rule ${rule.operator === 'max' ? '≤' : '≥'} ${rule.threshold} ${rule.unit})`,
              evidenceSource: 'nutrition_table',
              ruleName: entry.name,
              customEntryId: entry.id,
            }
          )
        );
      }
    }

    if (entry.ingredientsPreferred.length > 0 && label.ingredients.length > 0) {
      const prefMatches = findMatchingTokens(label.ingredients, entry.ingredientsPreferred, 'general');
      if (prefMatches.length > 0) {
        const items = prefMatches.slice(0, 4).join(', ');
        findings.push(
          f(
            'safe',
            `${entry.name}: preferred ingredient found (${items})`,
            `Contains preferred ingredient(s) "${items}" from your rule "${entry.name}" (does not override any warnings above).`,
            'finding.custom_preferred_match',
            { name: entry.name, items },
            {
              classification: 'no_conflict',
              responsibleItem: items,
              evidence: items,
              evidenceSource: 'custom_rule',
              ruleName: entry.name,
              customEntryId: entry.id,
            }
          )
        );
      }
    }
  }

  // 8. Scan quality & missing data checks (Never interpret missing data as safe)
  if (ocrConfidence !== undefined && ocrConfidence < 55) {
    findings.push(
      f(
        'caution',
        'Low-confidence text reading',
        'The scan only read part of the label clearly (about ' + Math.round(ocrConfidence) + '% confidence). Treat these results as incomplete and consider retaking the photo.',
        'finding.low_confidence',
        { confidence: Math.round(ocrConfidence) },
        {
          classification: 'insufficient_info',
          evidenceSource: 'missing_data',
        }
      )
    );
  }

  if (label.additivesReliable === false) {
    findings.push(
      f(
        'caution',
        'Additives could not be read reliably',
        'The scan confidence was too low to trust the additive codes (E-numbers) on this label. Treat the additives list as incomplete.',
        'finding.additives_unreliable',
        undefined,
        {
          classification: 'insufficient_info',
          evidenceSource: 'missing_data',
        }
      )
    );
  }
  if (label.ingredients.length === 0) {
    findings.push(
      f(
        'caution',
        'Ingredient list could not be read',
        'No usable ingredient section was found in this scan, so allergens could be hiding in ingredients that were missed. Check the physical label before eating.',
        'finding.ingredients_missing',
        undefined,
        {
          classification: 'insufficient_info',
          evidenceSource: 'missing_data',
        }
      )
    );
  }

  const remainingUnreadable = (label.unreadableFields ?? []).filter((field) => {
    const key = field.toLowerCase();
    if (key === 'ingredients' && label.ingredients.length === 0) return false;
    if (key === 'additives' && label.additivesReliable === false) return false;
    if (key === 'expiry' && (label.expiry.status === 'unknown' || label.expiry.status === 'uncertain')) return false;
    // Non-safety pack details must never downgrade a Safe product verdict to Caution
    if (key === 'productname' || key === 'mrp' || key === 'manufacturingdate' || key === 'shelflife') return false;
    return true;
  });
  if (remainingUnreadable.length > 0) {
    findings.push(
      f(
        'caution',
        'Unreadable label fields: ' + remainingUnreadable.join(', '),
        'These sections could not be clearly read from the submitted photographs. Check the physical packaging before relying on this scan.',
        'finding.unreadable_fields',
        { fields: remainingUnreadable.join(', ') },
        {
          classification: 'insufficient_info',
          evidenceSource: 'missing_data',
        }
      )
    );
  }

  const hasConflictOrInsufficient = findings.some(
    (item) => item.level === 'danger' || item.level === 'caution'
  );
  if (!hasConflictOrInsufficient && label.ingredients.length > 0) {
    findings.push(
      f(
        'safe',
        'No detected conflict based on available information',
        'No conflicts were detected with your saved allergies, diets, health preferences, nutrition goals, or custom rules based on the readable label text.',
        'finding.no_detected_conflict',
        undefined,
        {
          classification: 'no_conflict',
          evidenceSource: 'ingredient_list',
        }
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
  const visionMappedAdditives: Additive[] = [];
  for (const va of vision.additives) {
    const label = (va.name || va.code).trim();
    const code = (va.code || va.name.split(' ')[0]).trim().toUpperCase();
    if (!label) continue;
    const dictEntry = lookupAdditiveByCode(code) ?? lookupAdditiveByCode(label);
    visionMappedAdditives.push(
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
            ...(extractCanonicalAdditiveNumber(code) ? { ins: extractCanonicalAdditiveNumber(code)!.toUpperCase() } : {}),
            name: label,
            note: 'Detected on label',
            concern: false,
          }
    );
  }
  const additives = dedupeAdditives([
    ...extractAdditives(additiveSourceText),
    ...visionMappedAdditives,
  ]).slice(0, 14);

  // Validate Gemini manufacturing date against raw OCR evidence and non-date exclusions
  const resolvedVisionMfg = resolveVisionManufacturingDate({
    mfgText: vision.manufacturingDateText,
    mfgIso: vision.manufacturingDateIso,
    mfgKind: vision.manufacturingDateKind,
    rawText,
  });

  const expiry = resolveVisionExpiry({
    expiryText: vision.expiryText,
    expiryIso: vision.expiryIso,
    rawText,
    manufacturingDate:
      resolvedVisionMfg?.iso && resolvedVisionMfg.status !== 'uncertain'
        ? resolvedVisionMfg
        : undefined,
  });

  const nutritionFallback = extractNutrition(normalized);
  const visionRows = Array.isArray(vision.nutritionRows) ? vision.nutritionRows : [];
  const visionColumns = Array.isArray(vision.nutritionColumns)
    ? vision.nutritionColumns.map((c) => String(c).trim()).filter(Boolean)
    : [];

  // Reconcile structured multi-column rows from Vision without mixing columns or bases.
  const visionRowPer100: NutritionValuesSnapshot = {};
  const visionRowPerServing: NutritionValuesSnapshot = {};
  const visionRowPercentRda: Record<string, number> = {};
  for (const row of visionRows) {
    const key = mapNutrientLabelToKey(row.label);
    const unit = row.unit?.toLowerCase() ?? extractUnitFromRowLabel(row.label);
    const scaleValue = (val: number): number => {
      if (key === 'sodiumMg' || key === 'cholesterolMg' || key === 'calciumMg' || key === 'potassiumMg') {
        return unit === 'g' ? val * 1000 : val;
      }
      if (key === 'ironMg') {
        if (unit === 'g') return val * 1000;
        if (unit === 'mcg') return val * 0.001;
      }
      return val;
    };
    if (key && typeof row.per100g === 'number' && Number.isFinite(row.per100g) && row.per100g >= 0 && unit !== '%') {
      visionRowPer100[key] = scaleValue(row.per100g);
    }
    if (key && typeof row.perServing === 'number' && Number.isFinite(row.perServing) && row.perServing >= 0 && unit !== '%') {
      visionRowPerServing[key] = scaleValue(row.perServing);
    }
    if (typeof row.percentRda === 'number' && Number.isFinite(row.percentRda) && row.percentRda >= 0) {
      const rdaKey = key ?? row.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (rdaKey) visionRowPercentRda[rdaKey] = row.percentRda;
    }
  }
  const hasVisionRow100 = hasSnapshotValues(visionRowPer100);
  const hasVisionRowServing = hasSnapshotValues(visionRowPerServing);

  const visionBasisRaw =
    vision.nutritionBasis === 'per_100g' || vision.nutritionBasis === 'per_serving' || vision.nutritionBasis === 'unknown'
      ? vision.nutritionBasis
      : undefined;
  const effectiveVisionBasis = hasVisionRow100 ? 'per_100g' : visionBasisRaw;
  const fallbackSafe =
    !nutritionFallback.tableAmbiguous &&
    !nutritionFallback.columnMajor &&
    (!effectiveVisionBasis ||
      effectiveVisionBasis === 'unknown' ||
      nutritionFallback.nutritionBasis === 'unknown' ||
      effectiveVisionBasis === nutritionFallback.nutritionBasis);
  const isPerServingOnly =
    !hasVisionRow100 &&
    (effectiveVisionBasis === 'per_serving' ||
      (!effectiveVisionBasis && nutritionFallback.nutritionBasis === 'per_serving'));

  const pickVisionNum = (val: unknown): number | undefined =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : undefined;

  const visionScalarSnapshot: NutritionValuesSnapshot = {
    totalSugar: pickVisionNum(vision.totalSugarPer100g) ?? pickVisionNum(vision.sugarPer100g),
    addedSugar: pickVisionNum(vision.addedSugarPer100g),
    sodiumMg: pickVisionNum(vision.sodiumMgPer100g),
    saltG: pickVisionNum(vision.saltGPer100g),
    saturatedFat: pickVisionNum(vision.saturatedFatPer100g),
    transFat: pickVisionNum(vision.transFatPer100g),
    cholesterolMg: pickVisionNum(vision.cholesterolMgPer100g),
    caloriesKcal: pickVisionNum(vision.caloriesKcalPer100g),
    protein: pickVisionNum(vision.proteinPer100g),
    fibre: pickVisionNum(vision.fibrePer100g),
    calciumMg: pickVisionNum(vision.calciumMgPer100g),
    ironMg: pickVisionNum(vision.ironMgPer100g),
    potassiumMg: pickVisionNum(vision.potassiumMgPer100g),
  };

  let nutritionPerServing: NutritionValuesSnapshot | undefined;
  if (hasVisionRowServing) {
    nutritionPerServing = sanitizeSnapshot(visionRowPerServing).snapshot;
  } else if (isPerServingOnly && hasSnapshotValues(visionScalarSnapshot)) {
    nutritionPerServing = sanitizeSnapshot(visionScalarSnapshot).snapshot;
  } else if (fallbackSafe && nutritionFallback.nutritionPerServing) {
    nutritionPerServing = nutritionFallback.nutritionPerServing;
  }

  const nutritionPercentRda: Record<string, number> | undefined =
    Object.keys(visionRowPercentRda).length > 0
      ? visionRowPercentRda
      : fallbackSafe
        ? nutritionFallback.nutritionPercentRda
        : undefined;

  const nutritionColumns =
    visionColumns.length > 0
      ? visionColumns
      : visionRows.length === 0 && fallbackSafe
        ? nutritionFallback.nutritionColumns
        : undefined;
  const nutritionRows =
    visionRows.length > 0
      ? visionRows
      : fallbackSafe
        ? nutritionFallback.nutritionRows
        : undefined;

  // Never allow per-serving-only values or conflicting/ambiguous table fallbacks into *Per100g fields.
  const canFillFromFallback100 =
    fallbackSafe && !isPerServingOnly && nutritionFallback.nutritionBasis !== 'per_serving';

  const pick100 = (
    rowVal: number | undefined,
    scalarVal: number | undefined,
    fallbackVal: number | undefined
  ): number | undefined => {
    if (isPerServingOnly) return undefined;
    if (rowVal !== undefined) return rowVal;
    if (scalarVal !== undefined) return scalarVal;
    if (canFillFromFallback100 && fallbackVal !== undefined) return fallbackVal;
    return undefined;
  };

  const clean100 = sanitizeSnapshot({
    totalSugar: pick100(visionRowPer100.totalSugar, visionScalarSnapshot.totalSugar, nutritionFallback.totalSugar),
    addedSugar: pick100(visionRowPer100.addedSugar, visionScalarSnapshot.addedSugar, nutritionFallback.addedSugar),
    sodiumMg: pick100(visionRowPer100.sodiumMg, visionScalarSnapshot.sodiumMg, nutritionFallback.sodiumMg),
    saltG: pick100(visionRowPer100.saltG, visionScalarSnapshot.saltG, nutritionFallback.saltG),
    saturatedFat: pick100(visionRowPer100.saturatedFat, visionScalarSnapshot.saturatedFat, nutritionFallback.saturatedFat),
    transFat: pick100(visionRowPer100.transFat, visionScalarSnapshot.transFat, nutritionFallback.transFat),
    cholesterolMg: pick100(visionRowPer100.cholesterolMg, visionScalarSnapshot.cholesterolMg, nutritionFallback.cholesterolMg),
    caloriesKcal: pick100(visionRowPer100.caloriesKcal, visionScalarSnapshot.caloriesKcal, nutritionFallback.caloriesKcal),
    protein: pick100(visionRowPer100.protein, visionScalarSnapshot.protein, nutritionFallback.protein),
    fibre: pick100(visionRowPer100.fibre, visionScalarSnapshot.fibre, nutritionFallback.fibre),
    calciumMg: pick100(visionRowPer100.calciumMg, visionScalarSnapshot.calciumMg, nutritionFallback.calciumMg),
    ironMg: pick100(visionRowPer100.ironMg, visionScalarSnapshot.ironMg, nutritionFallback.ironMg),
    potassiumMg: pick100(visionRowPer100.potassiumMg, visionScalarSnapshot.potassiumMg, nutritionFallback.potassiumMg),
  });

  const visionSugarMismatch = clean100.sugarMismatch;
  const totalSugarPer100g = clean100.snapshot.totalSugar;
  const addedSugarPer100g = clean100.snapshot.addedSugar;
  const sugarPer100g = totalSugarPer100g;
  const saltGPer100g = clean100.snapshot.saltG;
  const sodiumMgPer100g = clean100.snapshot.sodiumMg;
  const sodiumSource = clean100.sodiumSource;

  const nutritionBasis: ExtractedLabel['nutritionBasis'] = isPerServingOnly
    ? 'per_serving'
    : effectiveVisionBasis && effectiveVisionBasis !== 'unknown'
      ? effectiveVisionBasis
      : nutritionFallback.nutritionBasis !== 'unknown'
        ? nutritionFallback.nutritionBasis
        : effectiveVisionBasis;
  const nutritionBasisNote =
    (typeof vision.nutritionBasisNote === 'string' && vision.nutritionBasisNote.trim()
      ? vision.nutritionBasisNote.trim()
      : undefined) ??
    (nutritionBasis === 'per_serving'
      ? nutritionFallback.nutritionBasisNote ??
        'Label nutrition values appear to be stated per serving rather than per 100 g.'
      : !fallbackSafe && nutritionFallback.nutritionBasisNote
        ? nutritionFallback.nutritionBasisNote
        : undefined);

  const saturatedFatPer100g = clean100.snapshot.saturatedFat;
  const transFatPer100g = clean100.snapshot.transFat;
  const cholesterolMgPer100g = clean100.snapshot.cholesterolMg;
  const caloriesKcalPer100g = clean100.snapshot.caloriesKcal;
  const proteinPer100g = clean100.snapshot.protein;
  const fibrePer100g = clean100.snapshot.fibre;
  const calciumMgPer100g = clean100.snapshot.calciumMg;
  const ironMgPer100g = clean100.snapshot.ironMg;
  const potassiumMgPer100g = clean100.snapshot.potassiumMg;
  const servingSizeText =
    typeof vision.servingSizeText === 'string' && vision.servingSizeText.trim()
      ? vision.servingSizeText.trim()
      : nutritionFallback.servingSizeText;

  const rawDeclaredTerms = dedupePreserveOrder([
    ...vision.declaredContains,
    ...(declaredSection ? declaredSection.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean) : []),
  ]);
  const rawMayTerms = dedupePreserveOrder([
    ...vision.mayContain,
    ...(maySection ? maySection.split(/[,;/]+/).map((s) => s.trim()).filter(Boolean) : []),
  ]);

  const warnings: string[] = [];
  if (visionSugarMismatch || nutritionFallback.sugarMismatch) {
    warnings.push('Added sugars exceeded total sugars on the label; verify the nutrition table on the physical pack.');
  } else if (sugarPer100g === undefined && !isPerServingOnly && HIGH_SUGAR_TERMS.some((t) => lower.includes(t) || ingredients.some((i) => i.toLowerCase().includes(t)))) {
    warnings.push('Contains multiple sugar sources, but no clear sugar value was found on the label.');
  }
  if (sodiumMgPer100g === undefined && !isPerServingOnly && SODIUM_TERMS.some((t) => lower.includes(t) || ingredients.some((i) => i.toLowerCase().includes(t)))) {
    warnings.push('Contains salt or sodium sources, but no clear value was found on the label.');
  }

  const rawMrp =
    typeof vision.mrpText === 'string' && vision.mrpText.trim()
      ? parseMrp(`MRP ${vision.mrpText.trim()}`) ?? {
          text: vision.mrpText.trim(),
          ...(typeof vision.mrpAmount === 'number' && Number.isFinite(vision.mrpAmount) && vision.mrpAmount > 0 && vision.mrpAmount <= 50000
            ? { amount: vision.mrpAmount, currency: 'INR' }
            : {}),
        }
      : typeof vision.mrpAmount === 'number' && Number.isFinite(vision.mrpAmount) && vision.mrpAmount > 0 && vision.mrpAmount <= 50000
        ? {
            text: `₹${Number.isInteger(vision.mrpAmount) ? String(vision.mrpAmount) : vision.mrpAmount.toFixed(2)}`,
            amount: vision.mrpAmount,
            currency: 'INR',
          }
        : undefined;
  const mrp = rawMrp ?? parseMrp(rawText);

  const manufacturingDate =
    resolvedVisionMfg ??
    extractManufacturingDate(expiry.candidates);

  const visionShelfLife =
    typeof vision.shelfLifeText === 'string' && vision.shelfLifeText.trim()
      ? vision.shelfLifeText.trim()
      : undefined;
  const printedShelfLife = visionShelfLife ?? parseShelfLife(rawText);
  const calcShelfLife = printedShelfLife
    ? undefined
    : calculateShelfLifeFromDates(manufacturingDate, expiry);
  const shelfLife = printedShelfLife ?? calcShelfLife?.text;
  const shelfLifeSource: ExtractedLabel['shelfLifeSource'] = printedShelfLife
    ? 'printed'
    : calcShelfLife
      ? 'calculated'
      : undefined;
  const shelfLifeBasis = calcShelfLife?.basis;
  const productCategory =
    typeof vision.productCategory === 'string' && vision.productCategory.trim()
      ? vision.productCategory.trim()
      : undefined;

  const unreadableSet = new Set(vision.unreadableFields.map((s) => s.trim()).filter(Boolean));
  if (ingredients.length === 0) unreadableSet.add('ingredients');
  if (expiry.status === 'unknown') unreadableSet.add('expiry');
  // Remove any field that was actually extracted so it is never falsely shown as unreadable
  for (const existing of Array.from(unreadableSet)) {
    const k = existing.toLowerCase();
    if (k === 'mrp' && mrp) unreadableSet.delete(existing);
    if (k === 'manufacturingdate' && manufacturingDate && manufacturingDate.status !== 'uncertain') {
      unreadableSet.delete(existing);
    }
    if (k === 'shelflife' && shelfLife) unreadableSet.delete(existing);
  }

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

  return {
    ingredients,
    declaredContains,
    mayContain,
    rawDeclaredTerms,
    rawMayTerms,
    flags,
    additives,
    additivesReliable,
    expiry,
    mrp,
    manufacturingDate,
    shelfLife,
    ...(shelfLifeSource ? { shelfLifeSource } : {}),
    ...(shelfLifeBasis ? { shelfLifeBasis } : {}),
    ...(productCategory ? { productCategory } : {}),
    sugarPer100g,
    ...(totalSugarPer100g !== undefined ? { totalSugarPer100g } : {}),
    ...(addedSugarPer100g !== undefined ? { addedSugarPer100g } : {}),
    sodiumMgPer100g,
    ...(saltGPer100g !== undefined ? { saltGPer100g } : {}),
    ...(sodiumSource ? { sodiumSource } : {}),
    ...(nutritionBasis ? { nutritionBasis } : {}),
    ...(nutritionBasisNote ? { nutritionBasisNote } : {}),
    ...(nutritionColumns && nutritionColumns.length > 0 ? { nutritionColumns } : {}),
    ...(nutritionRows && nutritionRows.length > 0 ? { nutritionRows } : {}),
    ...(nutritionPerServing ? { nutritionPerServing } : {}),
    ...(nutritionPercentRda ? { nutritionPercentRda } : {}),
    saturatedFatPer100g,
    transFatPer100g,
    cholesterolMgPer100g,
    caloriesKcalPer100g,
    proteinPer100g,
    fibrePer100g,
    calciumMgPer100g,
    ironMgPer100g,
    potassiumMgPer100g,
    servingSizeText,
    warnings,
    unreadableFields,
    extractionNotes: vision.notes,
    ingredientInsights,
    unknownIngredients,
    analysisCompleteness,
    ...(vision.detectedBarcode ? { detectedBarcode: vision.detectedBarcode } : {}),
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
  productNameOverride?: string;
  productCategories?: string[];
}): ScanResult {
  const extracted = buildExtractedFromVision(opts.vision);
  const rawText = opts.vision.rawText.trim() || 'No readable text extracted from the submitted photographs.';
  const productName =
    opts.productNameOverride?.trim() ||
    opts.vision.productName ||
    guessProductName(rawText, 'Scanned product');
  const { findings, verdict } = assess(extracted, opts.profile, opts.vision.confidence, {
    productName,
    productCategories:
      opts.productCategories ?? (extracted.productCategory ? [extracted.productCategory] : undefined),
  });
  const nutritionalBenefits = evaluateNutritionalBenefits(extracted, opts.vision.confidence);
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    productName,
    source: 'gemini',
    ocrConfidence: opts.vision.confidence,
    rawText,
    extracted,
    findings,
    verdict,
    nutritionalBenefits,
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
  productNameOverride?: string;
  productCategories?: string[];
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
  const effectiveConfidence = opts.source === 'ocr' ? opts.confidence : undefined;
  const productName =
    opts.productNameOverride?.trim() ||
    guessProductName(opts.rawText, opts.fallbackName ?? 'Scanned product');
  const { findings, verdict } = assess(extracted, opts.profile, effectiveConfidence, {
    productName,
    productCategories:
      opts.productCategories ?? (extracted.productCategory ? [extracted.productCategory] : undefined),
  });
  const nutritionalBenefits = evaluateNutritionalBenefits(extracted, effectiveConfidence);
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    productName,
    source: opts.source,
    ocrConfidence: opts.confidence,
    rawText: opts.rawText,
    extracted,
    findings,
    verdict,
    nutritionalBenefits,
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
