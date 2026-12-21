import * as XLSX from 'xlsx';
import { sanitizeSpreadsheetCell } from './spreadsheetSanitize';
import { matchSubjectInPool, splitSubjectTokens } from './nepCombinationExcel';
import type {
  AllowedSubjectSummary,
  DynamicSubjectType,
  MasterSubject,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
} from '../types';

export interface ParsedNepStudentRow {
  rowKey: string;
  sheetName: string;
  rowNumber: number;
  rollNumber: string;
  studentName: string;
  fatherName: string;
  section: string;
  session: string;
  semester: string;
  rawMajor: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  departmentId: string;
  departmentName: string;
  selectedSubjects: Record<string, NepSubjectSelectionItem[]>;
  unmatchedSubjectTokens: Array<{ subjectType: string; token: string }>;
  isDuplicateRoll: boolean;
  valid: boolean;
  error?: string;
}

export interface DetectedSubjectTypeSummary {
  subjectType: string;
  sourceHeaders: string[];
  nonEmptyCount: number;
  uniqueSubjectsCount: number;
  sampleCodes: string[];
}

export interface MajorGroupSummary {
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  departmentId: string;
  departmentName: string;
  studentCount: number;
  detectedTypes: string[];
}

export interface DerivedRuleDraft {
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
}

export interface ParsedNepStudentWorkbookResult {
  rows: ParsedNepStudentRow[];
  sheetNamesProcessed: string[];
  totalRowsRead: number;
  validCount: number;
  unmatchedMajorCount: number;
  unmatchedMajors: Array<{ rawMajor: string; count: number }>;
  duplicateRollCount: number;
  missingCoreCount: number;
  detectedSubjectTypes: DetectedSubjectTypeSummary[];
  majorGroups: MajorGroupSummary[];
  derivedRules: DerivedRuleDraft[];
  hasAnyNonMajorSubjects: boolean;
}

export interface ParseNepStudentOptions {
  defaultSession: string;
  defaultSemester: string;
  defaultSection?: string;
  fallbackMajorId?: string;
}

function normText(v: unknown): string {
  return String(v ?? '').trim();
}

function normHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const KNOWN_TYPE_ALIASES: Record<string, string[]> = {
  MIC: ['mic', 'minor', 'minor course', 'minor subject'],
  MDC: ['mdc', 'multidisciplinary', 'multi disciplinary', 'interdisciplinary', 'idc', 'multi'],
  AEC: ['aec', 'ability enhancement', 'ability', 'mil', 'aecc'],
  SEC: ['sec', 'skill enhancement', 'skill', 'sec course', 'sec paper', 'sec subject'],
  VAC: ['vac', 'value added', 'value', 'value added course', 'aec vac'],
};

function detectSubjectTypeForHeader(
  header: string,
  validTypes: string[]
): string | null {
  const n = normHeader(header);
  if (!n) return null;

  // Avoid confusing student "Section" with "SEC" (Skill Enhancement Course)
  if (n === 'section' || n === 'class section' || n === 'batch section' || n === 'sec name') {
    return null;
  }

  // Direct match against configured dynamic subject types (excluding MJC which is handled as Major)
  const nonMajorTypes = validTypes.filter((t) => t !== 'MJC');
  for (const typeCode of nonMajorTypes) {
    const tl = typeCode.toLowerCase();
    const regex = new RegExp(`^${tl}(?:\\s*(?:i|ii|iii|iv|v|\\d+|paper|course|subject|code|name|1st|2nd))?$`, 'i');
    if (regex.test(n)) {
      return typeCode;
    }
    if (n.startsWith(`${tl} `) && !n.includes('section')) {
      return typeCode;
    }
  }

  // Friendly aliases (Minor, Multidisciplinary, Ability Enhancement, Skill Enhancement, Value Added)
  for (const [canonical, aliases] of Object.entries(KNOWN_TYPE_ALIASES)) {
    if (!nonMajorTypes.includes(canonical)) continue;
    for (const alias of aliases) {
      if (
        n === alias ||
        n.startsWith(`${alias} `) ||
        (alias.length >= 5 && n.includes(alias))
      ) {
        return canonical;
      }
    }
  }

  return null;
}

function isMajorHeader(header: string): boolean {
  const n = normHeader(header);
  if (!n) return false;
  return (
    n === 'major' ||
    n === 'mjc' ||
    n === 'major subject' ||
    n === 'major course' ||
    n === 'major mjc' ||
    n === 'mjc major' ||
    n === 'major code' ||
    n === 'major subject code' ||
    n === 'major name' ||
    n === 'major subject name' ||
    n === 'honours' ||
    n === 'hons' ||
    n === 'honors' ||
    n === 'core' ||
    n === 'core subject' ||
    n === 'discipline' ||
    n === 'subject' ||
    n === 'main subject' ||
    /^mjc\s*(?:i|ii|iii|iv|v|\d+|paper|course|subject|code|name)$/.test(n) ||
    /^major\s*(?:i|ii|iii|iv|v|\d+|paper|course|subject|code|name)$/.test(n)
  );
}

function detectRollColumn(headers: string[]): string | null {
  const preferred = [
    'roll number',
    'roll no',
    'univ roll',
    'univ roll no',
    'university roll',
    'university roll no',
    'exam roll',
    'exam roll no',
    'roll',
    'rollno',
    'class roll',
    'class roll no',
    'roll id',
  ];
  for (const h of headers) {
    const n = normHeader(h);
    if (preferred.includes(n)) return h;
  }
  for (const h of headers) {
    const n = normHeader(h);
    if (n.includes('roll')) return h;
  }
  // Fallback to registration number if no roll column exists
  for (const h of headers) {
    const n = normHeader(h);
    if (n.includes('reg') && (n.includes('no') || n.includes('num') || n === 'reg' || n === 'registration')) {
      return h;
    }
  }
  return null;
}

function detectNameColumn(headers: string[]): string | null {
  const preferred = [
    'student name',
    'name of student',
    'name of the student',
    'candidate name',
    'full name',
    'student',
    'name',
    'applicant name',
  ];
  for (const h of headers) {
    const n = normHeader(h);
    if (preferred.includes(n)) return h;
  }
  for (const h of headers) {
    const n = normHeader(h);
    if (
      n.includes('name') &&
      !n.includes('father') &&
      !n.includes('mother') &&
      !n.includes('guardian') &&
      !n.includes('college') &&
      !n.includes('dept') &&
      !n.includes('department') &&
      !n.includes('subject') &&
      !n.includes('major') &&
      !n.includes('course')
    ) {
      return h;
    }
  }
  return null;
}

function detectFatherColumn(headers: string[]): string | null {
  for (const h of headers) {
    const n = normHeader(h);
    if (
      n.includes('father') ||
      n === 'f name' ||
      n === 'fname' ||
      n.includes('guardian') ||
      n.includes('parent name')
    ) {
      return h;
    }
  }
  return null;
}

function detectSectionColumn(headers: string[]): string | null {
  for (const h of headers) {
    const n = normHeader(h);
    if (n === 'section' || n === 'class section' || n === 'sec name' || n === 'batch' || n === 'group') {
      return h;
    }
  }
  return null;
}

function detectSessionColumn(headers: string[]): string | null {
  for (const h of headers) {
    const n = normHeader(h);
    if (n === 'session' || n === 'academic session' || n === 'batch year' || n === 'year') {
      return h;
    }
  }
  return null;
}

function detectSemesterColumn(headers: string[]): string | null {
  for (const h of headers) {
    const n = normHeader(h);
    if (n === 'semester' || n === 'sem' || n === 'current semester') {
      return h;
    }
  }
  return null;
}

function findHeaderRowIndex(matrix: unknown[][]): number {
  const maxScan = Math.min(matrix.length, 10);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < maxScan; i++) {
    const row = matrix[i] || [];
    const cells = row.map((c) => normText(c)).filter(Boolean);
    if (cells.length < 2) continue;

    let score = 0;
    if (detectRollColumn(cells)) score += 3;
    if (detectNameColumn(cells)) score += 3;
    if (cells.some((c) => isMajorHeader(c))) score += 2;
    if (detectFatherColumn(cells)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function buildRowsFromSheet(
  matrix: unknown[][]
): { headers: string[]; records: Array<{ rowNumber: number; data: Record<string, string> }> } {
  if (!matrix || matrix.length === 0) return { headers: [], records: [] };
  const headerIdx = findHeaderRowIndex(matrix);
  const rawHeaderRow = (matrix[headerIdx] || []).map((c, idx) => {
    const t = normText(c);
    return t || `__col_${idx}`;
  });

  // Deduplicate identical headers cleanly
  const seen = new Map<string, number>();
  const headers = rawHeaderRow.map((h) => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  const records: Array<{ rowNumber: number; data: Record<string, string> }> = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const hasValue = row.some((c) => normText(c).length > 0);
    if (!hasValue) continue;
    const data: Record<string, string> = {};
    headers.forEach((h, cIdx) => {
      data[h] = normText(row[cIdx]);
    });
    records.push({ rowNumber: r + 1, data });
  }
  return { headers, records };
}

export function recomputeNepStudentWorkbookStats(
  rows: ParsedNepStudentRow[],
  sheetNamesProcessed: string[],
  totalRowsRead: number,
  headerMapByType: Map<string, Set<string>>
): ParsedNepStudentWorkbookResult {
  const unmatchedMajorCounts = new Map<string, number>();
  const majorGroupMap = new Map<
    string,
    {
      majorSubjectId: string;
      majorSubjectCode: string;
      majorSubjectName: string;
      departmentId: string;
      departmentName: string;
      studentCount: number;
      detectedTypes: Set<string>;
    }
  >();
  const typeStatsMap = new Map<
    string,
    { nonEmptyCount: number; subjectCodes: Set<string> }
  >();
  const derivedRuleMap = new Map<
    string,
    {
      session: string;
      semester: string;
      departmentId: string;
      departmentName: string;
      majorSubjectId: string;
      majorSubjectCode: string;
      majorSubjectName: string;
      subjectType: string;
      allowedMap: Map<string, AllowedSubjectSummary>;
      maxPerStudent: number;
    }
  >();

  let validCount = 0;
  let unmatchedMajorCount = 0;
  let duplicateRollCount = 0;
  let missingCoreCount = 0;
  let hasAnyNonMajorSubjects = false;

  // Duplicate detection keyed by session|semester|roll
  const rollSeen = new Set<string>();
  const normalizedRows = rows.map((row) => {
    const rollKey = `${row.session.toLowerCase()}|${row.semester.toLowerCase()}|${row.rollNumber.toUpperCase()}`;
    const isDuplicateRoll = Boolean(row.rollNumber) && rollSeen.has(rollKey);
    if (row.rollNumber) rollSeen.add(rollKey);
    if (isDuplicateRoll) duplicateRollCount++;

    let error: string | undefined;
    if (!row.rollNumber) error = 'Missing Roll Number';
    else if (!row.studentName) error = 'Missing Student Name';
    else if (!row.majorSubjectCode) error = row.rawMajor ? `Unmatched Major: "${row.rawMajor}"` : 'Missing Major (MJC)';

    const valid = !error;
    if (valid) validCount++;
    else if (!row.rollNumber || !row.studentName) missingCoreCount++;
    else unmatchedMajorCount++;

    if (!row.majorSubjectCode) {
      const label = row.rawMajor || '(Blank Major)';
      unmatchedMajorCounts.set(label, (unmatchedMajorCounts.get(label) || 0) + 1);
    } else {
      const groupKey = row.majorSubjectCode.toUpperCase();
      if (!majorGroupMap.has(groupKey)) {
        majorGroupMap.set(groupKey, {
          majorSubjectId: row.majorSubjectId,
          majorSubjectCode: row.majorSubjectCode,
          majorSubjectName: row.majorSubjectName,
          departmentId: row.departmentId,
          departmentName: row.departmentName,
          studentCount: 0,
          detectedTypes: new Set<string>(['MJC']),
        });
      }
      const grp = majorGroupMap.get(groupKey)!;
      if (valid) grp.studentCount++;

      for (const [tCode, list] of Object.entries(row.selectedSubjects)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        hasAnyNonMajorSubjects = true;
        grp.detectedTypes.add(tCode);

        if (!typeStatsMap.has(tCode)) {
          typeStatsMap.set(tCode, { nonEmptyCount: 0, subjectCodes: new Set() });
        }
        const tStat = typeStatsMap.get(tCode)!;
        tStat.nonEmptyCount++;
        list.forEach((s) => tStat.subjectCodes.add(s.subjectCode));

        const ruleKey = `${row.session.toLowerCase()}|${row.semester.toLowerCase()}|${groupKey}|${tCode}`;
        if (!derivedRuleMap.has(ruleKey)) {
          derivedRuleMap.set(ruleKey, {
            session: row.session,
            semester: row.semester,
            departmentId: row.departmentId,
            departmentName: row.departmentName,
            majorSubjectId: row.majorSubjectId,
            majorSubjectCode: row.majorSubjectCode,
            majorSubjectName: row.majorSubjectName,
            subjectType: tCode,
            allowedMap: new Map(),
            maxPerStudent: 1,
          });
        }
        const dRule = derivedRuleMap.get(ruleKey)!;
        if (list.length > dRule.maxPerStudent) dRule.maxPerStudent = list.length;
        list.forEach((s) => {
          if (!dRule.allowedMap.has(s.subjectCode.toUpperCase())) {
            dRule.allowedMap.set(s.subjectCode.toUpperCase(), {
              subjectId: s.subjectId,
              subjectCode: s.subjectCode,
              subjectName: s.subjectName,
              subjectType: tCode,
            });
          }
        });
      }
    }

    return { ...row, isDuplicateRoll, valid, error };
  });

  const detectedSubjectTypes: DetectedSubjectTypeSummary[] = [];
  for (const [tCode, headersSet] of headerMapByType.entries()) {
    const stat = typeStatsMap.get(tCode);
    const sampleCodes = stat ? Array.from(stat.subjectCodes).slice(0, 6) : [];
    detectedSubjectTypes.push({
      subjectType: tCode,
      sourceHeaders: Array.from(headersSet),
      nonEmptyCount: stat?.nonEmptyCount || 0,
      uniqueSubjectsCount: stat?.subjectCodes.size || 0,
      sampleCodes,
    });
  }

  const majorGroups: MajorGroupSummary[] = Array.from(majorGroupMap.values())
    .map((g) => ({
      majorSubjectId: g.majorSubjectId,
      majorSubjectCode: g.majorSubjectCode,
      majorSubjectName: g.majorSubjectName,
      departmentId: g.departmentId,
      departmentName: g.departmentName,
      studentCount: g.studentCount,
      detectedTypes: Array.from(g.detectedTypes),
    }))
    .sort((a, b) => b.studentCount - a.studentCount || a.majorSubjectCode.localeCompare(b.majorSubjectCode));

  const derivedRules: DerivedRuleDraft[] = Array.from(derivedRuleMap.values())
    .map((d) => ({
      session: d.session,
      semester: d.semester,
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      majorSubjectId: d.majorSubjectId,
      majorSubjectCode: d.majorSubjectCode,
      majorSubjectName: d.majorSubjectName,
      subjectType: d.subjectType,
      allowedSubjects: Array.from(d.allowedMap.values()).sort((a, b) =>
        a.subjectCode.localeCompare(b.subjectCode)
      ),
      minSelect: 1,
      maxSelect: Math.max(1, d.maxPerStudent),
    }))
    .sort(
      (a, b) =>
        a.majorSubjectCode.localeCompare(b.majorSubjectCode) ||
        a.subjectType.localeCompare(b.subjectType)
    );

  const unmatchedMajors = Array.from(unmatchedMajorCounts.entries())
    .map(([rawMajor, count]) => ({ rawMajor, count }))
    .sort((a, b) => b.count - a.count);

  return {
    rows: normalizedRows,
    sheetNamesProcessed,
    totalRowsRead,
    validCount,
    unmatchedMajorCount,
    unmatchedMajors,
    duplicateRollCount,
    missingCoreCount,
    detectedSubjectTypes,
    majorGroups,
    derivedRules,
    hasAnyNonMajorSubjects,
  };
}

export async function parseNepStudentExcel(
  file: File,
  masterSubjects: MasterSubject[],
  subjectTypes: DynamicSubjectType[],
  options: ParseNepStudentOptions
): Promise<{
  result: ParsedNepStudentWorkbookResult;
  headerMapByType: Map<string, Set<string>>;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });

  const activeSubjects = masterSubjects.filter((s) => s.isActive !== false);
  const majorPool = activeSubjects.filter(
    (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC'
  );
  const validTypeCodes = Array.from(
    new Set([
      ...subjectTypes.filter((t) => t.isActive !== false).map((t) => t.code.trim().toUpperCase()),
      ...activeSubjects.map((s) => String(s.subjectType || '').trim().toUpperCase()).filter(Boolean),
    ])
  );

  const fallbackMajor = options.fallbackMajorId
    ? majorPool.find((m) => m.id === options.fallbackMajorId) || null
    : null;

  const allRows: ParsedNepStudentRow[] = [];
  const headerMapByType = new Map<string, Set<string>>();
  const sheetNamesProcessed: string[] = [];
  let totalRowsRead = 0;

  for (const sheetName of workbook.SheetNames) {
    // Skip reference/instruction tabs created by our own template
    const lowerSheet = sheetName.toLowerCase();
    if (
      lowerSheet.includes('reference') ||
      lowerSheet.includes('instruction') ||
      lowerSheet.includes('subject master')
    ) {
      continue;
    }

    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const { headers, records } = buildRowsFromSheet(matrix);
    if (records.length === 0) continue;

    sheetNamesProcessed.push(sheetName);
    totalRowsRead += records.length;

    const rollCol = detectRollColumn(headers);
    const nameCol = detectNameColumn(headers);
    const fatherCol = detectFatherColumn(headers);
    const sectionCol = detectSectionColumn(headers);
    const sessionCol = detectSessionColumn(headers);
    const semCol = detectSemesterColumn(headers);
    const majorCol = headers.find((h) => isMajorHeader(h)) || null;

    // Detect dynamic subject type columns (MIC, MDC, AEC, SEC, VAC, custom)
    const subjectTypeCols: Array<{ header: string; subjectType: string }> = [];
    for (const h of headers) {
      if (
        h === rollCol ||
        h === nameCol ||
        h === fatherCol ||
        h === sectionCol ||
        h === sessionCol ||
        h === semCol ||
        h === majorCol
      ) {
        continue;
      }
      const detectedType = detectSubjectTypeForHeader(h, validTypeCodes);
      if (detectedType) {
        subjectTypeCols.push({ header: h, subjectType: detectedType });
        if (!headerMapByType.has(detectedType)) {
          headerMapByType.set(detectedType, new Set());
        }
        headerMapByType.get(detectedType)!.add(h);
      }
    }

    // If the sheet has no explicit Major column, try matching the sheet tab name (great for multi-tab workbooks!)
    const sheetNameMajor = !majorCol ? matchSubjectInPool(sheetName, majorPool) : null;

    for (const rec of records) {
      const rollNumber = rollCol ? normText(rec.data[rollCol]).toUpperCase() : '';
      const studentName = nameCol ? normText(rec.data[nameCol]) : '';
      const fatherName = fatherCol ? normText(rec.data[fatherCol]) : '';
      const section = (sectionCol ? normText(rec.data[sectionCol]) : '') || options.defaultSection || 'A';
      const session = (sessionCol ? normText(rec.data[sessionCol]) : '') || options.defaultSession;
      const semester = (semCol ? normText(rec.data[semCol]) : '') || options.defaultSemester;

      const rawMajor = majorCol ? normText(rec.data[majorCol]) : sheetNameMajor?.subjectName || '';
      const matchedMajor =
        (rawMajor ? matchSubjectInPool(rawMajor, majorPool) : null) ||
        sheetNameMajor ||
        fallbackMajor;

      const selectedSubjects: Record<string, NepSubjectSelectionItem[]> = {};
      const unmatchedSubjectTokens: Array<{ subjectType: string; token: string }> = [];

      for (const colInfo of subjectTypeCols) {
        const cellVal = normText(rec.data[colInfo.header]);
        if (!cellVal || cellVal === '-' || cellVal.toLowerCase() === 'na' || cellVal.toLowerCase() === 'n/a') {
          continue;
        }
        const poolOfType = activeSubjects.filter(
          (s) => String(s.subjectType || '').trim().toUpperCase() === colInfo.subjectType
        );
        const tokens = splitSubjectTokens(cellVal);
        for (const tok of tokens) {
          const hit = matchSubjectInPool(tok, poolOfType) || matchSubjectInPool(tok, activeSubjects);
          if (hit) {
            if (!selectedSubjects[colInfo.subjectType]) {
              selectedSubjects[colInfo.subjectType] = [];
            }
            const already = selectedSubjects[colInfo.subjectType].some(
              (x) => x.subjectCode.toUpperCase() === hit.subjectCode.toUpperCase()
            );
            if (!already) {
              selectedSubjects[colInfo.subjectType].push({
                subjectId: hit.id,
                subjectCode: hit.subjectCode,
                subjectName: hit.subjectName,
                subjectType: colInfo.subjectType,
              });
            }
          } else {
            unmatchedSubjectTokens.push({ subjectType: colInfo.subjectType, token: tok });
          }
        }
      }

      allRows.push({
        rowKey: `${sheetName}__${rec.rowNumber}`,
        sheetName,
        rowNumber: rec.rowNumber,
        rollNumber,
        studentName,
        fatherName,
        section,
        session,
        semester,
        rawMajor: rawMajor || (matchedMajor ? matchedMajor.subjectName : ''),
        majorSubjectId: matchedMajor?.id || '',
        majorSubjectCode: matchedMajor?.subjectCode || '',
        majorSubjectName: matchedMajor?.subjectName || '',
        departmentId: matchedMajor?.departmentId || '',
        departmentName: matchedMajor?.departmentName || '',
        selectedSubjects,
        unmatchedSubjectTokens,
        isDuplicateRoll: false,
        valid: false,
      });
    }
  }

  const result = recomputeNepStudentWorkbookStats(
    allRows,
    sheetNamesProcessed,
    totalRowsRead,
    headerMapByType
  );

  return { result, headerMapByType };
}

export function downloadNepStudentTemplate(
  masterSubjects: MasterSubject[],
  subjectTypes: DynamicSubjectType[],
  defaultSession: string,
  defaultSemester: string
): void {
  const activeTypes = subjectTypes
    .filter((t) => t.isActive !== false && t.code.toUpperCase() !== 'MJC')
    .map((t) => t.code.toUpperCase());
  const headers = [
    'Roll Number',
    'Student Name',
    'Father Name',
    'Section',
    'Session',
    'Semester',
    'Major (MJC)',
    ...activeTypes,
  ];

  const activeMajors = masterSubjects.filter(
    (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === 'MJC'
  );
  const sampleMajor1 = activeMajors[0]?.subjectCode || 'AIHC-MJC';
  const sampleMajor2 = activeMajors[1]?.subjectCode || 'HIS-MJC';
  const sampleMajor3 = activeMajors[2]?.subjectCode || 'GEO-MJC';

  const pickSampleForType = (typeCode: string, idx: number): string => {
    const pool = masterSubjects.filter(
      (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === typeCode
    );
    if (pool.length === 0) return '';
    return pool[idx % pool.length].subjectCode;
  };

  const rows: string[][] = [
    [
      '26001',
      'RAHUL KUMAR',
      'RAMESH KUMAR',
      'A',
      defaultSession,
      defaultSemester,
      sampleMajor1,
      ...activeTypes.map((t) => pickSampleForType(t, 0)),
    ],
    [
      '26002',
      'PRIYA KUMARI',
      'SURESH PRASAD',
      'A',
      defaultSession,
      defaultSemester,
      sampleMajor2,
      ...activeTypes.map((t) => pickSampleForType(t, 1)),
    ],
    [
      '26003',
      'AMIT KUMAR',
      'MANOJ KUMAR',
      'A',
      defaultSession,
      defaultSemester,
      sampleMajor3,
      ...activeTypes.map((t) => ''),
    ],
  ];

  const wb = XLSX.utils.book_new();
  const wsStudents = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  wsStudents['!cols'] = headers.map((h) => ({ wch: Math.max(h.length + 5, 16) }));
  XLSX.utils.book_append_sheet(wb, wsStudents, 'NEP Students');

  // Reference sheet with all active subjects
  const refHeaders = ['Subject Type', 'Subject Code', 'Subject Name', 'Department'];
  const refRows = masterSubjects
    .filter((s) => s.isActive !== false)
    .sort(
      (a, b) =>
        String(a.subjectType).localeCompare(String(b.subjectType)) ||
        a.subjectCode.localeCompare(b.subjectCode)
    )
    .map((s) => [s.subjectType, s.subjectCode, s.subjectName, s.departmentName || '']);
  const wsRef = XLSX.utils.aoa_to_sheet([refHeaders, ...refRows]);
  wsRef['!cols'] = [{ wch: 14 }, { wch: 18 }, { wch: 36 }, { wch: 34 }];
  XLSX.utils.book_append_sheet(wb, wsRef, 'Subject Master Reference');

  XLSX.writeFile(wb, `NEP_Subject_Update_Students_Template_${defaultSession}_${defaultSemester.replace(/\s+/g, '_')}.xlsx`);
}

export function exportNepStudentsExcel(
  enrollments: NepStudentEnrollment[],
  subjectTypes: DynamicSubjectType[],
  filename = 'NEP_Subject_Update_Students_Roster.xlsx'
): void {
  const nonMajorTypes = subjectTypes
    .filter((t) => t.isActive !== false && t.code.toUpperCase() !== 'MJC')
    .map((t) => t.code.toUpperCase());

  const headers = [
    'Roll Number',
    'Student Name',
    'Father Name',
    'Section',
    'Session',
    'Semester',
    'Department',
    'Major Code',
    'Major Name',
    'Status',
    ...nonMajorTypes,
  ];

  const rows = enrollments.map((s) => [
    sanitizeSpreadsheetCell(s.rollNumber),
    sanitizeSpreadsheetCell(s.studentName),
    sanitizeSpreadsheetCell(s.fatherName || ''),
    sanitizeSpreadsheetCell(s.section || ''),
    sanitizeSpreadsheetCell(s.session),
    sanitizeSpreadsheetCell(s.semester),
    sanitizeSpreadsheetCell(s.departmentName || ''),
    sanitizeSpreadsheetCell(s.majorSubjectCode),
    sanitizeSpreadsheetCell(s.majorSubjectName),
    sanitizeSpreadsheetCell(s.subjectUpdateStatus),
    ...nonMajorTypes.map((t) =>
      sanitizeSpreadsheetCell(
        (s.selectedSubjects?.[t] || []).map((item) => item.subjectCode).join(', ')
      )
    ),
  ]);

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(h.length + 4, 15) }));
  XLSX.utils.book_append_sheet(wb, ws, 'Major-wise Roster');
  XLSX.writeFile(wb, filename);
}
