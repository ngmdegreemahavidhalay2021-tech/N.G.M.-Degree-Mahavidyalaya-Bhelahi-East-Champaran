import * as XLSX from 'xlsx';
import { sanitizeSpreadsheetCell } from './spreadsheetSanitize';
import type {
  AllowedSubjectSummary,
  DynamicSubjectType,
  MasterSubject,
} from '../types';

export interface ParsedCombinationRuleDraft {
  key: string;
  rowNumbers: number[];
  session: string;
  semester: string;
  departmentId: string;
  departmentName: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  subjectType: string;
  allowedSubjects: AllowedSubjectSummary[];
  minSelect: number;
  maxSelect: number;
  unmatchedTokens: string[];
  usedAllKeyword: boolean;
  valid: boolean;
  error?: string;
}

export interface ParsedCombinationWorkbookResult {
  formatDetected: 'wide-matrix' | 'row-wise' | 'unknown';
  rules: ParsedCombinationRuleDraft[];
  unmatchedMajorRows: Array<{ rowNumber: number; rawMajor: string; reason: string }>;
  totalRowsRead: number;
  detectedTypeColumns: string[];
}

export interface ParseCombinationOptions {
  defaultSession: string;
  defaultSemester: string;
  defaultMinSelect: number;
  defaultMaxSelect: number;
  excludeSameMajorBaseForAll: boolean;
}

const SUBJECT_BASE_ALIASES: Record<string, string[]> = {
  AIHC: ['aih&c', 'aihc', 'ancient history', 'ancient history & culture', 'ancient history and culture', 'ancient indian history'],
  HIS: ['his', 'hist', 'history'],
  PSC: ['psc', 'pol sc', 'pol. sc.', 'pol science', 'political sc', 'political science', 'polsc', 'pol'],
  SOC: ['soc', 'socio', 'sociology'],
  ECO: ['eco', 'econ', 'economics'],
  GEO: ['geo', 'geog', 'geography'],
  PHI: ['phi', 'phil', 'philosophy'],
  PSY: ['psy', 'psych', 'psychology'],
  HIN: ['hin', 'hindi'],
  ENG: ['eng', 'english'],
  URD: ['urd', 'urdu'],
  SAN: ['san', 'sans', 'sanskrit'],
  MUS: ['mus', 'music'],
  HSCI: ['hsci', 'hsc', 'home sc', 'home sc.', 'home science', 'homescience'],
  HRM: ['hrm', 'human resource', 'human resource management', 'human resource and management'],
  ACC: ['acc', 'acct', 'account', 'accounts', 'accounting', 'accounting & finance', 'accounting and finance', 'commerce', 'fin'],
  PHY: ['phy', 'phys', 'physics'],
  CHE: ['che', 'chem', 'chemistry'],
  BOT: ['bot', 'botany'],
  ZOO: ['zoo', 'zool', 'zoology'],
  MATH: ['math', 'maths', 'mathematics'],
  COMM: ['comm', 'communication', 'communication in everyday life'],
  CRW: ['crw', 'creative', 'creative writing'],
  ETH: ['eth', 'ethics', 'ethics & culture', 'ethics and culture'],
  SWB: ['swb', 'swachh', 'swachh bharat', 'swachha bharat'],
};

function normText(v: any): string {
  return String(v ?? '').trim();
}

function normKey(v: string): string {
  return v
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(mjc|mic|mdc|aec|sec|vac)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normCodeCompact(v: string): string {
  return v.toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

export function extractBaseCode(subjectCode: string): string {
  return subjectCode.toUpperCase().split('-')[0].trim();
}

function resolveAliasBase(rawToken: string): string | null {
  const clean = rawToken.toLowerCase().replace(/[^a-z0-9&.\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  const stripped = normKey(rawToken);
  for (const [base, aliases] of Object.entries(SUBJECT_BASE_ALIASES)) {
    if (aliases.includes(clean) || aliases.includes(stripped)) {
      return base;
    }
  }
  return null;
}

export function matchSubjectInPool(rawToken: string, pool: MasterSubject[]): MasterSubject | null {
  const token = rawToken.trim();
  if (!token) return null;
  const upper = token.toUpperCase();
  const compact = normCodeCompact(token);
  const key = normKey(token);

  // 1. Exact subject code
  const exactCode = pool.find((s) => s.subjectCode.toUpperCase() === upper);
  if (exactCode) return exactCode;

  // 2. Compact code (e.g., AIHCMIC -> AIHC-MIC)
  const compactMatch = pool.find((s) => normCodeCompact(s.subjectCode) === compact);
  if (compactMatch) return compactMatch;

  // 3. Base code exact match (e.g., "HIS" -> "HIS-MIC" when pool is MIC)
  const baseMatch = pool.find((s) => extractBaseCode(s.subjectCode) === upper);
  if (baseMatch) return baseMatch;

  // 4. Exact normalized subject name
  const nameMatch = pool.find((s) => normKey(s.subjectName) === key);
  if (nameMatch) return nameMatch;

  // 5. Alias base code resolution
  const aliasBase = resolveAliasBase(token);
  if (aliasBase) {
    const aliasMatch = pool.find((s) => extractBaseCode(s.subjectCode) === aliasBase);
    if (aliasMatch) return aliasMatch;
  }

  // 6. Starts-with / contains on normalized name (only if unambiguous single hit)
  if (key.length >= 4) {
    const partial = pool.filter(
      (s) => normKey(s.subjectName).includes(key) || key.includes(normKey(s.subjectName))
    );
    if (partial.length === 1) return partial[0];
  }

  return null;
}

export function splitSubjectTokens(cellValue: string): string[] {
  return cellValue
    .split(/[,;/|\n\r]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t !== '-' && t.toLowerCase() !== 'none' && t.toLowerCase() !== 'n/a' && t.toLowerCase() !== 'na');
}

function resolveAllowedSubjectsFromCell(
  cellValue: string,
  targetType: string,
  majorBaseCode: string,
  masterSubjects: MasterSubject[],
  excludeSameMajorBaseForAll: boolean
): { matched: MasterSubject[]; unmatched: string[]; usedAll: boolean } {
  const raw = normText(cellValue);
  if (!raw || raw === '-' || raw.toLowerCase() === 'none' || raw.toLowerCase() === 'n/a') {
    return { matched: [], unmatched: [], usedAll: false };
  }

  const activeOfType = masterSubjects.filter(
    (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === targetType
  );
  const allActive = masterSubjects.filter((s) => s.isActive !== false);

  // Check for "ALL" / "*" / "ANY" with optional "EXCEPT ..." / "NOT ..."
  const allRegex = /^(all|any|\*)(?:\s*(?:except|not|minus|without|excluding|:|-)\s*(.+))?$/i;
  const allMatch = raw.match(allRegex);
  if (allMatch) {
    const exceptPart = allMatch[2] || '';
    const excludedIds = new Set<string>();
    const unmatched: string[] = [];

    if (excludeSameMajorBaseForAll && (targetType === 'MIC' || targetType === 'MDC')) {
      activeOfType.forEach((s) => {
        if (extractBaseCode(s.subjectCode) === majorBaseCode) {
          excludedIds.add(s.id);
        }
      });
    }

    if (exceptPart) {
      const exceptTokens = splitSubjectTokens(exceptPart);
      for (const tok of exceptTokens) {
        const hit = matchSubjectInPool(tok, activeOfType) || matchSubjectInPool(tok, allActive);
        if (hit) {
          excludedIds.add(hit.id);
          // Also exclude same base code inside activeOfType if user wrote e.g. "EXCEPT HIS"
          const b = extractBaseCode(hit.subjectCode);
          activeOfType.forEach((s) => {
            if (extractBaseCode(s.subjectCode) === b) excludedIds.add(s.id);
          });
        } else {
          unmatched.push(`(except) ${tok}`);
        }
      }
    }

    const matched = activeOfType.filter((s) => !excludedIds.has(s.id));
    return { matched, unmatched, usedAll: true };
  }

  const tokens = splitSubjectTokens(raw);
  const matchedMap = new Map<string, MasterSubject>();
  const unmatched: string[] = [];

  for (const tok of tokens) {
    const hit = matchSubjectInPool(tok, activeOfType) || matchSubjectInPool(tok, allActive);
    if (hit) {
      matchedMap.set(hit.id, hit);
    } else {
      unmatched.push(tok);
    }
  }

  return {
    matched: Array.from(matchedMap.values()),
    unmatched,
    usedAll: false,
  };
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function detectMajorColumn(headers: string[]): string | null {
  for (const h of headers) {
    const n = normalizeHeader(h);
    if (
      n === 'major' ||
      n === 'mjc' ||
      n === 'major subject' ||
      n === 'major mjc' ||
      n === 'mjc major' ||
      n === 'major code' ||
      n === 'major subject code' ||
      n === 'major name' ||
      n === 'major subject name' ||
      n.startsWith('major ') ||
      n.startsWith('mjc ')
    ) {
      return h;
    }
  }
  return null;
}

function detectColumnByNames(headers: string[], candidates: string[]): string | null {
  for (const h of headers) {
    const n = normalizeHeader(h);
    if (candidates.includes(n)) return h;
  }
  return null;
}

function detectTypeCodeFromHeader(header: string, knownTypes: Set<string>): string | null {
  const tokens = header
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
  for (const t of knownTypes) {
    if (t === 'MJC') continue;
    if (tokens.includes(t)) return t;
  }
  const n = normalizeHeader(header);
  if (n.includes('minor') && knownTypes.has('MIC')) return 'MIC';
  if ((n.includes('multidisciplinary') || n.includes('multi disciplinary')) && knownTypes.has('MDC')) return 'MDC';
  if ((n.includes('ability enhancement') || n.includes('mil')) && knownTypes.has('AEC')) return 'AEC';
  if (n.includes('skill enhancement') && knownTypes.has('SEC')) return 'SEC';
  if (n.includes('value added') && knownTypes.has('VAC')) return 'VAC';
  return null;
}

function toAllowedSummary(m: MasterSubject): AllowedSubjectSummary {
  return {
    subjectId: m.id,
    subjectCode: m.subjectCode.toUpperCase(),
    subjectName: m.subjectName,
    subjectType: String(m.subjectType || '').toUpperCase(),
    departmentId: m.departmentId || '',
    departmentName: m.departmentName || '',
  };
}

export function downloadNepCombinationTemplate(
  masterSubjects: MasterSubject[],
  activeSession: string,
  activeSemester: string,
  targetTypes: DynamicSubjectType[],
  collegeName: string
): void {
  const active = masterSubjects.filter((s) => s.isActive !== false);
  const mjcs = active
    .filter((s) => String(s.subjectType || '').toUpperCase() === 'MJC')
    .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));

  const typeCodes =
    targetTypes.length > 0
      ? targetTypes
          .map((t) => t.code.toUpperCase())
          .filter((c) => c !== 'MJC')
      : ['MIC', 'MDC', 'AEC', 'SEC', 'VAC'];

  const uniqueTypes = Array.from(new Set(typeCodes));

  const comboRows = mjcs.map((mjc) => {
    const row: Record<string, string> = {
      Session: sanitizeSpreadsheetCell(activeSession),
      Semester: sanitizeSpreadsheetCell(activeSemester),
      'Major (MJC)': sanitizeSpreadsheetCell(`${mjc.subjectCode}`),
      'Major Name (Info)': sanitizeSpreadsheetCell(mjc.subjectName),
    };
    uniqueTypes.forEach((t) => {
      if (t === 'AEC' || t === 'SEC' || t === 'VAC') {
        row[t] = 'ALL';
      } else {
        row[t] = '';
      }
    });
    return row;
  });

  if (comboRows.length === 0) {
    const fallback: Record<string, string> = {
      Session: sanitizeSpreadsheetCell(activeSession),
      Semester: sanitizeSpreadsheetCell(activeSemester),
      'Major (MJC)': 'HIS-MJC',
      'Major Name (Info)': 'HISTORY',
    };
    uniqueTypes.forEach((t) => {
      fallback[t] = t === 'MIC' ? 'POL SC, SOCIO, GEO' : t === 'MDC' ? 'ALL' : 'ALL';
    });
    comboRows.push(fallback);
  }

  const refRows = active
    .sort((a, b) => {
      const order: Record<string, number> = { MJC: 0, MIC: 1, MDC: 2, AEC: 3, SEC: 4, VAC: 5 };
      const oa = order[String(a.subjectType).toUpperCase()] ?? 99;
      const ob = order[String(b.subjectType).toUpperCase()] ?? 99;
      if (oa !== ob) return oa - ob;
      return a.subjectCode.localeCompare(b.subjectCode);
    })
    .map((s) => ({
      'Subject Type': sanitizeSpreadsheetCell(String(s.subjectType).toUpperCase()),
      'Subject Code': sanitizeSpreadsheetCell(s.subjectCode),
      'Subject Name': sanitizeSpreadsheetCell(s.subjectName),
      Department: sanitizeSpreadsheetCell(s.departmentName || ''),
    }));

  const guideRows = [
    { Field: 'How to fill', Details: 'In the Combinations sheet, enter comma-separated Subject Names OR Codes under MIC / MDC / AEC / SEC / VAC.' },
    { Field: 'Shortcut: ALL', Details: 'Write ALL in any column to automatically fetch all active subjects of that type from Subject Master.' },
    { Field: 'Shortcut: ALL EXCEPT', Details: 'Write e.g. ALL EXCEPT HIS, AIHC to include all subjects of that type except the listed ones.' },
    { Field: 'Name Matching', Details: 'Short names like Pol Sc, Home Sc, Maths, Econ, AIH&C, Swachh Bharat are matched automatically.' },
    { Field: 'Blank Cells', Details: 'Any blank category cell is skipped (existing rules stay untouched).' },
    { Field: 'Row-wise Format', Details: 'You can also upload a row-wise sheet with columns: Major, Subject Type, Allowed Subjects, Min, Max.' },
  ];

  const wb = XLSX.utils.book_new();
  const wsCombo = XLSX.utils.json_to_sheet(comboRows);
  wsCombo['!cols'] = [
    { wch: 12 },
    { wch: 13 },
    { wch: 14 },
    { wch: 28 },
    ...uniqueTypes.map(() => ({ wch: 30 })),
  ];
  XLSX.utils.book_append_sheet(wb, wsCombo, 'Combinations');

  const wsRef = XLSX.utils.json_to_sheet(refRows);
  wsRef['!cols'] = [{ wch: 14 }, { wch: 14 }, { wch: 36 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, wsRef, 'Available_Subjects');

  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 22 }, { wch: 95 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Guide');

  const safeCollege = (collegeName || 'NGM').replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `${safeCollege}_NEP_Subject_Combinations_Template.xlsx`);
}

export async function parseNepCombinationExcel(
  file: File,
  masterSubjects: MasterSubject[],
  subjectTypes: DynamicSubjectType[],
  options: ParseCombinationOptions
): Promise<ParsedCombinationWorkbookResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

  if (rawRows.length === 0) {
    return {
      formatDetected: 'unknown',
      rules: [],
      unmatchedMajorRows: [],
      totalRowsRead: 0,
      detectedTypeColumns: [],
    };
  }

  const headers = Object.keys(rawRows[0] || {});
  const knownTypes = new Set<string>([
    'MIC',
    'MDC',
    'AEC',
    'SEC',
    'VAC',
    ...subjectTypes.map((t) => String(t.code || '').trim().toUpperCase()).filter(Boolean),
  ]);
  knownTypes.delete('MJC');

  const majorCol = detectMajorColumn(headers);
  const sessionCol = detectColumnByNames(headers, ['session', 'academic session', 'batch']);
  const semesterCol = detectColumnByNames(headers, ['semester', 'sem']);
  const typeCol = detectColumnByNames(headers, ['subject type', 'type', 'category', 'basket', 'paper type']);
  const allowedCol = detectColumnByNames(headers, [
    'allowed subjects',
    'subjects',
    'combination',
    'combinations',
    'permitted subjects',
    'allowed',
    'papers',
    'options',
    'subject list',
  ]);
  const minCol = detectColumnByNames(headers, ['min', 'min select', 'min selection', 'minimum']);
  const maxCol = detectColumnByNames(headers, ['max', 'max select', 'max selection', 'maximum']);

  const typeColumns: Array<{ header: string; typeCode: string }> = [];
  for (const h of headers) {
    if (h === majorCol || h === sessionCol || h === semesterCol || h === typeCol || h === allowedCol) {
      continue;
    }
    const n = normalizeHeader(h);
    if (n.includes('major name') || n.includes('min ') || n.includes('max ')) continue;
    const t = detectTypeCodeFromHeader(h, knownTypes);
    if (t) typeColumns.push({ header: h, typeCode: t });
  }

  const formatDetected: 'wide-matrix' | 'row-wise' | 'unknown' =
    majorCol && typeColumns.length > 0
      ? 'wide-matrix'
      : majorCol && typeCol && allowedCol
      ? 'row-wise'
      : 'unknown';

  const activeMjcs = masterSubjects.filter(
    (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === 'MJC'
  );

  const ruleDraftMap = new Map<string, ParsedCombinationRuleDraft>();
  const unmatchedMajorRows: Array<{ rowNumber: number; rawMajor: string; reason: string }> = [];

  const upsertDraft = (
    rowNumber: number,
    session: string,
    semester: string,
    major: MasterSubject,
    subjectType: string,
    cellText: string,
    minVal: number,
    maxVal: number
  ) => {
    const majorBase = extractBaseCode(major.subjectCode);
    const { matched, unmatched, usedAll } = resolveAllowedSubjectsFromCell(
      cellText,
      subjectType,
      majorBase,
      masterSubjects,
      options.excludeSameMajorBaseForAll
    );

    if (matched.length === 0 && unmatched.length === 0) return;

    const key = `${session}__${semester}__${major.subjectCode.toUpperCase()}__${subjectType}`;
    const existing = ruleDraftMap.get(key);

    if (existing) {
      const mergedMap = new Map<string, AllowedSubjectSummary>();
      existing.allowedSubjects.forEach((a) => mergedMap.set(a.subjectId, a));
      matched.forEach((m) => mergedMap.set(m.id, toAllowedSummary(m)));
      const mergedAllowed = Array.from(mergedMap.values()).sort((a, b) =>
        a.subjectCode.localeCompare(b.subjectCode)
      );
      const mergedUnmatched = Array.from(new Set([...existing.unmatchedTokens, ...unmatched]));
      existing.rowNumbers.push(rowNumber);
      existing.allowedSubjects = mergedAllowed;
      existing.unmatchedTokens = mergedUnmatched;
      existing.usedAllKeyword = existing.usedAllKeyword || usedAll;
      existing.minSelect = Math.min(Math.max(0, minVal), mergedAllowed.length);
      existing.maxSelect = Math.max(existing.minSelect, Math.min(maxVal, Math.max(1, mergedAllowed.length)));
      existing.valid = mergedAllowed.length > 0;
      existing.error = existing.valid ? undefined : 'No matching subjects found in Central Subject Master.';
      return;
    }

    const allowedSubjects = matched.map(toAllowedSummary).sort((a, b) =>
      a.subjectCode.localeCompare(b.subjectCode)
    );
    const safeMin = Math.max(0, Math.min(minVal, allowedSubjects.length));
    const safeMax = Math.max(safeMin, Math.min(maxVal, Math.max(1, allowedSubjects.length)));
    const valid = allowedSubjects.length > 0;

    ruleDraftMap.set(key, {
      key,
      rowNumbers: [rowNumber],
      session,
      semester,
      departmentId: major.departmentId || '',
      departmentName: major.departmentName || '',
      majorSubjectId: major.id,
      majorSubjectCode: major.subjectCode.toUpperCase(),
      majorSubjectName: major.subjectName,
      subjectType,
      allowedSubjects,
      minSelect: safeMin,
      maxSelect: safeMax,
      unmatchedTokens: unmatched,
      usedAllKeyword: usedAll,
      valid,
      error: valid ? undefined : 'No matching subjects found in Central Subject Master.',
    });
  };

  if (formatDetected !== 'unknown' && majorCol) {
    rawRows.forEach((raw, idx) => {
      const rowNumber = idx + 2; // Excel row index (1-based + header)
      const rawMajor = normText(raw[majorCol]);
      if (!rawMajor) return;

      const major = matchSubjectInPool(rawMajor, activeMjcs);
      if (!major) {
        unmatchedMajorRows.push({
          rowNumber,
          rawMajor,
          reason: `Major "${rawMajor}" not found in active MJC Subject Master.`,
        });
        return;
      }

      const session = (sessionCol ? normText(raw[sessionCol]) : '') || options.defaultSession;
      const semester = (semesterCol ? normText(raw[semesterCol]) : '') || options.defaultSemester;

      if (formatDetected === 'wide-matrix') {
        for (const tc of typeColumns) {
          const cellText = normText(raw[tc.header]);
          if (!cellText) continue;

          const minHeader = detectColumnByNames(headers, [`min ${tc.typeCode.toLowerCase()}`, `${tc.typeCode.toLowerCase()} min`]);
          const maxHeader = detectColumnByNames(headers, [`max ${tc.typeCode.toLowerCase()}`, `${tc.typeCode.toLowerCase()} max`]);
          const minVal = minHeader && normText(raw[minHeader]) !== '' ? Number(raw[minHeader]) : options.defaultMinSelect;
          const maxVal = maxHeader && normText(raw[maxHeader]) !== '' ? Number(raw[maxHeader]) : options.defaultMaxSelect;

          upsertDraft(
            rowNumber,
            session,
            semester,
            major,
            tc.typeCode,
            cellText,
            Number.isFinite(minVal) ? minVal : options.defaultMinSelect,
            Number.isFinite(maxVal) ? maxVal : options.defaultMaxSelect
          );
        }
      } else if (formatDetected === 'row-wise' && typeCol && allowedCol) {
        const rawType = normText(raw[typeCol]).toUpperCase();
        const typeCode = knownTypes.has(rawType)
          ? rawType
          : detectTypeCodeFromHeader(rawType, knownTypes) || rawType;
        const cellText = normText(raw[allowedCol]);
        if (!typeCode || typeCode === 'MJC' || !cellText) return;

        const minVal = minCol && normText(raw[minCol]) !== '' ? Number(raw[minCol]) : options.defaultMinSelect;
        const maxVal = maxCol && normText(raw[maxCol]) !== '' ? Number(raw[maxCol]) : options.defaultMaxSelect;

        upsertDraft(
          rowNumber,
          session,
          semester,
          major,
          typeCode,
          cellText,
          Number.isFinite(minVal) ? minVal : options.defaultMinSelect,
          Number.isFinite(maxVal) ? maxVal : options.defaultMaxSelect
        );
      }
    });
  }

  return {
    formatDetected,
    rules: Array.from(ruleDraftMap.values()),
    unmatchedMajorRows,
    totalRowsRead: rawRows.length,
    detectedTypeColumns: typeColumns.map((t) => t.typeCode),
  };
}
