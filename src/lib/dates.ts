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
  const hasOcrNoise = /[0158|]/.test(token) || /ivi|1v1/i.test(token);
  const rawLetters = token
    .toLowerCase()
    .replace(/ivi|1v1/g, 'm')
    .replace(/0/g, 'o')
    .replace(/[1|]/g, 'l')
    .replace(/5/g, 's')
    .replace(/8/g, 'b')
    .replace(/[^a-z]/g, '');
  if (rawLetters.length < 3) return null;
  const t = rawLetters.slice(0, 3);
  if (MONTHS[t]) return MONTHS[t];
  // Only run fuzzy 1-char edit matching when token contains OCR noise characters or is a longer
  // month spelling (>= 4 chars like "sept", "nove", "augu"). Plain 3-letter words like JAR, MAX,
  // DAY, MAN, SET, SEC, ACT, OUT, OAT, NOT, NOW, NEW, FOR must never become months.
  if (!hasOcrNoise && rawLetters.length < 4) return null;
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
  { kind: 'use_by', re: /(?<![A-Za-z])(?:best\s+)?(?:use\s*by|u\.?\s*s\.?\s*e\.?\s*b\.?\s*y\.?|use\s*before|consume\s*(?:before|by))(?:\s*(?:date|dt\.?))?(?![A-Za-z])/gi },
  { kind: 'expiry', re: /(?<![A-Za-z])(?:date\s+of\s+expiry|e\.?\s*x\.?\s*p\.?(?:iry|ires?)?(?:\s*(?:date|dt\.?))?|valid\s*(?:till|until|upto|up\s*to))(?![A-Za-z])/gi },
  { kind: 'best_before', re: /(?<![A-Za-z])(?:best\s*before(?:\s*end)?|b\.?\s*[/]?\s*b\.?(?:\s*(?:date|dt\.?|e))?)(?![A-Za-z])/gi },
  { kind: 'mfg', re: /(?<![A-Za-z])(?:date\s+of\s+(?:manufacture|mfg\.?)|d\.?\s*o\.?\s*m\.?|m\.?\s*f\.?\s*[gd]\.?(?:\s*(?:date|dt\.?))?|manuf(?:actured|acturing)?(?:\s*(?:date|dt\.?|on))?|prod(?:uction)?\.?\s*(?:date|dt\.?)?)(?!\s+(?:by|at|for|in|under|near)\b)(?![A-Za-z])/gi },
  { kind: 'packed', re: /(?<![A-Za-z])(?:date\s+of\s+(?:packing|packaging|pkd\.?)|d\.?\s*o\.?\s*p\.?|p\.?\s*(?:k\.?\s*[dg]|c\.?\s*k\.?\s*d)\.?(?:\s*(?:date|dt\.?))?|packed(?:\s*(?:on|date|dt\.?))?|pack(?:aging|ing)?\s*(?:date|dt\.?)|bottled\s*on)(?!\s+(?:by|at|for|in|under|near)\b)(?![A-Za-z])/gi },
  { kind: 'batch', re: /(?<![A-Za-z])(?:(?:manufactured|marketed|packed|distributed|imported|bottled)\s+by|batch(?:\s*(?:no\.?|number|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|number|#))?|l\.?\s*no\.?|lic(?:en[cs]e)?\.?(?:\s*(?:no\.?|number|#))?|fssai|fssc|iso|gst(?:in)?|reg(?:n|istration)?\.?(?:\s*(?:no\.?|number|#))?|ref(?:erence)?\.?(?:\s*(?:no\.?|number|#))?|f\.?\s*y\.?|copyright|©|est(?:d|ablished)?\.?|since|address|plot(?:\s*no\.?|#)?|survey\s*no\.?|pin(?:\s*code)?)(?![A-Za-z])/gi },
];

const EXPIRY_CONTEXT_RE = /(?<![A-Za-z])(?:best\s*before(?:\s*end)?|b\.?\s*[/]?\s*b\.?(?:\s*(?:date|dt\.?|e))?|use\s*by|u\.?\s*s\.?\s*e\.?\s*b\.?\s*y\.?|use\s*before|consume\s*(?:before|by)|e\.?\s*x\.?\s*p\.?(?:iry|ires?)?(?:\s*(?:date|dt\.?))?|date\s+of\s+expiry|valid\s*(?:till|until|upto|up\s*to))(?![A-Za-z])/i;
const MFG_PACKED_CONTEXT_RE = /(?<![A-Za-z])(?:date\s+of\s+(?:manufacture|mfg\.?)|d\.?\s*o\.?\s*m\.?|m\.?\s*f\.?\s*[gd]\.?|manuf(?:actured|acturing)?(?:\s*(?:date|dt\.?|on))?|prod(?:uction)?\.?\s*date|date\s+of\s+(?:packing|packaging|pkd\.?)|d\.?\s*o\.?\s*p\.?|p\.?\s*(?:k\.?\s*[dg]|c\.?\s*k\.?\s*d)\.?|packed(?:\s*(?:on|date|dt\.?))?|pack(?:aging|ing)?\s*(?:date|dt\.?)|bottled\s*on)(?!\s+(?:by|at|for|in|under|near)\b)(?![A-Za-z])/i;
const NON_DATE_CONTEXT_RE = /(?<![A-Za-z])(?:(?:manufactured|marketed|packed|distributed|imported|bottled)\s+by|batch(?:\s*(?:no\.?|number|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|number|#))?|l\.?\s*no\.?|lic(?:en[cs]e)?\.?(?:\s*(?:no\.?|number|#))?|fssai|fssc|iso|gst(?:in)?|reg(?:n|istration)?\.?(?:\s*(?:no\.?|number|#))?|ref(?:erence)?\.?(?:\s*(?:no\.?|number|#))?|f\.?\s*y\.?|copyright|©|est(?:d|ablished)?\.?|since|address|plot(?:\s*no\.?|#)?|survey\s*no\.?|pin(?:\s*code)?)(?![A-Za-z])/i;

const TRAILING_FOLLOWED_BY_DATE_RE = /^\s*[:.=/-]*\s*(?:20\d{2}[/.-]\d{1,2}|\d{1,2}\s*[/.\-\s]\s*(?:\d{1,2}|[A-Za-z]{3,9})|[A-Za-z]{3,9}\.?\s*[/.\-\s,]*\d{2,4})/;

function classifyWindow(
  text: string,
  start: number,
  end: number,
  prevDateEnd: number,
  nextDateStart: number
): { kind: DateCandidateKind; labelPrefix?: string; isDualMfgExp?: boolean; dualPairKinds?: [DateCandidateKind, DateCandidateKind] } {
  const windowStart = Math.max(prevDateEnd, start - 65);
  let slice = text.slice(windowStart, start);
  const blankLineIdx = slice.lastIndexOf('\n\n');
  if (blankLineIdx >= 0) {
    slice = slice.slice(blankLineIdx + 2);
  }
  const lastNewline = slice.lastIndexOf('\n');
  const sameLineSlice = lastNewline >= 0 ? slice.slice(lastNewline + 1) : slice;
  // Prefer same-line context whenever it contains a date OR non-date header (so B.No./Plot/Address
  // never inherits MFG DATE / EXP DATE from the line above).
  const candidatesSlice =
    EXPIRY_CONTEXT_RE.test(sameLineSlice) ||
    MFG_PACKED_CONTEXT_RE.test(sameLineSlice) ||
    NON_DATE_CONTEXT_RE.test(sameLineSlice)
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

  // Check short trailing label on same line, e.g. "11/2027 (EXP)" or "11/2025 MFG",
  // while rejecting labels that introduce the NEXT date (e.g. "15/11/2025   EXP: 14/11/2027").
  const trailing = text.slice(end, Math.min(text.length, end + 32)).split('\n')[0];
  for (const { kind, re } of CONTEXT_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(trailing);
    if (!m || m.index > 18) continue;
    if (!/^[\s(:;-]*$/.test(trailing.slice(0, m.index))) continue;
    const absLabelEnd = end + m.index + m[0].length;
    if (nextDateStart >= absLabelEnd && nextDateStart <= absLabelEnd + 16) {
      const gapToNext = text.slice(absLabelEnd, nextDateStart);
      if (/^[\s:.,=/-]*$/.test(gapToNext)) continue;
    }
    const afterLabel = trailing.slice(m.index + m[0].length);
    if (TRAILING_FOLLOWED_BY_DATE_RE.test(afterLabel)) continue;
    return { kind, labelPrefix: m[0].trim() };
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

  // 2a. Day Month Year (e.g. 14 Nov 2026, 15.AUG.2027, 14-May-26, 14 N0V 2026)
  {
    const re = /\b(\d{1,2})\s*[.,/\-\s]\s*([A-Za-z0158|]{3,9})\.?,?\s*[.,/\-\s]?\s*(20\d{2}|\d{2})\b/g;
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

  // 4. Month + Year (named month, e.g. "November 2027", "NOV 2027", "NOV/27", "N0V 2026")
  {
    const re = /\b([A-Za-z0158|]{3,9})\.?(?:\s*[:,/.-]\s*|\s+)(20\d{2}|'\d{2}|\d{2})(?![\d?*xX_])\b(?!\s*(?:g|kg|ml|mg|kcal|%|months?|days?|years?)\b)/gi;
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
      const nearby = text.slice(Math.max(0, start - 65), start);
      const sameLineBefore = nearby.split('\n').pop() ?? '';
      const trailingShort = text.slice(end, Math.min(text.length, end + 16)).split('\n')[0];
      const hasDateCtx =
        EXPIRY_CONTEXT_RE.test(nearby) ||
        MFG_PACKED_CONTEXT_RE.test(nearby) ||
        EXPIRY_CONTEXT_RE.test(trailingShort) ||
        MFG_PACKED_CONTEXT_RE.test(trailingShort);
      const isExplicitBatchLine =
        /\b(?:batch(?:\s*(?:no|number|code|#))?|b\.?\s*no\.?|lot(?:\s*(?:no|number|code|#))?|l\.?\s*no\.?)\b/i.test(
          sameLineBefore
        );
      const hasNonDateSameLine =
        NON_DATE_CONTEXT_RE.test(sameLineBefore) &&
        !EXPIRY_CONTEXT_RE.test(sameLineBefore) &&
        !MFG_PACKED_CONTEXT_RE.test(sameLineBefore);
      if (hasNonDateSameLine && !(isExplicitBatchLine && hasFourDigitYear)) continue;
      if (!hasFourDigitYear) {
        if (yy < 20 || yy > 45 || !hasDateCtx) {
          continue;
        }
      } else if (!hasDateCtx && !isExplicitBatchLine) {
        // Require reliable date context (or explicit batch tracking) even for 4-digit MM/YYYY
        // so address/plot/ref/company tokens like "Plot 12/2022" or "Ref 04/2023" are never harvested.
        continue;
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
      let ambiguousOrder = false;
      let altMonth: number | undefined;
      let altDay: number | undefined;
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
    const nextStart = i + 1 < rawMatches.length ? rawMatches[i + 1].start : text.length + 100;
    const { kind, labelPrefix, isDualMfgExp, dualPairKinds } = classifyWindow(text, cur.start, cur.end, prevEnd, nextStart);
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

function parseIsoParts(iso: string): { year: number; month: number; day?: number; precision: 'day' | 'month' } | null {
  const dayMatch = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) {
    const year = Number(dayMatch[1]);
    const month = Number(dayMatch[2]);
    const day = Number(dayMatch[3]);
    return isValidYmd(year, month, day) ? { year, month, day, precision: 'day' } : null;
  }
  const monthMatch = iso.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    if (year >= 2000 && year <= 2099 && month >= 1 && month <= 12) {
      return { year, month, precision: 'month' };
    }
  }
  return null;
}

export function areExpiryIsosCompatible(aIso?: string, bIso?: string): boolean {
  if (!aIso || !bIso) return true;
  const a = parseIsoParts(aIso);
  const b = parseIsoParts(bIso);
  if (!a || !b) return aIso === bIso;
  if (a.year !== b.year || a.month !== b.month) return false;
  if (a.precision === 'day' && b.precision === 'day') return a.day === b.day;
  return true;
}

function findLaterMfgConflict(
  expEffIso: string,
  rawCandidates: DateCandidate[],
  mfgOpt?: { iso?: string; text?: string },
  now: Date = new Date()
): string | null {
  for (const m of rawCandidates) {
    if (m.kind !== 'mfg' && m.kind !== 'packed') continue;
    const mEff = compareCandidateVsNow(m.year, m.month, m.day, m.precision, now);
    if (mEff.effectiveIso > expEffIso) return m.raw;
  }
  if (mfgOpt?.iso) {
    const parsedMfg = parseIsoParts(mfgOpt.iso);
    if (parsedMfg) {
      const mEff = compareCandidateVsNow(parsedMfg.year, parsedMfg.month, parsedMfg.day, parsedMfg.precision, now);
      if (mEff.effectiveIso > expEffIso) return mfgOpt.text || mfgOpt.iso;
    }
  }
  return null;
}

export function resolveVisionExpiry(
  opts: {
    expiryText: string | null;
    expiryIso: string | null;
    rawText: string;
    manufacturingDate?: { iso?: string; text?: string };
  },
  now: Date = new Date()
): ExtractedLabel['expiry'] {
  const rawCandidates = opts.rawText ? extractDateCandidates(opts.rawText) : [];
  const textResult = opts.rawText ? resolveExpiryFromCandidates(rawCandidates, opts.rawText, now) : { status: 'unknown' as const };
  const summaryCandidates = rawCandidates.length > 0 ? toSummaryCandidates(rawCandidates) : undefined;

  const visionText = opts.expiryText?.trim() ?? '';
  const visionIso = opts.expiryIso?.trim() ?? '';

  // Reject if Gemini's expiryText explicitly carries a non-expiry prefix (MFG/PKD/Batch/Lic/Address)
  if (
    visionText &&
    (/(?<![A-Za-z])(?:mfg|mfd|pkd|packed|batch|lot)(?![A-Za-z])/i.test(visionText) ||
      NON_DATE_CONTEXT_RE.test(visionText)) &&
    !EXPIRY_CONTEXT_RE.test(visionText)
  ) {
    return textResult;
  }

  // If rawText explicitly detected a conflict, never let Gemini silently override it.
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

  const matchesExplicitMfgOpt =
    Boolean(visionIso) &&
    Boolean(opts.manufacturingDate?.iso) &&
    areExpiryIsosCompatible(visionIso, opts.manufacturingDate?.iso) &&
    !rawCandidates.some(
      (c) => (c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before') && areExpiryIsosCompatible(c.iso, visionIso)
    );

  if (matchesNonExpiryInRaw || matchesExplicitMfgOpt) {
    return textResult;
  }

  // Cross-check deterministic rawText explicit expiry against Gemini's expiryIso.
  // Never let Gemini silently override an explicit rawText expiry with a conflicting date.
  if (
    (textResult.labelType === 'use_by' || textResult.labelType === 'expiry' || textResult.labelType === 'best_before') &&
    textResult.status !== 'unknown'
  ) {
    if (!visionIso || areExpiryIsosCompatible(textResult.iso, visionIso)) {
      // Still verify against structured manufacturingDate if rawText lacked MFG
      if (textResult.iso) {
        const parsedChosen = parseIsoParts(textResult.iso);
        if (parsedChosen) {
          const eff = compareCandidateVsNow(parsedChosen.year, parsedChosen.month, parsedChosen.day, parsedChosen.precision, now);
          const laterMfg = findLaterMfgConflict(eff.effectiveIso, [], opts.manufacturingDate, now);
          if (laterMfg) {
            return {
              status: 'uncertain',
              labelType: 'conflict',
              iso: textResult.iso,
              precision: textResult.precision,
              text: textResult.text,
              note:
                'Detected expiry (' +
                (textResult.text ?? textResult.iso) +
                ') is earlier than the manufacturing/packed date (' +
                laterMfg +
                '). Verify the dates on the physical pack.',
              candidates: summaryCandidates,
            };
          }
        }
      }
      return textResult;
    }

    return {
      status: 'uncertain',
      labelType: 'conflict',
      text: `${textResult.text ?? textResult.iso} vs ${visionText || visionIso}`,
      note:
        'Vision extraction (' +
        (visionText || visionIso) +
        ') disagreed with the expiry date printed in the label text (' +
        (textResult.text ?? textResult.iso) +
        '). Check the physical packaging.',
      candidates: summaryCandidates,
    };
  }

  // Parse vision.expiryText directly (handles "Use By November 2027" with month-only precision without day 01 fabrication!)
  if (visionText) {
    const fromVisionTextCandidates = extractDateCandidates(visionText);
    if (fromVisionTextCandidates.length > 0) {
      const c = fromVisionTextCandidates[0];
      const resolvedKind: 'use_by' | 'expiry' | 'best_before' =
        c.kind === 'use_by' || c.kind === 'expiry' || c.kind === 'best_before' ? c.kind : 'expiry';
      const evaluated = compareCandidateVsNow(c.year, c.month, c.precision === 'month' ? undefined : c.day, c.precision, now);
      const laterMfg = findLaterMfgConflict(evaluated.effectiveIso, rawCandidates, opts.manufacturingDate, now);
      if (laterMfg) {
        return {
          status: 'uncertain',
          labelType: 'conflict',
          iso: c.iso,
          precision: c.precision,
          text: visionText,
          note:
            'Detected expiry (' +
            visionText +
            ') is earlier than the manufacturing/packed date (' +
            laterMfg +
            '). Verify the dates on the physical pack.',
          candidates: summaryCandidates ?? toSummaryCandidates(fromVisionTextCandidates),
        };
      }
      if (c.ambiguousOrder && c.altMonth && c.altDay) {
        const alt = compareCandidateVsNow(c.year, c.altMonth, c.altDay, 'day', now);
        if (alt.status !== evaluated.status) {
          return {
            status: 'uncertain',
            labelType: resolvedKind,
            iso: c.iso,
            precision: c.precision,
            text: visionText,
            note:
              'Date "' +
              c.raw +
              '" is ambiguous (could be DD/MM or MM/DD with different expiry status). Check the packaging.',
            candidates: summaryCandidates ?? toSummaryCandidates(fromVisionTextCandidates),
          };
        }
      }
      return {
        iso: c.iso,
        status: evaluated.status,
        text: visionText,
        labelType: resolvedKind,
        precision: c.precision,
        note:
          c.precision === 'month'
            ? `Month/year only printed (${formatMonthYear(c.year, c.month)}); treated as valid through the end of that month.`
            : undefined,
        candidates: summaryCandidates ?? toSummaryCandidates(fromVisionTextCandidates),
      };
    }
  }

  // Fallback to structured vision.expiryIso (YYYY-MM-DD or YYYY-MM) when expiryText wasn't parseable
  const parsedIso = visionIso ? parseIsoParts(visionIso) : null;
  if (parsedIso) {
    const evaluated = compareCandidateVsNow(
      parsedIso.year,
      parsedIso.month,
      parsedIso.precision === 'month' ? undefined : parsedIso.day,
      parsedIso.precision,
      now
    );
    const laterMfg = findLaterMfgConflict(evaluated.effectiveIso, rawCandidates, opts.manufacturingDate, now);
    if (laterMfg) {
      return {
        status: 'uncertain',
        labelType: 'conflict',
        iso: visionIso,
        precision: parsedIso.precision,
        text: visionText || (parsedIso.precision === 'month' ? formatMonthYear(parsedIso.year, parsedIso.month) : visionIso),
        note:
          'Detected expiry (' +
          (visionText || visionIso) +
          ') is earlier than the manufacturing/packed date (' +
          laterMfg +
          '). Verify the dates on the physical pack.',
        candidates: summaryCandidates,
      };
    }
    return {
      iso: visionIso,
      status: evaluated.status,
      text: visionText || (parsedIso.precision === 'month' ? formatMonthYear(parsedIso.year, parsedIso.month) : visionIso),
      labelType: 'expiry',
      precision: parsedIso.precision,
      note:
        parsedIso.precision === 'month'
          ? `Month/year only printed (${formatMonthYear(parsedIso.year, parsedIso.month)}); treated as valid through the end of that month.`
          : undefined,
      candidates: summaryCandidates,
    };
  }

  return textResult;
}

export function parseMrp(rawText: string): ExtractedLabel['mrp'] | undefined {
  if (!rawText) return undefined;
  const lines = rawText.split(/\r?\n/);
  const mrpHeaderRe = /(?<![A-Za-z])(?:m\.?\s*r\.?\s*p\.?(?=(?:$|[^A-Za-z]|rs\.?|re\.?|inr))|max(?:imum)?\.?\s*retail\s*price(?![A-Za-z]))/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headerMatch = mrpHeaderRe.exec(line);
    if (!headerMatch) continue;

    // Inspect from MRP header onward on this line (and up to two short wrapped lines)
    const combinedTail = [
      line.slice(headerMatch.index + headerMatch[0].length),
      lines[i + 1] ?? '',
      /\bincl\.?/i.test(lines[i + 1] ?? '') ? (lines[i + 2] ?? '') : '',
    ]
      .join(' ')
      .slice(0, 110);

    // Strip optional "(Incl. of all taxes)" notice between MRP label and amount
    const cleanedTail = combinedTail
      .replace(/\(\s*incl\.?[^)]*\)/gi, ' ')
      .replace(/\bincl\.?\s+(?:of\s+)?all\s+taxes\b/gi, ' ');

    const numToken = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d{1,5}(?:[.,]\\d{1,2})?)';
    const explicitCurrencyMatch = cleanedTail.match(
      new RegExp(`(?:₹|rs\\.?|re\\.?|inr|\\?(?=\\s*\\d)|[f]\\s*(?=\\d))\\s*[:.-]?\\s*${numToken}\\s*(?:\\/-)?(?!\\s*[/.-]\\s*\\d)`, 'i')
    );
    const fallbackNumMatch = explicitCurrencyMatch
      ? null
      : cleanedTail.match(
          new RegExp(`^\\s*[:=.-]*\\s*${numToken}\\s*(?:\\/-)?(?!\\s*[/.-]\\s*\\d)(?!\\s*(?:g|kg|ml|mg|l|kcal|%|months?|days?|years?)\\b)`, 'i')
        );

    const match = explicitCurrencyMatch ?? fallbackNumMatch;
    if (!match) continue;

    // Preserve Indian comma-grouped thousands (e.g. 1,250 or 1,250.00) while accepting decimal commas (e.g. 45,50)
    const rawNum = match[1];
    const numericRaw = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(rawNum)
      ? rawNum.replace(/,/g, '')
      : rawNum.replace(',', '.');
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
  const qty = '(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|eighteen|twenty[\\s-]?four)(?:\\s*\\(\\s*\\d{1,3}\\s*\\))?';
  const unit = '(?:days?|weeks?|months?|mos?\\.?|mths?\\.?|years?|yrs?\\.?)';
  const originSuffix = '(?:\\s+(?:(?:from|of|after)\\s+(?:the\\s+)?(?:date\\s+of\\s+)?(?:mfg\\.?|mfd\\.?|manufacturing|manufacture|pkd\\.?|pkg\\.?|pckd\\.?|packing|packaging|opening)|once\\s+opened))?';
  const compactOrigin = '\\s+(?:from|of|after)\\s+(?:the\\s+)?(?:date\\s+of\\s+)?(?:mfg\\.?|mfd\\.?|manufacturing|manufacture|pkd\\.?|pkg\\.?|pckd\\.?|packing|packaging)';
  const patterns = [
    new RegExp(`\\b(?:best\\s*before(?:\\s*end)?|b\\.?\\s*[/]?\\s*b\\.?|shelf\\s*life|validity|valid\\s+for)\\s*[:.-]?\\s*(?:within\\s+)?${qty}\\s+${unit}${originSuffix}`, 'i'),
    new RegExp(`\\b(?:best\\s*before(?:\\s*end)?|b\\.?\\s*[/]?\\s*b\\.?|shelf\\s*life)\\s*[:.-]?\\s*\\d{1,2}\\s*m\\b${compactOrigin}`, 'i'),
    new RegExp(`\\b(?:use|consume)\\s+within\\s+${qty}\\s+${unit}${originSuffix}`, 'i'),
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

export function extractManufacturingDateFromText(
  rawText: string
): ExtractedLabel['manufacturingDate'] | undefined {
  if (!rawText) return undefined;
  const candidates = extractDateCandidates(rawText);
  return extractManufacturingDate(toSummaryCandidates(candidates));
}

export function resolveVisionManufacturingDate(opts: {
  mfgText: string | null | undefined;
  mfgIso: string | null | undefined;
  mfgKind: 'mfg' | 'packed' | null | undefined;
  rawText: string;
}): ExtractedLabel['manufacturingDate'] | undefined {
  const rawCandidates = opts.rawText ? extractDateCandidates(opts.rawText) : [];
  const textMfg = extractManufacturingDate(toSummaryCandidates(rawCandidates));
  const visionText = opts.mfgText?.trim() ?? '';
  const visionIsoRaw = opts.mfgIso?.trim() ?? '';
  const visionIso = /^\d{4}-\d{2}(?:-\d{2})?$/.test(visionIsoRaw) ? visionIsoRaw : undefined;
  const kind: 'mfg' | 'packed' = opts.mfgKind === 'packed' ? 'packed' : textMfg?.kind ?? 'mfg';

  // Reject if Gemini's manufacturingDateText clearly came from a non-date/batch/address/company phrase
  // without an explicit MFG/PKD date label.
  if (visionText && NON_DATE_CONTEXT_RE.test(visionText) && !MFG_PACKED_CONTEXT_RE.test(visionText)) {
    return textMfg;
  }

  // Reject if Gemini's manufacturingDateIso matches a non-date/batch candidate in rawText
  // and does NOT match any explicit mfg/packed candidate.
  if (
    visionIso &&
    rawCandidates.some((c) => c.kind === 'batch' && areExpiryIsosCompatible(c.iso, visionIso)) &&
    !rawCandidates.some((c) => (c.kind === 'mfg' || c.kind === 'packed') && areExpiryIsosCompatible(c.iso, visionIso))
  ) {
    return textMfg;
  }

  // If rawText contains an explicit MFG/PKD date and Gemini disagrees, mark uncertain (never guess!)
  if (textMfg?.iso && visionIso && !areExpiryIsosCompatible(textMfg.iso, visionIso)) {
    return {
      text: `${textMfg.text} vs ${visionText || visionIso}`,
      kind,
      status: 'uncertain',
      note:
        'Vision manufacturing date (' +
        (visionText || visionIso) +
        ') disagreed with the date printed in the label text (' +
        textMfg.text +
        '). Check the physical packaging.',
    };
  }

  if (textMfg?.iso && (!visionIso || areExpiryIsosCompatible(textMfg.iso, visionIso))) {
    return { ...textMfg, status: 'detected' };
  }

  if (visionText || visionIso) {
    return {
      text: visionText || visionIso!,
      ...(visionIso
        ? {
            iso: visionIso,
            precision: (visionIso.length === 10 ? 'day' : 'month') as 'day' | 'month',
          }
        : {}),
      kind,
      status: 'detected',
    };
  }

  return textMfg;
}

export function calculateShelfLifeFromDates(
  mfg: ExtractedLabel['manufacturingDate'] | undefined,
  expiry: ExtractedLabel['expiry'] | undefined
): { text: string; months?: number; days?: number; basis: string } | undefined {
  if (!mfg?.iso || !expiry?.iso) return undefined;
  if (expiry.status !== 'ok' && expiry.status !== 'soon' && expiry.status !== 'expired') {
    return undefined;
  }
  if (
    expiry.labelType !== 'use_by' &&
    expiry.labelType !== 'expiry' &&
    expiry.labelType !== 'best_before'
  ) {
    return undefined;
  }

  const parseIso = (iso: string): { year: number; month: number; day?: number } | null => {
    const dayMatch = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dayMatch) {
      const year = Number(dayMatch[1]);
      const month = Number(dayMatch[2]);
      const day = Number(dayMatch[3]);
      return isValidYmd(year, month, day) ? { year, month, day } : null;
    }
    const monthMatch = iso.match(/^(\d{4})-(\d{2})$/);
    if (monthMatch) {
      const year = Number(monthMatch[1]);
      const month = Number(monthMatch[2]);
      if (year >= 2000 && year <= 2099 && month >= 1 && month <= 12) {
        return { year, month };
      }
    }
    return null;
  };

  const m = parseIso(mfg.iso);
  const e = parseIso(expiry.iso);
  if (!m || !e) return undefined;

  if (m.day !== undefined && e.day !== undefined) {
    const mTime = Date.UTC(m.year, m.month - 1, m.day);
    const eTime = Date.UTC(e.year, e.month - 1, e.day);
    const diffDays = Math.round((eTime - mTime) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0 || diffDays > 365 * 20) return undefined;
    if (diffDays >= 45) {
      const months = Math.max(1, Math.round(diffDays / 30.4375));
      return {
        text: `~${months} ${months === 1 ? 'month' : 'months'}`,
        months,
        days: diffDays,
        basis: 'mfg_exp',
      };
    }
    return {
      text: `~${diffDays} ${diffDays === 1 ? 'day' : 'days'}`,
      days: diffDays,
      basis: 'mfg_exp',
    };
  }

  const diffMonths = (e.year - m.year) * 12 + (e.month - m.month);
  if (diffMonths <= 0 || diffMonths > 12 * 20) return undefined;
  return {
    text: `~${diffMonths} ${diffMonths === 1 ? 'month' : 'months'}`,
    months: diffMonths,
    basis: 'mfg_exp',
  };
}
