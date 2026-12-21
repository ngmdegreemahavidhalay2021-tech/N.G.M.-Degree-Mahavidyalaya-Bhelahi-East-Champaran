import * as XLSX from 'xlsx';
import type { PracticalSubject } from '../types';
import { matchPracticalSubject } from './practicalSubjectMatcher';

export interface ParsedPracticalUploadRow {
  id: string;
  serialNo: number | string;
  studentName: string;
  rollNumber: string;
  rawSubject: string;
  normalizedSubject: string;
  fatherName: string;
  section: string;
  sheetName?: string;
  subjectSource?: 'column' | 'sheet' | 'fallback' | 'manual';
  hasError: boolean;
  errorMessage?: string;
  isDuplicate?: boolean;
  isDuplicateInFile?: boolean;
  isExistingUpdate?: boolean;
  isUnknownSubject?: boolean;
}

export interface DetectedPracticalSheetInfo {
  sheetName: string;
  headerRowNumber: number; // 1-indexed for UI display
  rowsFound: number;
  subjectSource: 'column' | 'sheet' | 'fallback' | 'missing';
  detectedColumns: {
    roll?: string;
    name?: string;
    subject?: string;
    father?: string;
    section?: string;
    sn?: string;
  };
  usedContentInference: boolean;
}

export interface PracticalUploadParseResult {
  rows: ParsedPracticalUploadRow[];
  sheetsProcessed: DetectedPracticalSheetInfo[];
  skippedSheets: string[];
  warnings: string[];
  error?: string;
}

export interface PracticalUploadSummary {
  totalRows: number;
  validCount: number;
  errorCount: number;
  duplicateInFileCount: number;
  existingUpdateCount: number;
  subjectCounts: Array<{ subject: string; count: number }>;
  unmatchedSubjects: Array<{ rawSubject: string; count: number }>;
}

const SKIP_SHEET_PATTERNS = /^(instruction|instructions|readme|guide|help|summary|overview|index|reference|legend|template info|notes|sheet_info)/i;
const FOOTER_ROW_PATTERNS = /^(total|grand\s*total|sub\s*total|signature|sign\.?|prepared\s*by|verified\s*by|principal|hod|note\s*:|page\s*\d+|end\s*of\s*list)/i;

function normalizeHeader(cell: unknown): string {
  return String(cell ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[._:/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function cleanCell(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') {
    // Avoid scientific notation for long numeric roll numbers like 241010203045
    return Number.isInteger(cell) ? String(cell) : String(cell).trim();
  }
  return String(cell).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

interface ColumnMap {
  rollIdx: number;
  nameIdx: number;
  subjIdx: number;
  fatherIdx: number;
  secIdx: number;
  snIdx: number;
  score: number;
}

function scoreRollHeader(h: string): number {
  if (!h) return 0;
  if (/(serial|sr\b|sl\b|^sn$|^s\s*no$)/.test(h)) return 0;
  if (/(univ|university|exam)\s*roll/.test(h)) return 10;
  if (/^roll\s*(no|num|number|id)?$/.test(h)) return 10;
  if (/\broll\b/.test(h)) return 9;
  if (/^r\s*no$/.test(h)) return 8;
  if (/(registration|reg)\s*(no|num|number|id)?/.test(h) && !/date|fee|status/.test(h)) return 6;
  if (/(enrol|enrollment|enrolment)\s*(no|num|number|id)?/.test(h)) return 6;
  if (/(candidate|student)\s*id/.test(h)) return 5;
  return 0;
}

function scoreNameHeader(h: string): number {
  if (!h) return 0;
  if (/(father|mother|husband|guardian|parent|college|school|institute|dept|department|subject|paper|course|teacher|examiner|incharge|faculty|signature|branch|stream|program)/.test(h)) {
    return 0;
  }
  if (/^(student|candidate|applicant)\s*name$/.test(h)) return 10;
  if (/^name\s*of\s*(the\s*)?(student|candidate|applicant)$/.test(h)) return 10;
  if (/^(full\s*name|learner\s*name|pupil\s*name)$/.test(h)) return 9;
  if (/\b(student|candidate|applicant)\b.*\bname\b|\bname\b.*\b(student|candidate|applicant)\b/.test(h)) return 9;
  if (/^name$/.test(h)) return 8;
  if (/\bname\b/.test(h)) return 5;
  return 0;
}

function scoreSubjectHeader(h: string): number {
  if (!h) return 0;
  if (/(subject|sub)\s*(type|category|group|teacher|incharge)/.test(h)) return 0;
  if (/^practical\s*subject/.test(h)) return 10;
  if (/^subject(\s*name)?$/.test(h)) return 10;
  if (/\bpractical\b/.test(h) && !/(marks|date|time|room|exam|file|copy|status|total)/.test(h)) return 9;
  if (/^(major|mjc|mic|mdc|honours|hons|honors|discipline)(\s*(subject|paper|name|sub))?$/.test(h)) return 8;
  if (/\b(major|mjc|mic|mdc|honours|hons|honors|discipline)\b/.test(h) && !/(code|type|marks|sem)/.test(h)) return 7;
  if (/^sub(\s*name)?$/.test(h)) return 7;
  if (/\bsubject\b/.test(h) && !/code/.test(h)) return 8;
  if (/^(paper|course)(\s*name)?$/.test(h)) return 5;
  if (/\bsubject\s*code\b/.test(h)) return 4;
  return 0;
}

function scoreFatherHeader(h: string): number {
  if (!h) return 0;
  if (/(father|fathers|father's|\bf\s*name\b|fname|guardian|parent)/.test(h)) return 9;
  return 0;
}

function scoreSectionHeader(h: string): number {
  if (!h) return 0;
  if (/^(section|class\s*section|batch|group|sec\.?)$/.test(h)) return 9;
  if (/\b(section|batch)\b/.test(h)) return 7;
  return 0;
}

function scoreSnHeader(h: string): number {
  if (!h) return 0;
  if (/^(sn|s\s*no|sr|sr\s*no|sl|sl\s*no|serial|serial\s*no|sno|slno|#)$/.test(h)) return 9;
  if (/\b(serial|s\s*no|sr\s*no|sl\s*no)\b/.test(h)) return 7;
  return 0;
}

function detectColumnsFromHeaderRow(row: unknown[]): ColumnMap {
  const best: ColumnMap = {
    rollIdx: -1,
    nameIdx: -1,
    subjIdx: -1,
    fatherIdx: -1,
    secIdx: -1,
    snIdx: -1,
    score: 0,
  };

  let rollScore = 0;
  let nameScore = 0;
  let subjScore = 0;
  let fatherScore = 0;
  let secScore = 0;
  let snScore = 0;

  row.forEach((cell, idx) => {
    const h = normalizeHeader(cell);
    if (!h) return;

    const rS = scoreRollHeader(h);
    const nS = scoreNameHeader(h);
    const sbS = scoreSubjectHeader(h);
    const fS = scoreFatherHeader(h);
    const scS = scoreSectionHeader(h);
    const snS = scoreSnHeader(h);

    if (rS > rollScore) {
      rollScore = rS;
      best.rollIdx = idx;
    }
    if (nS > nameScore) {
      nameScore = nS;
      best.nameIdx = idx;
    }
    if (sbS > subjScore) {
      subjScore = sbS;
      best.subjIdx = idx;
    }
    if (fS > fatherScore) {
      fatherScore = fS;
      best.fatherIdx = idx;
    }
    if (scS > secScore) {
      secScore = scS;
      best.secIdx = idx;
    }
    if (snS > snScore) {
      snScore = snS;
      best.snIdx = idx;
    }
  });

  // Avoid column collision between nameIdx and subjectIdx / fatherIdx / rollIdx
  if (best.subjIdx !== -1 && best.subjIdx === best.nameIdx) {
    if (subjScore >= nameScore) best.nameIdx = -1;
    else best.subjIdx = -1;
  }
  if (best.rollIdx !== -1 && best.rollIdx === best.nameIdx) {
    if (rollScore >= nameScore) best.nameIdx = -1;
    else best.rollIdx = -1;
  }
  if (best.secIdx !== -1 && best.secIdx === best.subjIdx) {
    best.secIdx = -1;
  }

  // Count distinct matched roles strongly so single-cell banner rows never win
  const rolesMatched =
    (best.rollIdx !== -1 ? 1 : 0) +
    (best.nameIdx !== -1 ? 1 : 0) +
    (best.subjIdx !== -1 ? 1 : 0) +
    (best.fatherIdx !== -1 ? 1 : 0) +
    (best.secIdx !== -1 ? 1 : 0) +
    (best.snIdx !== -1 ? 1 : 0);

  best.score = rolesMatched * 20 + rollScore + nameScore + subjScore + fatherScore + secScore + snScore;
  // Require at least 2 roles or 1 high-confidence core column
  if (rolesMatched === 1 && rollScore < 9 && nameScore < 9 && subjScore < 9) {
    best.score = 0;
  }

  return best;
}

function findBestHeaderRow(matrix: unknown[][]): { headerRowIdx: number; colMap: ColumnMap } {
  let bestIdx = -1;
  let bestMap: ColumnMap = {
    rollIdx: -1,
    nameIdx: -1,
    subjIdx: -1,
    fatherIdx: -1,
    secIdx: -1,
    snIdx: -1,
    score: 0,
  };

  const scanLimit = Math.min(18, matrix.length);
  for (let i = 0; i < scanLimit; i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const nonEmptyCount = row.filter((c) => cleanCell(c).length > 0).length;
    if (nonEmptyCount < 2) continue;

    const map = detectColumnsFromHeaderRow(row);
    // Prefer higher score; if tied, prefer earlier row with more non-empty header cells
    if (map.score > bestMap.score) {
      bestMap = map;
      bestIdx = i;
    }
  }

  return { headerRowIdx: bestIdx, colMap: bestMap };
}

function inferMissingColumnsFromContent(
  dataRows: unknown[][],
  existing: ColumnMap,
  practicalSubjects: PracticalSubject[]
): { colMap: ColumnMap; usedInference: boolean } {
  const sample = dataRows
    .filter((r) => Array.isArray(r) && r.some((c) => cleanCell(c).length > 0))
    .slice(0, 25);
  if (sample.length === 0) return { colMap: existing, usedInference: false };

  const maxCols = sample.reduce((max, r) => Math.max(max, r.length), 0);
  const taken = new Set(
    [existing.rollIdx, existing.nameIdx, existing.subjIdx, existing.fatherIdx, existing.secIdx, existing.snIdx].filter(
      (i) => i >= 0
    )
  );

  const result: ColumnMap = { ...existing };
  let usedInference = false;

  // 1. Infer Subject column if missing (highest priority if any col matches known practicalSubjects)
  if (result.subjIdx === -1 && practicalSubjects.length > 0) {
    let bestCol = -1;
    let bestHits = 0;
    for (let c = 0; c < maxCols; c++) {
      if (taken.has(c)) continue;
      let nonEmpty = 0;
      let matched = 0;
      for (const r of sample) {
        const val = cleanCell(r[c]);
        if (!val) continue;
        nonEmpty++;
        if (matchPracticalSubject(val, practicalSubjects)) matched++;
      }
      if (nonEmpty > 0 && matched >= Math.max(1, Math.ceil(nonEmpty * 0.4)) && matched > bestHits) {
        bestHits = matched;
        bestCol = c;
      }
    }
    if (bestCol !== -1) {
      result.subjIdx = bestCol;
      taken.add(bestCol);
      usedInference = true;
    }
  }

  // 2. Infer Roll Number column if missing (alphanumeric/numeric IDs, length 4..24, high uniqueness)
  if (result.rollIdx === -1) {
    let bestCol = -1;
    let bestScore = 0;
    for (let c = 0; c < maxCols; c++) {
      if (taken.has(c)) continue;
      const vals = sample.map((r) => cleanCell(r[c])).filter(Boolean);
      if (vals.length === 0) continue;
      const idLike = vals.filter((v) => {
        if (v.length < 4 || v.length > 26) return false;
        if (/\s{2,}/.test(v)) return false;
        if (/^\d{1,3}$/.test(v)) return false; // likely serial number
        return /\d/.test(v) && /^[A-Za-z0-9/\-_.\s]+$/.test(v);
      }).length;
      const uniqueRatio = new Set(vals.map((v) => v.toUpperCase())).size / vals.length;
      const colScore = (idLike / vals.length) * 10 + uniqueRatio * 3;
      if (idLike >= Math.max(1, Math.ceil(vals.length * 0.5)) && colScore > bestScore) {
        bestScore = colScore;
        bestCol = c;
      }
    }
    if (bestCol !== -1) {
      result.rollIdx = bestCol;
      taken.add(bestCol);
      usedInference = true;
    }
  }

  // 3. Infer Student Name column if missing (alphabetic strings length 3..50, spaces allowed)
  if (result.nameIdx === -1) {
    let bestCol = -1;
    let bestScore = 0;
    for (let c = 0; c < maxCols; c++) {
      if (taken.has(c)) continue;
      const vals = sample.map((r) => cleanCell(r[c])).filter(Boolean);
      if (vals.length === 0) continue;
      const nameLike = vals.filter((v) => {
        if (v.length < 3 || v.length > 55) return false;
        if (/\d/.test(v)) return false;
        if (FOOTER_ROW_PATTERNS.test(v)) return false;
        return /^[A-Za-z][A-Za-z.\s'-]+$/.test(v);
      }).length;
      const avgWords =
        vals.reduce((sum, v) => sum + v.split(/\s+/).filter(Boolean).length, 0) / vals.length;
      const colScore = (nameLike / vals.length) * 10 + Math.min(avgWords, 3);
      if (nameLike >= Math.max(1, Math.ceil(vals.length * 0.5)) && colScore > bestScore) {
        bestScore = colScore;
        bestCol = c;
      }
    }
    if (bestCol !== -1) {
      result.nameIdx = bestCol;
      taken.add(bestCol);
      usedInference = true;
    }
  }

  return { colMap: result, usedInference };
}

function isLikelyRepeatedHeaderOrFooter(
  rawRoll: string,
  rawName: string,
  rawSubj: string,
  rawSn = ''
): boolean {
  const combined = `${rawRoll} ${rawName} ${rawSubj}`.trim();
  if (!combined) return true;
  if (
    FOOTER_ROW_PATTERNS.test(rawSn) ||
    FOOTER_ROW_PATTERNS.test(rawRoll) ||
    FOOTER_ROW_PATTERNS.test(rawName)
  ) {
    return true;
  }

  const nr = normalizeHeader(rawRoll);
  const nn = normalizeHeader(rawName);
  const ns = normalizeHeader(rawSubj);
  const headerHit =
    (scoreRollHeader(nr) >= 8 && (scoreNameHeader(nn) >= 8 || scoreSubjectHeader(ns) >= 8)) ||
    (scoreNameHeader(nn) >= 9 && scoreSubjectHeader(ns) >= 9);
  return headerHit;
}

export function revalidatePracticalUploadRows(
  rows: ParsedPracticalUploadRow[],
  practicalSubjects: PracticalSubject[],
  existingPaperRolls: Set<string>
): ParsedPracticalUploadRow[] {
  const seenInFile = new Set<string>();

  return rows.map((row) => {
    const cleanRoll = row.rollNumber.trim().toUpperCase();
    const cleanName = row.studentName.trim();
    const candidateSubj = (row.normalizedSubject || row.rawSubject || '').trim();
    const matchedSubj = matchPracticalSubject(candidateSubj, practicalSubjects);

    let hasError = false;
    let errorMessage = '';
    let isDuplicate = false;
    let isDuplicateInFile = false;
    let isExistingUpdate = false;
    let isUnknownSubject = false;

    if (!cleanRoll) {
      hasError = true;
      errorMessage = 'Missing roll number';
    } else if (!cleanName) {
      hasError = true;
      errorMessage = 'Missing student name';
    } else if (!candidateSubj) {
      hasError = true;
      isUnknownSubject = true;
      errorMessage = 'Missing practical subject';
    } else if (!matchedSubj) {
      hasError = true;
      isUnknownSubject = true;
      errorMessage = `Unmatched subject: "${candidateSubj}"`;
    } else if (seenInFile.has(cleanRoll)) {
      hasError = true;
      isDuplicate = true;
      isDuplicateInFile = true;
      errorMessage = 'Duplicate roll number in file';
    } else if (existingPaperRolls.has(cleanRoll)) {
      isDuplicate = true;
      isExistingUpdate = true;
      errorMessage = 'Already enrolled (will update)';
    }

    if (cleanRoll) {
      seenInFile.add(cleanRoll);
    }

    return {
      ...row,
      normalizedSubject: matchedSubj ? matchedSubj.name : candidateSubj.toUpperCase(),
      hasError,
      errorMessage: errorMessage || undefined,
      isDuplicate,
      isDuplicateInFile,
      isExistingUpdate,
      isUnknownSubject,
    };
  });
}

export function summarizePracticalUpload(rows: ParsedPracticalUploadRow[]): PracticalUploadSummary {
  let validCount = 0;
  let errorCount = 0;
  let duplicateInFileCount = 0;
  let existingUpdateCount = 0;
  const subjMap = new Map<string, number>();
  const unmatchedMap = new Map<string, number>();

  for (const r of rows) {
    if (r.hasError) {
      errorCount++;
      if (r.isDuplicateInFile) duplicateInFileCount++;
      if (r.isUnknownSubject) {
        const key = (r.rawSubject || '(Blank Subject)').trim();
        unmatchedMap.set(key, (unmatchedMap.get(key) || 0) + 1);
      }
    } else {
      validCount++;
      if (r.isExistingUpdate) existingUpdateCount++;
      const sKey = r.normalizedSubject.trim().toUpperCase();
      subjMap.set(sKey, (subjMap.get(sKey) || 0) + 1);
    }
  }

  const subjectCounts = Array.from(subjMap.entries())
    .map(([subject, count]) => ({ subject, count }))
    .sort((a, b) => a.subject.localeCompare(b.subject));

  const unmatchedSubjects = Array.from(unmatchedMap.entries())
    .map(([rawSubject, count]) => ({ rawSubject, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalRows: rows.length,
    validCount,
    errorCount,
    duplicateInFileCount,
    existingUpdateCount,
    subjectCounts,
    unmatchedSubjects,
  };
}

/**
 * Pure workbook parser (accepts ArrayBuffer/Uint8Array) so both browser uploads
 * and Node unit tests can invoke the exact same logic.
 */
export function parsePracticalStudentWorkbook(
  data: ArrayBuffer | Uint8Array,
  practicalSubjects: PracticalSubject[],
  options?: {
    existingPaperRolls?: Set<string>;
    fallbackSubjectName?: string;
  }
): PracticalUploadParseResult {
  const existingPaperRolls = options?.existingPaperRolls ?? new Set<string>();
  const fallbackSubjectName = (options?.fallbackSubjectName || '').trim();
  const fallbackMatched = fallbackSubjectName
    ? matchPracticalSubject(fallbackSubjectName, practicalSubjects)
    : null;

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(data, { type: 'array', raw: false });
  } catch (err: any) {
    return {
      rows: [],
      sheetsProcessed: [],
      skippedSheets: [],
      warnings: [],
      error: `Could not read spreadsheet: ${err?.message || 'Unsupported or corrupted file.'}`,
    };
  }

  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    return {
      rows: [],
      sheetsProcessed: [],
      skippedSheets: [],
      warnings: [],
      error: 'The selected spreadsheet contains no worksheets.',
    };
  }

  const allRawRows: ParsedPracticalUploadRow[] = [];
  const sheetsProcessed: DetectedPracticalSheetInfo[] = [];
  const skippedSheets: string[] = [];
  const warnings: string[] = [];
  let rowUid = 1;

  for (const sheetName of wb.SheetNames) {
    // Skip obvious instruction/summary tabs when other sheets exist
    if (wb.SheetNames.length > 1 && SKIP_SHEET_PATTERNS.test(sheetName.trim())) {
      skippedSheets.push(`${sheetName} (instruction/summary tab)`);
      continue;
    }

    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const matrix: unknown[][] = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    if (!matrix || matrix.length === 0) {
      skippedSheets.push(`${sheetName} (empty)`);
      continue;
    }

    const { headerRowIdx, colMap: initialColMap } = findBestHeaderRow(matrix);
    const hasHeaderRow = headerRowIdx !== -1 && initialColMap.score >= 25;
    const dataStartIdx = hasHeaderRow ? headerRowIdx + 1 : 0;
    const dataSlice = matrix.slice(dataStartIdx);

    if (dataSlice.length === 0) {
      skippedSheets.push(`${sheetName} (no data rows)`);
      continue;
    }

    const { colMap, usedInference } = inferMissingColumnsFromContent(
      dataSlice,
      hasHeaderRow
        ? initialColMap
        : { rollIdx: -1, nameIdx: -1, subjIdx: -1, fatherIdx: -1, secIdx: -1, snIdx: -1, score: 0 },
      practicalSubjects
    );

    if (colMap.rollIdx === -1 && colMap.nameIdx === -1) {
      skippedSheets.push(`${sheetName} (no student columns detected)`);
      continue;
    }

    if (colMap.rollIdx === -1 || colMap.nameIdx === -1) {
      warnings.push(
        `Sheet "${sheetName}": ${colMap.rollIdx === -1 ? 'Roll No' : 'Student Name'} column was not clearly detected — please verify preview rows.`
      );
    }

    const sheetMatchedSubj = matchPracticalSubject(sheetName, practicalSubjects);
    const headerRow = hasHeaderRow ? matrix[headerRowIdx] : [];
    const headerLabel = (idx: number) =>
      idx >= 0 ? cleanCell(headerRow[idx]) || `Col ${idx + 1}` : undefined;

    let sheetRowsCount = 0;
    let subjectSource: DetectedPracticalSheetInfo['subjectSource'] =
      colMap.subjIdx !== -1
        ? 'column'
        : sheetMatchedSubj
        ? 'sheet'
        : fallbackMatched
        ? 'fallback'
        : 'missing';

    if (subjectSource === 'missing') {
      warnings.push(
        `Sheet "${sheetName}": No Subject column found and sheet tab name did not match a practical subject. Choose a Default Subject above or assign rows in preview.`
      );
    }

    for (let i = 0; i < dataSlice.length; i++) {
      const row = dataSlice[i];
      if (!Array.isArray(row) || row.every((c) => cleanCell(c).length === 0)) continue;

      const rawRoll = colMap.rollIdx >= 0 ? cleanCell(row[colMap.rollIdx]) : '';
      const rawName = colMap.nameIdx >= 0 ? cleanCell(row[colMap.nameIdx]) : '';
      const cellSubj = colMap.subjIdx >= 0 ? cleanCell(row[colMap.subjIdx]) : '';
      const rawFather = colMap.fatherIdx >= 0 ? cleanCell(row[colMap.fatherIdx]) : '';
      const rawSec = colMap.secIdx >= 0 ? cleanCell(row[colMap.secIdx]) : 'A';
      const rawSn = colMap.snIdx >= 0 ? cleanCell(row[colMap.snIdx]) : '';

      if (isLikelyRepeatedHeaderOrFooter(rawRoll, rawName, cellSubj, rawSn)) continue;
      if (!rawRoll && !rawName && !cellSubj) continue;

      // Determine subject with smart fallback chain: column -> sheet tab -> user fallback
      let effectiveRawSubj = cellSubj;
      let effectiveSource: ParsedPracticalUploadRow['subjectSource'] = 'column';
      if (!effectiveRawSubj) {
        if (sheetMatchedSubj) {
          effectiveRawSubj = sheetMatchedSubj.name;
          effectiveSource = 'sheet';
        } else if (fallbackMatched) {
          effectiveRawSubj = fallbackMatched.name;
          effectiveSource = 'fallback';
        } else {
          effectiveRawSubj = '';
          effectiveSource = 'column';
        }
      }

      const matched = effectiveRawSubj
        ? matchPracticalSubject(effectiveRawSubj, practicalSubjects)
        : null;

      allRawRows.push({
        id: `prow_${rowUid++}_${sheetName.replace(/\W+/g, '_')}`,
        serialNo: rawSn || sheetRowsCount + 1,
        studentName: rawName,
        rollNumber: rawRoll.toUpperCase(),
        rawSubject: effectiveRawSubj || '',
        normalizedSubject: matched ? matched.name : effectiveRawSubj.toUpperCase(),
        fatherName: rawFather,
        section: rawSec || 'A',
        sheetName,
        subjectSource: effectiveSource,
        hasError: false,
      });

      sheetRowsCount++;
    }

    if (sheetRowsCount > 0) {
      sheetsProcessed.push({
        sheetName,
        headerRowNumber: hasHeaderRow ? headerRowIdx + 1 : 0,
        rowsFound: sheetRowsCount,
        subjectSource,
        detectedColumns: {
          roll: headerLabel(colMap.rollIdx),
          name: headerLabel(colMap.nameIdx),
          subject: headerLabel(colMap.subjIdx),
          father: headerLabel(colMap.fatherIdx),
          section: headerLabel(colMap.secIdx),
          sn: headerLabel(colMap.snIdx),
        },
        usedContentInference: usedInference,
      });
    } else {
      skippedSheets.push(`${sheetName} (no student rows after filtering)`);
    }
  }

  if (allRawRows.length === 0) {
    return {
      rows: [],
      sheetsProcessed,
      skippedSheets,
      warnings,
      error:
        'Could not find any student rows in this file. Please ensure the sheet has Roll No. and Student Name columns (and either a Subject column, subject-named tabs, or a selected Default Subject).',
    };
  }

  const validatedRows = revalidatePracticalUploadRows(allRawRows, practicalSubjects, existingPaperRolls);

  return {
    rows: validatedRows,
    sheetsProcessed,
    skippedSheets,
    warnings,
  };
}

export async function parsePracticalStudentExcel(
  file: File,
  practicalSubjects: PracticalSubject[],
  options?: {
    existingPaperRolls?: Set<string>;
    fallbackSubjectName?: string;
  }
): Promise<PracticalUploadParseResult> {
  const buffer = await file.arrayBuffer();
  return parsePracticalStudentWorkbook(buffer, practicalSubjects, options);
}
