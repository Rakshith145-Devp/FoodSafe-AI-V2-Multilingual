import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { Verdict } from '@/types';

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
