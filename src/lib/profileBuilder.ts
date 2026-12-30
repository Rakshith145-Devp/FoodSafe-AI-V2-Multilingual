import type {
  AllergenId,
  BuilderCategory,
  CustomNutrientRule,
  CustomProfileEntry,
  DeletedEntryTombstone,
  DietId,
  ExtendedAllergyId,
  ExtendedDietId,
  ExtendedHealthId,
  HealthId,
  NutrientMetricKey,
  NutritionGoalId,
  NutritionGoalTarget,
  Profile,
  ProfileCategory,
  ProfileCustomPreferences,
} from '@/types';

export const PREDEFINED_ALLERGY_IDS: AllergenId[] = ['milk', 'soy', 'peanuts', 'gluten'];
export const PREDEFINED_DIET_IDS: DietId[] = ['vegan', 'lactose-free', 'gluten-free'];
export const PREDEFINED_HEALTH_IDS: HealthId[] = ['diabetes', 'hypertension', 'heart_disease'];

export const EXTENDED_ALLERGY_IDS: ExtendedAllergyId[] = [
  'peanuts',
  'tree_nuts',
  'milk',
  'lactose',
  'soy',
  'eggs',
  'gluten',
  'wheat',
  'shellfish',
  'sesame',
];

export const EXTENDED_DIET_IDS: ExtendedDietId[] = [
  'vegetarian',
  'vegan',
  'eggetarian',
  'jain',
  'gluten-free',
  'lactose-free',
  'low-carb',
  'no-added-sugar',
];

export const EXTENDED_HEALTH_IDS: ExtendedHealthId[] = [
  'diabetes',
  'hypertension',
  'heart_disease',
  'high_cholesterol',
];

export const NUTRITION_GOAL_IDS: NutritionGoalId[] = [
  'sugar',
  'sodium',
  'saturated_fat',
  'cholesterol',
  'calories',
  'protein',
  'fibre',
];

export const BUILDER_CATEGORIES: BuilderCategory[] = [
  'allergy',
  'diet',
  'health_condition',
  'food_avoid',
];

export const MAX_CUSTOM_PROFILE_ENTRIES = 50;

export const PROFILE_CATEGORIES: ProfileCategory[] = [
  'allergy',
  'diet',
  'health_condition',
  'food_avoid',
  'nutrition_goal',
];

export const NUTRIENT_META: Record<
  NutrientMetricKey,
  { unit: string; defaultOperator: 'max' | 'min'; defaultThreshold: number }
> = {
  sugar: { unit: 'g', defaultOperator: 'max', defaultThreshold: 10 },
  sodium: { unit: 'mg', defaultOperator: 'max', defaultThreshold: 400 },
  saturated_fat: { unit: 'g', defaultOperator: 'max', defaultThreshold: 5 },
  cholesterol: { unit: 'mg', defaultOperator: 'max', defaultThreshold: 20 },
  calories: { unit: 'kcal', defaultOperator: 'max', defaultThreshold: 400 },
  protein: { unit: 'g', defaultOperator: 'min', defaultThreshold: 5 },
  fibre: { unit: 'g', defaultOperator: 'min', defaultThreshold: 3 },
};

export const EXTENDED_ALLERGY_SYNONYMS: Record<ExtendedAllergyId, string[]> = {
  peanuts: [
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
  tree_nuts: [
    'tree nut',
    'tree nuts',
    'almond',
    'almonds',
    'almond flour',
    'cashew',
    'cashews',
    'cashew nut',
    'kaju',
    'walnut',
    'walnuts',
    'pistachio',
    'pistachios',
    'hazelnut',
    'hazelnuts',
    'pecan',
    'pecans',
    'macadamia',
    'brazil nut',
    'pine nut',
    'pine nuts',
    'marzipan',
    'praline',
    'gianduja',
    'nuts',
  ],
  milk: [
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
  lactose: [
    'lactose',
    'milk',
    'milk solids',
    'milk powder',
    'skimmed milk powder',
    'whole milk powder',
    'whey',
    'whey powder',
    'buttermilk',
    'cream',
    'cream powder',
    'butter',
    'ghee',
    'cheese',
    'yogurt',
    'yoghurt',
    'curd',
    'paneer',
    'khoya',
    'mawa',
    'malai',
    'milk fat',
  ],
  soy: [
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
  eggs: [
    'egg',
    'eggs',
    'egg white',
    'egg whites',
    'egg yolk',
    'egg yolks',
    'egg powder',
    'whole egg',
    'dried egg',
    'albumin',
    'albumen',
    'ovalbumin',
    'ovomucoid',
    'lysozyme',
    'meringue',
    'mayonnaise',
  ],
  gluten: [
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
  wheat: [
    'wheat',
    'wheat flour',
    'refined wheat flour',
    'whole wheat',
    'whole wheat flour',
    'wheat starch',
    'vital wheat gluten',
    'maida',
    'atta',
    'suji',
    'sooji',
    'rava',
    'dalia',
    'durum',
    'semolina',
    'couscous',
    'bulgur',
    'spelt',
    'kamut',
    'farro',
  ],
  shellfish: [
    'shellfish',
    'crustacean',
    'crustaceans',
    'shrimp',
    'shrimps',
    'prawn',
    'prawns',
    'crab',
    'lobster',
    'crayfish',
    'crawfish',
    'clam',
    'clams',
    'mussel',
    'mussels',
    'oyster',
    'oysters',
    'scallop',
    'scallops',
    'squid',
    'calamari',
    'octopus',
    'krill',
    'mollusc',
    'molluscs',
    'mollusk',
    'mollusks',
  ],
  sesame: [
    'sesame',
    'sesame seed',
    'sesame seeds',
    'sesame oil',
    'sesame paste',
    'tahini',
    'til',
    'gingelly',
    'gingelly oil',
    'benne',
    'beniseed',
  ],
};

export const NON_VEGETARIAN_TERMS: string[] = [
  'meat',
  'chicken',
  'beef',
  'pork',
  'mutton',
  'lamb',
  'bacon',
  'ham',
  'sausage',
  'fish',
  'anchovy',
  'salmon',
  'tuna',
  'shrimp',
  'prawn',
  'crab',
  'lobster',
  'oyster',
  'gelatin',
  'gelatine',
  'lard',
  'tallow',
  'carmine',
  'cochineal',
  'shellac',
  'isinglass',
  'collagen',
  'rennet',
  'egg',
  'eggs',
  'egg white',
  'egg yolk',
  'egg powder',
  'albumin',
  'albumen',
];

export const NON_EGGETARIAN_TERMS: string[] = NON_VEGETARIAN_TERMS.filter(
  (t) => !['egg', 'eggs', 'egg white', 'egg yolk', 'egg powder', 'albumin', 'albumen'].includes(t)
);

export const JAIN_RESTRICTED_TERMS: string[] = [
  ...NON_VEGETARIAN_TERMS,
  'honey',
  'onion',
  'onions',
  'onion powder',
  'dehydrated onion',
  'garlic',
  'garlic powder',
  'dehydrated garlic',
  'shallot',
  'shallots',
  'leek',
  'chive',
  'chives',
  'potato',
  'potatoes',
  'potato starch',
  'potato flakes',
  'sweet potato',
  'carrot',
  'carrots',
  'beet',
  'beetroot',
  'radish',
  'turnip',
  'yam',
  'ginger',
  'alcohol',
  'wine',
  'beer',
];

export const ADDED_SUGAR_TERMS: string[] = [
  'sugar',
  'cane sugar',
  'brown sugar',
  'invert sugar',
  'invert sugar syrup',
  'sucrose',
  'glucose',
  'glucose syrup',
  'fructose',
  'high fructose corn syrup',
  'corn syrup',
  'dextrose',
  'maltose',
  'malt syrup',
  'liquid glucose',
  'honey',
  'jaggery',
  'molasses',
  'caramel',
  'agave',
  'maple syrup',
  'date syrup',
  'fruit juice concentrate',
];

export const LOW_CARB_RESTRICTED_TERMS: string[] = [
  ...ADDED_SUGAR_TERMS,
  'refined wheat flour',
  'maida',
  'wheat flour',
  'rice flour',
  'corn flour',
  'cornflour',
  'cornstarch',
  'potato starch',
  'tapioca starch',
  'maltodextrin',
  'semolina',
  'suji',
  'rava',
];

export const TRANS_HYDROGENATED_FAT_TERMS: string[] = [
  'partially hydrogenated',
  'hydrogenated vegetable oil',
  'hydrogenated fat',
  'hydrogenated oil',
  'vanaspati',
  'margarine',
  'trans fat',
];

const CORE_ALLERGEN_SET = new Set<AllergenId>(['milk', 'soy', 'peanuts', 'gluten']);
const CORE_DIET_SET = new Set<DietId>(['vegan', 'lactose-free', 'gluten-free']);
const CORE_HEALTH_SET = new Set<HealthId>(['diabetes', 'hypertension', 'heart_disease']);

const VALID_EXTENDED_ALLERGIES = new Set<ExtendedAllergyId>(EXTENDED_ALLERGY_IDS);
const VALID_EXTENDED_DIETS = new Set<ExtendedDietId>(EXTENDED_DIET_IDS);
const VALID_EXTENDED_HEALTH = new Set<ExtendedHealthId>(EXTENDED_HEALTH_IDS);
const VALID_NUTRITION_GOALS = new Set<NutritionGoalId>(NUTRITION_GOAL_IDS);
const VALID_CATEGORIES = new Set<ProfileCategory>(PROFILE_CATEGORIES);

const SAFE_ENTRY_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  const stripped = Array.from(value)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : ch;
    })
    .join('');
  return stripped.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeStringList(items: unknown, maxLen = 80, maxItems = 100): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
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

export function parseTermListInput(raw: string): string[] {
  return normalizeStringList(raw.split(/[,;\n]+/));
}

function sanitizeNutrientRules(raw: unknown): CustomNutrientRule[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomNutrientRule[] = [];
  const seenKeys = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const nutrient = typeof obj.nutrient === 'string' && VALID_NUTRITION_GOALS.has(obj.nutrient as NutritionGoalId)
      ? (obj.nutrient as NutrientMetricKey)
      : null;
    if (!nutrient) continue;
    const operator = obj.operator === 'min' ? 'min' : 'max';
    const rawThreshold =
      typeof obj.threshold === 'number'
        ? obj.threshold
        : typeof obj.threshold === 'string' && obj.threshold.trim() !== ''
          ? Number(obj.threshold)
          : NUTRIENT_META[nutrient].defaultThreshold;
    if (!Number.isFinite(rawThreshold) || rawThreshold < 0 || rawThreshold > 100000) continue;

    const dedupeKey = `${nutrient}:${operator}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const id =
      typeof obj.id === 'string' && SAFE_ENTRY_ID_RE.test(obj.id.trim())
        ? obj.id.trim()
        : `nr_${nutrient}_${operator}`;

    out.push({
      id,
      nutrient,
      operator,
      threshold: Math.round(rawThreshold * 100) / 100,
      unit: NUTRIENT_META[nutrient].unit,
    });
  }
  return out;
}

export function sanitizeCustomEntries(raw: unknown): CustomProfileEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, CustomProfileEntry>();
  const now = new Date().toISOString();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = sanitizeText(obj.name, 100);
    if (!name) continue;
    const category =
      typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as ProfileCategory)
        ? (obj.category as ProfileCategory)
        : null;
    if (!category) continue;

    const id =
      typeof obj.id === 'string' && SAFE_ENTRY_ID_RE.test(obj.id.trim())
        ? obj.id.trim()
        : `cp_${Date.now().toString(36)}_${byId.size}`;

    const createdAt =
      typeof obj.createdAt === 'string' && !Number.isNaN(Date.parse(obj.createdAt))
        ? obj.createdAt
        : now;
    const updatedAt =
      typeof obj.updatedAt === 'string' && !Number.isNaN(Date.parse(obj.updatedAt))
        ? obj.updatedAt
        : createdAt;

    const notes = sanitizeText(obj.notes, 500);
    const entry: CustomProfileEntry = {
      id,
      name,
      category,
      ingredientsToAvoid: normalizeStringList(obj.ingredientsToAvoid, 80, 120),
      ingredientsPreferred: normalizeStringList(obj.ingredientsPreferred, 80, 120),
      nutrientsToMonitor: sanitizeNutrientRules(obj.nutrientsToMonitor),
      ...(notes ? { notes } : {}),
      createdAt,
      updatedAt,
    };

    const existing = byId.get(id);
    if (!existing || Date.parse(entry.updatedAt) >= Date.parse(existing.updatedAt)) {
      byId.set(id, entry);
    }
  }

  return Array.from(byId.values());
}

function sanitizeTombstones(raw: unknown): DeletedEntryTombstone[] {
  if (!Array.isArray(raw)) return [];
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const byId = new Map<string, DeletedEntryTombstone>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && SAFE_ENTRY_ID_RE.test(obj.id.trim()) ? obj.id.trim() : '';
    const deletedAt =
      typeof obj.deletedAt === 'string' && !Number.isNaN(Date.parse(obj.deletedAt))
        ? obj.deletedAt
        : '';
    if (!id || !deletedAt) continue;
    if (Date.parse(deletedAt) < cutoff) continue;
    const prev = byId.get(id);
    if (!prev || Date.parse(deletedAt) > Date.parse(prev.deletedAt)) {
      byId.set(id, { id, deletedAt });
    }
  }
  return Array.from(byId.values());
}

function sanitizeNutritionTargets(
  raw: unknown
): Partial<Record<NutrientMetricKey, NutritionGoalTarget>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<NutrientMetricKey, NutritionGoalTarget>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_NUTRITION_GOALS.has(k as NutritionGoalId)) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const obj = v as Record<string, unknown>;
    const nutrient = k as NutrientMetricKey;
    const operator = obj.operator === 'min' ? 'min' : obj.operator === 'max' ? 'max' : NUTRIENT_META[nutrient].defaultOperator;
    const threshold =
      typeof obj.threshold === 'number' && Number.isFinite(obj.threshold) && obj.threshold >= 0 && obj.threshold <= 100000
        ? Math.round(obj.threshold * 100) / 100
        : NUTRIENT_META[nutrient].defaultThreshold;
    out[nutrient] = {
      operator,
      threshold,
      unit: NUTRIENT_META[nutrient].unit,
    };
  }
  return out;
}

export function sanitizeCustomPreferences(raw: unknown): ProfileCustomPreferences {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const extendedAllergies = Array.isArray(obj.extendedAllergies)
    ? Array.from(
        new Set(
          obj.extendedAllergies.filter(
            (v): v is ExtendedAllergyId => typeof v === 'string' && VALID_EXTENDED_ALLERGIES.has(v as ExtendedAllergyId)
          )
        )
      )
    : [];

  const extendedDiets = Array.isArray(obj.extendedDiets)
    ? Array.from(
        new Set(
          obj.extendedDiets.filter(
            (v): v is ExtendedDietId => typeof v === 'string' && VALID_EXTENDED_DIETS.has(v as ExtendedDietId)
          )
        )
      )
    : [];

  const extendedHealthConditions = Array.isArray(obj.extendedHealthConditions)
    ? Array.from(
        new Set(
          obj.extendedHealthConditions.filter(
            (v): v is ExtendedHealthId => typeof v === 'string' && VALID_EXTENDED_HEALTH.has(v as ExtendedHealthId)
          )
        )
      )
    : [];

  const nutritionGoals = Array.isArray(obj.nutritionGoals)
    ? Array.from(
        new Set(
          obj.nutritionGoals.filter(
            (v): v is NutritionGoalId => typeof v === 'string' && VALID_NUTRITION_GOALS.has(v as NutritionGoalId)
          )
        )
      )
    : [];

  const nutritionTargets = sanitizeNutritionTargets(obj.nutritionTargets);
  const customEntries = sanitizeCustomEntries(obj.customEntries);
  const deletedCustomEntryIds = sanitizeTombstones(obj.deletedCustomEntryIds);
  const updatedAt =
    typeof obj.updatedAt === 'string' && !Number.isNaN(Date.parse(obj.updatedAt))
      ? obj.updatedAt
      : undefined;

  return {
    version: 2,
    extendedAllergies,
    extendedDiets,
    extendedHealthConditions,
    nutritionGoals,
    nutritionTargets,
    customEntries,
    ...(deletedCustomEntryIds.length > 0 ? { deletedCustomEntryIds } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

const LEGACY_ALLERGY_NAMES: Partial<Record<ExtendedAllergyId, string>> = {
  tree_nuts: 'Tree nuts allergy',
  lactose: 'Lactose intolerance',
  eggs: 'Egg allergy',
  wheat: 'Wheat allergy',
  shellfish: 'Shellfish allergy',
  sesame: 'Sesame allergy',
};

const LEGACY_DIET_NAMES: Partial<Record<ExtendedDietId, string>> = {
  vegetarian: 'Vegetarian',
  eggetarian: 'Eggetarian',
  jain: 'Jain diet',
  'low-carb': 'Low-carb diet',
  'no-added-sugar': 'No added sugar',
};

const LEGACY_HEALTH_NAMES: Partial<Record<ExtendedHealthId, string>> = {
  high_cholesterol: 'High cholesterol',
};

function migrateLegacyExtendedSelections(params: {
  extAllergies: ExtendedAllergyId[];
  extDiets: ExtendedDietId[];
  extHealth: ExtendedHealthId[];
  customEntries: CustomProfileEntry[];
  tombstones: DeletedEntryTombstone[];
}): {
  customEntries: CustomProfileEntry[];
  predefinedAllergies: AllergenId[];
  predefinedDiets: DietId[];
  predefinedHealth: HealthId[];
} {
  const tombstoneIds = new Set(params.tombstones.map((t) => t.id));
  const nextEntries = [...params.customEntries];
  const hasEntryNamed = (cat: ProfileCategory, name: string, legacyId: string) =>
    nextEntries.some(
      (e) =>
        e.id === legacyId ||
        (e.category === cat && e.name.trim().toLowerCase() === name.trim().toLowerCase())
    );
  const now = new Date().toISOString();

  for (const id of params.extAllergies) {
    if (CORE_ALLERGEN_SET.has(id as AllergenId)) continue;
    const legacyId = `legacy_allergy_${id}`;
    const name = LEGACY_ALLERGY_NAMES[id] ?? id.replace(/_/g, ' ');
    if (tombstoneIds.has(legacyId) || hasEntryNamed('allergy', name, legacyId)) continue;
    nextEntries.push({
      id: legacyId,
      name,
      category: 'allergy',
      ingredientsToAvoid: [...(EXTENDED_ALLERGY_SYNONYMS[id] ?? [id.replace(/_/g, ' ')])],
      ingredientsPreferred: [],
      nutrientsToMonitor: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  for (const id of params.extDiets) {
    if (CORE_DIET_SET.has(id as DietId)) continue;
    const legacyId = `legacy_diet_${id}`;
    const name = LEGACY_DIET_NAMES[id] ?? id.replace(/-/g, ' ');
    if (tombstoneIds.has(legacyId) || hasEntryNamed('diet', name, legacyId)) continue;
    const avoidTerms =
      id === 'vegetarian'
        ? NON_VEGETARIAN_TERMS
        : id === 'eggetarian'
          ? NON_EGGETARIAN_TERMS
          : id === 'jain'
            ? JAIN_RESTRICTED_TERMS
            : id === 'low-carb'
              ? LOW_CARB_RESTRICTED_TERMS
              : id === 'no-added-sugar'
                ? ADDED_SUGAR_TERMS
                : [];
    nextEntries.push({
      id: legacyId,
      name,
      category: 'diet',
      ingredientsToAvoid: [...avoidTerms],
      ingredientsPreferred: [],
      nutrientsToMonitor:
        id === 'no-added-sugar'
          ? [{ id: 'nr_sugar_max', nutrient: 'sugar', operator: 'max', threshold: 5, unit: 'g' }]
          : [],
      createdAt: now,
      updatedAt: now,
    });
  }

  for (const id of params.extHealth) {
    if (CORE_HEALTH_SET.has(id as HealthId)) continue;
    const legacyId = `legacy_health_${id}`;
    const name = LEGACY_HEALTH_NAMES[id] ?? id.replace(/_/g, ' ');
    if (tombstoneIds.has(legacyId) || hasEntryNamed('health_condition', name, legacyId)) continue;
    nextEntries.push({
      id: legacyId,
      name,
      category: 'health_condition',
      ingredientsToAvoid: id === 'high_cholesterol' ? [...TRANS_HYDROGENATED_FAT_TERMS] : [],
      ingredientsPreferred: [],
      nutrientsToMonitor:
        id === 'high_cholesterol'
          ? [
              { id: 'nr_cholesterol_max', nutrient: 'cholesterol', operator: 'max', threshold: 20, unit: 'mg' },
              { id: 'nr_saturated_fat_max', nutrient: 'saturated_fat', operator: 'max', threshold: 5, unit: 'g' },
            ]
          : [],
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    customEntries: nextEntries,
    predefinedAllergies: Array.from(
      new Set<AllergenId>(
        params.extAllergies.filter((id): id is AllergenId => CORE_ALLERGEN_SET.has(id as AllergenId))
      )
    ),
    predefinedDiets: Array.from(
      new Set<DietId>(
        params.extDiets.filter((id): id is DietId => CORE_DIET_SET.has(id as DietId))
      )
    ),
    predefinedHealth: Array.from(
      new Set<HealthId>(
        params.extHealth.filter((id): id is HealthId => CORE_HEALTH_SET.has(id as HealthId))
      )
    ),
  };
}

/**
 * Normalizes a Profile so legacy arrays (`allergies`, `diets`, `health`) and
 * `customPreferences` stay strictly synchronized and cleanly validated, while
 * migrating legacy extended tiles into custom entries without silent data loss.
 */
export function normalizeProfile(raw: Partial<Profile> | null | undefined): Profile {
  const input = raw ?? {};
  const coreAllergies = Array.isArray(input.allergies)
    ? Array.from(new Set(input.allergies.filter((v): v is AllergenId => CORE_ALLERGEN_SET.has(v))))
    : [];
  const coreDiets = Array.isArray(input.diets)
    ? Array.from(new Set(input.diets.filter((v): v is DietId => CORE_DIET_SET.has(v))))
    : [];
  const coreHealth = Array.isArray(input.health)
    ? Array.from(new Set(input.health.filter((v): v is HealthId => CORE_HEALTH_SET.has(v))))
    : [];

  const cp = sanitizeCustomPreferences(input.customPreferences);

  const mergedExtAllergies = Array.from(
    new Set<ExtendedAllergyId>([...coreAllergies, ...(cp.extendedAllergies ?? [])])
  );
  const mergedExtDiets = Array.from(
    new Set<ExtendedDietId>([...coreDiets, ...(cp.extendedDiets ?? [])])
  );
  const mergedExtHealth = Array.from(
    new Set<ExtendedHealthId>([...coreHealth, ...(cp.extendedHealthConditions ?? [])])
  );

  const migrated = migrateLegacyExtendedSelections({
    extAllergies: mergedExtAllergies,
    extDiets: mergedExtDiets,
    extHealth: mergedExtHealth,
    customEntries: cp.customEntries ?? [],
    tombstones: cp.deletedCustomEntryIds ?? [],
  });

  if (input.customPreferences === undefined) {
    return {
      name: sanitizeText(input.name, 80),
      allergies: migrated.predefinedAllergies,
      diets: migrated.predefinedDiets,
      health: migrated.predefinedHealth,
      ...(input.language ? { language: input.language } : {}),
      ...(typeof input.syncConsent === 'boolean' ? { syncConsent: input.syncConsent } : {}),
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
      customEntries: migrated.customEntries,
    },
    ...(input.language ? { language: input.language } : {}),
    ...(typeof input.syncConsent === 'boolean' ? { syncConsent: input.syncConsent } : {}),
  };
}

export function getEffectiveAllergies(profile: Profile): ExtendedAllergyId[] {
  const norm = normalizeProfile(profile);
  return norm.customPreferences?.extendedAllergies ?? norm.allergies;
}

export function getEffectiveDiets(profile: Profile): ExtendedDietId[] {
  const norm = normalizeProfile(profile);
  return norm.customPreferences?.extendedDiets ?? norm.diets;
}

export function getEffectiveHealthConditions(profile: Profile): ExtendedHealthId[] {
  const norm = normalizeProfile(profile);
  return norm.customPreferences?.extendedHealthConditions ?? norm.health;
}

export function getEffectiveNutritionGoals(profile: Profile): NutritionGoalId[] {
  const norm = normalizeProfile(profile);
  return norm.customPreferences?.nutritionGoals ?? [];
}

export function getNutritionGoalTarget(
  profile: Profile,
  nutrient: NutrientMetricKey
): NutritionGoalTarget {
  const norm = normalizeProfile(profile);
  const saved = norm.customPreferences?.nutritionTargets?.[nutrient];
  if (saved) return saved;
  const meta = NUTRIENT_META[nutrient];
  return {
    operator: meta.defaultOperator,
    threshold: meta.defaultThreshold,
    unit: meta.unit,
  };
}

export function getCustomProfileEntries(profile: Profile): CustomProfileEntry[] {
  const norm = normalizeProfile(profile);
  return norm.customPreferences?.customEntries ?? [];
}

export function toggleExtendedAllergy(profile: Profile, id: ExtendedAllergyId): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const current = norm.customPreferences?.extendedAllergies ?? norm.allergies;
  const nextExt = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  const nextCore = nextExt.filter((x): x is AllergenId => CORE_ALLERGEN_SET.has(x as AllergenId));
  return normalizeProfile({
    ...norm,
    allergies: nextCore,
    customPreferences: {
      ...cp,
      extendedAllergies: nextExt,
      extendedDiets: norm.customPreferences?.extendedDiets ?? norm.diets,
      extendedHealthConditions: norm.customPreferences?.extendedHealthConditions ?? norm.health,
      updatedAt: new Date().toISOString(),
    },
  });
}

export function toggleExtendedDiet(profile: Profile, id: ExtendedDietId): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const current = norm.customPreferences?.extendedDiets ?? norm.diets;
  const nextExt = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  const nextCore = nextExt.filter((x): x is DietId => CORE_DIET_SET.has(x as DietId));
  return normalizeProfile({
    ...norm,
    diets: nextCore,
    customPreferences: {
      ...cp,
      extendedAllergies: norm.customPreferences?.extendedAllergies ?? norm.allergies,
      extendedDiets: nextExt,
      extendedHealthConditions: norm.customPreferences?.extendedHealthConditions ?? norm.health,
      updatedAt: new Date().toISOString(),
    },
  });
}

export function toggleExtendedHealthCondition(profile: Profile, id: ExtendedHealthId): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const current = norm.customPreferences?.extendedHealthConditions ?? norm.health;
  const nextExt = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  const nextCore = nextExt.filter((x): x is HealthId => CORE_HEALTH_SET.has(x as HealthId));
  return normalizeProfile({
    ...norm,
    health: nextCore,
    customPreferences: {
      ...cp,
      extendedAllergies: norm.customPreferences?.extendedAllergies ?? norm.allergies,
      extendedDiets: norm.customPreferences?.extendedDiets ?? norm.diets,
      extendedHealthConditions: nextExt,
      updatedAt: new Date().toISOString(),
    },
  });
}

export function toggleNutritionGoal(profile: Profile, id: NutritionGoalId): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const current = cp.nutritionGoals ?? [];
  const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  return normalizeProfile({
    ...norm,
    customPreferences: {
      ...cp,
      nutritionGoals: next,
      updatedAt: new Date().toISOString(),
    },
  });
}

export function updateNutritionGoalTarget(
  profile: Profile,
  nutrient: NutrientMetricKey,
  threshold: number,
  operator?: 'max' | 'min'
): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const meta = NUTRIENT_META[nutrient];
  const safeThreshold = Number.isFinite(threshold) && threshold >= 0 ? Math.round(threshold * 100) / 100 : meta.defaultThreshold;
  const currentTargets = cp.nutritionTargets ?? {};
  const nextTargets: Partial<Record<NutrientMetricKey, NutritionGoalTarget>> = {
    ...currentTargets,
    [nutrient]: {
      operator: operator ?? currentTargets[nutrient]?.operator ?? meta.defaultOperator,
      threshold: safeThreshold,
      unit: meta.unit,
    },
  };
  const goals = cp.nutritionGoals ?? [];
  const nextGoals = goals.includes(nutrient) ? goals : [...goals, nutrient];
  return normalizeProfile({
    ...norm,
    customPreferences: {
      ...cp,
      nutritionGoals: nextGoals,
      nutritionTargets: nextTargets,
      updatedAt: new Date().toISOString(),
    },
  });
}

export function createCustomProfileEntry(input: {
  id?: string;
  name: string;
  category: ProfileCategory;
  ingredientsToAvoid?: string[];
  ingredientsPreferred?: string[];
  nutrientsToMonitor?: CustomNutrientRule[];
  notes?: string;
}): CustomProfileEntry {
  const now = new Date().toISOString();
  const safeName = sanitizeText(input.name, 100);
  if (!safeName) {
    throw new Error('Custom entry name is required.');
  }
  const id =
    input.id && SAFE_ENTRY_ID_RE.test(input.id.trim())
      ? input.id.trim()
      : `cp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const notes = sanitizeText(input.notes, 500);
  return {
    id,
    name: safeName,
    category: input.category,
    ingredientsToAvoid: normalizeStringList(input.ingredientsToAvoid ?? [], 80, 120),
    ingredientsPreferred: normalizeStringList(input.ingredientsPreferred ?? [], 80, 120),
    nutrientsToMonitor: sanitizeNutrientRules(input.nutrientsToMonitor ?? []),
    ...(notes ? { notes } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function upsertCustomProfileEntry(
  profile: Profile,
  entryInput: {
    id?: string;
    name: string;
    category: ProfileCategory;
    ingredientsToAvoid?: string[];
    ingredientsPreferred?: string[];
    nutrientsToMonitor?: CustomNutrientRule[];
    notes?: string;
  }
): Profile {
  const norm = normalizeProfile(profile);
  const existingEntries = norm.customPreferences?.customEntries ?? [];
  const existing = entryInput.id ? existingEntries.find((e) => e.id === entryInput.id) : undefined;
  if (!existing && existingEntries.length >= MAX_CUSTOM_PROFILE_ENTRIES) {
    throw new Error('CUSTOM_ENTRY_LIMIT_EXCEEDED');
  }
  const built = createCustomProfileEntry(entryInput);

  const duplicate = existingEntries.find(
    (e) =>
      e.category === built.category &&
      e.id !== (existing?.id ?? built.id) &&
      e.name.trim().toLowerCase() === built.name.trim().toLowerCase()
  );
  if (duplicate) {
    throw new Error('DUPLICATE_CUSTOM_ENTRY');
  }

  const finalEntry: CustomProfileEntry = existing
    ? {
        ...built,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      }
    : built;

  const nextEntries = existing
    ? existingEntries.map((e) => (e.id === existing.id ? finalEntry : e))
    : [...existingEntries, finalEntry];

  const remainingTombstones = (norm.customPreferences?.deletedCustomEntryIds ?? []).filter(
    (t) => t.id !== finalEntry.id
  );

  const cp = sanitizeCustomPreferences(norm.customPreferences);
  return normalizeProfile({
    ...norm,
    customPreferences: {
      ...cp,
      customEntries: nextEntries,
      ...(remainingTombstones.length > 0 ? { deletedCustomEntryIds: remainingTombstones } : { deletedCustomEntryIds: undefined }),
      updatedAt: new Date().toISOString(),
    },
  });
}

export function deleteCustomProfileEntry(profile: Profile, entryId: string): Profile {
  const norm = normalizeProfile(profile);
  const cp = sanitizeCustomPreferences(norm.customPreferences);
  const existingEntries = cp.customEntries ?? [];
  const nextEntries = existingEntries.filter((e) => e.id !== entryId);
  const now = new Date().toISOString();
  const prevTombstones = (cp.deletedCustomEntryIds ?? []).filter(
    (t) => t.id !== entryId
  );
  const nextTombstones = [...prevTombstones, { id: entryId, deletedAt: now }];

  return normalizeProfile({
    ...norm,
    customPreferences: {
      ...cp,
      customEntries: nextEntries,
      deletedCustomEntryIds: nextTombstones,
      updatedAt: now,
    },
  });
}

const STOP_WORDS_FOR_NAME_MATCH = new Set([
  'allergy',
  'allergies',
  'intolerance',
  'sensitivity',
  'diet',
  'dietary',
  'preference',
  'health',
  'condition',
  'focus',
  'avoid',
  'free',
  'low',
  'high',
  'no',
  'custom',
  'rule',
  'plan',
  'watch',
]);

const FOOD_IDENTITY_SYNONYMS: Array<string[]> = [
  ['pickle', 'pickles', 'pickled', 'achar', 'achaar', 'uppinakayi', 'oorugai'],
  ['noodle', 'noodles', 'ramen'],
  ['chip', 'chips', 'crisp', 'crisps'],
  ['biscuit', 'biscuits', 'cookie', 'cookies'],
  ['candy', 'candies', 'toffee', 'toffees'],
  ['chocolate', 'chocolates', 'choco'],
  ['soft drink', 'soft drinks', 'soda', 'cola', 'aerated drink', 'carbonated beverage'],
  ['energy drink', 'energy drinks'],
  ['coffee', 'caffeine', 'espresso'],
  ['onion', 'onions'],
  ['garlic', 'garlics'],
  ['mushroom', 'mushrooms'],
  ['tomato', 'tomatoes'],
  ['potato', 'potatoes'],
  ['chilli', 'chillies', 'chili', 'chilies'],
  ['brinjal', 'eggplant', 'aubergine'],
  ['okra', 'ladyfinger', 'bhindi'],
  ['coriander', 'cilantro', 'dhania'],
  ['fenugreek', 'methi'],
  ['turmeric', 'haldi'],
  ['jaggery', 'gur', 'bella'],
  ['honey', 'shahad'],
];

const NO_SINGULAR_SUFFIX_RE = /(?:ss|us|is|os|as)$/i;

export function singularizeFoodWord(word: string): string {
  const w = word.trim().toLowerCase();
  if (w.length < 4 || NO_SINGULAR_SUFFIX_RE.test(w)) return w;
  if (w.length >= 5 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length >= 5 && w.endsWith('oes')) return w.slice(0, -2);
  if (w.length >= 5 && /(?:ches|shes|xes|zes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}

export function expandFoodIdentityTerms(term: string): string[] {
  const clean = term.trim().toLowerCase();
  if (!clean) return [];
  const out = new Set<string>([clean]);

  // Add conservative singular form for single-word terms (e.g. "pickles" -> "pickle")
  if (!clean.includes(' ')) {
    const sing = singularizeFoodWord(clean);
    if (sing.length >= 3) out.add(sing);
    if (!clean.endsWith('s') && clean.length >= 4 && !NO_SINGULAR_SUFFIX_RE.test(clean) && !clean.endsWith('ed')) {
      if (clean.endsWith('y') && !/[aeiou]y$/.test(clean)) {
        out.add(`${clean.slice(0, -1)}ies`);
      } else {
        out.add(`${clean}s`);
      }
    }
  }

  for (const group of FOOD_IDENTITY_SYNONYMS) {
    if (group.includes(clean) || group.includes(singularizeFoodWord(clean))) {
      for (const alias of group) out.add(alias);
    }
  }

  return Array.from(out);
}

export interface InferredCustomRuleSet {
  avoidTerms: string[];
  matchMode: 'eggs' | 'tree_nuts' | 'general';
  nutrientRules: CustomNutrientRule[];
  isLactoseIntolerance: boolean;
}

/**
 * Derives practical ingredient and nutrient matching rules for any custom entry
 * even when the user entered only a concise name (e.g. "Sesame allergy",
 * "Jain diet", "Low-sodium diet", or "High cholesterol") via the `+` button.
 */
export function inferCustomEntryRules(entry: CustomProfileEntry): InferredCustomRuleSet {
  const lower = entry.name.toLowerCase();
  const inferredAvoid: string[] = [];
  const inferredNutrients: CustomNutrientRule[] = [];
  let matchMode: 'eggs' | 'tree_nuts' | 'general' = 'general';
  let isLactoseIntolerance = false;

  if (/\bsesame\b|\btil\b|\btahini\b|\bgingelly\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.sesame);
  }
  if (/\beggs?\b/.test(lower) && !/\beggplant\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.eggs);
    matchMode = 'eggs';
  }
  if (/\bshellfish\b|\bprawn\b|\bshrimp\b|\bcrab\b|\blobster\b|\bcrustacean\b|\bmollus[ck]\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.shellfish);
  }
  if (/tree\s*nut|\balmond|\bcashew|\bwalnut|\bpistachio|\bhazelnut|\bpecan/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.tree_nuts);
    matchMode = 'tree_nuts';
  }
  if (/\bwheat\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.wheat);
  }
  if (/\blactose\b/.test(lower)) {
    isLactoseIntolerance = true;
    inferredAvoid.push(
      'lactose',
      'milk',
      'milk solids',
      'milk powder',
      'skimmed milk powder',
      'whole milk powder',
      'whey',
      'whey powder',
      'buttermilk',
      'cream',
      'cream powder',
      'cheese',
      'yogurt',
      'yoghurt',
      'curd',
      'paneer',
      'khoya',
      'mawa',
      'malai'
    );
  }
  if (/\bfish\b/.test(lower) && !/\bshellfish\b/.test(lower)) {
    inferredAvoid.push('fish', 'salmon', 'tuna', 'cod', 'anchovy', 'anchovies', 'sardine', 'mackerel', 'fish oil', 'fish sauce');
  }
  if (/\bmustard\b/.test(lower)) {
    inferredAvoid.push('mustard', 'mustard seed', 'mustard seeds', 'mustard oil', 'mustard powder', 'rai', 'sarson');
  }
  if (/\bsulph?ite/.test(lower)) {
    inferredAvoid.push('sulfite', 'sulfites', 'sulphite', 'sulphites', 'sulfur dioxide', 'sulphur dioxide', 'metabisulfite', 'metabisulphite', 'e220', 'e221', 'e222', 'e223', 'e224', 'e226', 'e227', 'e228');
  }
  if (/\bpeanut|\bgroundnut/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.peanuts);
  }
  if (/\bmilk\b|\bdairy\b/.test(lower) && !isLactoseIntolerance) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.milk);
  }
  if (/\bsoya?\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.soy);
  }
  if (/\bgluten\b/.test(lower)) {
    inferredAvoid.push(...EXTENDED_ALLERGY_SYNONYMS.gluten);
  }

  if (/\bjain\b/.test(lower)) {
    inferredAvoid.push(...JAIN_RESTRICTED_TERMS);
  }
  if (/\bvegetarian\b/.test(lower) && !/\beggetarian\b/.test(lower)) {
    inferredAvoid.push(...NON_VEGETARIAN_TERMS);
  }
  if (/\beggetarian\b/.test(lower)) {
    inferredAvoid.push(...NON_EGGETARIAN_TERMS);
  }
  if (/low[-\s]?sugar|no[-\s]?added[-\s]?sugar|sugar[-\s]?free/.test(lower)) {
    inferredAvoid.push(...ADDED_SUGAR_TERMS);
    inferredNutrients.push({ id: 'inferred_sugar_max', nutrient: 'sugar', operator: 'max', threshold: 5, unit: 'g' });
  }
  if (/low[-\s]?sodium|low[-\s]?salt|salt[-\s]?free/.test(lower)) {
    inferredAvoid.push('salt', 'iodised salt', 'iodized salt', 'sea salt', 'rock salt', 'sodium', 'monosodium glutamate', 'msg', 'e621');
    inferredNutrients.push({ id: 'inferred_sodium_max', nutrient: 'sodium', operator: 'max', threshold: 300, unit: 'mg' });
  }
  if (/low[-\s]?carb|\bketo\b/.test(lower)) {
    inferredAvoid.push(...LOW_CARB_RESTRICTED_TERMS);
  }
  if (/\bvegan\b/.test(lower)) {
    inferredAvoid.push('milk', 'butter', 'ghee', 'cream', 'cheese', 'whey', 'casein', 'lactose', 'egg', 'eggs', 'honey', 'gelatin', 'gelatine', 'meat', 'chicken', 'fish');
  }

  if (/\bcholesterol\b/.test(lower)) {
    inferredAvoid.push(...TRANS_HYDROGENATED_FAT_TERMS);
    inferredNutrients.push(
      { id: 'inferred_cholesterol_max', nutrient: 'cholesterol', operator: 'max', threshold: 20, unit: 'mg' },
      { id: 'inferred_sat_fat_max', nutrient: 'saturated_fat', operator: 'max', threshold: 5, unit: 'g' }
    );
  }
  if (/\bobes|weight\b|\bcalorie/.test(lower)) {
    inferredNutrients.push(
      { id: 'inferred_calories_max', nutrient: 'calories', operator: 'max', threshold: 250, unit: 'kcal' },
      { id: 'inferred_sugar_max', nutrient: 'sugar', operator: 'max', threshold: 10, unit: 'g' },
      { id: 'inferred_sat_fat_max', nutrient: 'saturated_fat', operator: 'max', threshold: 5, unit: 'g' }
    );
  }
  if (/\bheart\b|\bcardiac\b|\bcardio/.test(lower)) {
    inferredAvoid.push(...TRANS_HYDROGENATED_FAT_TERMS);
    inferredNutrients.push(
      { id: 'inferred_sat_fat_max', nutrient: 'saturated_fat', operator: 'max', threshold: 5, unit: 'g' },
      { id: 'inferred_sodium_max', nutrient: 'sodium', operator: 'max', threshold: 400, unit: 'mg' }
    );
  }
  if (/\bdiabet|\bglycemic|\bblood\s*sugar/.test(lower)) {
    inferredAvoid.push(...ADDED_SUGAR_TERMS);
    inferredNutrients.push({ id: 'inferred_sugar_max', nutrient: 'sugar', operator: 'max', threshold: 10, unit: 'g' });
  }
  if (/\bhypertens|\bblood\s*pressure/.test(lower)) {
    inferredNutrients.push({ id: 'inferred_sodium_max', nutrient: 'sodium', operator: 'max', threshold: 300, unit: 'mg' });
  }

  // Fallback for arbitrary custom allergy/diet/food_avoid names (e.g. "Kiwi allergy" -> "kiwi", "Pickles" -> "pickles"/"pickle")
  if (
    entry.ingredientsToAvoid.length === 0 &&
    inferredAvoid.length === 0 &&
    inferredNutrients.length === 0 &&
    entry.nutrientsToMonitor.length === 0 &&
    (entry.category === 'allergy' || entry.category === 'diet' || entry.category === 'food_avoid')
  ) {
    const tokens = lower
      .split(/[^a-z0-9]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 3 && !STOP_WORDS_FOR_NAME_MATCH.has(t));
    if (tokens.length > 0) {
      inferredAvoid.push(tokens.join(' '), ...tokens);
    }
  }

  // Expand conservative singular/plural and well-known food-identity synonyms (e.g. pickles <-> pickle / achar / achaar)
  const baseAvoid = [...entry.ingredientsToAvoid, ...inferredAvoid];
  const expandedAvoid: string[] = [...baseAvoid];
  for (const term of baseAvoid) {
    const clean = term.trim().toLowerCase();
    if (!clean) continue;
    for (const v of expandFoodIdentityTerms(clean)) {
      expandedAvoid.push(v);
    }
  }

  const combinedAvoid = normalizeStringList(expandedAvoid, 100, 150);
  const nutrientMap = new Map<string, CustomNutrientRule>();
  for (const r of [...inferredNutrients, ...entry.nutrientsToMonitor]) {
    nutrientMap.set(`${r.nutrient}:${r.operator}`, r);
  }

  return {
    avoidTerms: combinedAvoid,
    matchMode,
    nutrientRules: Array.from(nutrientMap.values()),
    isLactoseIntolerance,
  };
}

export function countActiveProfileRules(profile: Profile): {
  allergiesCount: number;
  dietsCount: number;
  healthCount: number;
  foodAvoidCount: number;
  nutritionGoalsCount: number;
  customCount: number;
  total: number;
} {
  const norm = normalizeProfile(profile);
  const custom = getCustomProfileEntries(norm);

  const customAllergies = custom.filter((c) => c.category === 'allergy').length;
  const customDiets = custom.filter((c) => c.category === 'diet').length;
  const customHealth = custom.filter((c) => c.category === 'health_condition' || c.category === 'nutrition_goal').length;
  const foodAvoidCount = custom.filter((c) => c.category === 'food_avoid').length;

  const allergiesCount = norm.allergies.length + customAllergies;
  const dietsCount = norm.diets.length + customDiets;
  const healthCount = norm.health.length + customHealth;

  return {
    allergiesCount,
    dietsCount,
    healthCount,
    foodAvoidCount,
    nutritionGoalsCount: 0,
    customCount: custom.length,
    total: allergiesCount + dietsCount + healthCount + foodAvoidCount,
  };
}

export function hasAnyProfilePreferences(profile: Profile): boolean {
  return countActiveProfileRules(profile).total > 0;
}

/**
 * Non-destructive merge between a local (possibly offline-edited) profile and a
 * cloud profile. Preserves custom entries created/edited offline without
 * duplicating IDs, respects deletion tombstones, and merges timestamps cleanly.
 */
export function mergeProfiles(
  localRaw: Profile,
  cloudRaw: Profile | null,
  localHasPendingEdits = false
): Profile {
  const local = normalizeProfile(localRaw);
  if (!cloudRaw) return local;
  const cloud = normalizeProfile(cloudRaw);

  const localTs = Date.parse(local.customPreferences?.updatedAt ?? '') || 0;
  const cloudTs = Date.parse(cloud.customPreferences?.updatedAt ?? '') || 0;

  // Merge deletion tombstones by latest deletedAt
  const tombstoneMap = new Map<string, string>();
  for (const t of [
    ...(cloud.customPreferences?.deletedCustomEntryIds ?? []),
    ...(local.customPreferences?.deletedCustomEntryIds ?? []),
  ]) {
    const prev = tombstoneMap.get(t.id);
    if (!prev || Date.parse(t.deletedAt) > Date.parse(prev)) {
      tombstoneMap.set(t.id, t.deletedAt);
    }
  }

  // Non-destructive union merge of custom entries by id, respecting tombstones & updatedAt
  const entryMap = new Map<string, CustomProfileEntry>();
  for (const e of [...(cloud.customPreferences?.customEntries ?? []), ...(local.customPreferences?.customEntries ?? [])]) {
    const deletedAt = tombstoneMap.get(e.id);
    if (deletedAt && Date.parse(deletedAt) >= (Date.parse(e.updatedAt) || 0)) {
      continue;
    }
    const existing = entryMap.get(e.id);
    if (!existing || (Date.parse(e.updatedAt) || 0) >= (Date.parse(existing.updatedAt) || 0)) {
      entryMap.set(e.id, e);
    }
  }

  const preferLocalScalars = localHasPendingEdits ? localTs >= cloudTs || cloudTs === 0 : localTs > cloudTs;

  const primary = preferLocalScalars ? local : cloud;
  const secondary = preferLocalScalars ? cloud : local;

  const mergedTombstones: DeletedEntryTombstone[] = Array.from(tombstoneMap.entries()).map(
    ([id, deletedAt]) => ({ id, deletedAt })
  );

  const primaryAllergies = primary.customPreferences?.extendedAllergies ?? primary.allergies;
  const secondaryAllergies = secondary.customPreferences?.extendedAllergies ?? secondary.allergies;
  const primaryDiets = primary.customPreferences?.extendedDiets ?? primary.diets;
  const secondaryDiets = secondary.customPreferences?.extendedDiets ?? secondary.diets;
  const primaryHealth = primary.customPreferences?.extendedHealthConditions ?? primary.health;
  const secondaryHealth = secondary.customPreferences?.extendedHealthConditions ?? secondary.health;

  const mergedAllergies = localHasPendingEdits
    ? Array.from(new Set([...primaryAllergies, ...secondaryAllergies]))
    : primaryAllergies;
  const mergedDiets = localHasPendingEdits
    ? Array.from(new Set([...primaryDiets, ...secondaryDiets]))
    : primaryDiets;
  const mergedHealth = localHasPendingEdits
    ? Array.from(new Set([...primaryHealth, ...secondaryHealth]))
    : primaryHealth;
  const mergedGoals = localHasPendingEdits
    ? Array.from(new Set([...(primary.customPreferences?.nutritionGoals ?? []), ...(secondary.customPreferences?.nutritionGoals ?? [])]))
    : (primary.customPreferences?.nutritionGoals ?? []);

  const mergedTargets = {
    ...(secondary.customPreferences?.nutritionTargets ?? {}),
    ...(primary.customPreferences?.nutritionTargets ?? {}),
  };

  return normalizeProfile({
    name: primary.name || secondary.name,
    allergies: mergedAllergies.filter((id): id is AllergenId => CORE_ALLERGEN_SET.has(id as AllergenId)),
    diets: mergedDiets.filter((id): id is DietId => CORE_DIET_SET.has(id as DietId)),
    health: mergedHealth.filter((id): id is HealthId => CORE_HEALTH_SET.has(id as HealthId)),
    language: primary.language ?? secondary.language,
    syncConsent: primary.syncConsent ?? secondary.syncConsent,
    customPreferences: {
      version: 2,
      extendedAllergies: mergedAllergies,
      extendedDiets: mergedDiets,
      extendedHealthConditions: mergedHealth,
      nutritionGoals: mergedGoals,
      nutritionTargets: mergedTargets,
      customEntries: Array.from(entryMap.values()),
      ...(mergedTombstones.length > 0 ? { deletedCustomEntryIds: mergedTombstones } : {}),
      updatedAt: new Date(Math.max(localTs, cloudTs, Date.now())).toISOString(),
    },
  });
}
