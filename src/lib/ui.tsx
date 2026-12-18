import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Globe, ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '@/i18n/languages';
import type { LanguageCode, Verdict } from '@/types';

export const cn = (...parts: Array<string | false | undefined | null>) => parts.filter(Boolean).join(' ');

export const VERDICT_STYLE: Record<
  Verdict,
  {
    surface: string;
    border: string;
    text: string;
    badgeBg: string;
    badgeText: string;
    icon: typeof CheckCircle2;
    dot: string;
  }
> = {
  danger: {
    surface: 'bg-[#FDF3F2]',
    border: 'border-[#F2C9C5]',
    text: 'text-[#8F201B]',
    badgeBg: 'bg-[#B91C1C]',
    badgeText: 'text-white',
    icon: ShieldAlert,
    dot: 'bg-[#B91C1C]',
  },
  caution: {
    surface: 'bg-[#FEF9EC]',
    border: 'border-[#F3DA9E]',
    text: 'text-[#8A5308]',
    badgeBg: 'bg-[#B45309]',
    badgeText: 'text-white',
    icon: AlertTriangle,
    dot: 'bg-[#D97706]',
  },
  safe: {
    surface: 'bg-[#EEF5F0]',
    border: 'border-[#C5DACA]',
    text: 'text-[#1E4D3B]',
    badgeBg: 'bg-[#1E4D3B]',
    badgeText: 'text-white',
    icon: CheckCircle2,
    dot: 'bg-[#2D6A4F]',
  },
};

export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('h-8 w-8 shrink-0', className)}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="10" fill="#1E4D3B" />
      <path
        d="M18 6.5L9.5 10.2V17.4C9.5 23.1 13.1 28.2 18 29.8C22.9 28.2 26.5 23.1 26.5 17.4V10.2L18 6.5Z"
        stroke="#DCE8E0"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M14.2 19.8C14.2 16.4 16.8 13.8 21.4 13.4C21.1 17.8 18.6 20.6 15.2 20.6C14.8 20.6 14.5 20.3 14.2 19.8Z"
        fill="#A3C4B1"
      />
      <path d="M13.5 22.5C15.1 20.2 17.2 18.4 19.8 16.8" stroke="#F7F6F2" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function VerdictBadge({ verdict, size = 'md' }: { verdict: Verdict; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  const s = VERDICT_STYLE[verdict];
  const Icon = s.icon;
  const label = t(`verdict.${verdict}`);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0',
        s.badgeBg,
        s.badgeText,
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border border-[#E3E7E1] bg-white shadow-sm', className)}>
      {children}
    </div>
  );
}

export function SectionTitle({
  icon,
  title,
  subtitle,
  action,
  noMargin = false,
}: {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  noMargin?: boolean;
}) {
  return (
    <div className={noMargin ? '' : 'mb-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {icon}
          <h3 className="font-display text-base font-bold text-[#1B2420] sm:text-lg">{title}</h3>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {subtitle ? <p className="mt-1.5 text-sm leading-relaxed text-[#526058]">{subtitle}</p> : null}
    </div>
  );
}

export function LanguageSelector({
  value,
  onChange,
  compact = false,
  id = 'language-select',
}: {
  value: LanguageCode;
  onChange: (lang: LanguageCode) => void;
  compact?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative inline-flex items-center">
      <Globe
        className={cn(
          'pointer-events-none absolute left-2.5 text-[#3B5E4C]',
          compact ? 'h-4 w-4' : 'h-4 w-4'
        )}
        aria-hidden="true"
      />
      <select
        id={id}
        aria-label={t('language.select')}
        value={value}
        onChange={(e) => onChange(e.target.value as LanguageCode)}
        className={cn(
          'appearance-none rounded-xl border border-[#D4DDD6] bg-white font-medium text-[#1B2420] transition-colors hover:border-[#52796F] focus:border-[#1E4D3B] focus:outline-none focus:ring-2 focus:ring-[#1E4D3B]/20',
          compact ? 'min-h-[40px] pl-8 pr-7 py-1.5 text-xs sm:text-sm' : 'min-h-[44px] w-full pl-9 pr-9 py-2.5 text-sm'
        )}
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.nativeName}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2.5 h-4 w-4 text-[#526058]"
        aria-hidden="true"
      />
    </div>
  );
}

export function formatDate(iso: string, locale?: string): string {
  try {
    return new Date(iso).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
}
