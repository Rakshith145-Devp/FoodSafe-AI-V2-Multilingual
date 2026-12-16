export type AllergenId = 'milk' | 'soy' | 'peanuts' | 'gluten';
export type DietId = 'vegan' | 'lactose-free' | 'gluten-free';
export type HealthId = 'diabetes' | 'hypertension';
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
  sugarPer100g: number | null;
  sodiumMgPer100g: number | null;
  saltGPer100g: number | null;
  confidence: number;
  unreadableFields: string[];
  notes: string[];
}

export interface ExtractedLabel {
  ingredients: string[];
  declaredContains: AllergenId[];
  mayContain: AllergenId[];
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
  };
  shelfLife?: string;
  sugarPer100g?: number;
  sodiumMgPer100g?: number;
  warnings: string[];
  unreadableFields?: string[];
  extractionNotes?: string[];
  ingredientInsights?: IngredientInsight[];
  unknownIngredients?: string[];
  analysisCompleteness?: 'complete' | 'partial' | 'insufficient';
}

export interface Finding {
  id: string;
  level: Verdict;
  title: string;
  detail: string;
  i18nKey?: string;
  i18nParams?: Record<string, string | number>;
}

export type ScanSource = 'gemini' | 'ocr' | 'sample' | 'openfoodfacts';

export interface OpenFoodFactsProduct {
  barcode: string;
  productName: string | null;
  brands: string | null;
  quantity: string | null;
  ingredientsText: string | null;
  allergensTags: string[];
  tracesTags: string[];
  additivesTags: string[];
  nutriments: {
    sugarsPer100g: number | null;
    sodiumMgPer100g: number | null;
    saltGPer100g: number | null;
    energyKcalPer100g: number | null;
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
  fetchedAt: string;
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
  thumbUrl?: string;
  thumbUrls?: string[];
  photoCount?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  engineLabel?: string;
  aiExplanations?: Partial<Record<LanguageCode, AiExplanation>>;
  openFoodFacts?: OpenFoodFactsProduct;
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
