import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowLeftRight, CheckCircle2, Info, Scale } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { compareProducts } from '@/lib/compare';
import { translateAllergenName } from '@/lib/i18nFormatters';
import { Card, SectionTitle, VerdictBadge } from '@/lib/ui';
import type { Profile, ScanResult } from '@/types';

interface Props {
  history: ScanResult[];
  profile: Profile;
  initialAId?: string | null;
  initialBId?: string | null;
  onBack: () => void;
  onOpenScan: (id: string) => void;
  onGoToScan: () => void;
}

export default function CompareScreen({
  history,
  profile,
  initialAId,
  initialBId,
  onBack,
  onOpenScan,
  onGoToScan,
}: Props) {
  const { t } = useTranslation();
  const [idA, setIdA] = useState<string>(() => initialAId || history[0]?.id || '');
  const [idB, setIdB] = useState<string>(
    () => initialBId || history.find((item) => item.id !== (initialAId || history[0]?.id))?.id || history[1]?.id || ''
  );

  const productA = history.find((item) => item.id === idA) ?? history[0] ?? null;
  const productB =
    history.find((item) => item.id === idB && item.id !== productA?.id) ??
    history.find((item) => item.id !== productA?.id) ??
    null;

  const comparison = useMemo(() => {
    if (!productA || !productB) return null;
    return compareProducts(productA, productB, profile);
  }, [productA, productB, profile]);

  if (history.length < 2 || !productA || !productB || !comparison) {
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('compare.backToHistory')}</span>
        </button>

        <Card className="mx-auto max-w-2xl p-10 text-center">
          <Scale className="mx-auto h-10 w-10 text-[#7A8C82]" />
          <h2 className="mt-4 font-display text-lg font-bold text-[#1B2420]">{t('compare.needTwoTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#526058]">
            {t('compare.needTwoBody')}
          </p>
          <button
            type="button"
            onClick={onGoToScan}
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1E4D3B] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163A2C]"
          >
            {t('results.emptyCta')}
          </button>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('compare.backToHistory')}</span>
        </button>
      </div>

      <div>
        <h2 className="font-display text-2xl font-extrabold text-[#1B2420]">{t('compare.title')}</h2>
        <p className="mt-1 text-sm text-[#526058]">{t('compare.subtitle')}</p>
      </div>

      <Card className="p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-11 md:items-end">
          <div className="md:col-span-5">
            <label htmlFor="compare-select-a" className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('compare.productALabel')}
            </label>
            <select
              id="compare-select-a"
              value={productA.id}
              onChange={(e) => setIdA(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] px-3.5 py-2 text-sm font-semibold text-[#1B2420] outline-none focus:border-[#1E4D3B] focus:bg-white"
            >
              {history.map((item) => (
                <option key={item.id} value={item.id} disabled={item.id === productB.id}>
                  {item.productName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-center md:col-span-1">
            <button
              type="button"
              onClick={() => {
                setIdA(productB.id);
                setIdB(productA.id);
              }}
              aria-label={t('compare.swapButton')}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#D4DDD6] bg-white text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
          </div>

          <div className="md:col-span-5">
            <label htmlFor="compare-select-b" className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('compare.productBLabel')}
            </label>
            <select
              id="compare-select-b"
              value={productB.id}
              onChange={(e) => setIdB(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] px-3.5 py-2 text-sm font-semibold text-[#1B2420] outline-none focus:border-[#1E4D3B] focus:bg-white"
            >
              {history.map((item) => (
                <option key={item.id} value={item.id} disabled={item.id === productA.id}>
                  {item.productName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      <Card className="border-[#F3DA9E] bg-[#FEF9EC] p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
          <p className="text-xs leading-relaxed text-[#7A4907]">
            {comparison.profileCompatibility.hasIncompleteData
              ? t('compare.incompleteSafetyWarning')
              : t('compare.fewerWarningsRule')}
          </p>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {[
          {
            item: productA,
            verdict: comparison.profileCompatibility.verdictA,
            dangerCount: comparison.profileCompatibility.dangerCountA,
            cautionCount: comparison.profileCompatibility.cautionCountA,
            completeness: comparison.profileCompatibility.completenessA,
            confirmed: comparison.allergens.confirmedA,
            precautionary: comparison.allergens.precautionaryA,
          },
          {
            item: productB,
            verdict: comparison.profileCompatibility.verdictB,
            dangerCount: comparison.profileCompatibility.dangerCountB,
            cautionCount: comparison.profileCompatibility.cautionCountB,
            completeness: comparison.profileCompatibility.completenessB,
            confirmed: comparison.allergens.confirmedB,
            precautionary: comparison.allergens.precautionaryB,
          },
        ].map((col, idx) => (
          <Card key={col.item.id + idx} className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
                  {idx === 0 ? t('compare.productALabel') : t('compare.productBLabel')}
                </p>
                <h3 className="mt-1 truncate font-display text-lg font-extrabold text-[#1B2420]">
                  {col.item.productName}
                </h3>
              </div>
              <VerdictBadge verdict={col.verdict} size="sm" />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-3">
                <p className="font-semibold text-[#526058]">{t('compare.profileAlerts')}</p>
                <p className="mt-1 font-bold text-[#1B2420] tabular-nums">
                  {t('compare.alertsBreakdown', {
                    avoid: col.dangerCount,
                    caution: col.cautionCount,
                  })}
                </p>
              </div>
              <div className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-3">
                <p className="font-semibold text-[#526058]">{t('compare.readabilityLabel')}</p>
                <p className="mt-1 font-bold text-[#1B2420]">
                  {t(`completeness.${col.completeness}`)}
                </p>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 text-xs text-[#526058]">
              <p>
                <strong className="text-[#1B2420]">{t('compare.confirmedAllergens')} </strong>
                {col.confirmed.length > 0
                  ? col.confirmed.map((a) => translateAllergenName(a, t)).join(', ')
                  : t('compare.noneListed')}
              </p>
              <p>
                <strong className="text-[#1B2420]">{t('compare.possibleTraces')} </strong>
                {col.precautionary.length > 0
                  ? col.precautionary.map((a) => translateAllergenName(a, t)).join(', ')
                  : t('compare.noneListed')}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onOpenScan(col.item.id)}
              className="mt-4 inline-flex min-h-[38px] items-center rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#EEF5F0]"
            >
              {t('compare.openFullReport')}
            </button>
          </Card>
        ))}
      </div>

      <Card className="p-6">
        <SectionTitle
          icon={<Scale className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('compare.nutritionAdditivesTitle')}
          subtitle={t('compare.nutritionAdditivesSubtitle')}
        />

        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E3E7E1] text-xs font-bold uppercase tracking-wide text-[#526058]">
                <th className="py-2.5 pr-4">{t('compare.metricCol')}</th>
                <th className="py-2.5 pr-4">{productA.productName}</th>
                <th className="py-2.5 pr-4">{productB.productName}</th>
                <th className="py-2.5">{t('compare.noteCol')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFE9] text-xs sm:text-sm">
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#1B2420]">{t('compare.sugarRow')}</td>
                <td className="py-3 pr-4 tabular-nums">
                  {comparison.sugar.a !== null
                    ? t('results.nutrition.sugarValue', { value: comparison.sugar.a })
                    : t('results.nutrition.sugarMissing')}
                </td>
                <td className="py-3 pr-4 tabular-nums">
                  {comparison.sugar.b !== null
                    ? t('results.nutrition.sugarValue', { value: comparison.sugar.b })
                    : t('results.nutrition.sugarMissing')}
                </td>
                <td className="py-3 text-xs text-[#526058]">
                  {comparison.sugar.lower === 'unknown'
                    ? t('compare.missingValueNote')
                    : comparison.sugar.lower === 'equal'
                      ? t('compare.equalValue')
                      : t('compare.lowerIn', {
                          name:
                            comparison.sugar.lower === 'a'
                              ? productA.productName
                              : productB.productName,
                        })}
                </td>
              </tr>

              <tr>
                <td className="py-3 pr-4 font-semibold text-[#1B2420]">{t('compare.sodiumRow')}</td>
                <td className="py-3 pr-4 tabular-nums">
                  {comparison.sodium.a !== null
                    ? t('results.nutrition.sodiumValue', { value: comparison.sodium.a })
                    : t('results.nutrition.sodiumMissing')}
                </td>
                <td className="py-3 pr-4 tabular-nums">
                  {comparison.sodium.b !== null
                    ? t('results.nutrition.sodiumValue', { value: comparison.sodium.b })
                    : t('results.nutrition.sodiumMissing')}
                </td>
                <td className="py-3 text-xs text-[#526058]">
                  {comparison.sodium.lower === 'unknown'
                    ? t('compare.missingValueNote')
                    : comparison.sodium.lower === 'equal'
                      ? t('compare.equalValue')
                      : t('compare.lowerIn', {
                          name:
                            comparison.sodium.lower === 'a'
                              ? productA.productName
                              : productB.productName,
                        })}
                </td>
              </tr>

              <tr>
                <td className="py-3 pr-4 font-semibold text-[#1B2420]">{t('compare.additivesRow')}</td>
                <td className="py-3 pr-4 tabular-nums">
                  {t('compare.additivesSummary', {
                    total: comparison.additives.countA,
                    concern: comparison.additives.concernCountA,
                  })}
                </td>
                <td className="py-3 pr-4 tabular-nums">
                  {t('compare.additivesSummary', {
                    total: comparison.additives.countB,
                    concern: comparison.additives.concernCountB,
                  })}
                </td>
                <td className="py-3 text-xs text-[#526058]">
                  {comparison.additives.sharedCodes.length > 0
                    ? t('compare.sharedList', { items: comparison.additives.sharedCodes.join(', ') })
                    : t('compare.noSharedAdditives')}
                </td>
              </tr>

              <tr>
                <td className="py-3 pr-4 font-semibold text-[#1B2420]">{t('compare.ingredientsRow')}</td>
                <td className="py-3 pr-4 tabular-nums">
                  {t('results.ingredientsCount', { count: comparison.ingredients.countA })}
                </td>
                <td className="py-3 pr-4 tabular-nums">
                  {t('results.ingredientsCount', { count: comparison.ingredients.countB })}
                </td>
                <td className="py-3 text-xs text-[#526058]">
                  {t('compare.sharedIngredientsCount', { count: comparison.ingredients.shared.length })}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<Info className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('compare.ingredientsDiffTitle')}
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-[#C5DACA] bg-[#EEF5F0]/60 p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E4D3B]">
              <CheckCircle2 className="h-4 w-4" />
              <span>{t('compare.sharedIngredientsTitle', { count: comparison.ingredients.shared.length })}</span>
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#2F3E37]">
              {comparison.ingredients.shared.length > 0
                ? comparison.ingredients.shared.join(', ')
                : t('compare.noneListed')}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
            <p className="text-xs font-bold text-[#1B2420]">
              {t('compare.onlyInTitle', { name: productA.productName })}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#526058]">
              {comparison.ingredients.onlyA.length > 0
                ? comparison.ingredients.onlyA.join(', ')
                : t('compare.noneListed')}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3E7E1] bg-[#FAF9F6] p-4">
            <p className="text-xs font-bold text-[#1B2420]">
              {t('compare.onlyInTitle', { name: productB.productName })}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#526058]">
              {comparison.ingredients.onlyB.length > 0
                ? comparison.ingredients.onlyB.join(', ')
                : t('compare.noneListed')}
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
