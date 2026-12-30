import { invalidateCrossModuleCaches } from '../lib/cacheInvalidation';
import {
  dispatchAdminSessionExpired,
  getAdminAuthHeaders,
} from '../lib/adminSession';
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

async function parseApiJson<T>(res: Response, isAdminEndpoint = true): Promise<T> {
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Unexpected server response (${res.status}). Please retry.`);
  }
  if (!res.ok) {
    if (res.status === 401 && isAdminEndpoint) {
      dispatchAdminSessionExpired(
        data?.message || 'Your administrator session has expired. Please sign in again.'
      );
    }
    throw new Error(data?.message || data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

async function adminFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const extraHeaders =
    init.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
      ? (init.headers as Record<string, string>)
      : undefined;
  return fetch(url, {
    ...init,
    cache: 'no-store',
    credentials: 'include',
    headers: getAdminAuthHeaders(extraHeaders),
  });
}

// ==================== PORTAL SUMMARY ====================

export async function fetchNepAndCiaSummary(): Promise<NepAndCiaPortalSummary> {
  const res = await adminFetch('/api/admin/nep/summary');
  const data = await parseApiJson<{ summary: NepAndCiaPortalSummary }>(res);
  return data.summary;
}

// ==================== CENTRAL SUBJECT MASTER ====================

export async function getMasterSubjects(): Promise<MasterSubject[]> {
  const res = await adminFetch('/api/admin/nep/master-subjects');
  const data = await parseApiJson<{ subjects: MasterSubject[] }>(res);
  return data.subjects || [];
}

export async function saveMasterSubject(
  payload: Partial<MasterSubject>
): Promise<MasterSubject> {
  const res = await adminFetch('/api/admin/nep/master-subjects', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ subject: MasterSubject }>(res);
  invalidateCrossModuleCaches(['nepMaster', 'nepRules']);
  return data.subject;
}

export async function deleteMasterSubject(id: string): Promise<void> {
  const res = await adminFetch(`/api/admin/nep/master-subjects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['nepMaster', 'nepRules']);
}

// ==================== MAJOR-WISE NEP ELIGIBILITY CONFIG ====================

export async function getNepEligibilityRules(): Promise<NepEligibilityRule[]> {
  const res = await adminFetch('/api/admin/nep/eligibility-rules');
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
  const res = await adminFetch('/api/admin/nep/eligibility-rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ rule: NepEligibilityRule }>(res);
  invalidateCrossModuleCaches(['nepRules', 'subjectUpdate']);
  return data.rule;
}

export async function bulkSaveNepEligibilityRules(payload: {
  rules: Array<{
    session: string;
    semester: string;
    departmentId?: string;
    departmentName?: string;
    majorSubjectId?: string;
    majorSubjectCode: string;
    majorSubjectName?: string;
    subjectType: string;
    allowedSubjects: AllowedSubjectSummary[];
    minSelect?: number;
    maxSelect?: number;
    isActive?: boolean;
    notes?: string;
  }>;
  mergeExisting?: boolean;
}): Promise<{
  savedCount: number;
  createdCount: number;
  updatedCount: number;
  rules: NepEligibilityRule[];
}> {
  const CHUNK_SIZE = 40;
  let savedCount = 0;
  let createdCount = 0;
  let updatedCount = 0;
  const allRules: NepEligibilityRule[] = [];

  for (let i = 0; i < payload.rules.length; i += CHUNK_SIZE) {
    const chunk = payload.rules.slice(i, i + CHUNK_SIZE);
    const res = await adminFetch('/api/admin/nep/eligibility-rules/bulk', {
      method: 'POST',
      body: JSON.stringify({ rules: chunk, mergeExisting: payload.mergeExisting }),
    });
    const data = await parseApiJson<{
      savedCount: number;
      createdCount: number;
      updatedCount: number;
      rules: NepEligibilityRule[];
    }>(res);
    savedCount += data.savedCount || 0;
    createdCount += data.createdCount || 0;
    updatedCount += data.updatedCount || 0;
    if (Array.isArray(data.rules)) allRules.push(...data.rules);
  }

  invalidateCrossModuleCaches(['nepRules', 'subjectUpdate']);
  return { savedCount, createdCount, updatedCount, rules: allRules };
}

export async function deleteNepEligibilityRule(id: string): Promise<void> {
  const res = await adminFetch(`/api/admin/nep/eligibility-rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['nepRules', 'subjectUpdate']);
}

// ==================== MAJOR INCHARGES ====================

export async function getMajorIncharges(): Promise<MajorIncharge[]> {
  const res = await adminFetch('/api/admin/nep/major-incharges');
  const data = await parseApiJson<{ incharges: MajorIncharge[] }>(res);
  return data.incharges || [];
}

export async function saveMajorIncharge(
  payload: Partial<MajorIncharge> & { regenerateToken?: boolean }
): Promise<MajorIncharge> {
  const res = await adminFetch('/api/admin/nep/major-incharges', {
    method: 'POST',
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
  majorSubjectCodes?: string[];
}): Promise<NepStudentEnrollment[]> {
  const params = new URLSearchParams();
  if (filters?.session) params.set('session', filters.session);
  if (filters?.semester) params.set('semester', filters.semester);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.majorSubjectCode) params.set('majorSubjectCode', filters.majorSubjectCode);
  if (filters?.majorSubjectCodes && filters.majorSubjectCodes.length > 0) {
    params.set('majorSubjectCodes', filters.majorSubjectCodes.join(','));
  }
  const qs = params.toString();
  const res = await adminFetch(`/api/admin/nep/enrollments${qs ? `?${qs}` : ''}`);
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
    selectedSubjects?: Record<string, NepSubjectSelectionItem[]>;
    subjectUpdateStatus?: 'pending' | 'draft' | 'submitted';
  }>,
  onProgress?: (done: number, total: number) => void
): Promise<{ upsertedCount: number; createdCount: number; updatedCount: number }> {
  if (items.length === 0) {
    return { upsertedCount: 0, createdCount: 0, updatedCount: 0 };
  }

  const CHUNK_SIZE = 200;
  let upsertedCount = 0;
  let createdCount = 0;
  let updatedCount = 0;

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const res = await adminFetch('/api/admin/nep/enrollments/sync', {
      method: 'POST',
      body: JSON.stringify({ items: chunk }),
    });
    const data = await parseApiJson<{
      upsertedCount: number;
      createdCount: number;
      updatedCount: number;
    }>(res);
    upsertedCount += data.upsertedCount || 0;
    createdCount += data.createdCount || 0;
    updatedCount += data.updatedCount || 0;
    if (onProgress) {
      onProgress(Math.min(i + chunk.length, items.length), items.length);
    }
  }

  invalidateCrossModuleCaches(['subjectUpdate', 'ciaMarks']);
  return { upsertedCount, createdCount, updatedCount };
}

export async function deleteNepStudentEnrollment(id: string): Promise<void> {
  const res = await adminFetch(`/api/admin/nep/enrollments/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['subjectUpdate', 'ciaMarks']);
}

// ==================== SUBJECT UPDATE FORMS & SCOPED PORTAL ====================

export async function getSubjectUpdateForms(): Promise<NepSubjectUpdateForm[]> {
  const res = await adminFetch('/api/admin/nep/subject-update-forms');
  const data = await parseApiJson<{ forms: NepSubjectUpdateForm[] }>(res);
  return data.forms || [];
}

export async function saveSubjectUpdateForm(
  payload: Partial<NepSubjectUpdateForm> & { regenerateToken?: boolean }
): Promise<NepSubjectUpdateForm> {
  const res = await adminFetch('/api/admin/nep/subject-update-forms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ form: NepSubjectUpdateForm }>(res);
  invalidateCrossModuleCaches(['subjectUpdate']);
  return data.form;
}

export async function deleteSubjectUpdateForm(formId: string): Promise<void> {
  const res = await adminFetch(
    `/api/admin/nep/subject-update-forms/${encodeURIComponent(formId)}`,
    {
      method: 'DELETE',
    }
  );
  await parseApiJson<{ success: boolean }>(res);
  invalidateCrossModuleCaches(['subjectUpdate']);
}

export async function saveSubjectUpdateSelectionsAdmin(
  formId: string,
  actionMode: 'draft' | 'submit' | 'verify',
  entries: Array<{
    nepEnrollmentId: string;
    allocations: Record<string, NepSubjectSelectionItem[]>;
  }>
): Promise<{ savedCount: number; mismatchFlaggedCount: number; form: NepSubjectUpdateForm }> {
  const res = await adminFetch(
    `/api/admin/nep/subject-update-forms/${encodeURIComponent(formId)}/save`,
    {
      method: 'POST',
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
  const res = await adminFetch(
    `/api/admin/nep/subject-update-forms/${encodeURIComponent(formId)}/unlock`,
    {
      method: 'POST',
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
  }>(res, false);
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
  }>(res, false);
}
