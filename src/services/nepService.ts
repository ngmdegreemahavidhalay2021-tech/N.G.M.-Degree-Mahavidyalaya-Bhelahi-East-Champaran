import { invalidateCrossModuleCaches } from '../lib/cacheInvalidation';
import type {
  AllowedSubjectSummary,
  MajorIncharge,
  MasterSubject,
  NepAndCiaPortalSummary,
  NepEligibilityRule,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
  NepSubjectUpdateForm,
} from '../types';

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

// ==================== PORTAL SUMMARY ====================

export async function fetchNepAndCiaSummary(): Promise<NepAndCiaPortalSummary> {
  const res = await fetch('/api/admin/nep/summary', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ summary: NepAndCiaPortalSummary }>(res);
  return data.summary;
}

// ==================== CENTRAL SUBJECT MASTER ====================

export async function getMasterSubjects(): Promise<MasterSubject[]> {
  const res = await fetch('/api/admin/nep/master-subjects', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ subjects: MasterSubject[] }>(res);
  return data.subjects || [];
}

export async function saveMasterSubject(
  payload: Partial<MasterSubject>
): Promise<MasterSubject> {
  const res = await fetch('/api/admin/nep/master-subjects', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ subject: MasterSubject }>(res);
  invalidateCrossModuleCaches(['nepMaster', 'nepRules']);
  return data.subject;
}

export async function deleteMasterSubject(id: string): Promise<void> {
  const res = await fetch(`/api/admin/nep/master-subjects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['nepMaster', 'nepRules']);
}

// ==================== MAJOR-WISE NEP ELIGIBILITY CONFIG ====================

export async function getNepEligibilityRules(): Promise<NepEligibilityRule[]> {
  const res = await fetch('/api/admin/nep/eligibility-rules', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ rules: NepEligibilityRule[] }>(res);
  return data.rules || [];
}

export async function saveNepEligibilityRule(payload: {
  id?: string;
  session: string;
  semester: string;
  departmentId: string;
  departmentName?: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  subjectType: string;
  allowedSubjects: AllowedSubjectSummary[];
  minSelect: number;
  maxSelect: number;
  isActive?: boolean;
  notes?: string;
}): Promise<NepEligibilityRule> {
  const res = await fetch('/api/admin/nep/eligibility-rules', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ rule: NepEligibilityRule }>(res);
  invalidateCrossModuleCaches(['nepRules', 'subjectUpdate']);
  return data.rule;
}

export async function deleteNepEligibilityRule(id: string): Promise<void> {
  const res = await fetch(`/api/admin/nep/eligibility-rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['nepRules', 'subjectUpdate']);
}

// ==================== MAJOR INCHARGES ====================

export async function getMajorIncharges(): Promise<MajorIncharge[]> {
  const res = await fetch('/api/admin/nep/major-incharges', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ incharges: MajorIncharge[] }>(res);
  return data.incharges || [];
}

export async function saveMajorIncharge(
  payload: Partial<MajorIncharge> & { regenerateToken?: boolean }
): Promise<MajorIncharge> {
  const res = await fetch('/api/admin/nep/major-incharges', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ incharge: MajorIncharge }>(res);
  invalidateCrossModuleCaches(['majorIncharges']);
  return data.incharge;
}

// ==================== CANONICAL STUDENT NEP PROFILES ====================

export async function getNepStudentEnrollments(filters?: {
  session?: string;
  semester?: string;
  departmentId?: string;
  majorSubjectCode?: string;
}): Promise<NepStudentEnrollment[]> {
  const params = new URLSearchParams();
  if (filters?.session) params.set('session', filters.session);
  if (filters?.semester) params.set('semester', filters.semester);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.majorSubjectCode) params.set('majorSubjectCode', filters.majorSubjectCode);
  const qs = params.toString();
  const res = await fetch(`/api/admin/nep/enrollments${qs ? `?${qs}` : ''}`, {
    headers: getAuthHeaders(),
  });
  const data = await parseApiJson<{ enrollments: NepStudentEnrollment[] }>(res);
  return data.enrollments || [];
}

export async function syncNepStudentEnrollmentsBatch(
  items: Array<{
    rollNumber: string;
    studentName: string;
    fatherName?: string;
    section?: string;
    session: string;
    semester: string;
    departmentId: string;
    departmentName: string;
    majorSubjectId: string;
    majorSubjectCode: string;
    majorSubjectName: string;
    sourceStudentId?: string;
    sourcePaperStudentId?: string;
  }>
): Promise<{ upsertedCount: number; createdCount: number; updatedCount: number }> {
  const res = await fetch('/api/admin/nep/enrollments/sync', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ items }),
  });
  const data = await parseApiJson<{
    upsertedCount: number;
    createdCount: number;
    updatedCount: number;
  }>(res);
  invalidateCrossModuleCaches(['subjectUpdate', 'ciaMarks']);
  return data;
}

// ==================== SUBJECT UPDATE FORMS & SCOPED PORTAL ====================

export async function getSubjectUpdateForms(): Promise<NepSubjectUpdateForm[]> {
  const res = await fetch('/api/admin/nep/subject-update-forms', { headers: getAuthHeaders() });
  const data = await parseApiJson<{ forms: NepSubjectUpdateForm[] }>(res);
  return data.forms || [];
}

export async function saveSubjectUpdateForm(
  payload: Partial<NepSubjectUpdateForm> & { regenerateToken?: boolean }
): Promise<NepSubjectUpdateForm> {
  const res = await fetch('/api/admin/nep/subject-update-forms', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ form: NepSubjectUpdateForm }>(res);
  invalidateCrossModuleCaches(['subjectUpdate']);
  return data.form;
}

export async function saveSubjectUpdateSelectionsAdmin(
  formId: string,
  actionMode: 'draft' | 'submit' | 'verify',
  entries: Array<{
    nepEnrollmentId: string;
    allocations: Record<string, NepSubjectSelectionItem[]>;
  }>
): Promise<{ savedCount: number; mismatchFlaggedCount: number; form: NepSubjectUpdateForm }> {
  const res = await fetch(
    `/api/admin/nep/subject-update-forms/${encodeURIComponent(formId)}/save`,
    {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ actionMode, entries }),
    }
  );
  const data = await parseApiJson<{
    savedCount: number;
    mismatchFlaggedCount: number;
    form: NepSubjectUpdateForm;
  }>(res);
  invalidateCrossModuleCaches(['subjectUpdate', 'ciaMarks']);
  return data;
}

export async function unlockSubjectUpdateFormAdmin(
  formId: string,
  rollNumbers?: string[]
): Promise<void> {
  const res = await fetch(
    `/api/admin/nep/subject-update-forms/${encodeURIComponent(formId)}/unlock`,
    {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ rollNumbers }),
    }
  );
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['subjectUpdate']);
}

export async function fetchPublicSubjectUpdateByToken(token: string): Promise<{
  form: NepSubjectUpdateForm;
  students: NepStudentEnrollment[];
  rules: NepEligibilityRule[];
}> {
  const res = await fetch(`/api/incharge/subject-update/${encodeURIComponent(token)}`);
  return parseApiJson<{
    form: NepSubjectUpdateForm;
    students: NepStudentEnrollment[];
    rules: NepEligibilityRule[];
  }>(res);
}

export async function savePublicSubjectUpdateByToken(
  token: string,
  actionMode: 'draft' | 'submit' | 'verify',
  entries: Array<{
    nepEnrollmentId: string;
    allocations: Record<string, NepSubjectSelectionItem[]>;
  }>
): Promise<{ savedCount: number; mismatchFlaggedCount: number; form: NepSubjectUpdateForm }> {
  const res = await fetch(
    `/api/incharge/subject-update/${encodeURIComponent(token)}/save`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionMode, entries }),
    }
  );
  return parseApiJson<{
    savedCount: number;
    mismatchFlaggedCount: number;
    form: NepSubjectUpdateForm;
  }>(res);
}
