import * as XLSX from 'xlsx';
import { invalidateCrossModuleCaches } from '../lib/cacheInvalidation';
import { sanitizeSpreadsheetCell } from '../lib/spreadsheetSanitize';
import type {
  CiaForm,
  CiaMarkRecord,
  NepEligibilityRule,
  NepStudentEnrollment,
} from '../types';

export interface CiaGatedSubjectInfo {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  subjectType: string;
  isAllowedForStudent: boolean;
  lockReason?: string;
}

export interface CiaPortalPayload {
  form: CiaForm;
  students: NepStudentEnrollment[];
  rules: NepEligibilityRule[];
  marks: CiaMarkRecord[];
  gatingByStudent: Record<
    string,
    {
      isSubjectUpdateSubmitted: boolean;
      confirmedSubjects: CiaGatedSubjectInfo[];
      lockMessage: string;
    }
  >;
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('admin_session_token') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Unexpected server response (${res.status}). Please retry.`);
  }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ngm-admin-session-expired', {
          detail: { message: data?.message || 'Your administrator session has expired. Please sign in again.' },
        })
      );
    }
    throw new Error(data?.message || data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

// ==================== ADMIN CIA FORM & MARKS API ====================

export async function getCiaForms(): Promise<CiaForm[]> {
  const res = await fetch('/api/admin/cia/forms', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ forms: CiaForm[] }>(res);
  return data.forms || [];
}

export async function saveCiaForm(
  payload: Partial<CiaForm> & { regenerateToken?: boolean }
): Promise<CiaForm> {
  const res = await fetch('/api/admin/cia/forms', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ form: CiaForm }>(res);
  invalidateCrossModuleCaches(['ciaMarks']);
  return data.form;
}

export async function getCiaFormDetailsAdmin(formId: string): Promise<CiaPortalPayload> {
  const res = await fetch(`/api/admin/cia/forms/${encodeURIComponent(formId)}/details`, {
    headers: getAuthHeaders(),
  });
  return parseApiJson<CiaPortalPayload>(res);
}

export async function saveCiaMarksAdmin(
  formId: string,
  entries: Array<{
    nepEnrollmentId?: string;
    rollNumber: string;
    subjectId?: string;
    subjectCode: string;
    subjectName?: string;
    subjectType?: string;
    marksObtained: number | null;
    isPresent: boolean;
    remarks?: string;
  }>,
  finalSubmit = false
): Promise<{
  savedCount: number;
  rejectedCount: number;
  rejectedReasons: string[];
  form: CiaForm;
}> {
  const res = await fetch(`/api/admin/cia/forms/${encodeURIComponent(formId)}/marks`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ entries, finalSubmit }),
  });
  const data = await parseApiJson<{
    savedCount: number;
    rejectedCount: number;
    rejectedReasons: string[];
    form: CiaForm;
  }>(res);
  invalidateCrossModuleCaches(['ciaMarks']);
  return data;
}

export async function unlockCiaFormAdmin(formId: string, reason?: string): Promise<CiaForm> {
  const res = await fetch(`/api/admin/cia/forms/${encodeURIComponent(formId)}/unlock`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ reason }),
  });
  const data = await parseApiJson<{ form: CiaForm }>(res);
  invalidateCrossModuleCaches(['ciaMarks']);
  return data.form;
}

export async function getCiaMarksReport(filters?: {
  session?: string;
  semester?: string;
  departmentId?: string;
  majorSubjectCode?: string;
  subjectType?: string;
  subjectCode?: string;
}): Promise<CiaMarkRecord[]> {
  const params = new URLSearchParams();
  if (filters?.session) params.set('session', filters.session);
  if (filters?.semester) params.set('semester', filters.semester);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.majorSubjectCode) params.set('majorSubjectCode', filters.majorSubjectCode);
  if (filters?.subjectType) params.set('subjectType', filters.subjectType);
  if (filters?.subjectCode) params.set('subjectCode', filters.subjectCode);
  const qs = params.toString();
  const res = await fetch(`/api/admin/cia/marks/report${qs ? `?${qs}` : ''}`, {
    headers: getAuthHeaders(),
  });
  const data = await parseApiJson<{ marks: CiaMarkRecord[] }>(res);
  return data.marks || [];
}

// ==================== PUBLIC / INCHARGE SCOPED CIA PORTAL ====================

export async function fetchPublicCiaByToken(token: string): Promise<CiaPortalPayload> {
  const res = await fetch(`/api/incharge/cia/${encodeURIComponent(token)}`);
  return parseApiJson<CiaPortalPayload>(res);
}

export async function savePublicCiaMarksByToken(
  token: string,
  entries: Array<{
    nepEnrollmentId?: string;
    rollNumber: string;
    subjectId?: string;
    subjectCode: string;
    subjectName?: string;
    subjectType?: string;
    marksObtained: number | null;
    isPresent: boolean;
    remarks?: string;
  }>,
  finalSubmit = false
): Promise<{
  savedCount: number;
  rejectedCount: number;
  rejectedReasons: string[];
  form: CiaForm;
}> {
  const res = await fetch(`/api/incharge/cia/${encodeURIComponent(token)}/marks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries, finalSubmit }),
  });
  return parseApiJson<{
    savedCount: number;
    rejectedCount: number;
    rejectedReasons: string[];
    form: CiaForm;
  }>(res);
}

// ==================== CIA EXCEL TEMPLATE, EXPORT & IMPORT ====================

export function exportCiaMarksExcel(
  form: CiaForm,
  students: NepStudentEnrollment[],
  marks: CiaMarkRecord[],
  gatingByStudent: CiaPortalPayload['gatingByStudent'],
  collegeName: string,
  templateOnly = false
): void {
  const markMap = new Map<string, CiaMarkRecord>();
  marks.forEach((m) => {
    markMap.set(`${m.rollNumber.toUpperCase()}__${m.subjectCode.toUpperCase()}`, m);
  });

  const rows: any[] = [];
  let sn = 1;

  for (const std of students) {
    const gate = gatingByStudent[std.id];
    const subjects = gate?.confirmedSubjects || [];

    if (!gate?.isSubjectUpdateSubmitted || subjects.length === 0) {
      rows.push({
        'SN.': sn++,
        Session: sanitizeSpreadsheetCell(form.session),
        Semester: sanitizeSpreadsheetCell(form.semester),
        'Major Subject': sanitizeSpreadsheetCell(`${form.majorSubjectName} (${form.majorSubjectCode})`),
        'Roll Number': sanitizeSpreadsheetCell(std.rollNumber),
        'Student Name': sanitizeSpreadsheetCell(std.studentName),
        'Subject Type': '-',
        'Subject Code': '-',
        'Subject Name': '-',
        'Subject Update Status': 'PENDING (Please fill Subject Update first.)',
        'Full Marks': form.maxMarks,
        Attendance: '',
        'CIA Marks': '',
        Result: 'LOCKED',
        Remarks: 'Please fill Subject Update first.',
      });
      continue;
    }

    for (const subj of subjects) {
      if (
        form.targetSubjectCode &&
        subj.subjectCode.toUpperCase() !== form.targetSubjectCode.toUpperCase()
      ) {
        continue;
      }
      const existing = markMap.get(
        `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`
      );
      rows.push({
        'SN.': sn++,
        Session: sanitizeSpreadsheetCell(form.session),
        Semester: sanitizeSpreadsheetCell(form.semester),
        'Major Subject': sanitizeSpreadsheetCell(`${form.majorSubjectName} (${form.majorSubjectCode})`),
        'Roll Number': sanitizeSpreadsheetCell(std.rollNumber),
        'Student Name': sanitizeSpreadsheetCell(std.studentName),
        'Subject Type': sanitizeSpreadsheetCell(subj.subjectType),
        'Subject Code': sanitizeSpreadsheetCell(subj.subjectCode),
        'Subject Name': sanitizeSpreadsheetCell(subj.subjectName),
        'Subject Update Status': std.subjectUpdateStatus.toUpperCase(),
        'Full Marks': form.maxMarks,
        Attendance: templateOnly ? 'PRESENT' : existing ? (existing.isPresent ? 'PRESENT' : 'ABSENT') : 'PRESENT',
        'CIA Marks': templateOnly
          ? ''
          : existing
          ? existing.isPresent
            ? existing.marksObtained ?? ''
            : 'AB'
          : '',
        Result: templateOnly ? '' : existing?.resultStatus || 'PENDING',
        Remarks: templateOnly ? '' : sanitizeSpreadsheetCell(existing?.remarks || ''),
      });
    }
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'CIA_Marks');
  const safeName = `${collegeName}_CIA_${form.majorSubjectCode}_${form.session}_${form.semester}`
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `${safeName}${templateOnly ? '_Template' : '_Report'}.xlsx`);
}

export interface ParsedCiaImportRow {
  rollNumber: string;
  subjectCode: string;
  marksObtained: number | null;
  isPresent: boolean;
  remarks: string;
  valid: boolean;
  reason?: string;
}

export async function parseCiaImportExcelFile(
  file: File,
  form: CiaForm,
  students: NepStudentEnrollment[],
  gatingByStudent: CiaPortalPayload['gatingByStudent']
): Promise<ParsedCiaImportRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

  const stdByRoll = new Map<string, NepStudentEnrollment>();
  students.forEach((s) => stdByRoll.set(s.rollNumber.trim().toUpperCase(), s));

  return rawRows.map((raw) => {
    const getCol = (...names: string[]) => {
      for (const n of names) {
        const foundKey = Object.keys(raw).find(
          (k) => k.trim().toLowerCase() === n.toLowerCase()
        );
        if (foundKey !== undefined && String(raw[foundKey]).trim() !== '') {
          return String(raw[foundKey]).trim();
        }
      }
      return '';
    };

    const rollNumber = getCol('Roll Number', 'Roll No', 'Roll', 'rollNumber').toUpperCase();
    const subjectCode = getCol('Subject Code', 'Code', 'subjectCode').toUpperCase();
    const attendanceRaw = getCol('Attendance', 'Status').toUpperCase();
    const marksRaw = getCol('CIA Marks', 'Marks', 'Marks Obtained', 'marksObtained');
    const remarks = getCol('Remarks', 'Note');

    if (!rollNumber || !subjectCode) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: false,
        reason: 'Missing Roll Number or Subject Code.',
      };
    }

    const student = stdByRoll.get(rollNumber);
    if (!student) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: false,
        reason: `Student Roll ${rollNumber} is outside this Major (${form.majorSubjectCode}) scope.`,
      };
    }

    const gate = gatingByStudent[student.id];
    const confirmed = gate?.confirmedSubjects?.find(
      (c) => c.subjectCode.toUpperCase() === subjectCode
    );
    if (!confirmed) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: false,
        reason: 'Please fill Subject Update first. Subject is not confirmed for this candidate.',
      };
    }

    const isAbsent =
      attendanceRaw === 'ABSENT' ||
      attendanceRaw === 'AB' ||
      marksRaw.toUpperCase() === 'AB' ||
      marksRaw.toUpperCase() === 'ABSENT';

    if (isAbsent) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: false,
        remarks,
        valid: true,
      };
    }

    if (marksRaw === '') {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: true,
      };
    }

    if (!form.allowDecimals && marksRaw.includes('.')) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: false,
        reason: 'Decimal marks are disabled on this CIA form.',
      };
    }

    const num = Number(marksRaw);
    if (Number.isNaN(num) || num < 0 || num > form.maxMarks) {
      return {
        rollNumber,
        subjectCode,
        marksObtained: null,
        isPresent: true,
        remarks,
        valid: false,
        reason: `Marks (${marksRaw}) must be between 0 and ${form.maxMarks}.`,
      };
    }

    return {
      rollNumber,
      subjectCode,
      marksObtained: num,
      isPresent: true,
      remarks,
      valid: true,
    };
  });
}
