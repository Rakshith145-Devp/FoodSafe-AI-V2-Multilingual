export type AllergenId = 'milk' | 'soy' | 'peanuts' | 'gluten';
export type DietId = 'vegan' | 'lactose-free' | 'gluten-free';
export type HealthId = 'diabetes' | 'hypertension';
export type Verdict = 'safe' | 'caution' | 'danger';

export type LanguageCode = 'en' | 'kn' | 'hi' | 'ta';

export interface Profile {
  name: string;
  allergies: AllergenId[];
  diets: DietId[];
  health: HealthId[];
  language?: LanguageCode;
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
  sugarPer100g?: number;
  sodiumMgPer100g?: number;
  warnings: string[];
  unreadableFields?: string[];
  extractionNotes?: string[];
}

export interface Finding {
  id: string;
  level: Verdict;
  title: string;
  detail: string;
  i18nKey?: string;
  i18nParams?: Record<string, string | number>;
}

export type ScanSource = 'gemini' | 'ocr' | 'sample';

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
}

export type TabId = 'dashboard' | 'scan' | 'results' | 'history' | 'profile' | 'about';
