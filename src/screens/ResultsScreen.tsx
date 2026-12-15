import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Clock,
  Info,
  Leaf,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLanguageOption } from '@/i18n/languages';
import { summarizeAllergens, type AllergenClassification } from '@/lib/analysis';
import { askProductQuestion, fetchAiSummaryExplanation } from '@/lib/explain';
import {
  translateAdditiveNote,
  translateAllergenName,
  translateExpirySummary,
  translateFinding,
  translateUnreadableField,
} from '@/lib/i18nFormatters';
import { Card, SectionTitle, VERDICT_STYLE, VerdictBadge, cn, formatDate } from '@/lib/ui';
import type { AiExplanation, Finding, LanguageCode, Profile, ScanResult } from '@/types';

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

function FindingRow({ finding }: { finding: Finding }) {
  const { t } = useTranslation();
  const Icon = FINDING_ICON[finding.level];
  const { title, detail } = translateFinding(finding, t);
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border p-4', FINDING_SURFACE[finding.level])}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0">
        <p className="text-sm font-bold leading-snug">{title}</p>
        <p className="mt-1 text-sm leading-relaxed opacity-90">{detail}</p>
      </div>
    </div>
  );
}

interface Props {
  result: ScanResult | null;
  profile: Profile;
  language: LanguageCode;
  onCacheExplanation: (scanId: string, explanation: AiExplanation) => void;
  onGoToScan: () => void;
}

export default function ResultsScreen({
  result,
  profile,
  language,
  onCacheExplanation,
  onGoToScan,
}: Props) {
  const { t } = useTranslation();
  const [showRawText, setShowRawText] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askAnswer, setAskAnswer] = useState<{ q: string; a: string } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const cachedExplanation = result?.aiExplanations?.[language];

  useEffect(() => {
    setAskAnswer(null);
    setAskError(null);
    setQuestion('');
    setAiError(null);
  }, [result?.id, language]);

  useEffect(() => {
    if (!result || cachedExplanation) {
      setAiLoading(false);
      return;
    }
    const controller = new AbortController();
    setAiLoading(true);
    setAiError(null);

    fetchAiSummaryExplanation(result, profile, language, controller.signal)
      .then((exp) => {
        if (!controller.signal.aborted) {
          onCacheExplanation(result.id, exp);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAiError(err instanceof Error ? err.message : t('results.aiAssistant.unavailable'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAiLoading(false);
        }
      });

    return () => controller.abort();
  }, [result?.id, language, cachedExplanation, onCacheExplanation, profile, result, t]);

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

  const sourceLabel =
    result.source === 'gemini'
      ? t('results.sourceGemini')
      : result.source === 'ocr'
        ? result.fallbackUsed
          ? t('results.sourceOcrFallback')
          : t('results.sourceOcr')
        : t('results.sourceSample');

  const whyVerdictCopy =
    result.verdict === 'danger'
      ? t('verdict.whyDanger')
      : result.verdict === 'caution'
        ? t('verdict.whyCaution')
        : t('verdict.whySafe');

  const handleRefreshAi = () => {
    if (aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    fetchAiSummaryExplanation(result, profile, language)
      .then((exp) => onCacheExplanation(result.id, exp))
      .catch((err) => {
        setAiError(err instanceof Error ? err.message : t('results.aiAssistant.unavailable'));
      })
      .finally(() => setAiLoading(false));
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || askLoading) return;
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await askProductQuestion(result, profile, language, trimmed);
      setAskAnswer({ q: trimmed, a: res.answer });
      setQuestion('');
    } catch {
      setAskError(t('results.aiAssistant.askError'));
    } finally {
      setAskLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onGoToScan}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('results.backToScan')}</span>
        </button>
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
              <div className="flex flex-wrap items-center gap-3">
                <VerdictBadge verdict={result.verdict} />
                <span className="text-xs font-medium text-[#526058]">
                  {sourceLabel}
                  {result.photoCount && result.photoCount > 1 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {t('results.photosCount', { count: result.photoCount })}
                    </>
                  )}
                </span>
              </div>
              <h2 className="mt-2.5 font-display text-xl font-extrabold text-[#1B2420] sm:text-2xl [text-wrap:balance]">
                {result.productName}
              </h2>
              <p className="mt-1 text-xs text-[#526058]">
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
              <div>
                <p className="text-sm font-bold text-[#1B2420]">{t('results.expiry.title')}</p>
                <p className="mt-0.5 text-sm font-medium text-[#2F3E37]">{expirySummary.headline}</p>
                {expirySummary.note && (
                  <p className="mt-1 text-xs leading-relaxed text-[#526058]">{expirySummary.note}</p>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
              <CircleDot className="mt-0.5 h-5 w-5 shrink-0 text-[#3B5E4C]" />
              <div>
                <p className="text-sm font-bold text-[#1B2420]">{t('results.nutrition.title')}</p>
                <p className="mt-0.5 text-sm text-[#2F3E37] tabular-nums">
                  {result.extracted.sugarPer100g !== undefined
                    ? t('results.nutrition.sugarValue', { value: result.extracted.sugarPer100g })
                    : t('results.nutrition.sugarMissing')}
                  <span aria-hidden="true"> · </span>
                  {result.extracted.sodiumMgPer100g !== undefined
                    ? t('results.nutrition.sodiumValue', { value: Math.round(result.extracted.sodiumMgPer100g) })
                    : t('results.nutrition.sodiumMissing')}
                </p>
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
            !aiLoading ? (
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

        {!aiLoading && aiError && !cachedExplanation && (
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
              placeholder={t('results.aiAssistant.askPlaceholder')}
              className="min-h-[44px] flex-1 rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-sm text-[#1B2420] outline-none transition focus:border-[#1E4D3B] focus:ring-2 focus:ring-[#1E4D3B]/15"
            />
            <button
              type="submit"
              disabled={askLoading || question.trim().length < 2}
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
        <SectionTitle title={t('results.detailsTitle')} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('results.ingredientsCount', { count: result.extracted.ingredients.length })}
            </p>
            {result.extracted.ingredients.length > 0 ? (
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
            {result.extracted.additives.length > 0 ? (
              <div className="space-y-2">
                {result.extracted.additives.map((a, i) => (
                  <div
                    key={i}
                    className={cn(
                      'rounded-xl border px-3.5 py-2.5 text-xs',
                      a.concern
                        ? 'border-[#F3DA9E] bg-[#FEF9EC] text-[#663D06]'
                        : 'border-[#E3E7E1] bg-[#FAF9F6] text-[#1B2420]'
                    )}
                  >
                    <p className="font-bold">{a.name}</p>
                    <p className="mt-0.5 opacity-90">{translateAdditiveNote(a, t)}</p>
                  </div>
                ))}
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-[#1B2420]">{t('results.rawTextTitle')}</h3>
            <p className="mt-0.5 text-xs text-[#526058]">{t('results.rawTextSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowRawText((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1B2420] transition hover:bg-[#F3F6F4]"
          >
            <span>{showRawText ? t('results.hideRawText') : t('results.showRawText')}</span>
            {showRawText ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
        {showRawText && (
          <pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4 text-xs leading-relaxed text-[#2F3E37]">
            {result.rawText}
          </pre>
        )}
      </Card>
    </div>
  );
}
