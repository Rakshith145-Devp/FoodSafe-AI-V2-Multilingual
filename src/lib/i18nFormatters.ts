import type { TFunction } from 'i18next';
import type {
  Additive,
  AllergenId,
  ExtractedLabel,
  Finding,
  FindingClassification,
  FindingEvidenceSource,
  IngredientInsight,
  ScanResult,
} from '@/types';

export function translateAllergenName(allergen: AllergenId, t: TFunction): string {
  return t(`profile.allergens.${allergen}.label`, { defaultValue: allergen });
}

export function translateVerdictExplanation(result: ScanResult, t: TFunction): string {
  const parts: string[] = [];
  const findings = result.findings ?? [];

  for (const finding of findings) {
    const key = finding.i18nKey;
    const p = finding.i18nParams ?? {};

    if (
      key === 'finding.allergen_confirmed_both' ||
      key === 'finding.allergen_confirmed_declared' ||
      key === 'finding.allergen_confirmed_ingredient'
    ) {
      const allergenId = String(p.allergen ?? '') as AllergenId;
      const allergen = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
      const evidence = String(p.ingredients || p.declared || allergen);
      parts.push(t('verdict.reasons.confirmedAllergen', { allergen, evidence }));
    } else if (key === 'finding.expiry_expired') {
      parts.push(t('verdict.reasons.expired', { date: String(p.date ?? result.extracted.expiry.text ?? '') }));
    } else if (key === 'finding.sugar_high') {
      parts.push(t('verdict.reasons.highSugar', { value: String(p.value ?? '') }));
    } else if (key === 'finding.sodium_high') {
      parts.push(t('verdict.reasons.highSodium', { value: String(p.value ?? '') }));
    } else if (key === 'finding.allergen_precautionary') {
      const allergenId = String(p.allergen ?? '') as AllergenId;
      const allergen = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
      parts.push(t('verdict.reasons.precautionaryAllergen', { allergen }));
    } else if (key === 'finding.allergen_uncertain') {
      const allergenId = String(p.allergen ?? '') as AllergenId;
      const allergen = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
      parts.push(
        t('verdict.reasons.uncertainIngredient', {
          ingredient: String(p.ingredient ?? ''),
          allergen,
        })
      );
    } else if (key === 'finding.diet_vegan' || key === 'finding.diet_lactose_free' || key === 'finding.diet_gluten_free' || key === 'finding.ext_diet_conflict') {
      parts.push(t('verdict.reasons.dietConflict', { items: String(p.items ?? '') }));
    } else if (key === 'finding.ext_allergy_confirmed') {
      const extLabel = t(`profileBuilder.allergies.${String(p.allergy ?? '')}`, {
        defaultValue: String(p.allergy ?? ''),
      });
      parts.push(t('verdict.reasons.confirmedAllergen', { allergen: extLabel, evidence: String(p.items ?? extLabel) }));
    } else if (key === 'finding.ext_allergy_precautionary') {
      const extLabel = t(`profileBuilder.allergies.${String(p.allergy ?? '')}`, {
        defaultValue: String(p.allergy ?? ''),
      });
      parts.push(t('verdict.reasons.precautionaryAllergen', { allergen: extLabel }));
    } else if (key === 'finding.nutrition_goal_exceeded' || key === 'finding.health_sat_fat_high' || key === 'finding.health_cholesterol_high') {
      const metricLabel = t(`profileBuilder.nutrients.${String(p.nutrient ?? 'sugar')}.label`, {
        defaultValue: String(p.nutrient ?? ''),
      });
      parts.push(
        t('verdict.reasons.nutrientConcern', {
          nutrient: metricLabel,
          value: String(p.value ?? ''),
        })
      );
    }
  }

  // Expiry context — never describe unknown expiry as expired.
  const expiry = result.extracted.expiry;
  if (expiry.status === 'soon') {
    parts.push(t('verdict.reasons.expirySoon', { date: String(expiry.text ?? expiry.iso ?? '') }));
  } else if (expiry.status === 'uncertain') {
    parts.push(
      t('verdict.reasons.expiryUncertain', {
        date: String(expiry.text ?? expiry.iso ?? t('results.expiry.unclearFallback')),
      })
    );
  } else if (expiry.status === 'unknown' && result.verdict !== 'safe') {
    parts.push(t('verdict.reasons.expiryUnknown'));
  }

  if (result.extracted.ingredients.length === 0) {
    parts.push(t('verdict.reasons.ingredientsMissing'));
  }

  if (result.ocrConfidence !== undefined && result.ocrConfidence < 55) {
    parts.push(t('verdict.reasons.lowClarity', { confidence: Math.round(result.ocrConfidence) }));
  }

  if (parts.length === 0) {
    return result.verdict === 'danger'
      ? t('verdict.reasons.avoidClosing')
      : result.verdict === 'caution'
        ? t('verdict.whyCaution')
        : t('verdict.whySafe');
  }

  const closing =
    result.verdict === 'danger'
      ? t('verdict.reasons.avoidClosing')
      : result.verdict === 'caution'
        ? t('verdict.reasons.cautionClosing')
        : t('verdict.reasons.safeClosing');

  return [...parts, closing].join(' ');
}

export function translateFinding(finding: Finding, t: TFunction): { title: string; detail: string } {
  const key = finding.i18nKey;
  const p = finding.i18nParams ?? {};

  if (key === 'finding.allergen_confirmed_both' || key === 'finding.allergen_confirmed_declared' || key === 'finding.allergen_confirmed_ingredient') {
    const allergenId = String(p.allergen ?? '') as AllergenId;
    const allergenLabel = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
    const titleKey =
      key === 'finding.allergen_confirmed_both'
        ? 'findings.allergen_confirmed_both_title'
        : key === 'finding.allergen_confirmed_declared'
          ? 'findings.allergen_confirmed_declared_title'
          : 'findings.allergen_confirmed_ingredient_title';

    const evidenceParts: string[] = [];
    if (p.declared) evidenceParts.push(t('findings.evidenceDeclared', { value: String(p.declared) }));
    if (p.ingredients) evidenceParts.push(t('findings.evidenceIngredients', { value: String(p.ingredients) }));
    if (p.precautionary) evidenceParts.push(t('findings.evidencePrecautionary', { value: String(p.precautionary) }));

    return {
      title: t(titleKey, { allergen: allergenLabel, ingredients: String(p.ingredients ?? '') }),
      detail: t('findings.allergen_confirmed_detail', {
        allergen: allergenLabel,
        evidence: evidenceParts.join(''),
      }),
    };
  }

  if (key === 'finding.allergen_precautionary') {
    const allergenId = String(p.allergen ?? '') as AllergenId;
    const allergenLabel = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
    return {
      title: t('findings.allergen_precautionary_title', { allergen: allergenLabel }),
      detail: t('findings.allergen_precautionary_detail', {
        allergen: allergenLabel,
        notice: String(p.notice ?? ''),
      }),
    };
  }

  if (key === 'finding.allergen_uncertain') {
    const allergenId = String(p.allergen ?? '') as AllergenId;
    const allergenLabel = allergenId ? translateAllergenName(allergenId, t) : String(p.allergen ?? '');
    const ambToken = String(p.ambiguousToken ?? '');
    const ingredient = String(p.ingredient ?? '');
    const why = ambToken
      ? t(`ambiguous.${ambToken}`, { defaultValue: t('ambiguous.generic', { ingredient }) })
      : t('ambiguous.generic', { ingredient });
    return {
      title: t('findings.allergen_uncertain_title', { ingredient, allergen: allergenLabel }),
      detail: t('findings.allergen_uncertain_detail', { why, allergen: allergenLabel }),
    };
  }

  if (key === 'finding.ext_allergy_confirmed') {
    const allergyLabel = t(`profileBuilder.allergies.${String(p.allergy ?? '')}`, {
      defaultValue: String(p.allergy ?? ''),
    });
    return {
      title: t('findings.ext_allergy_confirmed_title', {
        allergy: allergyLabel,
        items: String(p.items ?? ''),
      }),
      detail: t('findings.ext_allergy_confirmed_detail', {
        allergy: allergyLabel,
        items: String(p.items ?? ''),
      }),
    };
  }

  if (key === 'finding.ext_allergy_precautionary') {
    const allergyLabel = t(`profileBuilder.allergies.${String(p.allergy ?? '')}`, {
      defaultValue: String(p.allergy ?? ''),
    });
    return {
      title: t('findings.ext_allergy_precautionary_title', {
        allergy: allergyLabel,
        notice: String(p.notice ?? ''),
      }),
      detail: t('findings.ext_allergy_precautionary_detail', {
        allergy: allergyLabel,
        notice: String(p.notice ?? ''),
      }),
    };
  }

  if (key === 'finding.ext_diet_conflict') {
    const dietLabel = t(`profileBuilder.diets.${String(p.diet ?? '')}`, {
      defaultValue: String(p.diet ?? ''),
    });
    return {
      title: t('findings.ext_diet_conflict_title', {
        diet: dietLabel,
        items: String(p.items ?? ''),
      }),
      detail: t('findings.ext_diet_conflict_detail', {
        diet: dietLabel,
        items: String(p.items ?? ''),
      }),
    };
  }

  if (key === 'finding.missing_nutrient') {
    const nutrientLabel = t(`profileBuilder.nutrients.${String(p.nutrient ?? '')}.label`, {
      defaultValue: String(p.nutrient ?? ''),
    });
    const ruleLabel = String(p.rule ?? nutrientLabel);
    return {
      title: t('findings.missing_nutrient_title', { nutrient: nutrientLabel, rule: ruleLabel }),
      detail: t('findings.missing_nutrient_detail', { nutrient: nutrientLabel, rule: ruleLabel }),
    };
  }

  if (key === 'finding.nutrition_goal_exceeded') {
    const nutrientLabel = t(`profileBuilder.nutrients.${String(p.nutrient ?? '')}.label`, {
      defaultValue: String(p.nutrient ?? ''),
    });
    const ruleMode =
      p.operator === 'min' ? t('profileBuilder.operatorMinShort') : t('profileBuilder.operatorMaxShort');
    return {
      title: t('findings.nutrition_goal_exceeded_title', {
        nutrient: nutrientLabel,
        value: String(p.value ?? ''),
        unit: String(p.unit ?? ''),
      }),
      detail: t('findings.nutrition_goal_exceeded_detail', {
        nutrient: nutrientLabel,
        value: String(p.value ?? ''),
        operator: ruleMode,
        threshold: String(p.threshold ?? ''),
        unit: String(p.unit ?? ''),
      }),
    };
  }

  if (key === 'finding.custom_nutrient_match') {
    const nutrientLabel = t(`profileBuilder.nutrients.${String(p.nutrient ?? '')}.label`, {
      defaultValue: String(p.nutrient ?? ''),
    });
    const ruleMode =
      p.operator === 'min' ? t('profileBuilder.operatorMinShort') : t('profileBuilder.operatorMaxShort');
    return {
      title: t('findings.custom_nutrient_match_title', {
        name: String(p.name ?? ''),
        nutrient: nutrientLabel,
        value: String(p.value ?? ''),
        unit: String(p.unit ?? ''),
      }),
      detail: t('findings.custom_nutrient_match_detail', {
        name: String(p.name ?? ''),
        nutrient: nutrientLabel,
        value: String(p.value ?? ''),
        operator: ruleMode,
        threshold: String(p.threshold ?? ''),
        unit: String(p.unit ?? ''),
      }),
    };
  }

  if (key === 'finding.custom_product_match') {
    const sourceText = t(
      p.source === 'product_category'
        ? 'results.evidenceSources.product_category'
        : 'results.evidenceSources.product_name'
    );
    return {
      title: t('findings.custom_product_match_title', {
        name: String(p.name ?? ''),
        matchedText: String(p.matchedText ?? ''),
      }),
      detail: t('findings.custom_product_match_detail', {
        name: String(p.name ?? ''),
        match: String(p.match ?? ''),
        matchedText: String(p.matchedText ?? ''),
        source: sourceText,
      }),
    };
  }

  const directMap: Record<string, [string, string]> = {
    'finding.diet_vegan': ['findings.diet_vegan_title', 'findings.diet_vegan_detail'],
    'finding.diet_lactose_free': ['findings.diet_lactose_free_title', 'findings.diet_lactose_free_detail'],
    'finding.diet_gluten_free': ['findings.diet_gluten_free_title', 'findings.diet_gluten_free_detail'],
    'finding.expiry_expired': ['findings.expiry_expired_title', 'findings.expiry_expired_detail'],
    'finding.expiry_soon': ['findings.expiry_soon_title', 'findings.expiry_soon_detail'],
    'finding.expiry_uncertain': ['findings.expiry_uncertain_title', 'findings.expiry_uncertain_detail'],
    'finding.expiry_unknown': ['findings.expiry_unknown_title', 'findings.expiry_unknown_detail'],
    'finding.sugar_high': ['findings.sugar_high_title', 'findings.sugar_high_detail'],
    'finding.sugar_moderate': ['findings.sugar_moderate_title', 'findings.sugar_moderate_detail'],
    'finding.sugar_low': ['findings.sugar_low_title', 'findings.sugar_low_detail'],
    'finding.sugar_unclear': ['findings.sugar_unclear_title', 'findings.sugar_unclear_detail'],
    'finding.sodium_high': ['findings.sodium_high_title', 'findings.sodium_high_detail'],
    'finding.sodium_moderate': ['findings.sodium_moderate_title', 'findings.sodium_moderate_detail'],
    'finding.sodium_low': ['findings.sodium_low_title', 'findings.sodium_low_detail'],
    'finding.sodium_unclear': ['findings.sodium_unclear_title', 'findings.sodium_unclear_detail'],
    'finding.health_trans_fat': ['findings.health_trans_fat_title', 'findings.health_trans_fat_detail'],
    'finding.health_sat_fat_high': ['findings.health_sat_fat_high_title', 'findings.health_sat_fat_high_detail'],
    'finding.health_cholesterol_high': ['findings.health_cholesterol_high_title', 'findings.health_cholesterol_high_detail'],
    'finding.custom_avoid_match': ['findings.custom_avoid_match_title', 'findings.custom_avoid_match_detail'],
    'finding.custom_may_contain_match': ['findings.custom_may_contain_match_title', 'findings.custom_may_contain_match_detail'],
    'finding.custom_preferred_match': ['findings.custom_preferred_match_title', 'findings.custom_preferred_match_detail'],
    'finding.no_detected_conflict': ['findings.no_detected_conflict_title', 'findings.no_detected_conflict_detail'],
    'finding.low_confidence': ['findings.low_confidence_title', 'findings.low_confidence_detail'],
    'finding.additives_unreliable': ['findings.additives_unreliable_title', 'findings.additives_unreliable_detail'],
    'finding.ingredients_missing': ['findings.ingredients_missing_title', 'findings.ingredients_missing_detail'],
    'finding.not_guarantee': ['findings.not_guarantee_title', 'findings.not_guarantee_detail'],
  };

  if (key && directMap[key]) {
    const [tKey, dKey] = directMap[key];
    return {
      title: t(tKey, p),
      detail: t(dKey, p),
    };
  }

  if (key === 'finding.unreadable_fields') {
    const rawFields = String(p.fields ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((f) => translateUnreadableField(f, t))
      .join(', ');
    return {
      title: t('findings.unreadable_fields_title', { fields: rawFields }),
      detail: t('findings.unreadable_fields_detail'),
    };
  }

  // Fallback for legacy scans stored in localStorage without i18nKey
  if (finding.title === 'This check is not a guarantee') {
    return {
      title: t('findings.not_guarantee_title'),
      detail: t('findings.not_guarantee_detail'),
    };
  }
  if (finding.title === 'No expiry date detected') {
    return {
      title: t('findings.expiry_unknown_title'),
      detail: t('findings.expiry_unknown_detail'),
    };
  }
  if (finding.title === 'Ingredient list could not be read') {
    return {
      title: t('findings.ingredients_missing_title'),
      detail: t('findings.ingredients_missing_detail'),
    };
  }

  return { title: finding.title, detail: finding.detail };
}

export function translateFindingClassification(
  classification: FindingClassification,
  t: TFunction
): string {
  return t(`results.classifications.${classification}`, { defaultValue: classification });
}

export function translateEvidenceSource(
  source: FindingEvidenceSource,
  t: TFunction
): string {
  return t(`results.evidenceSources.${source}`, { defaultValue: source });
}

export function translateAdditiveNote(additive: Additive, t: TFunction): string {
  const code = (additive.code || '').toUpperCase().replace(/\s+/g, '');
  if (additive.note === 'E-number additive (not in reference list)') {
    return t('additives.unknownE');
  }
  if (additive.note === 'Detected on label') {
    return t('additives.generic');
  }
  return t(`additives.${code}`, { defaultValue: additive.note || t('additives.generic') });
}

export function translateExpirySummary(expiry: ExtractedLabel['expiry'], t: TFunction): { headline: string; note?: string } {
  const dateText = expiry.text ?? expiry.iso ?? '';
  let headline: string;
  switch (expiry.status) {
    case 'expired':
      headline = t('results.expiry.expired', { date: dateText });
      break;
    case 'soon':
      headline = t('results.expiry.soon', { date: dateText });
      break;
    case 'ok':
      headline = t('results.expiry.ok', { date: dateText });
      break;
    case 'uncertain':
      headline = t('results.expiry.uncertain', { date: dateText || t('results.expiry.unclearFallback') });
      break;
    default:
      headline = t('results.expiry.unknown');
  }

  let note = expiry.note;
  if (expiry.precision === 'month' && expiry.note && expiry.iso) {
    note = t('results.expiry.monthOnlyNote', { date: expiry.text ?? expiry.iso });
  }
  return { headline, note };
}

export function translateUnreadableField(field: string, t: TFunction): string {
  return t(`unreadableFieldNames.${field}`, { defaultValue: field });
}

export function translateTimeAgo(iso: string, t: TFunction): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.round(diff / 60000));
  if (mins < 1) return t('time.justNow');
  if (mins < 60) return t('time.minsAgo', { count: mins });
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return t('time.hoursAgo', { count: hrs });
  const days = Math.round(hrs / 24);
  return t('time.daysAgo', { count: days });
}

export function translateIngredientInsight(
  insight: IngredientInsight,
  t: TFunction
): { categoryLabel: string; statusLabel: string; explanation: string } {
  return {
    categoryLabel: t(`ingredientCategories.labels.${insight.category}`, { defaultValue: insight.category }),
    statusLabel: t(`ingredientCategories.${insight.status}`, { defaultValue: insight.status }),
    explanation: t(insight.explanationKey, { defaultValue: t('ingredientRef.unknown') }),
  };
}

