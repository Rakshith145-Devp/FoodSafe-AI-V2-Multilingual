import additivesData from '@/data/dictionaries/additives.json' with { type: 'json' };
import ingredientsData from '@/data/dictionaries/ingredients.json' with { type: 'json' };
import type { AllergenId, DietId, IngredientCategory } from '@/types';

export interface AdditiveDictionaryEntry {
  ins: string;
  eNumber: string;
  commonName: string;
  aliases: string[];
  function: string;
  source: string;
  note: string;
  concern: boolean;
  relatedAllergen: AllergenId | null;
}

export interface IngredientDictionaryEntry {
  id: string;
  commonName: string;
  aliases: string[];
  category: IngredientCategory;
  explanation: string;
  allergen: AllergenId | null;
  allergenCertainty: 'confirmed' | 'ambiguous' | 'none';
}

export const ADDITIVE_DICTIONARY = additivesData as AdditiveDictionaryEntry[];
export const INGREDIENT_DICTIONARY = ingredientsData as IngredientDictionaryEntry[];

export const ALLERGEN_META: Record<AllergenId, { label: string; synonyms: string[]; relatedDiet: DietId | null }> = {
  milk: {
    label: 'Milk (dairy)',
    synonyms: [
      'milk',
      'milk solids',
      'milk powder',
      'skimmed milk powder',
      'skim milk',
      'whole milk powder',
      'milk protein',
      'milk fat',
      'anhydrous milk fat',
      'casein',
      'caseinate',
      'sodium caseinate',
      'calcium caseinate',
      'whey',
      'whey powder',
      'whey protein',
      'lactose',
      'butter',
      'butterfat',
      'butter oil',
      'buttermilk',
      'cream',
      'cream powder',
      'cheese',
      'yogurt',
      'yoghurt',
      'ghee',
      'custard',
      'curd',
      'paneer',
      'khoya',
      'mawa',
      'malai',
    ],
    relatedDiet: 'lactose-free',
  },
  soy: {
    label: 'Soy',
    synonyms: [
      'soy',
      'soya',
      'soybean',
      'soyabean',
      'soya bean',
      'soybeans',
      'soy flour',
      'soya flour',
      'soy protein',
      'soya protein',
      'soybean oil',
      'soya oil',
      'soy lecithin',
      'soya lecithin',
      'tofu',
      'edamame',
      'miso',
      'tempeh',
      'tamari',
      'hydrolysed soy protein',
      'hydrolyzed soy protein',
    ],
    relatedDiet: null,
  },
  peanuts: {
    label: 'Peanuts',
    synonyms: [
      'peanut',
      'peanuts',
      'peanut butter',
      'peanut flour',
      'peanut oil',
      'groundnut',
      'groundnut oil',
      'arachis',
      'arachis oil',
      'monkey nut',
    ],
    relatedDiet: null,
  },
  gluten: {
    label: 'Gluten',
    synonyms: [
      'wheat',
      'wheat flour',
      'refined wheat flour',
      'whole wheat',
      'maida',
      'atta',
      'suji',
      'sooji',
      'rava',
      'dalia',
      'barley',
      'barley malt',
      'malt',
      'malt extract',
      'rye',
      'spelt',
      'durum',
      'semolina',
      'couscous',
      'graham',
      'oat',
      'oats',
      'oat flour',
      'rolled oats',
      'bulgur',
      'triticale',
      'kamut',
      'farro',
      'gluten',
      'vital wheat gluten',
    ],
    relatedDiet: 'gluten-free',
  },
};

// Ingredients that only *often* contain an allergen — flagged as caution, not danger.
export const AMBIGUOUS: { token: string; allergen: AllergenId; why: string }[] = [
  { token: 'lecithin', allergen: 'soy', why: 'Lecithin is often soy-derived (sunflower or rapeseed lecithin also exists, so the source is unconfirmed unless specified).' },
  { token: 'vegetable oil', allergen: 'soy', why: 'Unspecified vegetable oil may contain soybean oil when the plant source is not stated.' },
  { token: 'vegetable fat', allergen: 'soy', why: 'Unspecified vegetable fat may be soy-derived when the plant source is not stated.' },
  { token: 'hydrolysed vegetable protein', allergen: 'soy', why: 'Hydrolysed vegetable protein can be derived from soy or wheat when the plant source is unspecified.' },
  { token: 'hydrolyzed vegetable protein', allergen: 'soy', why: 'Hydrolyzed vegetable protein can be derived from soy or wheat when the plant source is unspecified.' },
  { token: 'spice', allergen: 'gluten', why: 'Mixed spice blends are sometimes processed on shared lines with wheat.' },
  { token: 'monoglyceride', allergen: 'soy', why: 'Mono- and diglycerides can be produced from vegetable oils including soy when the source is unspecified.' },
  { token: 'shortening', allergen: 'soy', why: 'Unspecified shortening can contain soy-based fats when the oil source is not stated.' },
];

export const NON_VEGAN: string[] = [
  'milk', 'milk solids', 'casein', 'whey', 'lactose', 'butter', 'cream', 'cheese', 'yogurt', 'yoghurt', 'ghee',
  'egg', 'egg white', 'albumin', 'albumen', 'gelatin', 'gelatine', 'honey', 'carmine', 'cochineal', 'shellac',
  'fish', 'anchovy', 'chicken', 'beef', 'mutton', 'pork', 'lanolin', 'collagen', 'isinglass', 'shrimp',
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAdditiveMatcher(entry: AdditiveDictionaryEntry): RegExp {
  const hasLetterSuffix = /[a-z]+$/i.test(entry.ins);
  const numPart = entry.ins.replace(/([a-z]+)$/i, '\\s*$1');
  const codePattern = hasLetterSuffix
    ? `(?:e|ins)\\s*-?\\s*${numPart}(?:\\s*\\([ivx]+\\))?`
    : `(?:e|ins)\\s*-?\\s*${numPart}(?!\\s*[a-d]\\b)(?:\\s*\\([ivx]+\\))?`;
  const aliasPatterns = entry.aliases.map((a) => {
    const m = a.match(/^(?:e|ins)\s*-?\s*(\d+[a-z]?)$/i);
    if (m) {
      const suffix = m[1].replace(/([a-z]+)$/i, '\\s*$1');
      const lookahead = /[a-z]$/i.test(m[1]) ? '' : '(?!\\s*[a-d]\\b)';
      return `\\b(?:e|ins)\\s*-?\\s*${suffix}${lookahead}\\b`;
    }
    return `\\b${escapeRegex(a)}\\b`;
  });
  return new RegExp([`\\b${codePattern}\\b`, ...aliasPatterns].join('|'), 'i');
}

export const ADDITIVE_META: {
  match: RegExp;
  code: string;
  ins: string;
  commonName: string;
  name: string;
  functionClass: string;
  source: string;
  note: string;
  concern: boolean;
  relatedAllergen: AllergenId | null;
}[] = ADDITIVE_DICTIONARY.map((entry) => ({
  match: buildAdditiveMatcher(entry),
  code: entry.eNumber,
  ins: entry.ins,
  commonName: entry.commonName,
  name: `${entry.eNumber} ${entry.commonName}`,
  functionClass: entry.function,
  source: entry.source,
  note: entry.note,
  concern: entry.concern,
  relatedAllergen: entry.relatedAllergen,
}));

export function lookupAdditiveByCode(codeOrName: string): AdditiveDictionaryEntry | null {
  const cleaned = codeOrName.trim().toLowerCase();
  if (!cleaned) return null;
  const numMatch = cleaned.match(/\b(?:e|ins)\s*-?\s*(\d{3}[a-d]?)\b/i);
  if (numMatch) {
    const target = numMatch[1].toLowerCase();
    const byCode = ADDITIVE_DICTIONARY.find(
      (item) => item.ins.toLowerCase() === target || item.eNumber.toLowerCase() === `e${target}`
    );
    if (byCode) return byCode;
  }
  return (
    ADDITIVE_DICTIONARY.find((item) =>
      item.aliases.some((alias) => new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i').test(cleaned))
    ) ?? null
  );
}

export const HIGH_SUGAR_TERMS = ['sugar', 'sucrose', 'glucose', 'fructose', 'dextrose', 'maltose', 'syrup', 'honey', 'molasses', 'maltodextrin', 'fruit juice concentrate', 'corn syrup'];
export const SODIUM_TERMS = ['salt', 'sodium chloride', 'sodium', 'baking soda', 'sodium bicarbonate', 'monosodium glutamate', 'brine', 'disodium', 'soy sauce'];

export interface IngredientReferenceEntry {
  match: RegExp;
  category: IngredientCategory;
  explanationKey: string;
}

/**
 * Modular local food-ingredient reference database.
 * Explanations stay factual and cautious — never inventing unverified medical claims.
 */
export const INGREDIENT_REFERENCE: IngredientReferenceEntry[] = [
  { match: /\b(?:wheat|maida|atta|suji|sooji|rava|barley|rye|oat|oats|rice|corn|maize|starch|cornstarch|flour|cereal|semolina|ragi|millet|quinoa)\b/i, category: 'grain', explanationKey: 'ingredientRef.grain' },
  { match: /\b(?:milk|whey|casein|caseinate|lactose|butter|ghee|cream|cheese|yogurt|yoghurt|paneer|curd|khoya|mawa)\b/i, category: 'dairy', explanationKey: 'ingredientRef.dairy' },
  { match: /\b(?:soy|soya|soybean|tofu|edamame|peanut|groundnut|arachis|chickpea|lentil|dal|bean|pea protein)\b/i, category: 'legume', explanationKey: 'ingredientRef.legume' },
  { match: /\b(?:sugar|sucrose|glucose|fructose|dextrose|maltose|syrup|honey|jaggery|molasses|maltodextrin|aspartame|sucralose|stevia|acesulfame)\b/i, category: 'sweetener', explanationKey: 'ingredientRef.sweetener' },
  { match: /\b(?:palm|palmolein|sunflower|canola|rapeseed|coconut oil|olive oil|peanut oil|soybean oil|vegetable oil|vegetable fat|cocoa butter|shortening|oil|fat)\b/i, category: 'oil_fat', explanationKey: 'ingredientRef.oil_fat' },
  { match: /\b(?:protein isolate|protein concentrate|egg|albumin|gelatin|collagen|yeast extract)\b/i, category: 'protein', explanationKey: 'ingredientRef.protein' },
  { match: /\b(?:benzoate|sorbate|nitrite|nitrate|sulfite|sulphite|propionate|preservative|e\s?20\d|e\s?21\d|e\s?22\d|ins\s?20\d|ins\s?21\d|ins\s?22\d)\b/i, category: 'preservative', explanationKey: 'ingredientRef.preservative' },
  { match: /\b(?:msg|monosodium glutamate|flavour enhancer|flavor enhancer|disodium|e\s?62\d|ins\s?62\d)\b/i, category: 'flavour_enhancer', explanationKey: 'ingredientRef.flavour_enhancer' },
  { match: /\b(?:lecithin|emulsifier|monoglyceride|diglyceride|polysorbate|e\s?322|e\s?47\d|ins\s?322|ins\s?47\d)\b/i, category: 'emulsifier', explanationKey: 'ingredientRef.emulsifier' },
  { match: /\b(?:tartrazine|sunset yellow|allura red|ponceau|caramel colou?r|annatto|curcumin|colou?r|e\s?1\d{2}|ins\s?1\d{2})\b/i, category: 'colouring', explanationKey: 'ingredientRef.colouring' },
  { match: /\b(?:citric acid|malic acid|lactic acid|acetic acid|vinegar|ascorbic acid|acidity regulator|e\s?330|e\s?300|ins\s?330|ins\s?300)\b/i, category: 'acidulant', explanationKey: 'ingredientRef.acidulant' },
  { match: /\b(?:salt|sodium|spices?|chili|chilli|turmeric|cumin|pepper|garlic|onion|herb|flavouring|flavoring|vanilla|cinnamon|cardamom)\b/i, category: 'seasoning', explanationKey: 'ingredientRef.seasoning' },
  { match: /\b(?:tomato|potato|apple|banana|mango|fruit|vegetable|cocoa|chocolate|almond|cashew|walnut|pistachio|raisin|sesame)\b/i, category: 'fruit_veg', explanationKey: 'ingredientRef.fruit_veg' },
  { match: /\b(?:water|aqua|raising agent|baking soda|bicarbonate|e\s?500|e\s?503|ins\s?500|ins\s?503|glycerol|e\s?422|ins\s?422|antioxidant|stabiliser|stabilizer|thickener|(?:e|ins)\s?\d{3}[a-d]?)\b/i, category: 'additive', explanationKey: 'ingredientRef.additive' },
];

export function lookupIngredientReference(ingredientToken: string): {
  recognized: boolean;
  category: IngredientCategory;
  explanationKey: string;
} {
  const cleaned = ingredientToken.trim();
  for (const entry of INGREDIENT_REFERENCE) {
    if (entry.match.test(cleaned)) {
      return {
        recognized: true,
        category: entry.category,
        explanationKey: entry.explanationKey,
      };
    }
  }
  return {
    recognized: false,
    category: 'unknown',
    explanationKey: 'ingredientRef.unknown',
  };
}

export interface DetailedIngredientLookup {
  originalTerm: string;
  commonName: string;
  simpleExplanation: string;
  category: IngredientCategory;
  explanationKey: string;
  allergen?: AllergenId;
  allergenCertainty: 'confirmed' | 'ambiguous' | 'none';
  matchedInDictionary: boolean;
}

export function lookupDetailedIngredient(ingredientToken: string): DetailedIngredientLookup {
  const originalTerm = ingredientToken.trim();
  const lower = originalTerm.toLowerCase();

  // Check exact / longer alias matches first so "soy lecithin" beats generic "lecithin"
  let bestEntry: IngredientDictionaryEntry | null = null;
  let bestAliasLen = 0;
  for (const entry of INGREDIENT_DICTIONARY) {
    for (const alias of entry.aliases) {
      const re = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i');
      if (re.test(lower) && alias.length > bestAliasLen) {
        bestEntry = entry;
        bestAliasLen = alias.length;
      }
    }
  }

  // Avoid flagging explicit non-soy oils (e.g., palmolein / sunflower oil) as ambiguous vegetable oil
  if (
    bestEntry &&
    bestEntry.id === 'unspecified-veg-oil' &&
    /\b(?:palm|palmolein|sunflower|coconut|olive|canola|rapeseed|corn|maize|rice bran|mustard|sesame|groundnut|peanut)\b/i.test(lower)
  ) {
    bestEntry = null;
  }

  const ref = lookupIngredientReference(originalTerm);
  if (bestEntry) {
    return {
      originalTerm,
      commonName: bestEntry.commonName,
      simpleExplanation: bestEntry.explanation,
      category: bestEntry.category,
      explanationKey: ref.recognized ? ref.explanationKey : `ingredientRef.${bestEntry.category}`,
      allergen: bestEntry.allergen ?? undefined,
      allergenCertainty: bestEntry.allergenCertainty,
      matchedInDictionary: true,
    };
  }

  const additive = lookupAdditiveByCode(originalTerm);
  if (additive) {
    return {
      originalTerm,
      commonName: `${additive.commonName} (${additive.eNumber} / INS ${additive.ins})`,
      simpleExplanation: `${additive.function}. Source: ${additive.source}. ${additive.note}`,
      category: ref.recognized ? ref.category : 'additive',
      explanationKey: ref.recognized ? ref.explanationKey : 'ingredientRef.additive',
      allergen: additive.relatedAllergen ?? undefined,
      allergenCertainty: additive.relatedAllergen ? 'ambiguous' : 'none',
      matchedInDictionary: true,
    };
  }

  return {
    originalTerm,
    commonName: originalTerm,
    simpleExplanation: ref.recognized
      ? ''
      : 'Not yet listed in our local reference dictionary—check the physical pack if sensitive.',
    category: ref.category,
    explanationKey: ref.explanationKey,
    allergenCertainty: 'none',
    matchedInDictionary: ref.recognized,
  };
}
