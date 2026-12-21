export type UnifiedLinkType = 'practical' | 'subject-update' | 'cia';

export interface UnifiedLinkItem {
  id: string;
  type: UnifiedLinkType;
  label: string; // e.g. "MJC-05", "MIC-04", "BOTANY", or compact major label
  rawPaperName?: string;
  subjectType?: string;
  title: string;
  session: string;
  semester: string;
  departmentId: string;
  departmentName: string;
  resolvedDepartmentIds?: string[];
  inchargeName?: string;
  subjectsSummary?: string;
  studentCount?: number;
  token: string;
  isActive: boolean;
  isRevoked?: boolean;
  status: string;
  source: 'practicalForm' | 'examinerAssignment' | 'subjectUpdateForm' | 'ciaForm';
}

const ORDINALS: Record<number, string> = {
  1: '1ST',
  2: '2ND',
  3: '3RD',
};

export function formatSemesterHeading(semester: string): string {
  const raw = String(semester || '').trim();
  if (!raw || raw.toUpperCase() === 'ALL') return 'ALL SEMESTERS';

  const match = raw.match(/\b(\d+)\b/);
  if (match) {
    const num = Number(match[1]);
    const ord = ORDINALS[num] || `${num}TH`;
    return `${ord} SEMESTER`;
  }
  return raw.toUpperCase().includes('SEMESTER') ? raw.toUpperCase() : `${raw.toUpperCase()} SEMESTER`;
}

/**
 * Formats paper labels like "MJC 5" -> "MJC-05", "MIC 4" -> "MIC-04", "MJC 10" -> "MJC-10".
 */
export function formatPaperCodeLabel(paperName: string, fallback = ''): string {
  const raw = String(paperName || fallback || '').trim();
  if (!raw) return 'LINK';

  const match = raw.match(/^([A-Za-z]+)[\s\-_]*(\d+)$/);
  if (match) {
    const prefix = match[1].toUpperCase();
    const num = match[2].padStart(2, '0');
    return `${prefix}-${num}`;
  }

  return raw.toUpperCase().replace(/\s+/g, ' ');
}

const TYPE_SORT_ORDER: Record<string, number> = {
  MJC: 1,
  MIC: 2,
  MDC: 3,
  AEC: 4,
  SEC: 5,
  VAC: 6,
};

export function compareLinkItems(a: UnifiedLinkItem, b: UnifiedLinkItem): number {
  const parseCode = (lbl: string) => {
    const m = lbl.toUpperCase().match(/^([A-Z]+)[\s\-_]*(\d+)?/);
    return {
      prefix: m ? m[1] : lbl.toUpperCase(),
      num: m && m[2] ? Number(m[2]) : Number.MAX_SAFE_INTEGER,
    };
  };

  const ca = parseCode(a.label);
  const cb = parseCode(b.label);
  const oa = TYPE_SORT_ORDER[ca.prefix] ?? 50;
  const ob = TYPE_SORT_ORDER[cb.prefix] ?? 50;

  if (oa !== ob) return oa - ob;
  if (ca.prefix !== cb.prefix) return ca.prefix.localeCompare(cb.prefix);
  if (ca.num !== cb.num) return ca.num - cb.num;
  return a.label.localeCompare(b.label, undefined, { numeric: true });
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return typeof window !== 'undefined' ? window.location.origin : 'https://ngmcollege.vercel.app';
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function buildLinkUrl(baseUrl: string, type: UnifiedLinkType, token: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const cleanToken = encodeURIComponent(String(token || '').trim());
  if (type === 'subject-update') {
    return `${base}/?mode=subject-update&token=${cleanToken}`;
  }
  if (type === 'cia') {
    return `${base}/?mode=cia&token=${cleanToken}`;
  }
  return `${base}/?token=${cleanToken}`;
}

export function getLinkTypeHeading(type: UnifiedLinkType): string {
  if (type === 'subject-update') return 'SUBJECT UPDATE';
  if (type === 'cia') return 'CIA MARKS.';
  return 'PRACTICAL MARKS.';
}

export interface BuildShareTextOptions {
  type: UnifiedLinkType;
  semester: string;
  session: string;
  departmentHeading: string;
  baseUrl: string;
  items: UnifiedLinkItem[];
  includeDetails?: boolean;
}

/**
 * Generates clean WhatsApp-ready link list matching the college format:
 *
 * 4TH SEMESTER PRACTICAL MARKS.(2024-28) LINKS.
 *
 * DEPARTMENT :- HOME SCIENCE/SCIENCE/COMMERCE
 *
 * MJC-05 :- https://ngmcollege.vercel.app/?token=...
 */
export function buildLinksShareText(options: BuildShareTextOptions): string {
  const {
    type,
    semester,
    session,
    departmentHeading,
    baseUrl,
    items,
    includeDetails = false,
  } = options;

  if (!items || items.length === 0) return '';

  const semPart = formatSemesterHeading(semester);
  const typePart = getLinkTypeHeading(type);
  const sessionPart =
    session && session.toUpperCase() !== 'ALL' ? `(${session.trim()})` : '';
  const headerLine = `${semPart} ${typePart}${sessionPart} LINKS.`.replace(/\s+/g, ' ').trim();

  const lines: string[] = [headerLine];

  const cleanDept = String(departmentHeading || '').trim().toUpperCase();
  if (cleanDept) {
    lines.push('');
    lines.push(`DEPARTMENT :- ${cleanDept}`);
  }

  for (const item of items) {
    const url = buildLinkUrl(baseUrl, item.type, item.token);
    const metaParts: string[] = [];
    if (includeDetails) {
      if (item.subjectsSummary) metaParts.push(item.subjectsSummary);
      if (item.inchargeName) metaParts.push(`Incharge: ${item.inchargeName}`);
    }
    const suffix = metaParts.length > 0 ? ` (${metaParts.join(' | ')})` : '';
    lines.push('');
    lines.push(`${item.label}${suffix} :- ${url}`);
  }

  return lines.join('\n');
}

export function buildWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
