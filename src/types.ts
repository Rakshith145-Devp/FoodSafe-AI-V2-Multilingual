export type AllergenId = 'milk' | 'soy' | 'peanuts' | 'gluten';
export type DietId = 'vegan' | 'lactose-free' | 'gluten-free';
export type HealthId = 'diabetes' | 'hypertension' | 'heart_disease';

export type ExtendedAllergyId =
  | 'peanuts'
  | 'tree_nuts'
  | 'milk'
  | 'lactose'
  | 'soy'
  | 'eggs'
  | 'gluten'
  | 'wheat'
  | 'shellfish'
  | 'sesame';

export type ExtendedDietId =
  | 'vegetarian'
  | 'vegan'
  | 'eggetarian'
  | 'jain'
  | 'gluten-free'
  | 'lactose-free'
  | 'low-carb'
  | 'no-added-sugar';

export type ExtendedHealthId =
  | 'diabetes'
  | 'hypertension'
  | 'heart_disease'
  | 'high_cholesterol';

export type NutrientMetricKey =
  | 'sugar'
  | 'sodium'
  | 'saturated_fat'
  | 'cholesterol'
  | 'calories'
  | 'protein'
  | 'fibre';

export type NutritionGoalId = NutrientMetricKey;
export type ProfileCategory = 'allergy' | 'diet' | 'health_condition' | 'food_avoid' | 'nutrition_goal';
export type BuilderCategory = 'allergy' | 'diet' | 'health_condition' | 'food_avoid';

export type NutritionalBenefitKey = 'protein' | 'fibre' | 'calcium' | 'iron' | 'potassium';
export type NutritionalBenefitTier = 'rich' | 'source' | 'present';

export interface NutritionalBenefitItem {
  nutrient: NutritionalBenefitKey;
  value: number;
  unit: 'g' | 'mg';
  basis: 'per_100g' | 'per_serving' | 'unknown';
  tier: NutritionalBenefitTier;
  roleKey: string;
}

export interface NutritionalBenefitsReport {
  items: NutritionalBenefitItem[];
  servingSizeText?: string;
  basis?: 'per_100g' | 'per_serving' | 'unknown';
  dataReliable: boolean;
  missingOrUnreliableNoteKey?: string;
}

export interface NutritionTableRow {
  label: string;
  unit?: string | null;
  per100g?: number | null;
  perServing?: number | null;
  percentRda?: number | null;
  sourceColumn?: 'per_100g' | 'per_serving' | 'percent_rda' | 'unknown';
}

export interface NutritionValuesSnapshot {
  totalSugar?: number;
  addedSugar?: number;
  sodiumMg?: number;
  saltG?: number;
  saturatedFat?: number;
  transFat?: number;
  cholesterolMg?: number;
  caloriesKcal?: number;
  protein?: number;
  fibre?: number;
  calciumMg?: number;
  ironMg?: number;
  potassiumMg?: number;
}

export interface CustomNutrientRule {
  id: string;
  nutrient: NutrientMetricKey;
  operator: 'max' | 'min';
  threshold: number;
  unit: string;
}

export interface CustomProfileEntry {
  id: string;
  name: string;
  category: ProfileCategory;
  ingredientsToAvoid: string[];
  ingredientsPreferred: string[];
  nutrientsToMonitor: CustomNutrientRule[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeletedEntryTombstone {
  id: string;
  deletedAt: string;
}

export interface NutritionGoalTarget {
  operator: 'max' | 'min';
  threshold: number;
  unit: string;
}

export interface ProfileCustomPreferences {
  version?: number;
  extendedAllergies?: ExtendedAllergyId[];
  extendedDiets?: ExtendedDietId[];
  extendedHealthConditions?: ExtendedHealthId[];
  nutritionGoals?: NutritionGoalId[];
  nutritionTargets?: Partial<Record<NutrientMetricKey, NutritionGoalTarget>>;
  customEntries?: CustomProfileEntry[];
  deletedCustomEntryIds?: DeletedEntryTombstone[];
  updatedAt?: string;
  [key: string]: unknown;
}

export type Verdict = 'safe' | 'caution' | 'danger';

export type LanguageCode = 'en' | 'kn' | 'hi' | 'ta';

export type SyncStatus = 'local-only' | 'pending' | 'synced' | 'failed';
export type ConnectionMode = 'online-ai-ready' | 'online-ai-unavailable' | 'offline-local';

export type IngredientCategory =
  | 'grain'
  | 'dairy'
  | 'legume'
  | 'sweetener'
  | 'oil_fat'
  | 'protein'
  | 'additive'
  | 'preservative'
  | 'flavour_enhancer'
  | 'emulsifier'
  | 'colouring'
  | 'seasoning'
  | 'acidulant'
  | 'fruit_veg'
  | 'other'
  | 'unknown';

export interface IngredientInsight {
  name: string;
  status: 'confirmed_allergen' | 'possible_match' | 'recognized' | 'unknown';
  category: IngredientCategory;
  explanationKey: string;
  matchedAllergen?: AllergenId;
  originalTerm?: string;
  commonName?: string;
  simpleExplanation?: string;
  allergenConnection?: {
    allergen?: AllergenId;
    certainty: 'confirmed' | 'possible' | 'none';
    note?: string;
  };
  detectionConfidence?: number;
}

export interface Profile {
  name: string;
  allergies: AllergenId[];
  diets: DietId[];
  health: HealthId[];
  customPreferences?: ProfileCustomPreferences;
  language?: LanguageCode;
  syncConsent?: boolean;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface AllergenFlag {
  allergen: AllergenId;
  ingredient: string;
  source: 'declared' | 'ingredient' | 'ambiguous' | 'traces';
}

export interface Additive {
  code: string;
  name: string;
  note: string;
  concern: boolean;
  ins?: string;
  commonName?: string;
  functionClass?: string;
  source?: string;
  relatedAllergen?: AllergenId | null;
}

export interface VisionAdditiveInput {
  code: string;
  name: string;
}

export interface VisionExtraction {
  productName: string | null;
  rawText: string;
  ingredients: string[];
  declaredContains: string[];
  mayContain: string[];
  additives: VisionAdditiveInput[];
  expiryText: string | null;
  expiryIso: string | null;
  mrpText?: string | null;
  mrpAmount?: number | null;
  manufacturingDateText?: string | null;
  manufacturingDateIso?: string | null;
  manufacturingDateKind?: 'mfg' | 'packed' | null;
  shelfLifeText?: string | null;
  productCategory?: string | null;
  sugarPer100g: number | null;
  totalSugarPer100g?: number | null;
  addedSugarPer100g?: number | null;
  sodiumMgPer100g: number | null;
  saltGPer100g: number | null;
  nutritionBasis?: 'per_100g' | 'per_serving' | 'unknown' | null;
  nutritionBasisNote?: string | null;
  nutritionColumns?: string[];
  nutritionRows?: NutritionTableRow[];
  saturatedFatPer100g?: number | null;
  transFatPer100g?: number | null;
  cholesterolMgPer100g?: number | null;
  caloriesKcalPer100g?: number | null;
  proteinPer100g?: number | null;
  fibrePer100g?: number | null;
  calciumMgPer100g?: number | null;
  ironMgPer100g?: number | null;
  potassiumMgPer100g?: number | null;
  servingSizeText?: string | null;
  detectedBarcode?: string | null;
  confidence: number;
  unreadableFields: string[];
  notes: string[];
}

export interface ExtractedLabel {
  ingredients: string[];
  declaredContains: AllergenId[];
  mayContain: AllergenId[];
  rawDeclaredTerms?: string[];
  rawMayTerms?: string[];
  flags: AllergenFlag[];
  additives: Additive[];
  additivesReliable?: boolean;
  expiry: {
    iso?: string;
    status: 'expired' | 'soon' | 'ok' | 'uncertain' | 'unknown';
    text?: string;
    labelType?: 'use_by' | 'expiry' | 'best_before' | 'unlabelled' | 'conflict';
    precision?: 'day' | 'month';
    note?: string;
    candidates?: Array<{
      raw: string;
      kind: 'use_by' | 'expiry' | 'best_before' | 'mfg' | 'packed' | 'batch' | 'unlabelled';
      iso?: string;
      precision?: 'day' | 'month';
    }>;
  };
  mrp?: {
    text: string;
    amount?: number;
    currency?: string;
  };
  manufacturingDate?: {
    text: string;
    iso?: string;
    precision?: 'day' | 'month';
    kind: 'mfg' | 'packed';
    status?: 'detected' | 'uncertain';
    note?: string;
  };
  shelfLife?: string;
  shelfLifeSource?: 'printed' | 'calculated';
  shelfLifeBasis?: string;
  productCategory?: string;
  sugarPer100g?: number;
  totalSugarPer100g?: number;
  addedSugarPer100g?: number;
  sodiumMgPer100g?: number;
  saltGPer100g?: number;
  sodiumSource?: 'printed' | 'derived_from_salt';
  nutritionBasis?: 'per_100g' | 'per_serving' | 'unknown';
  nutritionBasisNote?: string;
  nutritionColumns?: string[];
  nutritionRows?: NutritionTableRow[];
  nutritionPerServing?: NutritionValuesSnapshot;
  nutritionPercentRda?: Record<string, number>;
  saturatedFatPer100g?: number;
  transFatPer100g?: number;
  cholesterolMgPer100g?: number;
  caloriesKcalPer100g?: number;
  proteinPer100g?: number;
  fibrePer100g?: number;
  calciumMgPer100g?: number;
  ironMgPer100g?: number;
  potassiumMgPer100g?: number;
  servingSizeText?: string;
  warnings: string[];
  unreadableFields?: string[];
  extractionNotes?: string[];
  ingredientInsights?: IngredientInsight[];
  unknownIngredients?: string[];
  analysisCompleteness?: 'complete' | 'partial' | 'insufficient';
  detectedBarcode?: string;
}

export type FindingClassification =
  | 'allergy_match'
  | 'dietary_conflict'
  | 'health_nutrition_concern'
  | 'insufficient_info'
  | 'no_conflict';

export type FindingEvidenceSource =
  | 'declared_notice'
  | 'ingredient_list'
  | 'may_contain_notice'
  | 'nutrition_table'
  | 'product_name'
  | 'product_category'
  | 'custom_rule'
  | 'missing_data';

export interface Finding {
  id: string;
  level: Verdict;
  title: string;
  detail: string;
  i18nKey?: string;
  i18nParams?: Record<string, string | number>;
  classification?: FindingClassification;
  responsibleItem?: string;
  evidence?: string;
  evidenceSource?: FindingEvidenceSource;
  ruleName?: string;
  customEntryId?: string;
}

export type ScanSource = 'gemini' | 'ocr' | 'sample' | 'openfoodfacts';

export interface OpenFoodFactsProduct {
  barcode: string;
  productName: string | null;
  brands: string | null;
  quantity: string | null;
  categories?: string[];
  categoriesTags?: string[];
  nutriscoreGrade?: string | null;
  novaGroup?: number | null;
  apiVersion?: 'v3';
  ingredientsText: string | null;
  allergensTags: string[];
  tracesTags: string[];
  additivesTags: string[];
  nutriments: {
    sugarsPer100g: number | null;
    sodiumMgPer100g: number | null;
    saltGPer100g: number | null;
    energyKcalPer100g: number | null;
    saturatedFatPer100g?: number | null;
    transFatPer100g?: number | null;
    cholesterolMgPer100g?: number | null;
    proteinsPer100g?: number | null;
    fiberPer100g?: number | null;
    calciumMgPer100g?: number | null;
    ironMgPer100g?: number | null;
    potassiumMgPer100g?: number | null;
    servingSizeText?: string | null;
  };
  imageUrl: string | null;
  ingredientsImageUrl: string | null;
  nutritionImageUrl: string | null;
  productUrl: string | null;
  attribution: {
    source: 'Open Food Facts';
    license: 'Open Database License (ODbL)';
    imageLicense: 'Creative Commons Attribution ShareAlike (CC-BY-SA)';
    url: string;
  };
  cached?: boolean;
  cacheSource?: 'memory' | 'supabase' | 'live';
  expiresAt?: string;
  fetchedAt: string;
}

export interface OffNutritionComparison {
  metric: 'sugar' | 'sodium' | 'saturated_fat' | 'trans_fat' | 'protein' | 'fibre';
  labelValue: number | null;
  offValue: number | null;
  unit: string;
  status: 'match' | 'differs' | 'label_only' | 'off_only_supplement';
}

export interface OffCrossCheckReport {
  barcode: string;
  checkedAt: string;
  identityMatch: 'verified_barcode' | 'name_partial' | 'mismatch_warning' | 'no_label_comparison';
  matchedAllergens: string[];
  offOnlyAllergens: string[];
  labelOnlyAllergens: string[];
  sharedIngredients: string[];
  offOnlyIngredients: string[];
  nutritionComparisons: OffNutritionComparison[];
  notes: string[];
}

export interface AiExplanation {
  summary: string;
  whyClassification: string;
  ingredientNotes: string[];
  guidance: string;
  language: LanguageCode;
  model: string;
  generatedAt: string;
}

export interface ScanResult {
  id: string;
  createdAt: string;
  updatedAt?: string;
  productName: string;
  source: ScanSource;
  ocrConfidence?: number;
  rawText: string;
  extracted: ExtractedLabel;
  findings: Finding[];
  verdict: Verdict;
  nutritionalBenefits?: NutritionalBenefitsReport;
  thumbUrl?: string;
  thumbUrls?: string[];
  photoCount?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  engineLabel?: string;
  aiExplanations?: Partial<Record<LanguageCode, AiExplanation>>;
  openFoodFacts?: OpenFoodFactsProduct;
  offCrossCheck?: OffCrossCheckReport;
  syncStatus?: SyncStatus;
  syncedAt?: string;
  syncAttempts?: number;
  lastSyncError?: string;
  ownerId?: string;
  correctedManually?: boolean;
}

export interface ConnectivityHealth {
  online: boolean;
  aiAvailable: boolean;
  provider: string;
  fallbackProvider?: string;
  checkedAt: string;
  reason?: string;
}

export type TabId = 'dashboard' | 'scan' | 'results' | 'history' | 'profile' | 'about' | 'compare';
