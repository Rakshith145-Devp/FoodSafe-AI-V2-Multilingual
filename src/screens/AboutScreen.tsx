import { ArrowLeft, Cpu, ShieldQuestion } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Card, SectionTitle, VerdictBadge } from '@/lib/ui';

export default function AboutScreen({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation();
  const techItems = t('about.techItems', { returnObjects: true }) as string[];

  return (
    <div className="space-y-6">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-[#3B5E4C] transition hover:text-[#1E4D3B]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('scan.backToHome')}</span>
        </button>
      )}

      <div>
        <h2 className="font-display text-2xl font-extrabold text-[#1B2420]">{t('about.title')}</h2>
        <p className="mt-1 max-w-2xl text-sm text-[#526058]">{t('about.subtitle')}</p>
      </div>

      <Card className="p-6">
        <SectionTitle
          icon={<ShieldQuestion className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('about.howTitle')}
        />
        <p className="text-sm leading-relaxed text-[#526058]">{t('about.howIntro')}</p>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] p-4">
            <VerdictBadge verdict="danger" size="sm" />
            <p className="mt-2.5 text-sm leading-relaxed text-[#5E1613]">{t('about.avoidDesc')}</p>
          </div>
          <div className="rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-4">
            <VerdictBadge verdict="caution" size="sm" />
            <p className="mt-2.5 text-sm leading-relaxed text-[#663D06]">{t('about.cautionDesc')}</p>
          </div>
          <div className="rounded-xl border border-[#C5DACA] bg-[#EEF5F0] p-4">
            <VerdictBadge verdict="safe" size="sm" />
            <p className="mt-2.5 text-sm leading-relaxed text-[#173B2D]">{t('about.safeDesc')}</p>
          </div>
        </div>

        <p className="mt-5 rounded-xl border border-[#F3DA9E] bg-[#FEF9EC] p-4 text-sm leading-relaxed text-[#7A4907]">
          {t('about.disclaimer')}
        </p>
      </Card>

      <Card className="p-6">
        <SectionTitle
          icon={<Cpu className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('about.techTitle')}
        />
        <ul className="space-y-3 text-sm leading-relaxed text-[#526058]">
          {Array.isArray(techItems) &&
            techItems.map((item, idx) => (
              <li key={idx} className="flex items-start gap-3">
                <span className="mt-0.5 font-mono text-xs font-bold text-[#1E4D3B] tabular-nums">
                  0{idx + 1}.
                </span>
                <span>{item}</span>
              </li>
            ))}
        </ul>
      </Card>
    </div>
  );
}
