import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Clock,
  ExternalLink,
  Info,
  Leaf,
  MessageSquareText,
  Pencil,
  ReceiptText,
  RefreshCw,
  Scale,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import BarcodeScannerModal from '@/components/BarcodeScannerModal';
import { SyncStatusBadge } from '@/components/ConnectionBanner';
import { getLanguageOption } from '@/i18n/languages';
import {
  createScanResult,
  dedupeAdditives,
  evaluateNutritionalBenefits,
  summarizeAllergens,
  type AllergenClassification,
} from '@/lib/analysis';
import { evaluateLabelCompleteness, type CompletenessItemState } from '@/lib/completeness';
import { askProductQuestion, fetchAiSummaryExplanation } from '@/lib/explain';
import {
  translateAdditiveNote,
  translateAllergenName,
  translateEvidenceSource,
  translateExpirySummary,
  translateFinding,
  translateFindingClassification,
  translateIngredientInsight,
  translateUnreadableField,
  translateVerdictExplanation,
} from '@/lib/i18nFormatters';
import {
  attachOpenFoodFactsCrossCheck,
  compareOffWithLabel,
  fetchOpenFoodFactsProduct,
} from '@/lib/openfoodfacts';
import { Card, SectionTitle, VerdictBadge } from '@/lib/ui';
import { VERDICT_STYLE, cn, formatDate } from '@/lib/uiUtils';
import type {
  Additive,
  AiExplanation,
  ConnectionMode,
  Finding,
  FindingClassification,
  IngredientInsight,
  LanguageCode,
  Profile,
  ScanResult,
} from '@/types';

const ALLERGEN_CLASS_STYLE: Record<AllergenClassification, string> = {
  confirmed: 'text-[#8F201B] bg-[#FDF3F2] border-[#F2C9C5]',
  precautionary: 'text-[#8A5308] bg-[#FEF9EC] border-[#F3DA9E]',
  uncertain: 'text-[#8A5308] bg-[#FAF9F6] border-[#E3E7E1]',
};

const FINDING_ICON = { danger: ShieldAlert, caution: AlertTriangle, safe: CheckCircle2 } as const;
const FINDING_SURFACE = {
  danger: 'border-[#F2C9C5] bg-[#FDF3F2] text-[#5E1613]',
  caution: 'border-[#F3DA9E] bg-[#FEF9EC] text-[#663D06]',
  safe: 'border-[#C5DACA] bg-[#EEF5F0] text-[#173B2D]',
} as const;

const COMPLETENESS_STYLE = {
  complete: 'border-[#C5DACA] bg-[#EEF5F0] text-[#1E4D3B]',
  partial: 'border-[#F3DA9E] bg-[#FEF9EC] text-[#8A5308]',
  insufficient: 'border-[#F2C9C5] bg-[#FDF3F2] text-[#8F201B]',
} as const;

const INSIGHT_CHIP_STYLE: Record<IngredientInsight['status'], string> = {
  confirmed_allergen: 'border-[#E5ACA8] bg-[#FDF3F2] text-[#8F201B] hover:bg-[#FAE6E4]',
  possible_match: 'border-[#E8C57B] bg-[#FEF9EC] text-[#8A5308] hover:bg-[#FDF1D3]',
  recognized: 'border-[#E3E7E1] bg-[#FAF9F6] text-[#1B2420] hover:bg-[#EEF5F0]',
  unknown: 'border-dashed border-[#C7D0C9] bg-white text-[#526058] hover:bg-[#F3F6F4]',
};

const CLASSIFICATION_BADGE_STYLE: Record<FindingClassification, string> = {
  allergy_match: 'border-[#F2C9C5] bg-white text-[#8F201B]',
  dietary_conflict: 'border-[#F3DA9E] bg-white text-[#8A5308]',
  health_nutrition_concern: 'border-[#E6C987] bg-white text-[#7A4907]',
  insufficient_info: 'border-[#CBD5CE] bg-white text-[#43524A]',
  no_conflict: 'border-[#C5DACA] bg-white text-[#1E4D3B]',
};

function FindingRow({ finding }: { finding: Finding }) {
  const { t } = useTranslation();
  const Icon = FINDING_ICON[finding.level];
  const { title, detail } = translateFinding(finding, t);
  const classification = finding.classification;
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border p-4', FINDING_SURFACE[finding.level])}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-bold leading-snug">{title}</p>
          {classification && (
            <span
              className={cn(
                'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                CLASSIFICATION_BADGE_STYLE[classification]
              )}
            >
              {translateFindingClassification(classification, t)}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm leading-relaxed opacity-90">{detail}</p>
        {(finding.responsibleItem || finding.evidence || finding.evidenceSource) && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs opacity-85">
            {finding.responsibleItem && (
              <span>
                <strong>{t('results.responsibleLabel')}: </strong>
                {finding.responsibleItem}
              </span>
            )}
            {finding.evidence && finding.evidence !== finding.responsibleItem && (
              <span>
                <strong>{t('results.evidenceLabel')}: </strong>
                {finding.evidence}
              </span>
            )}
            {finding.evidenceSource && (
              <span>
                <strong>{t('results.sourceLabel')}: </strong>
                {translateEvidenceSource(finding.evidenceSource, t)}
              </span>
            )}
          </div>
        )}
        {classification === 'health_nutrition_concern' && (
          <p className="mt-1.5 text-[11px] italic opacity-80">{t('results.nonDiagnosticReminder')}</p>
        )}
      </div>
    </div>
  );
}

interface Props {
  result: ScanResult | null;
  profile: Profile;
  language: LanguageCode;
  connectionMode: ConnectionMode;
  syncConsent: boolean;
  isOnline: boolean;
  canCompare?: boolean;
  onCacheExplanation: (scanId: string, explanation: AiExplanation) => void;
  onUpdateScan: (updated: ScanResult) => void;
  onAiUnavailable: (reason?: string) => void;
  onAiAvailable: () => void;
  onGoToScan: () => void;
  onCompare?: (scanId: string) => void;
}

const COMPLETENESS_ITEM_STYLE: Record<CompletenessItemState, string> = {
  read: 'border-[#C5DACA] bg-[#EEF5F0] text-[#1E4D3B]',
  partial: 'border-[#F3DA9E] bg-[#FEF9EC] text-[#8A5308]',
  absent: 'border-[#D4DDD6] bg-[#FAF9F6] text-[#526058]',
  unreadable_low_confidence: 'border-[#F2C9C5] bg-[#FDF3F2] text-[#8F201B]',
};

const PACK_FIELD_STATE_STYLE: Record<'detected' | 'not_detected' | 'unreadable', string> = {
  detected: 'border-[#C5DACA] bg-[#EEF5F0] text-[#1E4D3B]',
  not_detected: 'border-[#D4DDD6] bg-white text-[#526058]',
  unreadable: 'border-[#F2C9C5] bg-[#FDF3F2] text-[#8F201B]',
};

export default function ResultsScreen({
  result,
  profile,
  language,
  connectionMode,
  syncConsent,
  isOnline,
  canCompare = false,
  onCacheExplanation,
  onUpdateScan,
  onAiUnavailable,
  onAiAvailable,
  onGoToScan,
  onCompare,
}: Props) {
  const { t } = useTranslation();
  const [showRawText, setShowRawText] = useState(() => result?.source === 'ocr');
  const [editingText, setEditingText] = useState(false);
  const [editedName, setEditedName] = useState('');
  const [editedText, setEditedText] = useState('');
  const [selectedInsightIdx, setSelectedInsightIdx] = useState<number | null>(null);
  const [selectedAdditiveIdx, setSelectedAdditiveIdx] = useState<number | null>(null);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [offLoading, setOffLoading] = useState(false);
  const [offError, setOffError] = useState<string | null>(null);
  const [offScannerOpen, setOffScannerOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askAnswer, setAskAnswer] = useState<{ q: string; a: string } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const cachedExplanation = result?.aiExplanations?.[language];

  const resultProductName = result?.productName;
  const resultRawText = result?.rawText;

  useEffect(() => {
    setAskAnswer(null);
    setAskError(null);
    setQuestion('');
    setAiError(null);
    setEditingText(false);
    setSelectedInsightIdx(null);
    setSelectedAdditiveIdx(null);
    setOffError(null);
    setBarcodeInput(result?.openFoodFacts?.barcode ?? '');
    setShowRawText(result?.source === 'ocr');
    if (resultProductName !== undefined && resultRawText !== undefined) {
      setEditedName(resultProductName);
      setEditedText(resultRawText);
    }
  }, [result?.id, result?.source, resultProductName, resultRawText, result?.openFoodFacts?.barcode, language]);

  useEffect(() => {
    if (!result || cachedExplanation || !isOnline || connectionMode !== 'online-ai-ready') {
      setAiLoading(false);
      return;
    }
    const controller = new AbortController();
    setAiLoading(true);
    setAiError(null);

    fetchAiSummaryExplanation(result, profile, language, controller.signal)
      .then((exp) => {
        if (!controller.signal.aborted) {
          onAiAvailable();
          onCacheExplanation(result.id, exp);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : t('results.aiAssistant.unavailable');
          onAiUnavailable(msg);
          setAiError(msg);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAiLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    result?.id,
    result?.updatedAt,
    language,
    cachedExplanation,
    isOnline,
    connectionMode,
    onCacheExplanation,
    onAiAvailable,
    onAiUnavailable,
    profile,
    result,
    t,
  ]);

  if (!result) {
    return (
      <Card className="mx-auto max-w-2xl p-10 text-center">
        <Info className="mx-auto h-10 w-10 text-[#7A8C82]" />
        <h2 className="mt-4 font-display text-lg font-bold text-[#1B2420]">{t('results.emptyTitle')}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#526058]">
          {t('results.emptyBody')}
        </p>
        <button
          type="button"
          onClick={onGoToScan}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
        >
          {t('results.emptyCta')}
        </button>
      </Card>
    );
  }

  const s = VERDICT_STYLE[result.verdict];
  const counts = {
    danger: result.findings.filter((f) => f.level === 'danger').length,
    caution: result.findings.filter((f) => f.level === 'caution').length,
    safe: result.findings.filter((f) => f.level === 'safe').length,
  };
  const expirySummary = translateExpirySummary(result.extracted.expiry, t);
  const allergenSummaries = summarizeAllergens(result.extracted);
  const langOption = getLanguageOption(language);

  const insights: IngredientInsight[] = result.extracted.ingredientInsights ?? [];
  const insightCounts = {
    confirmed: insights.filter((i) => i.status === 'confirmed_allergen').length,
    possible: insights.filter((i) => i.status === 'possible_match').length,
    recognized: insights.filter((i) => i.status === 'recognized').length,
    unknown: insights.filter((i) => i.status === 'unknown').length,
  };
  const selectedInsight =
    selectedInsightIdx !== null && insights[selectedInsightIdx]
      ? insights[selectedInsightIdx]
      : null;

  const completeness = result.extracted.analysisCompleteness ?? 'complete';
  const completenessReport = evaluateLabelCompleteness(result);
  const benefitsReport =
    result.nutritionalBenefits ??
    evaluateNutritionalBenefits(result.extracted, result.ocrConfidence);
  const displayedAdditives = dedupeAdditives(result.extracted.additives);
  const selectedAdditive: Additive | null =
    selectedAdditiveIdx !== null && displayedAdditives[selectedAdditiveIdx]
      ? displayedAdditives[selectedAdditiveIdx]
      : null;

  const sourceLabel =
    result.source === 'gemini'
      ? t('results.sourceGemini')
      : result.source === 'ocr'
        ? result.fallbackUsed
          ? t('results.sourceOcrFallback')
          : t('results.sourceOcr')
        : result.source === 'openfoodfacts'
          ? t('results.sourceOpenFoodFacts')
          : t('results.sourceSample');

  const whyVerdictCopy = translateVerdictExplanation(result, t);
  const offCrossCheck = result.openFoodFacts
    ? result.offCrossCheck ?? compareOffWithLabel(result, result.openFoodFacts)
    : undefined;

  const lookupOffBarcode = async (rawCode: string) => {
    const cleaned = rawCode.replace(/[\s-]/g, '').trim();
    if (!cleaned || offLoading) return;
    if (!isOnline || connectionMode === 'offline-local') {
      setOffError(t('openFoodFacts.offlineNote'));
      return;
    }
    setOffLoading(true);
    setOffError(null);
    try {
      const product = await fetchOpenFoodFactsProduct(cleaned);
      // Supplementary attachment + cross-check: never overwrite scanned label text, allergens, expiry, or nutrition quantities.
      onUpdateScan(attachOpenFoodFactsCrossCheck(result, product));
    } catch (err) {
      setOffError(err instanceof Error ? err.message : t('openFoodFacts.lookupFailed'));
    } finally {
      setOffLoading(false);
    }
  };

  const handleOffLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await lookupOffBarcode(barcodeInput);
  };

  const handleRefreshAi = () => {
    if (aiLoading) return;
    if (!isOnline || connectionMode === 'offline-local') {
      setAiError(t('connectivity.aiRequiresInternet'));
      return;
    }
    setAiLoading(true);
    setAiError(null);
    fetchAiSummaryExplanation(result, profile, language)
      .then((exp) => {
        onAiAvailable();
        onCacheExplanation(result.id, exp);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : t('results.aiAssistant.unavailable');
        onAiUnavailable(msg);
        setAiError(msg);
      })
      .finally(() => setAiLoading(false));
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || askLoading) return;
    if (!isOnline || connectionMode === 'offline-local') {
      setAskError(t('connectivity.aiRequiresInternet'));
      return;
    }
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await askProductQuestion(result, profile, language, trimmed);
      onAiAvailable();
      setAskAnswer({ q: trimmed, a: res.answer });
      setQuestion('');
    } catch {
      onAiUnavailable();
      setAskError(t('results.aiAssistant.askError'));
    } finally {
      setAskLoading(false);
    }
  };

  const handleReanalyze = () => {
    const cleanedText = editedText.trim();
    if (!cleanedText) return;
    const reanalyzed = createScanResult({
      rawText: cleanedText,
      source: result.source === 'sample' ? 'sample' : 'ocr',
      confidence: result.ocrConfidence,
      thumbUrl: result.thumbUrl,
      thumbUrls: result.thumbUrls,
      photoCount: result.photoCount,
      fallbackUsed: result.fallbackUsed,
      fallbackReason: result.fallbackReason,
      profile,
      fallbackName: editedName.trim() || result.productName,
      productNameOverride: editedName.trim() || result.productName,
      productCategories: result.extracted.productCategory
        ? [result.extracted.productCategory]
        : result.openFoodFacts?.categories,
    });
    const updated: ScanResult = {
      ...reanalyzed,
      id: result.id,
      createdAt: result.createdAt,
      updatedAt: new Date().toISOString(),
      productName: editedName.trim() || reanalyzed.productName,
      correctedManually: true,
      aiExplanations: undefined,
      ownerId: result.ownerId,
      syncStatus: result.syncStatus,
    };
    setEditingText(false);
    setSelectedInsightIdx(null);
    onUpdateScan(updated);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onGoToScan}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('results.backToScan')}</span>
        </button>

        {canCompare && onCompare && (
          <button
            type="button"
            onClick={() => onCompare(result.id)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
          >
            <Scale className="h-3.5 w-3.5" />
            <span>{t('compare.compareWithAnother')}</span>
          </button>
        )}
      </div>

      <Card className={cn('overflow-hidden', s.border)}>
        <div className={cn('border-b p-6', s.surface, s.border)}>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            {result.thumbUrl ? (
              <img
                src={result.thumbUrl}
                alt={result.productName}
                className="h-20 w-20 shrink-0 rounded-2xl border border-[#DCE2DA] object-cover bg-white"
              />
            ) : (
              <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border border-[#DCE2DA] bg-white text-[#1E4D3B]">
                <Leaf className="h-8 w-8" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <VerdictBadge verdict={result.verdict} />
                <SyncStatusBadge
                  status={result.syncStatus}
                  connectionMode={connectionMode}
                  syncConsent={syncConsent}
                />
                <span
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                    COMPLETENESS_STYLE[completeness]
                  )}
                >
                  {t(`completeness.${completeness}`)}
                </span>
                {result.correctedManually && (
                  <span className="rounded-md border border-[#C5DACA] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E4D3B]">
                    {t('editText.correctedBadge')}
                  </span>
                )}
              </div>
              <h2 className="mt-2.5 font-display text-xl font-extrabold text-[#1B2420] sm:text-2xl [text-wrap:balance]">
                {result.productName}
              </h2>
              <p className="mt-1 text-xs text-[#526058]">
                <span>{sourceLabel}</span>
                {result.photoCount && result.photoCount > 1 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    {t('results.photosCount', { count: result.photoCount })}
                  </>
                )}
                <span aria-hidden="true"> · </span>
                {formatDate(result.createdAt, langOption.htmlLang)}
                {result.ocrConfidence !== undefined && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">
                      {t('results.confidenceLabel', { value: Math.round(result.ocrConfidence) })}
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center sm:shrink-0">
              <div className="rounded-xl border border-[#F2C9C5] bg-white px-3 py-2">
                <div className="text-lg font-extrabold text-[#B91C1C] tabular-nums">{counts.danger}</div>
                <div className="text-[11px] font-semibold text-[#8F201B]">{t('results.counts.danger')}</div>
              </div>
              <div className="rounded-xl border border-[#F3DA9E] bg-white px-3 py-2">
                <div className="text-lg font-extrabold text-[#B45309] tabular-nums">{counts.caution}</div>
                <div className="text-[11px] font-semibold text-[#8A5308]">{t('results.counts.caution')}</div>
              </div>
              <div className="rounded-xl border border-[#C5DACA] bg-white px-3 py-2">
                <div className="text-lg font-extrabold text-[#1E4D3B] tabular-nums">{counts.safe}</div>
                <div className="text-[11px] font-semibold text-[#1E4D3B]">{t('results.counts.safe')}</div>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-black/5 bg-white/85 p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">{t('verdict.whyTitle')}</p>
            <p className="mt-1 text-sm leading-relaxed text-[#1B2420]">{whyVerdictCopy}</p>
            {result.verdict === 'safe' && (
              <p className="mt-1.5 text-xs font-medium text-[#3B5E4C]">{t('verdict.notGuaranteeNote')}</p>
            )}
          </div>
        </div>

        <div className="space-y-5 p-6">
          {result.fallbackUsed && result.fallbackReason && (
            <div className="rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-3.5 text-xs leading-relaxed text-[#8A5308]">
              {t('results.fallbackNotice', { reason: result.fallbackReason })}
            </div>
          )}

          {result.ocrConfidence !== undefined && result.ocrConfidence < 55 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-4">
              <div className="flex min-w-0 flex-1 items-start gap-2.5 text-xs leading-relaxed text-[#7A4907]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                <span>
                  {t('results.lowConfidenceRetakeNotice', {
                    confidence: Math.round(result.ocrConfidence),
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={onGoToScan}
                className="min-h-[38px] shrink-0 rounded-xl border border-[#D9A74A] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#8A5308] transition hover:bg-[#FEF4D6]"
              >
                {t('results.retakeCta')}
              </button>
            </div>
          )}

          {result.thumbUrls && result.thumbUrls.length > 1 && (
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {result.thumbUrls.map((url, idx) => (
                <img
                  key={idx}
                  src={url}
                  alt={t('scan.photoTag', { num: idx + 1 })}
                  className="h-16 w-16 shrink-0 rounded-xl border border-[#DCE2DA] object-cover"
                />
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[#3B5E4C]" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[#1B2420]">{t('results.expiry.title')}</p>
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                      PACK_FIELD_STATE_STYLE[
                        result.extracted.expiry.status === 'ok' ||
                        result.extracted.expiry.status === 'soon' ||
                        result.extracted.expiry.status === 'expired'
                          ? 'detected'
                          : result.extracted.expiry.status === 'uncertain' || completenessReport.lowClarity
                            ? 'unreadable'
                            : 'not_detected'
                      ]
                    )}
                  >
                    {t(
                      `results.packDetails.states.${
                        result.extracted.expiry.status === 'ok' ||
                        result.extracted.expiry.status === 'soon' ||
                        result.extracted.expiry.status === 'expired'
                          ? 'detected'
                          : result.extracted.expiry.status === 'uncertain' || completenessReport.lowClarity
                            ? 'unreadable'
                            : 'not_detected'
                      }`
                    )}
                  </span>
                </div>
                <p className="mt-0.5 text-sm font-medium text-[#2F3E37]">{expirySummary.headline}</p>
                {expirySummary.note && (
                  <p className="mt-1 text-xs leading-relaxed text-[#526058]">{expirySummary.note}</p>
                )}
                {result.extracted.shelfLife && result.extracted.expiry.status === 'unknown' && (
                  <p className="mt-1 text-xs leading-relaxed text-[#526058]">
                    {t('results.expiry.shelfLifeNotComputed')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
              <CircleDot className="mt-0.5 h-5 w-5 shrink-0 text-[#3B5E4C]" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[#1B2420]">
                    {result.extracted.nutritionBasis === 'per_100g'
                      ? t('results.nutrition.titlePer100g')
                      : result.extracted.nutritionBasis === 'per_serving'
                        ? t('results.nutrition.titlePerServing')
                        : t('results.nutrition.titleUnclear')}
                  </p>
                  {result.extracted.nutritionBasis === 'per_100g' && (
                    <span className="rounded-md border border-[#C5DACA] bg-[#EEF5F0] px-2 py-0.5 text-[11px] font-semibold text-[#1E4D3B]">
                      {t('results.nutrition.basisPer100g')}
                    </span>
                  )}
                  {result.extracted.nutritionBasis === 'per_serving' && (
                    <span className="rounded-md border border-[#F0D9B5] bg-[#FEF6E7] px-2 py-0.5 text-[11px] font-semibold text-[#8A5A10]">
                      {t('results.nutrition.basisPerServing')}
                    </span>
                  )}
                  {(!result.extracted.nutritionBasis || result.extracted.nutritionBasis === 'unknown') && (
                    <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#526058]">
                      {t('results.nutrition.basisUnclear')}
                    </span>
                  )}
                </div>
                {(() => {
                  const fmtNum = (val: number): string =>
                    Number.isInteger(val) ? String(val) : String(Math.round(val * 10) / 10);
                  const isPerServingOnly = result.extracted.nutritionBasis === 'per_serving';
                  const srv = result.extracted.nutritionPerServing;
                  const totalSugar = isPerServingOnly
                    ? srv?.totalSugar
                    : (result.extracted.totalSugarPer100g ?? result.extracted.sugarPer100g);
                  const sodiumVal = isPerServingOnly ? srv?.sodiumMg : result.extracted.sodiumMgPer100g;
                  const addedSugarVal = isPerServingOnly ? srv?.addedSugar : result.extracted.addedSugarPer100g;
                  const saltVal = isPerServingOnly ? srv?.saltG : result.extracted.saltGPer100g;
                  const satFatVal = isPerServingOnly ? srv?.saturatedFat : result.extracted.saturatedFatPer100g;
                  const transFatVal = isPerServingOnly ? srv?.transFat : result.extracted.transFatPer100g;
                  const cholVal = isPerServingOnly ? srv?.cholesterolMg : result.extracted.cholesterolMgPer100g;
                  const calVal = isPerServingOnly ? srv?.caloriesKcal : result.extracted.caloriesKcalPer100g;
                  const proteinVal = isPerServingOnly ? srv?.protein : result.extracted.proteinPer100g;
                  const fibreVal = isPerServingOnly ? srv?.fibre : result.extracted.fibrePer100g;
                  const calciumVal = isPerServingOnly ? srv?.calciumMg : result.extracted.calciumMgPer100g;
                  const ironVal = isPerServingOnly ? srv?.ironMg : result.extracted.ironMgPer100g;
                  const potassiumVal = isPerServingOnly ? srv?.potassiumMg : result.extracted.potassiumMgPer100g;
                  return (
                    <>
                      <p className="mt-0.5 text-sm text-[#2F3E37] tabular-nums">
                        {totalSugar !== undefined
                          ? t('results.nutrition.sugarValue', { value: fmtNum(totalSugar) })
                          : t('results.nutrition.sugarMissing')}
                        <span aria-hidden="true"> · </span>
                        {sodiumVal !== undefined
                          ? t('results.nutrition.sodiumValue', { value: fmtNum(sodiumVal) })
                          : t('results.nutrition.sodiumMissing')}
                      </p>
                      {(addedSugarVal !== undefined || saltVal !== undefined) && (
                        <p className="mt-0.5 text-xs font-medium text-[#526058] tabular-nums">
                          {addedSugarVal !== undefined &&
                            t('results.nutrition.addedSugarsValue', { value: fmtNum(addedSugarVal) })}
                          {addedSugarVal !== undefined && saltVal !== undefined && <span aria-hidden="true"> · </span>}
                          {saltVal !== undefined &&
                            t('results.nutrition.saltValue', { value: fmtNum(saltVal) })}
                        </p>
                      )}
                      {!isPerServingOnly && result.extracted.sodiumSource === 'derived_from_salt' && (
                        <p className="mt-1 text-xs leading-relaxed text-[#526058]">
                          {t('results.nutrition.sodiumDerivedNote')}
                        </p>
                      )}
                      {result.extracted.nutritionBasisNote &&
                        (result.extracted.nutritionBasis === 'per_serving' ||
                          !result.extracted.nutritionBasis ||
                          result.extracted.nutritionBasis === 'unknown') && (
                        <p className="mt-1 text-xs leading-relaxed text-[#8A5A10]">
                          {result.extracted.nutritionBasisNote}
                        </p>
                      )}
                      {result.extracted.servingSizeText && (
                        <p className="mt-1 text-xs font-medium text-[#526058]">
                          {t('results.nutritionalBenefits.servingContext', {
                            serving: result.extracted.servingSizeText,
                          })}
                        </p>
                      )}
                      {(satFatVal !== undefined ||
                        transFatVal !== undefined ||
                        cholVal !== undefined ||
                        calVal !== undefined ||
                        proteinVal !== undefined ||
                        fibreVal !== undefined ||
                        calciumVal !== undefined ||
                        ironVal !== undefined ||
                        potassiumVal !== undefined) && (
                        <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-[#2F3E37] tabular-nums">
                          {satFatVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('profileBuilder.nutrients.saturated_fat.label')}: {fmtNum(satFatVal)} g
                            </span>
                          )}
                          {transFatVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('openFoodFacts.metrics.trans_fat')}: {fmtNum(transFatVal)} g
                            </span>
                          )}
                          {cholVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('profileBuilder.nutrients.cholesterol.label')}: {fmtNum(cholVal)} mg
                            </span>
                          )}
                          {calVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('profileBuilder.nutrients.calories.label')}: {fmtNum(calVal)} kcal
                            </span>
                          )}
                          {proteinVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('profileBuilder.nutrients.protein.label')}: {fmtNum(proteinVal)} g
                            </span>
                          )}
                          {fibreVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('profileBuilder.nutrients.fibre.label')}: {fmtNum(fibreVal)} g
                            </span>
                          )}
                          {calciumVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('results.nutritionalBenefits.nutrientLabels.calcium')}: {fmtNum(calciumVal)} mg
                            </span>
                          )}
                          {ironVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('results.nutritionalBenefits.nutrientLabels.iron')}: {fmtNum(ironVal)} mg
                            </span>
                          )}
                          {potassiumVal !== undefined && (
                            <span className="rounded-md border border-[#DCE2DA] bg-white px-2 py-0.5">
                              {t('results.nutritionalBenefits.nutrientLabels.potassium')}: {fmtNum(potassiumVal)} mg
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
            <div className="mb-3 flex items-center gap-2">
              <ReceiptText className="h-4 w-4 shrink-0 text-[#3B5E4C]" />
              <p className="text-sm font-bold text-[#1B2420]">{t('results.packDetails.title')}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[#E3E7E1] bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#526058]">{t('results.packDetails.mrpLabel')}</span>
                  <span
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                      PACK_FIELD_STATE_STYLE[completenessReport.packDetails.mrp]
                    )}
                  >
                    {t(`results.packDetails.states.${completenessReport.packDetails.mrp}`)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-[#1B2420] tabular-nums">
                  {result.extracted.mrp?.text ??
                    (completenessReport.packDetails.mrp === 'unreadable'
                      ? t('results.packDetails.unreadableValue')
                      : t('results.packDetails.notDetectedValue'))}
                </p>
              </div>

              <div className="rounded-lg border border-[#E3E7E1] bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#526058]">
                    {result.extracted.manufacturingDate?.kind === 'packed'
                      ? t('results.packDetails.packedLabel')
                      : t('results.packDetails.mfgLabel')}
                  </span>
                  <span
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                      PACK_FIELD_STATE_STYLE[completenessReport.packDetails.manufacturingDate]
                    )}
                  >
                    {t(`results.packDetails.states.${completenessReport.packDetails.manufacturingDate}`)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-[#1B2420] tabular-nums">
                  {result.extracted.manufacturingDate?.text ??
                    (completenessReport.packDetails.manufacturingDate === 'unreadable'
                      ? t('results.packDetails.unreadableValue')
                      : t('results.packDetails.notDetectedValue'))}
                </p>
                {result.extracted.manufacturingDate?.status === 'uncertain' &&
                  result.extracted.manufacturingDate.note && (
                  <p className="mt-1 text-[11px] leading-snug text-[#8A5A10]">
                    {result.extracted.manufacturingDate.note}
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#E3E7E1] bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#526058]">{t('results.packDetails.shelfLifeLabel')}</span>
                  <span
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                      PACK_FIELD_STATE_STYLE[completenessReport.packDetails.shelfLife]
                    )}
                  >
                    {t(`results.packDetails.states.${completenessReport.packDetails.shelfLife}`)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-[#1B2420]">
                  {result.extracted.shelfLife ??
                    (completenessReport.packDetails.shelfLife === 'unreadable'
                      ? t('results.packDetails.unreadableValue')
                      : t('results.packDetails.notDetectedValue'))}
                </p>
                {result.extracted.shelfLife && result.extracted.shelfLifeSource === 'calculated' && (
                  <p className="mt-1 text-[11px] leading-snug text-[#526058]">
                    <span className="font-semibold text-[#8A5308]">
                      {t('results.packDetails.shelfLifeCalculatedBadge')}
                    </span>
                    {' · '}
                    {t('results.packDetails.shelfLifeCalculatedNote')}
                  </p>
                )}
                {result.extracted.shelfLife && result.extracted.shelfLifeSource === 'printed' && (
                  <p className="mt-1 text-[11px] text-[#526058]">
                    {t('results.packDetails.shelfLifePrintedBadge')}
                  </p>
                )}
              </div>
            </div>
          </div>

          {allergenSummaries.length > 0 && (
            <div className="pt-1">
              <SectionTitle title={t('results.allergens.title')} />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {allergenSummaries.map((item) => (
                  <div
                    key={item.allergen}
                    className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#1B2420]">
                        {translateAllergenName(item.allergen, t)}
                      </span>
                      <span
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-xs font-semibold',
                          ALLERGEN_CLASS_STYLE[item.classification]
                        )}
                      >
                        {t(`results.allergens.${item.classification}`)}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-[#526058]">
                      {item.declared.length > 0 && (
                        <p>
                          <strong className="text-[#1B2420]">{t('results.allergens.declared')} </strong>
                          {item.declared.join(', ')}
                        </p>
                      )}
                      {item.ingredients.length > 0 && (
                        <p>
                          <strong className="text-[#1B2420]">{t('results.allergens.ingredients')} </strong>
                          {item.ingredients.join(', ')}
                        </p>
                      )}
                      {item.precautionary.length > 0 && (
                        <p>
                          <strong className="text-[#1B2420]">{t('results.allergens.traces')} </strong>
                          {item.precautionary.join(', ')}
                        </p>
                      )}
                      {item.uncertain.length > 0 && (
                        <p>
                          <strong className="text-[#1B2420]">{t('results.allergens.ambiguous')} </strong>
                          {item.uncertain.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<Sparkles className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('results.aiAssistant.title')}
          subtitle={t('results.aiAssistant.subtitle')}
          action={
            !aiLoading && isOnline && connectionMode === 'online-ai-ready' ? (
              <button
                type="button"
                onClick={handleRefreshAi}
                className="min-h-[36px] rounded-xl border border-[#D4DDD6] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0] whitespace-nowrap"
              >
                {t('results.aiAssistant.refresh', { language: langOption.nativeName })}
              </button>
            ) : undefined
          }
        />

        {aiLoading && !cachedExplanation && (
          <div className="flex items-center gap-2.5 rounded-xl bg-[#F2F6F3] p-4 text-sm text-[#1E4D3B]">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
            <span>{t('results.aiAssistant.loading', { language: langOption.nativeName })}</span>
          </div>
        )}

        {!aiLoading && !cachedExplanation && (!isOnline || connectionMode !== 'online-ai-ready') && (
          <p className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4 text-sm text-[#526058]">
            {t('connectivity.aiRequiresInternet')}
          </p>
        )}

        {!aiLoading && aiError && !cachedExplanation && isOnline && connectionMode === 'online-ai-ready' && (
          <p className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4 text-sm text-[#526058]">
            {t('results.aiAssistant.unavailable')}
          </p>
        )}

        {cachedExplanation && (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-[#1B2420] sm:text-base">{cachedExplanation.summary}</p>

            {cachedExplanation.whyClassification && (
              <div className="rounded-xl bg-[#F2F6F3] p-4">
                <p className="text-xs font-bold text-[#1E4D3B]">{t('results.aiAssistant.whyHeading')}</p>
                <p className="mt-1 text-sm leading-relaxed text-[#2F3E37]">{cachedExplanation.whyClassification}</p>
              </div>
            )}

            {cachedExplanation.ingredientNotes.length > 0 && (
              <div>
                <p className="text-xs font-bold text-[#526058]">{t('results.aiAssistant.ingredientsHeading')}</p>
                <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[#2F3E37]">
                  {cachedExplanation.ingredientNotes.map((note, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#3B5E4C]" aria-hidden="true" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {cachedExplanation.guidance && (
              <div className="border-t border-[#ECEFE9] pt-3">
                <p className="text-xs font-bold text-[#526058]">{t('results.aiAssistant.guidanceHeading')}</p>
                <p className="mt-1 text-sm leading-relaxed text-[#1B2420]">{cachedExplanation.guidance}</p>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleAsk} className="mt-5 border-t border-[#ECEFE9] pt-4">
          <label htmlFor="ask-product-input" className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[#1B2420]">
            <MessageSquareText className="h-4 w-4 text-[#1E4D3B]" />
            <span>{t('results.aiAssistant.askTitle')}</span>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="ask-product-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={!isOnline || connectionMode === 'offline-local'}
              placeholder={t('results.aiAssistant.askPlaceholder')}
              className="min-h-[44px] flex-1 rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15 disabled:bg-[#F3F6F4] disabled:text-[#7A8C82]"
            />
            <button
              type="submit"
              disabled={askLoading || question.trim().length < 2 || !isOnline || connectionMode === 'offline-local'}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-4 w-4" />
              <span>{askLoading ? t('results.aiAssistant.asking') : t('results.aiAssistant.askButton')}</span>
            </button>
          </div>
          {askError && <p className="mt-2 text-xs text-[#B45309]">{askError}</p>}
          {askAnswer && (
            <div className="mt-3 rounded-xl border border-[#C5DACA] bg-[#EEF5F0] p-4 text-sm">
              <p className="font-semibold text-[#1E4D3B]">{askAnswer.q}</p>
              <p className="mt-1.5 leading-relaxed text-[#1B2420]">{askAnswer.a}</p>
            </div>
          )}
        </form>
      </Card>

      <Card className="p-6">
        <SectionTitle title={t('results.findingsTitle')} subtitle={t('results.findingsSubtitle')} />
        <div className="space-y-3">
          {[...result.findings]
            .sort((a, b) =>
              a.level === b.level ? 0 : a.level === 'danger' ? -1 : b.level === 'danger' ? 1 : a.level === 'caution' ? -1 : 1
            )
            .map((f) => (
              <FindingRow key={f.id} finding={f} />
            ))}
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<Award className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('results.nutritionalBenefits.title')}
          subtitle={t('results.nutritionalBenefits.subtitle')}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {benefitsReport.servingSizeText && (
                <span className="rounded-md border border-[#D4DDD6] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-semibold text-[#526058]">
                  {t('results.nutritionalBenefits.servingContext', {
                    serving: benefitsReport.servingSizeText,
                  })}
                </span>
              )}
              <span className="rounded-md border border-[#C5DACA] bg-[#EEF5F0] px-2.5 py-1 text-[11px] font-bold tracking-wide text-[#1E4D3B]">
                {t('results.nutritionalBenefits.badge')}
              </span>
            </div>
          }
        />

        {benefitsReport.missingOrUnreliableNoteKey && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-3.5 text-xs leading-relaxed text-[#7A4907]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
            <span>{t(benefitsReport.missingOrUnreliableNoteKey)}</span>
          </div>
        )}

        {benefitsReport.items.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {benefitsReport.items.map((item) => (
              <div
                key={item.nutrient}
                className="rounded-xl border border-[#C5DACA] bg-[#EEF5F0]/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#1E4D3B]">
                      {t(`results.nutritionalBenefits.nutrientLabels.${item.nutrient}`)}
                    </span>
                    <span className="rounded-md border border-[#C5DACA] bg-white px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#1B2420]">
                      {item.value} {item.unit}
                      {item.basis === 'per_100g' ? ` ${t('results.nutritionalBenefits.per100gSuffix')}` : ''}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                      item.tier === 'rich'
                        ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white'
                        : 'border-[#C5DACA] bg-white text-[#1E4D3B]'
                    )}
                  >
                    {t(`results.nutritionalBenefits.tiers.${item.tier}`)}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#2F3E37]">
                  {t(item.roleKey)}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-6">
        <SectionTitle title={t('results.detailsTitle')} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
                {t('results.ingredientsCount', { count: result.extracted.ingredients.length })}
              </p>
              {insights.length > 0 && (
                <p className="text-[11px] font-medium text-[#526058]">
                  {t('ingredientCategories.summaryCounts', insightCounts)}
                </p>
              )}
            </div>

            {insights.length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {insights.map((insight, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSelectedInsightIdx((prev) => (prev === i ? null : i))}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                        INSIGHT_CHIP_STYLE[insight.status],
                        selectedInsightIdx === i && 'ring-2 ring-[#1E4D3B]/30'
                      )}
                    >
                      {insight.name}
                    </button>
                  ))}
                </div>

                {selectedInsight && (() => {
                  const formatted = translateIngredientInsight(selectedInsight, t);
                  const allergenConn = selectedInsight.allergenConnection;
                  const connLabel =
                    allergenConn?.allergen && allergenConn.certainty === 'confirmed'
                      ? t('explainIngredients.allergenConfirmed', {
                          allergen: translateAllergenName(allergenConn.allergen, t),
                        })
                      : allergenConn?.allergen && allergenConn.certainty === 'possible'
                        ? t('explainIngredients.allergenPossible', {
                            allergen: translateAllergenName(allergenConn.allergen, t),
                          })
                        : t('explainIngredients.allergenNone');
                  const confidenceVal =
                    selectedInsight.detectionConfidence ??
                    (typeof result.ocrConfidence === 'number' ? Math.round(result.ocrConfidence) : 95);
                  return (
                    <div className="rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] p-4 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#1B2420]">
                          {selectedInsight.commonName ?? selectedInsight.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-md border border-[#D4DDD6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#3B5E4C]">
                            {formatted.categoryLabel}
                          </span>
                          <span className="rounded-md border border-[#D4DDD6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1B2420]">
                            {formatted.statusLabel}
                          </span>
                        </div>
                      </div>
                      <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.originalTerm')}</dt>
                          <dd className="text-[#1B2420]">{selectedInsight.originalTerm ?? selectedInsight.name}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.commonName')}</dt>
                          <dd className="text-[#1B2420]">{selectedInsight.commonName ?? selectedInsight.name}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.allergenLink')}</dt>
                          <dd className="text-[#1B2420]">{connLabel}</dd>
                        </div>
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.confidence')}</dt>
                          <dd className="text-[#1B2420] tabular-nums">{confidenceVal}%</dd>
                        </div>
                      </dl>
                      <div>
                        <p className="font-semibold text-[#526058]">{t('explainIngredients.simpleExplanation')}</p>
                        <p className="mt-0.5 leading-relaxed text-[#2F3E37]">
                          {selectedInsight.simpleExplanation || formatted.explanation}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {(result.extracted.unknownIngredients?.length ?? 0) > 0 && (
                  <p className="text-xs leading-relaxed text-[#526058]">{t('ingredientCategories.unknownHint')}</p>
                )}
              </div>
            ) : result.extracted.ingredients.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {result.extracted.ingredients.map((ing, i) => (
                  <span
                    key={i}
                    className="rounded-lg border border-[#E3E7E1] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#1B2420]"
                  >
                    {ing}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-sm text-[#526058]">{t('results.noneDetected')}</p>
            )}
          </div>

          <div>
            <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('results.additivesTitle')}
            </p>
            {displayedAdditives.length > 0 ? (
              <div className="space-y-2">
                {displayedAdditives.map((a, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelectedAdditiveIdx((prev) => (prev === i ? null : i))}
                    className={cn(
                      'w-full rounded-xl border px-3.5 py-2.5 text-left text-xs transition',
                      a.concern
                        ? 'border-[#F3DA9E] bg-[#FEF9EC] text-[#663D06] hover:bg-[#FDF1D3]'
                        : 'border-[#E3E7E1] bg-[#FAF9F6] text-[#1B2420] hover:bg-[#EEF5F0]',
                      selectedAdditiveIdx === i && 'ring-2 ring-[#1E4D3B]/30'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold">
                        {a.name}
                        {a.ins && !new RegExp(`\\bins\\s*-?\\s*${a.ins}\\b`, 'i').test(a.name)
                          ? ` (INS ${a.ins})`
                          : ''}
                      </p>
                      {a.functionClass && (
                        <span className="rounded-md border border-black/10 bg-white/80 px-2 py-0.5 text-[11px] font-semibold">
                          {a.functionClass}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 opacity-90">{translateAdditiveNote(a, t)}</p>
                  </button>
                ))}

                {selectedAdditive && (
                  <div className="rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] p-3.5 text-xs space-y-1.5">
                    <p className="font-bold text-[#1B2420]">
                      {selectedAdditive.commonName ?? selectedAdditive.name}
                    </p>
                    <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      <div>
                        <dt className="font-semibold text-[#526058]">{t('explainIngredients.originalTerm')}</dt>
                        <dd className="text-[#1B2420]">
                          {selectedAdditive.code}
                          {selectedAdditive.ins ? ` / INS ${selectedAdditive.ins}` : ''}
                        </dd>
                      </div>
                      {selectedAdditive.functionClass && (
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.functionLabel')}</dt>
                          <dd className="text-[#1B2420]">{selectedAdditive.functionClass}</dd>
                        </div>
                      )}
                      {selectedAdditive.source && (
                        <div>
                          <dt className="font-semibold text-[#526058]">{t('explainIngredients.sourceLabel')}</dt>
                          <dd className="text-[#1B2420]">{selectedAdditive.source}</dd>
                        </div>
                      )}
                      <div>
                        <dt className="font-semibold text-[#526058]">{t('explainIngredients.allergenLink')}</dt>
                        <dd className="text-[#1B2420]">
                          {selectedAdditive.relatedAllergen
                            ? t('explainIngredients.allergenPossible', {
                                allergen: translateAllergenName(selectedAdditive.relatedAllergen, t),
                              })
                            : t('explainIngredients.allergenNone')}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            ) : result.extracted.additivesReliable === false ? (
              <p className="rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-3 text-xs leading-relaxed text-[#8A5308]">
                {t('results.additivesLowConfidence')}
              </p>
            ) : (
              <p className="text-sm text-[#526058]">{t('results.noneDetected')}</p>
            )}

            {result.extracted.additives.length > 0 && result.extracted.additivesReliable === false && (
              <p className="mt-2 text-xs text-[#8A5308]">{t('results.additivesMayBeIncomplete')}</p>
            )}
          </div>
        </div>

        {(result.extracted.unreadableFields?.length ?? 0) > 0 && (
          <div className="mt-5 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-4">
            <p className="text-xs font-bold text-[#8A5308]">{t('results.unreadableTitle')}</p>
            <p className="mt-1 text-sm text-[#663D06]">
              {result.extracted.unreadableFields?.map((field) => translateUnreadableField(field, t)).join(' · ')}
            </p>
          </div>
        )}

        {(result.extracted.extractionNotes?.length ?? 0) > 0 && (
          <div className="mt-4 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
            <p className="text-xs font-bold text-[#526058]">{t('results.extractionNotesTitle')}</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-[#526058]">
              {result.extracted.extractionNotes?.map((note, i) => (
                <li key={i}>{note}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<CheckCircle2 className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('completenessChecker.title')}
          subtitle={
            completenessReport.confidencePct !== null
              ? t('completenessChecker.subtitleWithClarity', {
                  read: completenessReport.readCount,
                  total: completenessReport.totalChecks,
                  clarity: completenessReport.confidencePct,
                })
              : t('completenessChecker.subtitle', {
                  read: completenessReport.readCount,
                  total: completenessReport.totalChecks,
                })
          }
          action={
            (completenessReport.lowClarity || completeness !== 'complete') ? (
              <button
                type="button"
                onClick={onGoToScan}
                className="min-h-[36px] rounded-xl border border-[#D9A74A] bg-[#FEF9EC] px-3 py-1.5 text-xs font-semibold text-[#8A5308] transition hover:bg-[#FEF4D6] whitespace-nowrap"
              >
                {t('results.retakeCta')}
              </button>
            ) : undefined
          }
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {completenessReport.items.map((item) => (
            <div
              key={item.id}
              className={cn('rounded-xl border p-3.5 text-xs', COMPLETENESS_ITEM_STYLE[item.state])}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{t(`completenessChecker.items.${item.id}`)}</span>
                <span className="rounded-md border border-black/10 bg-white/80 px-2 py-0.5 text-[11px] font-semibold">
                  {t(`completenessChecker.states.${item.state}`)}
                </span>
              </div>
              <p className="mt-1.5 leading-relaxed opacity-90">
                {item.detailParams ? t(item.detailKey, item.detailParams) : t(item.detailKey)}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<Barcode className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('openFoodFacts.title')}
          subtitle={t('openFoodFacts.subtitle')}
        />
        <form onSubmit={handleOffLookup} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            inputMode="numeric"
            value={barcodeInput}
            onChange={(e) => setBarcodeInput(e.target.value)}
            placeholder={t('openFoodFacts.placeholder')}
            disabled={!isOnline || connectionMode === 'offline-local' || offLoading}
            className="min-h-[42px] flex-1 rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B] focus:bg-white disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => setOffScannerOpen(true)}
            disabled={!isOnline || connectionMode === 'offline-local' || offLoading}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1B2420] transition hover:border-[#1E4D3B] hover:bg-[#EEF5F0] disabled:opacity-50 whitespace-nowrap"
          >
            <Camera className="h-3.5 w-3.5 text-[#1E4D3B]" />
            <span>{t('openFoodFacts.scanWithCamera')}</span>
          </button>
          <button
            type="submit"
            disabled={!isOnline || connectionMode === 'offline-local' || offLoading || barcodeInput.trim().length < 8}
            className="min-h-[42px] rounded-xl border border-[#1E4D3B] bg-[#EEF5F0] px-4 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3] disabled:opacity-50 whitespace-nowrap"
          >
            {offLoading ? t('openFoodFacts.loading') : t('openFoodFacts.fetchButton')}
          </button>
        </form>
        {offError && <p className="mt-2 text-xs text-[#B45309]">{offError}</p>}

        {result.openFoodFacts && (
          <div className="mt-4 rounded-xl border border-[#DCE2DA] bg-[#FAF9F6] p-4 text-xs space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-[#1B2420]">
                  {result.openFoodFacts.productName ?? t('openFoodFacts.unnamed')}
                </p>
                <p className="text-[#526058]">
                  {[
                    result.openFoodFacts.brands,
                    result.openFoodFacts.quantity,
                    result.openFoodFacts.barcode,
                    result.openFoodFacts.nutriments.servingSizeText
                      ? t('results.nutritionalBenefits.servingContext', {
                          serving: result.openFoodFacts.nutriments.servingSizeText,
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {result.openFoodFacts.nutriscoreGrade && (
                  <span className="rounded-md border border-[#D4DDD6] bg-white px-2 py-0.5 text-[11px] font-bold uppercase text-[#1E4D3B]">
                    Nutri-Score {result.openFoodFacts.nutriscoreGrade}
                  </span>
                )}
                {result.openFoodFacts.novaGroup && (
                  <span className="rounded-md border border-[#D4DDD6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#526058]">
                    NOVA {result.openFoodFacts.novaGroup}
                  </span>
                )}
                {result.openFoodFacts.productUrl && (
                  <a
                    href={result.openFoodFacts.productUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#1E4D3B] hover:underline"
                  >
                    <span>{t('openFoodFacts.viewRecord')}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>

            {result.openFoodFacts.categories && result.openFoodFacts.categories.length > 0 && (
              <p className="text-[#2F3E37]">
                <strong className="text-[#1B2420]">{t('openFoodFacts.categoriesLabel')} </strong>
                {result.openFoodFacts.categories.slice(0, 5).join(', ')}
              </p>
            )}

            {result.openFoodFacts.ingredientsText && (
              <p className="leading-relaxed text-[#2F3E37]">
                <strong className="text-[#1B2420]">{t('openFoodFacts.ingredientsLabel')} </strong>
                {result.openFoodFacts.ingredientsText}
              </p>
            )}

            <div className="flex flex-wrap gap-3 text-[#2F3E37]">
              {result.openFoodFacts.allergensTags.length > 0 && (
                <span>
                  <strong className="text-[#1B2420]">{t('openFoodFacts.allergensLabel')} </strong>
                  {result.openFoodFacts.allergensTags.join(', ')}
                </span>
              )}
              {result.openFoodFacts.additivesTags.length > 0 && (
                <span>
                  <strong className="text-[#1B2420]">{t('openFoodFacts.additivesLabel')} </strong>
                  {result.openFoodFacts.additivesTags.join(', ')}
                </span>
              )}
            </div>

            {(result.openFoodFacts.nutriments.sugarsPer100g !== null ||
              result.openFoodFacts.nutriments.sodiumMgPer100g !== null ||
              (typeof result.openFoodFacts.nutriments.transFatPer100g === 'number' &&
                Number.isFinite(result.openFoodFacts.nutriments.transFatPer100g))) && (
              <p className="text-[#2F3E37] tabular-nums">
                <strong className="text-[#1B2420]">{t('openFoodFacts.nutritionLabel')} </strong>
                {result.openFoodFacts.nutriments.sugarsPer100g !== null
                  ? t('results.nutrition.sugarValue', { value: result.openFoodFacts.nutriments.sugarsPer100g })
                  : t('results.nutrition.sugarMissing')}
                {' · '}
                {result.openFoodFacts.nutriments.sodiumMgPer100g !== null
                  ? t('results.nutrition.sodiumValue', {
                      value: Math.round(result.openFoodFacts.nutriments.sodiumMgPer100g),
                    })
                  : t('results.nutrition.sodiumMissing')}
                {typeof result.openFoodFacts.nutriments.transFatPer100g === 'number' &&
                  Number.isFinite(result.openFoodFacts.nutriments.transFatPer100g) && (
                    <>
                      {' · '}
                      {t('openFoodFacts.metrics.trans_fat')}: {result.openFoodFacts.nutriments.transFatPer100g} g
                    </>
                  )}
              </p>
            )}

            {offCrossCheck && offCrossCheck.identityMatch !== 'no_label_comparison' && (
              <div className="rounded-xl border border-[#DCE2DA] bg-white p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-[#1B2420]">{t('openFoodFacts.crossCheckTitle')}</p>
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                      offCrossCheck.identityMatch === 'verified_barcode'
                        ? 'border-[#C5DACA] bg-[#EEF5F0] text-[#1E4D3B]'
                        : offCrossCheck.identityMatch === 'mismatch_warning'
                          ? 'border-[#F2C9C5] bg-[#FDF3F2] text-[#8F201B]'
                          : 'border-[#F3DA9E] bg-[#FEF9EC] text-[#8A5308]'
                    )}
                  >
                    {t(`openFoodFacts.identity.${offCrossCheck.identityMatch}`)}
                  </span>
                </div>

                {offCrossCheck.offOnlyAllergens.length > 0 && (
                  <p className="rounded-lg border border-[#F2C9C5] bg-[#FDF3F2] px-2.5 py-1.5 text-[#8F201B]">
                    <strong>{t('openFoodFacts.offOnlyAllergensLabel')} </strong>
                    {offCrossCheck.offOnlyAllergens.join(', ')}
                  </p>
                )}

                {offCrossCheck.labelOnlyAllergens.length > 0 && (
                  <p className="rounded-lg border border-[#F3DA9E] bg-[#FEF9EC] px-2.5 py-1.5 text-[#8A5308]">
                    <strong>{t('openFoodFacts.labelOnlyAllergensLabel')} </strong>
                    {offCrossCheck.labelOnlyAllergens.join(', ')}
                  </p>
                )}

                {offCrossCheck.nutritionComparisons.length > 0 && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {offCrossCheck.nutritionComparisons.map((row) => (
                      <div
                        key={row.metric}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#ECEFE9] bg-[#FAF9F6] px-2.5 py-1.5 tabular-nums"
                      >
                        <span className="font-semibold text-[#1B2420]">
                          {t(`openFoodFacts.metrics.${row.metric}`)}
                        </span>
                        <span className="text-[#526058]">
                          {row.labelValue !== null ? `${row.labelValue} ${row.unit}` : '—'}
                          {' / '}
                          {row.offValue !== null ? `${row.offValue} ${row.unit}` : '—'}
                          {' · '}
                          <strong
                            className={cn(
                              row.status === 'differs'
                                ? 'text-[#B45309]'
                                : row.status === 'match'
                                  ? 'text-[#1E4D3B]'
                                  : 'text-[#526058]'
                            )}
                          >
                            {t(`openFoodFacts.compStatus.${row.status}`)}
                          </strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {offCrossCheck.notes.length > 0 && (
                  <ul className="list-disc space-y-1 pl-4 text-[#526058]">
                    {offCrossCheck.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {result.source === 'openfoodfacts' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] px-3 py-2 text-[#7A4907]">
                <span>{t('openFoodFacts.verifyPhysicalPackPrompt')}</span>
                <button
                  type="button"
                  onClick={onGoToScan}
                  className="min-h-[32px] rounded-lg border border-[#D9A74A] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#8A5308] hover:bg-[#FEF4D6]"
                >
                  {t('openFoodFacts.scanPackLabelCta')}
                </button>
              </div>
            )}

            <p className="border-t border-[#E3E7E1] pt-2 text-[11px] text-[#526058]">
              {t('openFoodFacts.attributionNotice')}
            </p>
          </div>
        )}
      </Card>

      <BarcodeScannerModal
        open={offScannerOpen}
        onClose={() => setOffScannerOpen(false)}
        onDetected={(code) => {
          setOffScannerOpen(false);
          setBarcodeInput(code);
          void lookupOffBarcode(code);
        }}
      />

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-[#1B2420]">{t('results.rawTextTitle')}</h3>
            <p className="mt-0.5 text-xs text-[#526058]">{t('results.rawTextSubtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!editingText) {
                  setEditedName(result.productName);
                  setEditedText(result.rawText);
                }
                setEditingText((v) => !v);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>{editingText ? t('editText.cancelEdit') : t('editText.editButton')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRawText((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1B2420] transition hover:bg-[#F3F6F4]"
            >
              <span>{showRawText ? t('results.hideRawText') : t('results.showRawText')}</span>
              {showRawText ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {editingText && (
          <div className="mt-4 space-y-3 rounded-xl border border-[#C5DACA] bg-[#FAF9F6] p-4">
            <div>
              <label htmlFor="edit-product-name" className="mb-1 block text-xs font-bold text-[#1B2420]">
                {t('editText.productNameLabel')}
              </label>
              <input
                id="edit-product-name"
                type="text"
                value={editedName}
                onChange={(e) => setEditedName(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-[#D4DDD6] bg-white px-3 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
              />
            </div>
            <div>
              <label htmlFor="edit-raw-text" className="mb-1 block text-xs font-bold text-[#1B2420]">
                {t('editText.rawTextLabel')}
              </label>
              <textarea
                id="edit-raw-text"
                rows={7}
                value={editedText}
                onChange={(e) => setEditedText(e.target.value)}
                className="w-full rounded-xl border border-[#D4DDD6] bg-white p-3 font-mono text-xs leading-relaxed text-[#1B2420] outline-none focus:border-[#1E4D3B]"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingText(false)}
                className="min-h-[40px] rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-xs font-semibold text-[#526058] hover:bg-[#F3F6F4]"
              >
                {t('editText.cancelEdit')}
              </button>
              <button
                type="button"
                disabled={editedText.trim().length < 5}
                onClick={handleReanalyze}
                className="min-h-[40px] rounded-xl bg-[#1E4D3B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#163A2C] disabled:opacity-50"
              >
                {t('editText.reanalyzeButton')}
              </button>
            </div>
          </div>
        )}

        {showRawText && !editingText && (
          <pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4 text-xs leading-relaxed text-[#2F3E37]">
            {result.rawText}
          </pre>
        )}
      </Card>
    </div>
  );
}
