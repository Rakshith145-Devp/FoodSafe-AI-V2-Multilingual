import type { ExtractedLabel } from '@/types';

export type DateCandidateKind = 'use_by' | 'expiry' | 'best_before' | 'mfg' | 'packed' | 'batch' | 'unlabelled';

export interface DateCandidate {
  raw: string;
  labelPrefix?: string;
  displayRaw: string;
  kind: DateCandidateKind;
  year: number;
  month: number; // 1-12
  day?: number; // 1-31 when precision === 'day'
  precision: 'day' | 'month';
  iso: string;
  start: number;
  end: number;
  ambiguousOrder?: boolean;
  altMonth?: number;
  altDay?: number;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MONTH_FULL_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2099) return false;
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

function toTwoDigitYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

function monthFromToken(token: string): number | null {
  const rawLetters = token
    .toLowerCase()
    .replace(/ivi|1v1/g, 'm')
    .replace(/[^a-z]/g, '');
  if (rawLetters.length < 3) return null;
  const t = rawLetters.slice(0, 3);
  if (MONTHS[t]) return MONTHS[t];
  for (const key of Object.keys(MONTHS)) {
    let diffs = 0;
    for (let i = 0; i < 3; i++) {
      if (t[i] !== key[i]) diffs++;
    }
    if (diffs <= 1) return MONTHS[key];
  }
  return null;
}

function repairDateOcrNoise(text: string): string {
  // Repair O/o -> 0 and l/I/| -> 1 inside separator-joined date tokens when >=2 digits are present
  return text.replace(/\b([0-9OlI|]{1,4}[/.-][0-9OlI|]{1,2}(?:[/.-][0-9OlI|]{2,4})?)\b/g, (token) => {
    const digitCount = (token.match(/\d/g) ?? []).length;
    if (digitCount < 2) return token;
    return token.replace(/[OoQ]/g, '0').replace(/[lI|]/g, '1');
  });
}

function overlaps(spans: Array<[number, number]>, start: number, end: number): boolean {
  return spans.some(([s, e]) => start < e && end > s);
}

const CONTEXT_PATTERNS: Array<{ kind: Exclude<DateCandidateKind, 'unlabelled'>; re: RegExp }> = [
  { kind: 'use_by', re: /\b(?:best\s+)?(?:use\s*by|u\.?\s*s\.?\s*e\.?\s*b\.?\s*y\.?|use\s*before|consume\s*(?:before|by))(?:\s*(?:date|dt\.?))?\b/gi },
  { kind: 'expiry', re: /\b(?:date\s+of\s+expiry|e\.?\s*x\.?\s*p\.?(?:iry|ires?)?(?:\s*(?:date|dt\.?))?|valid\s*(?:till|until|upto|up\s*to))\b/gi },
  { kind: 'best_before', re: /\b(?:best\s*before(?:\s*end)?|b\.?\s*[/]?\s*b\.?(?:\s*(?:date|dt\.?|e))?)\b/gi },
  { kind: 'mfg', re: /\b(?:date\s+of\s+manufacture|m\.?\s*f\.?\s*[gd]\.?(?:\s*(?:date|dt\.?))?|manuf(?:actured|acturing)?(?:\s*(?:date|dt\.?|on))?|prod(?:uction)?\.?\s*(?:date|dt\.?)?)\b/gi },
  { kind: 'packed', re: /\b(?:date\s+of\s+packing|p\.?\s*k\.?\s*[dg]\.?(?:\s*(?:date|dt\.?))?|packed(?:\s*(?:on|date|dt\.?))?|pack(?:aging|ing)?\s*(?:date|dt\.?)|bottled\s*on)\b/gi },
  { kind: 'batch', re: /\b(?:batch(?:\s*(?:no\.?|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|#))?|l\.?\s*no\.?|lic(?:ence|ense)?\.?\s*no\.?|fssai|iso)\b/gi },
];

const EXPIRY_CONTEXT_RE = /\b(?:best\s*before(?:\s*end)?|b\.?\s*[/]?\s*b\.?(?:\s*(?:date|dt\.?|e))?|use\s*by|u\.?\s*s\.?\s*e\.?\s*b\.?\s*y\.?|use\s*before|consume\s*(?:before|by)|e\.?\s*x\.?\s*p\.?(?:iry|ires?)?(?:\s*(?:date|dt\.?))?|date\s+of\s+expiry|valid\s*(?:till|until|upto|up\s*to))\b/i;
const MFG_PACKED_CONTEXT_RE = /\b(?:date\s+of\s+manufacture|m\.?\s*f\.?\s*[gd]\.?|manuf(?:actured|acturing)?|prod(?:uction)?\.?\s*date|date\s+of\s+packing|p\.?\s*k\.?\s*[dg]\.?|packed|pack(?:aging|ing)?\s*(?:date|dt\.?)|bottled\s*on)\b/i;

function classifyWindow(
  text: string,
  start: number,
  end: number,
  prevDateEnd: number
): { kind: DateCandidateKind; labelPrefix?: string; isDualMfgExp?: boolean; dualPairKinds?: [DateCandidateKind, DateCandidateKind] } {
  const windowStart = Math.max(prevDateEnd, start - 65);
  let slice = text.slice(windowStart, start);
  const blankLineIdx = slice.lastIndexOf('\n\n');
  if (blankLineIdx >= 0) {
    slice = slice.slice(blankLineIdx + 2);
  }
  const lastNewline = slice.lastIndexOf('\n');
  const sameLineSlice = lastNewline >= 0 ? slice.slice(lastNewline + 1) : slice;
  // Prefer same-line context if it has a keyword; otherwise also check immediate previous header line
  const candidatesSlice = EXPIRY_CONTEXT_RE.test(sameLineSlice) || MFG_PACKED_CONTEXT_RE.test(sameLineSlice) || /\b(?:batch|lot)\b/i.test(sameLineSlice)
    ? sameLineSlice
    : slice;

  const hits: Array<{ kind: Exclude<DateCandidateKind, 'unlabelled'>; label: string; index: number; end: number }> = [];
  for (const { kind, re } of CONTEXT_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(candidatesSlice)) !== null) {
      hits.push({ kind, label: m[0].trim(), index: m.index, end: m.index + m[0].length });
    }
  }

  let dualPairKinds: [DateCandidateKind, DateCandidateKind] | undefined;
  if (hits.length > 0) {
    hits.sort((a, b) => a.end - b.end);
    const closest = hits[hits.length - 1];
    // Check for dual header like "MFG & EXP:", "MFG DATE   USE BY", or "MFD / USE BY:" right before two dates
    if (hits.length >= 2) {
      const prevHit = hits[hits.length - 2];
      const between = candidatesSlice.slice(prevHit.end, closest.index).trim();
      const isMfgType = (k: DateCandidateKind) => k === 'mfg' || k === 'packed';
      const isExpType = (k: DateCandidateKind) => k === 'use_by' || k === 'expiry' || k === 'best_before';
      if (
        /^(?:[/&,|:]|-|and|dates?|dt\.?|\s)*$/i.test(between) &&
        ((isMfgType(prevHit.kind) && isExpType(closest.kind)) || (isExpType(prevHit.kind) && isMfgType(closest.kind)))
      ) {
        dualPairKinds = [prevHit.kind, closest.kind];
        return { kind: 'unlabelled', isDualMfgExp: true, dualPairKinds };
      }
    }
    // Check if closest keyword was actually "Best before 24 months from packaging" (relative shelf-life, not attached to a date)
    const afterClosest = candidatesSlice.slice(closest.end);
    if (closest.kind === 'best_before' && /^\s*\d+\s*(?:months?|days?|years?)\b/i.test(afterClosest)) {
      return { kind: 'unlabelled' };
    }
    return { kind: closest.kind, labelPrefix: closest.label };
  }

  // Check short trailing label on same line, e.g. "11/2027 (EXP)" or "11/2025 MFG"
  const trailing = text.slice(end, Math.min(text.length, end + 18)).split('\n')[0];
  for (const { kind, re } of CONTEXT_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(trailing);
    if (m && /^[\s(:;-]*$/.test(trailing.slice(0, m.index))) {
      return { kind, labelPrefix: m[0].trim() };
    }
  }

  return { kind: 'unlabelled' };
}

export function extractDateCandidates(rawText: string): DateCandidate[] {
  const text = repairDateOcrNoise(rawText);
  const rawMatches: Array<Omit<DateCandidate, 'kind' | 'labelPrefix' | 'displayRaw'>> = [];
  const occupied: Array<[number, number]> = [];

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD
  {
    const re = /\b(20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      if (overlaps(occupied, start, end) || !isValidYmd(year, month, day)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        day,
        precision: 'day',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        start,
        end,
      });
    }
  }

  // 2a. Day Month Year (e.g. 14 Nov 2026, 15.AUG.2027, 14-May-26)
  {
    const re = /\b(\d{1,2})\s*[.,/\-\s]\s*([A-Za-z]{3,9})\.?,?\s*[.,/\-\s]?\s*(20\d{2}|\d{2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const month = monthFromToken(m[2]);
      if (month === null) continue;
      const day = Number(m[1]);
      const year = toTwoDigitYear(Number(m[3]));
      if (!isValidYmd(year, month, day)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        day,
        precision: 'day',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        start,
        end,
      });
    }
  }

  // 2b. Month Day, Year (e.g. November 14, 2027)
  {
    const re = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2}|\d{2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const month = monthFromToken(m[1]);
      if (month === null) continue;
      const day = Number(m[2]);
      const year = toTwoDigitYear(Number(m[3]));
      if (!isValidYmd(year, month, day)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        day,
        precision: 'day',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        start,
        end,
      });
    }
  }

  // 3. Numeric 3-part DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY, DD/MM/YY
  {
    const re = /(?<![\d/.-])(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(20\d{2}|\d{2})(?![\d/.-])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const a = Number(m[1]);
      const b = Number(m[2]);
      const year = toTwoDigitYear(Number(m[3]));
      let day: number;
      let month: number;
      let ambiguousOrder = false;
      let altDay: number | undefined;
      let altMonth: number | undefined;

      if (a > 12 && b >= 1 && b <= 12) {
        day = a;
        month = b;
      } else if (b > 12 && a >= 1 && a <= 12) {
        month = a;
        day = b;
      } else if (a >= 1 && a <= 12 && b >= 1 && b <= 12) {
        day = a;
        month = b;
        if (a !== b && isValidYmd(year, a, b)) {
          ambiguousOrder = true;
          altMonth = a;
          altDay = b;
        }
      } else {
        continue;
      }
      if (!isValidYmd(year, month, day)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        day,
        precision: 'day',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        start,
        end,
        ambiguousOrder,
        altMonth,
        altDay,
      });
    }
  }

  // 4. Month + Year (named month, e.g. "November 2027", "NOV 2027", "NOV/27")
  {
    const re = /\b([A-Za-z]{3,9})\.?(?:\s*[:,/.-]\s*|\s+)(20\d{2}|'\d{2}|\d{2})(?![\d?*xX_])\b(?!\s*(?:g|kg|ml|mg|kcal|%|months?|days?|years?)\b)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const month = monthFromToken(m[1]);
      if (month === null) continue;
      const rawYear = m[2].replace(/^'/, '');
      const hasFourDigitYear = rawYear.length === 4;
      const yy = Number(rawYear);
      const year = toTwoDigitYear(yy);
      if (!hasFourDigitYear) {
        const hasSep = /['/-]/.test(m[0]);
        const nearby = text.slice(Math.max(0, start - 40), start);
        if (yy < 20 || yy > 45 || (!hasSep && !EXPIRY_CONTEXT_RE.test(nearby) && !MFG_PACKED_CONTEXT_RE.test(nearby))) {
          continue;
        }
      }
      if (year < 2000 || year > 2099) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        precision: 'month',
        iso: `${year}-${pad2(month)}`,
        start,
        end,
      });
    }
  }

  // 5. Numeric MM/YYYY, MM-YYYY, MM/YY (contextual), YYYY-MM (contextual)
  {
    const re = /(?<![\d/.-])(\d{1,2})\s*[/.-]\s*(20\d{2}|\d{2})(?![\d/.?*xX_-])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const month = Number(m[1]);
      if (month < 1 || month > 12) continue;
      const hasFourDigitYear = m[2].length === 4;
      const yy = Number(m[2]);
      const year = toTwoDigitYear(yy);
      if (!hasFourDigitYear) {
        const nearby = text.slice(Math.max(0, start - 40), start);
        if (yy < 20 || yy > 45 || (!EXPIRY_CONTEXT_RE.test(nearby) && !MFG_PACKED_CONTEXT_RE.test(nearby))) {
          continue;
        }
      }
      const after = text.slice(end, Math.min(text.length, end + 8));
      if (/^\s*(?:g|kg|ml|mg|kcal|%)\b/i.test(after)) continue;
      if (year < 2000 || year > 2099) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        precision: 'month',
        iso: `${year}-${pad2(month)}`,
        start,
        end,
      });
    }
  }

  {
    const re = /(?<![\d/.-])(20\d{2})-(\d{2})(?![\d/.-])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const year = Number(m[1]);
      const month = Number(m[2]);
      if (month < 1 || month > 12) continue;
      const nearby = text.slice(Math.max(0, start - 40), start);
      if (!EXPIRY_CONTEXT_RE.test(nearby) && !MFG_PACKED_CONTEXT_RE.test(nearby)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        precision: 'month',
        iso: `${year}-${pad2(month)}`,
        start,
        end,
      });
    }
  }

  // 6. Contextual space-separated numeric dates when OCR drops slashes (e.g. "EXP: 14 05 2027", "MFG 11 2025")
  {
    const re = /\b(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const nearby = text.slice(Math.max(0, start - 28), start).split('\n').pop() ?? '';
      if (!EXPIRY_CONTEXT_RE.test(nearby) && !MFG_PACKED_CONTEXT_RE.test(nearby)) continue;
      const a = Number(m[1]);
      const b = Number(m[2]);
      const year = Number(m[3]);
      let day: number;
      let month: number;
      if (a > 12 && b >= 1 && b <= 12) {
        day = a;
        month = b;
      } else if (b > 12 && a >= 1 && a <= 12) {
        month = a;
        day = b;
      } else if (a >= 1 && a <= 12 && b >= 1 && b <= 12) {
        day = a;
        month = b;
      } else {
        continue;
      }
      if (!isValidYmd(year, month, day)) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        day,
        precision: 'day',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        start,
        end,
      });
    }
  }

  {
    const re = /\b(\d{1,2})\s+(20\d{2})\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(occupied, start, end)) continue;
      const nearby = text.slice(Math.max(0, start - 24), start).split('\n').pop() ?? '';
      if (!EXPIRY_CONTEXT_RE.test(nearby) && !MFG_PACKED_CONTEXT_RE.test(nearby)) continue;
      const month = Number(m[1]);
      const year = Number(m[2]);
      if (month < 1 || month > 12 || year < 2000 || year > 2099) continue;
      occupied.push([start, end]);
      rawMatches.push({
        raw: m[0],
        year,
        month,
        precision: 'month',
        iso: `${year}-${pad2(month)}`,
        start,
        end,
      });
    }
  }

  rawMatches.sort((a, b) => a.start - b.start);

  const classified: DateCandidate[] = [];
  for (let i = 0; i < rawMatches.length; i++) {
    const cur = rawMatches[i];
    const prevEnd = i > 0 ? rawMatches[i - 1].end : 0;
    const { kind, labelPrefix, isDualMfgExp, dualPairKinds } = classifyWindow(text, cur.start, cur.end, prevEnd);
    const displayRaw =
      labelPrefix && (kind === 'use_by' || kind === 'expiry' || kind === 'best_before' || kind === 'mfg' || kind === 'packed')
        ? `${labelPrefix} ${cur.raw}`
        : cur.raw;

    classified.push({
      ...cur,
      kind,
      labelPrefix,
      displayRaw,
    });

    // If a dual header like "MFG & EXP:" or "MFG DATE   USE BY" sits before two dates, assign each to its matching column/order
    if (isDualMfgExp && i + 1 < rawMatches.length) {
      const next = rawMatches[i + 1];
      const gap = text.slice(cur.end, next.start).trim();
      if (/^[/&,|-]?$/.test(gap)) {
        const curNum = cur.year * 10000 + cur.month * 100 + (cur.day ?? 1);
        const nextNum = next.year * 10000 + next.month * 100 + (next.day ?? daysInMonth(next.year, next.month));
        const pairFirst = dualPairKinds?.[0] ?? 'mfg';
        const pairSecond = dualPairKinds?.[1] ?? 'expiry';
        const isFirstMfg = pairFirst === 'mfg' || pairFirst === 'packed';
        if (nextNum > curNum && isFirstMfg) {
          classified[classified.length - 1].kind = pairFirst;
          classified.push({
            ...next,
            kind: pairSecond,
            displayRaw: next.raw,
          });
          i++;
        } else if (curNum > nextNum && !isFirstMfg) {
          classified[classified.length - 1].kind = pairFirst;
          classified.push({
            ...next,
            kind: pairSecond,
            displayRaw: next.raw,
          });
          i++;
        }
      }
    }
  }

  return classified;
}

function compareCandidateVsNow(
  year: number,
  month: number,
  day: number | undefined,
  precision: 'day' | 'month',
  now: Date
): { status: 'expired' | 'soon' | 'ok'; days: number; effectiveIso: string } {
  const nowY = now.getFullYear();
  const nowM = now.getMonth() + 1;
  const nowD = now.getDate();

  const effDay = precision === 'month' ? daysInMonth(year, month) : (day ?? 1);
  const diffDays = Math.round(
    (Date.UTC(year, month - 1, effDay) - Date.UTC(nowY, nowM - 1, nowD)) / 86400000
  );

  const status: 'expired' | 'soon' | 'ok' = diffDays < 0 ? 'expired' : diffDays <= 14 ? 'soon' : 'ok';
  return {
    status,
    days: diffDays,
    effectiveIso: `${year}-${pad2(month)}-${pad2(effDay)}`,
  };
}

function formatMonthYear(year: number, month: number): string {
  return `${MONTH_FULL_NAMES[month - 1]} ${year}`;
}

function toSummaryCandidates(candidates: DateCandidate[]): ExtractedLabel['expiry']['candidates'] {
  return candidates.map((c) => ({
    raw: c.displayRaw,
    kind: c.kind,
    iso: c.iso,
    precision: c.precision,
  }));
}

function detectPartialExpirySnippet(rawText: string): string | null {
  const re = /\b(?:best\s*before(?:\s*end)?|b\.?\s*b\.?|use\s*by|use\s*before|exp(?:iry|ires?)?(?:\s*(?:date|dt\.?))?)\s*[:.-]?\s*([^\n]{1,28})/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawText)) !== null) {
    const snippet = m[1].trim();
    if (!snippet) continue;
    if (/^\d+\s*(?:months?|days?|years?)\b/i.test(snippet)) continue;
    if (/^(?:see|refer|check|printed|on|at)\b/i.test(snippet)) continue;
    if (/(\d{1,2}\s*[/.-]\s*\d{0,2}[/.-]?[*?_xX.]{2,}|[*?_xX]{2,}[/.-]\d{1,2}|\b\d{1,2}\s+[A-Za-z]{3,9}\b(?![\s,.-]*\d{2,4})|\b[A-Za-z]{3,9}\s*[/.-]?\s*[*?_xX.]{2,})/i.test(snippet)) {
      return `${m[0].trim()}`;
    }
  }
  return null;
}

const KIND_PRIORITY: Record<DateCandidateKind, number> = {
  use_by: 3,
  expiry: 2,
  best_before: 1,
  unlabelled: 0,
  mfg: -1,
  packed: -1,
  batch: -2,
};

export function resolveExpiryFromCandidates(
  candidates: DateCandidate[],
  rawText: string,
  now: Date = new Date()
): ExtractedLabel['expiry'] {
  const summaryCandidates = toSummaryCandidates(candidates);
  const expiryTyped = candidates.filter(
    (c) => c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before'
  );
  const mfgOrPacked = candidates.filter((c) => c.kind === 'mfg' || c.kind === 'packed');
  const unlabelled = candidates.filter((c) => c.kind === 'unlabelled');

  if (expiryTyped.length > 0) {
    // Check if multiple explicit expiry dates disagree on calendar month/day
    const uniqueIsos = Array.from(new Set(expiryTyped.map((c) => c.iso)));
    const hasConflict =
      uniqueIsos.length > 1 &&
      (() => {
        // Allow "2027-11" and "2027-11-30" if same month & year; flag genuine discrepancies
        const first = expiryTyped[0];
        return expiryTyped.some((other) => {
          if (other.year !== first.year || other.month !== first.month) return true;
          if (first.precision === 'day' && other.precision === 'day' && first.day !== other.day) return true;
          return false;
        });
      })();

    if (hasConflict) {
      return {
        status: 'uncertain',
        labelType: 'conflict',
        text: expiryTyped.map((c) => c.displayRaw).join(' vs '),
        note:
          'Multiple conflicting expiry dates were detected (' +
          expiryTyped.map((c) => c.displayRaw).join(' vs ') +
          '). Check the physical packaging.',
        candidates: summaryCandidates,
      };
    }

    // Pick highest priority explicit label (Use By > Expiry > Best Before), preferring day precision if same month
    const sorted = [...expiryTyped].sort((a, b) => {
      const pDiff = KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind];
      if (pDiff !== 0) return pDiff;
      if (a.precision !== b.precision) return a.precision === 'day' ? -1 : 1;
      return 0;
    });
    const chosen = sorted[0];

    // Sanity check against manufacturing / packed dates: an expiry date earlier than MFG is suspicious
    const chosenEff = compareCandidateVsNow(chosen.year, chosen.month, chosen.day, chosen.precision, now);
    const laterMfg = mfgOrPacked.find((m) => {
      const mEff = compareCandidateVsNow(m.year, m.month, m.day, m.precision, now);
      return mEff.effectiveIso > chosenEff.effectiveIso;
    });
    if (laterMfg) {
      return {
        status: 'uncertain',
        labelType: 'conflict',
        iso: chosen.iso,
        precision: chosen.precision,
        text: chosen.displayRaw,
        note:
          'Detected expiry (' +
          chosen.displayRaw +
          ') is earlier than the manufacturing/packed date (' +
          laterMfg.raw +
          '). Verify the dates on the physical pack.',
        candidates: summaryCandidates,
      };
    }

    // Ambiguous DD/MM vs MM/DD check when status differs
    if (chosen.ambiguousOrder && chosen.altMonth && chosen.altDay) {
      const alt = compareCandidateVsNow(chosen.year, chosen.altMonth, chosen.altDay, 'day', now);
      if (alt.status !== chosenEff.status) {
        return {
          status: 'uncertain',
          labelType: chosen.kind as 'use_by' | 'expiry' | 'best_before',
          iso: chosen.iso,
          precision: chosen.precision,
          text: chosen.displayRaw,
          note:
            'Date "' +
            chosen.raw +
            '" is ambiguous (could be DD/MM or MM/DD with different expiry status). Check the packaging.',
          candidates: summaryCandidates,
        };
      }
    }

    const note =
      chosen.precision === 'month'
        ? `Month/year only printed (${formatMonthYear(chosen.year, chosen.month)}); treated as valid through the end of that month.`
        : undefined;

    return {
      iso: chosen.iso,
      status: chosenEff.status,
      text: chosen.displayRaw,
      labelType: chosen.kind as 'use_by' | 'expiry' | 'best_before',
      precision: chosen.precision,
      note,
      candidates: summaryCandidates,
    };
  }

  // No explicit Use By / Expiry / Best Before date found.
  // Check for partial/truncated expiry text first before looking at unlabelled dates.
  const partialSnippet = detectPartialExpirySnippet(rawText);
  if (partialSnippet) {
    return {
      status: 'uncertain',
      text: partialSnippet,
      note:
        'Expiry date appears partially visible or incomplete ("' +
        partialSnippet +
        '"). Check the physical packaging.',
      candidates: summaryCandidates,
    };
  }

  // Never confuse manufacturing / packed / batch dates with expiry dates!
  if (mfgOrPacked.length > 0 && unlabelled.length === 0) {
    return {
      status: 'unknown',
      note:
        'Found manufacturing/packed date (' +
        mfgOrPacked.map((c) => c.raw).join(', ') +
        ') but no expiry or use-by date was detected.',
      candidates: summaryCandidates,
    };
  }

  // Unlabelled dates cannot be confidently classified without an expiry/use-by/best-before label
  if (unlabelled.length > 0) {
    return {
      status: 'uncertain',
      labelType: 'unlabelled',
      iso: unlabelled.length === 1 ? unlabelled[0].iso : undefined,
      precision: unlabelled.length === 1 ? unlabelled[0].precision : undefined,
      text: unlabelled.map((c) => c.raw).join(', '),
      note:
        unlabelled.length > 1
          ? 'Multiple unlabelled dates detected (' +
            unlabelled.map((c) => c.raw).join(', ') +
            ') without clear Use By or Expiry labels. Verify on the physical pack.'
          : 'Date "' +
            unlabelled[0].raw +
            '" was found without a Use By, Best Before, or Expiry label — confirm on the pack that it is not a manufacturing date.',
      candidates: summaryCandidates,
    };
  }

  return { status: 'unknown' };
}

export function parseExpiry(rawText: string, now: Date = new Date()): ExtractedLabel['expiry'] {
  const candidates = extractDateCandidates(rawText);
  return resolveExpiryFromCandidates(candidates, rawText, now);
}

export function resolveVisionExpiry(
  opts: {
    expiryText: string | null;
    expiryIso: string | null;
    rawText: string;
  },
  now: Date = new Date()
): ExtractedLabel['expiry'] {
  const rawCandidates = opts.rawText ? extractDateCandidates(opts.rawText) : [];
  const textResult = opts.rawText ? resolveExpiryFromCandidates(rawCandidates, opts.rawText, now) : { status: 'unknown' as const };

  const visionText = opts.expiryText?.trim() ?? '';
  const visionIso = opts.expiryIso?.trim() ?? '';

  // Reject if Gemini's expiryText explicitly carries an MFG / PKD / Batch prefix
  if (visionText && /\b(?:mfg|mfd|pkd|packed|batch|lot)\b/i.test(visionText) && !EXPIRY_CONTEXT_RE.test(visionText)) {
    return textResult;
  }

  // If rawText explicitly detected a conflict or an explicit Use By/Expiry/Best Before candidate,
  // cross-check against Gemini's expiryIso so a misclassified MFG date from Gemini never overrides it.
  if (textResult.labelType === 'conflict') {
    return textResult;
  }

  const visionMonthPrefix = visionIso.slice(0, 7);
  const matchesNonExpiryInRaw =
    Boolean(visionMonthPrefix) &&
    rawCandidates.some(
      (c) => (c.kind === 'mfg' || c.kind === 'packed' || c.kind === 'batch') && c.iso.startsWith(visionMonthPrefix)
    ) &&
    !rawCandidates.some(
      (c) => (c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before') && c.iso.startsWith(visionMonthPrefix)
    );

  if (matchesNonExpiryInRaw) {
    return textResult;
  }

  // Prefer deterministic rawText explicit expiry when Gemini agrees or omitted it
  if (
    (textResult.labelType === 'use_by' || textResult.labelType === 'expiry' || textResult.labelType === 'best_before') &&
    textResult.status !== 'unknown'
  ) {
    if (!visionIso || textResult.iso === visionIso || (textResult.precision === 'month' && visionIso.startsWith(textResult.iso ?? ''))) {
      return textResult;
    }
  }

  // Parse vision.expiryText directly (handles "Use By November 2027" with month-only precision without day 01 fabrication!)
  if (visionText) {
    const fromVisionTextCandidates = extractDateCandidates(visionText);
    if (fromVisionTextCandidates.length > 0) {
      const c = fromVisionTextCandidates[0];
      // Check if visionText is month-year-only (even if Gemini emitted YYYY-MM-01)
      if (c.precision === 'month') {
        const evaluated = compareCandidateVsNow(c.year, c.month, undefined, 'month', now);
        return {
          iso: c.iso,
          status: evaluated.status,
          text: visionText,
          labelType: c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before' ? c.kind : 'expiry',
          precision: 'month',
          note: `Month/year only printed (${formatMonthYear(c.year, c.month)}); treated as valid through the end of that month.`,
          candidates: rawCandidates.length > 0 ? toSummaryCandidates(rawCandidates) : toSummaryCandidates(fromVisionTextCandidates),
        };
      }
      const evaluated = compareCandidateVsNow(c.year, c.month, c.day, c.precision, now);
      return {
        iso: c.iso,
        status: evaluated.status,
        text: visionText,
        labelType: c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before' ? c.kind : 'expiry',
        precision: c.precision,
        candidates: rawCandidates.length > 0 ? toSummaryCandidates(rawCandidates) : toSummaryCandidates(fromVisionTextCandidates),
      };
    }
  }

  // Fallback to structured vision.expiryIso (YYYY-MM-DD or YYYY-MM) when expiryText wasn't parseable
  const isoDayMatch = visionIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDayMatch) {
    const year = Number(isoDayMatch[1]);
    const month = Number(isoDayMatch[2]);
    const day = Number(isoDayMatch[3]);
    if (isValidYmd(year, month, day)) {
      const evaluated = compareCandidateVsNow(year, month, day, 'day', now);
      return {
        iso: visionIso,
        status: evaluated.status,
        text: visionText || visionIso,
        labelType: 'expiry',
        precision: 'day',
        candidates: rawCandidates.length > 0 ? toSummaryCandidates(rawCandidates) : undefined,
      };
    }
  }

  const isoMonthMatch = visionIso.match(/^(\d{4})-(\d{2})$/);
  if (isoMonthMatch) {
    const year = Number(isoMonthMatch[1]);
    const month = Number(isoMonthMatch[2]);
    if (year >= 2000 && year <= 2099 && month >= 1 && month <= 12) {
      const evaluated = compareCandidateVsNow(year, month, undefined, 'month', now);
      return {
        iso: visionIso,
        status: evaluated.status,
        text: visionText || formatMonthYear(year, month),
        labelType: 'expiry',
        precision: 'month',
        note: `Month/year only printed (${formatMonthYear(year, month)}); treated as valid through the end of that month.`,
        candidates: rawCandidates.length > 0 ? toSummaryCandidates(rawCandidates) : undefined,
      };
    }
  }

  return textResult;
}

export function parseMrp(rawText: string): ExtractedLabel['mrp'] | undefined {
  if (!rawText) return undefined;
  const lines = rawText.split(/\r?\n/);
  const mrpHeaderRe = /\b(?:m\.?\s*r\.?\s*p\.?|max(?:imum)?\.?\s*retail\s*price)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headerMatch = mrpHeaderRe.exec(line);
    if (!headerMatch) continue;

    // Inspect from MRP header onward on this line (and short next line if wrapped)
    const combinedTail = [
      line.slice(headerMatch.index + headerMatch[0].length),
      lines[i + 1] ?? '',
    ]
      .join(' ')
      .slice(0, 72);

    // Strip optional "(Incl. of all taxes)" notice between MRP label and amount
    const cleanedTail = combinedTail.replace(/\(\s*incl\.?[^)]*\)/gi, ' ');

    const explicitCurrencyMatch = cleanedTail.match(
      /(?:₹|rs\.?|inr|\?(?=\s*\d)|[f]\s*(?=\d))\s*[:.-]?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:\/-)?(?!\s*[/.-]\s*\d)/i
    );
    const fallbackNumMatch = explicitCurrencyMatch
      ? null
      : cleanedTail.match(
          /^\s*[:=.-]*\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?(?!\s*[/.-]\s*\d)(?!\s*(?:g|kg|ml|mg|l|kcal|%|months?|days?|years?)\b)/i
        );

    const match = explicitCurrencyMatch ?? fallbackNumMatch;
    if (!match) continue;

    const numericRaw = match[1].replace(/,/g, '.');
    const amount = Number(numericRaw);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50000) continue;

    // Avoid mistaking a bare year like 2025/2026 for a price when no currency or /- is present
    if (
      !explicitCurrencyMatch &&
      !/\/-|\.\d{2}/.test(match[0]) &&
      amount >= 2000 &&
      amount <= 2099
    ) {
      continue;
    }

    const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
    return {
      text: `₹${formatted}`,
      amount,
      currency: 'INR',
    };
  }

  return undefined;
}

export function parseShelfLife(rawText: string): string | undefined {
  if (!rawText) return undefined;
  const patterns = [
    /\b(?:best\s*before(?:\s*end)?|b\.?\s*[/]?\s*b\.?)\s*(?:within\s+)?(\d{1,3}|six|nine|twelve|eighteen|twenty[\s-]?four)\s+(days?|weeks?|months?|years?)(?:\s+from\s+(?:the\s+)?(?:date\s+of\s+)?(?:mfg\.?|manufacturing|manufacture|pkd\.?|pkg\.?|packing|packaging))?/i,
    /\bshelf\s*life\s*[:.-]?\s*(\d{1,3}|six|nine|twelve|eighteen|twenty[\s-]?four)\s+(days?|weeks?|months?|years?)(?:\s+from\s+(?:the\s+)?(?:date\s+of\s+)?(?:mfg\.?|manufacturing|manufacture|pkd\.?|pkg\.?|packing|packaging))?/i,
    /\b(?:use|consume)\s+within\s+(\d{1,3}|six|nine|twelve|eighteen|twenty[\s-]?four)\s+(days?|weeks?|months?|years?)(?:\s+from\s+(?:the\s+)?(?:date\s+of\s+)?(?:mfg\.?|manufacturing|manufacture|pkd\.?|pkg\.?|packing|packaging|opening))?/i,
  ];

  for (const re of patterns) {
    const m = re.exec(rawText);
    if (m && m[0]) {
      return m[0].replace(/\s+/g, ' ').replace(/[.,;:\s]+$/, '').trim();
    }
  }
  return undefined;
}

export function extractManufacturingDate(
  candidates?: ExtractedLabel['expiry']['candidates']
): ExtractedLabel['manufacturingDate'] | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  const mfg = candidates.find((c) => c.kind === 'mfg');
  const packed = candidates.find((c) => c.kind === 'packed');
  const chosen = mfg ?? packed;
  if (!chosen) return undefined;
  return {
    text: chosen.raw,
    iso: chosen.iso,
    precision: chosen.precision,
    kind: chosen.kind === 'packed' ? 'packed' : 'mfg',
  };
}

