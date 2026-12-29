import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { invalidateCrossModuleCaches, registerCacheInvalidator } from '../lib/cacheInvalidation';
import {
  isPracticalFormMarksLocked as checkPracticalFormMarksLocked,
  isPracticalFormSubjectLocked,
  findSubjectLockEntry,
  isSubjectAdminUnlocked,
  hasAnyLockedOrUnlockedSubjects,
  getLockedSubjectsSummary,
  resolveSubjectLockKey,
  computeSubjectFinalSubmitUpdate,
  hasSubjectLockEntries,
  isSubjectEntryLocked,
  type SubjectTargetInput,
} from '../lib/practicalFormLock';
import {
  Department,
  Subject,
  PracticalForm,
  PracticalFormSubjectAssignment,
  Student,
  FormEnrollment,
  MarksRecord,
  ActivityLog,
  CollegeStats,
  AcademicSession,
  AcademicPaper,
  PracticalSubject,
  PaperStudent,
  ExaminerAssignment,
  AssignmentMarkRecord,
  AssignmentStatus,
  ALL_ACADEMIC_SESSIONS,
  ALL_SEMESTERS,
  INITIAL_PRACTICAL_SUBJECTS,
  DEFAULT_SUBJECT_TYPES,
  DynamicSubjectType,
  SubjectType,
  AcademicSemester,
  AppearanceSettings,
  AdminProfile,
} from '../types';

// ==================== ACTIVITY LOGGING ====================

export async function logActivity(
  action: string,
  details: string,
  entityType?: string,
  entityId?: string,
  performedBy = 'Administrator'
): Promise<void> {
  const logId = `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const logItem: ActivityLog = {
    id: logId,
    action,
    entityType,
    entityId,
    details,
    performedBy,
    timestamp: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'activityLogs', logId), logItem);
  } catch (err) {
    console.warn('Could not record activity log:', err);
  }
}

export function subscribeToActivityLogs(
  callback: (logs: ActivityLog[]) => void,
  limitCount = 150,
  onError?: (err: any) => void
): Unsubscribe {
  const q = query(collection(db, 'activityLogs'), orderBy('timestamp', 'desc'), limit(limitCount));
  return onSnapshot(
    q,
    (snap) => {
      const logs: ActivityLog[] = [];
      snap.forEach((d) => logs.push({ id: d.id, ...d.data() } as ActivityLog));
      callback(logs);
    },
    (error) => {
      console.warn('Real-time activity logs subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'activityLogs');
    }
  );
}

export async function getActivityLogs(): Promise<ActivityLog[]> {
  try {
    const q = query(collection(db, 'activityLogs'), orderBy('timestamp', 'desc'), limit(150));
    const snap = await getDocs(q);
    const logs: ActivityLog[] = [];
    snap.forEach((d) => logs.push({ id: d.id, ...d.data() } as ActivityLog));
    return logs;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'activityLogs');
  }
}

// ==================== DEPARTMENTS ====================

export function subscribeToDepartments(
  callback: (departments: Department[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'departments');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: Department[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as Department));
      list.sort((a, b) => a.name.localeCompare(b.name));
      callback(list);
    },
    (error) => {
      console.warn('Real-time departments subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'departments');
    }
  );
}

export async function getDepartments(): Promise<Department[]> {
  try {
    const snap = await getDocs(collection(db, 'departments'));
    const list: Department[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as Department));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'departments');
  }
}

export async function createDepartment(data: Omit<Department, 'id' | 'createdAt'>): Promise<Department> {
  const id = `dept_${data.code.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}`;
  const dept: Department = {
    ...data,
    id,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'departments', id), dept);
    invalidateCrossModuleCaches();
    await logActivity('DEPARTMENT_CREATED', `Added department ${dept.name} (${dept.code})`, 'Department', id);
    return dept;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'departments');
  }
}

export async function updateDepartment(id: string, updates: Partial<Department>): Promise<void> {
  try {
    await updateDoc(doc(db, 'departments', id), updates);
    invalidateCrossModuleCaches();
    await logActivity('DEPARTMENT_UPDATED', `Updated department details for ${id}`, 'Department', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `departments/${id}`);
  }
}

export async function deleteDepartment(id: string): Promise<void> {
  try {
    // Check dependent subjects and practical forms
    const subjSnap = await getDocs(query(collection(db, 'subjects'), where('departmentId', '==', id)));
    const formsSnap = await getDocs(query(collection(db, 'practicalForms'), where('departmentId', '==', id)));
    if (!subjSnap.empty || !formsSnap.empty) {
      const batch = writeBatch(db);
      subjSnap.forEach((d) => batch.update(d.ref, { departmentId: 'unassigned' }));
      formsSnap.forEach((d) => batch.update(d.ref, { departmentId: 'unassigned' }));
      await batch.commit();
    }

    await deleteDoc(doc(db, 'departments', id));
    invalidateCrossModuleCaches();
    await logActivity('DEPARTMENT_DELETED', `Deleted department ${id}`, 'Department', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `departments/${id}`);
  }
}

// ==================== SUBJECTS ====================

export function subscribeToSubjects(
  callback: (subjects: Subject[]) => void,
  departmentId?: string,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'subjects');
  const q = departmentId ? query(colRef, where('departmentId', '==', departmentId)) : colRef;
  return onSnapshot(
    q,
    (snap) => {
      const list: Subject[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as Omit<Subject, 'id'>), id: d.id } as Subject));
      list.sort((a, b) => a.code.localeCompare(b.code));
      callback(list);
    },
    (error) => {
      console.warn('Real-time subjects subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'subjects');
    }
  );
}

export async function getSubjects(departmentId?: string): Promise<Subject[]> {
  try {
    const colRef = collection(db, 'subjects');
    const q = departmentId ? query(colRef, where('departmentId', '==', departmentId)) : colRef;
    const snap = await getDocs(q);
    const list: Subject[] = [];
    snap.forEach((d) => list.push({ ...(d.data() as Omit<Subject, 'id'>), id: d.id } as Subject));
    return list.sort((a, b) => a.code.localeCompare(b.code));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subjects');
  }
}

export async function createSubject(data: Omit<Subject, 'id' | 'createdAt'>): Promise<Subject> {
  const id = `subj_${data.code.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}`;
  const subj: Subject = {
    ...data,
    id,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'subjects', id), subj);
    invalidateCrossModuleCaches();
    await logActivity('SUBJECT_CREATED', `Added subject ${subj.name} (${subj.code})`, 'Subject', id);
    return subj;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'subjects');
  }
}

export async function updateSubject(id: string, updates: Partial<Subject>): Promise<void> {
  try {
    await updateDoc(doc(db, 'subjects', id), updates);
    invalidateCrossModuleCaches();
    await logActivity('SUBJECT_UPDATED', `Updated subject ${id}`, 'Subject', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `subjects/${id}`);
  }
}

export async function deleteSubject(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'subjects', id));
    invalidateCrossModuleCaches();
    await logActivity('SUBJECT_DELETED', `Deleted subject ${id}`, 'Subject', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `subjects/${id}`);
  }
}

// ==================== PRACTICAL FORMS ====================

// ==================== SEMESTER NORMALIZATION ====================

export function normalizeSemester(sem: string | undefined | null): string {
  if (!sem) return 'Semester 1';
  const clean = sem.trim().toLowerCase();
  if (clean === '1' || clean === '1st' || clean.includes('1st') || clean === 'semester 1' || clean === 'semester i' || clean === 'sem 1') return 'Semester 1';
  if (clean === '2' || clean === '2nd' || clean.includes('2nd') || clean === 'semester 2' || clean === 'semester ii' || clean === 'sem 2') return 'Semester 2';
  if (clean === '3' || clean === '3rd' || clean.includes('3rd') || clean === 'semester 3' || clean === 'semester iii' || clean === 'sem 3') return 'Semester 3';
  if (clean === '4' || clean === '4th' || clean.includes('4th') || clean === 'semester 4' || clean === 'semester iv' || clean === 'sem 4') return 'Semester 4';
  if (clean === '5' || clean === '5th' || clean.includes('5th') || clean === 'semester 5' || clean === 'semester v' || clean === 'sem 5') return 'Semester 5';
  if (clean === '6' || clean === '6th' || clean.includes('6th') || clean === 'semester 6' || clean === 'semester vi' || clean === 'sem 6') return 'Semester 6';
  if (clean === '7' || clean === '7th' || clean.includes('7th') || clean === 'semester 7' || clean === 'semester vii' || clean === 'sem 7') return 'Semester 7';
  if (clean === '8' || clean === '8th' || clean.includes('8th') || clean === 'semester 8' || clean === 'semester viii' || clean === 'sem 8') return 'Semester 8';
  return sem.trim();
}

function generateSecureToken(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let token = '';
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      token += chars.charAt(bytes[i] % chars.length);
    }
    return token;
  }
  for (let i = 0; i < 24; i++) {
    token += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return token;
}

export function calculateResultStatus(
  marksObtained: number | null | undefined,
  isPresent: boolean,
  minPassingMarks: number
): 'PASS' | 'FAIL' | 'PENDING' | 'ABSENT' {
  if (!isPresent) return 'ABSENT';
  if (marksObtained === null || marksObtained === undefined || isNaN(marksObtained)) {
    return 'PENDING';
  }
  return marksObtained >= minPassingMarks ? 'PASS' : 'FAIL';
}

export function validateMarksValue(
  val: string | number | null | undefined,
  maxMarks: number,
  allowDecimals: boolean
): { valid: boolean; error?: string; numericValue?: number | null } {
  if (val === null || val === undefined || String(val).trim() === '') {
    return { valid: true, numericValue: null };
  }

  const str = String(val).trim();
  if (!allowDecimals && str.includes('.')) {
    return { valid: false, error: 'Decimal marks are not permitted for this examination. Please input integer only.' };
  }

  const num = Number(str);
  if (isNaN(num)) {
    return { valid: false, error: 'Please enter a valid numeric mark.' };
  }
  if (num < 0) {
    return { valid: false, error: 'Marks obtained cannot be negative.' };
  }
  if (num > maxMarks) {
    return { valid: false, error: `Marks obtained (${num}) cannot exceed Maximum Marks (${maxMarks}).` };
  }

  return { valid: true, numericValue: num };
}

export function subscribeToPracticalForms(
  callback: (forms: PracticalForm[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'practicalForms');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: PracticalForm[] = [];
      snap.forEach((d) => {
        const data = d.data() as any;
        const maxMarks = Number(data.maxMarks) || 50;
        const minPassingMarks = data.minPassingMarks !== undefined ? Number(data.minPassingMarks) : Math.round(maxMarks * 0.33);
        list.push({
          id: d.id,
          ...data,
          maxMarks,
          minPassingMarks,
        } as PracticalForm);
      });
      list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      callback(list);
    },
    (error) => {
      console.warn('Real-time practical forms subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'practicalForms');
    }
  );
}

export async function getPracticalForms(): Promise<PracticalForm[]> {
  try {
    const snap = await getDocs(collection(db, 'practicalForms'));
    const list: PracticalForm[] = [];
    snap.forEach((d) => {
      const data = d.data() as any;
      const maxMarks = Number(data.maxMarks) || 50;
      const minPassingMarks = data.minPassingMarks !== undefined ? Number(data.minPassingMarks) : Math.round(maxMarks * 0.33);
      list.push({
        id: d.id,
        ...data,
        maxMarks,
        minPassingMarks,
      } as PracticalForm);
    });
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'practicalForms');
  }
}

export async function getPracticalFormById(id: string): Promise<PracticalForm | null> {
  try {
    const snap = await getDoc(doc(db, 'practicalForms', id));
    if (!snap.exists()) return null;
    const data = snap.data() as any;
    const maxMarks = Number(data.maxMarks) || 50;
    const minPassingMarks = data.minPassingMarks !== undefined ? Number(data.minPassingMarks) : Math.round(maxMarks * 0.33);
    return { id: snap.id, ...data, maxMarks, minPassingMarks } as PracticalForm;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `practicalForms/${id}`);
  }
}

export async function getPracticalFormByToken(token: string): Promise<PracticalForm | null> {
  try {
    const q = query(collection(db, 'practicalForms'), where('token', '==', token), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const docData = snap.docs[0];
    const data = docData.data() as any;
    const maxMarks = Number(data.maxMarks) || 50;
    const minPassingMarks = data.minPassingMarks !== undefined ? Number(data.minPassingMarks) : Math.round(maxMarks * 0.33);
    return { id: docData.id, ...data, maxMarks, minPassingMarks } as PracticalForm;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `practicalForms/by-token/${token}`);
  }
}

export async function createPracticalForm(
  data: Omit<PracticalForm, 'id' | 'token' | 'createdAt' | 'updatedAt'>,
  allottedStudents?: PaperStudent[]
): Promise<PracticalForm> {
  const id = `form_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const token = generateSecureToken();
  const now = new Date().toISOString();

  const maxMarks = Number(data.maxMarks) || 69;
  const minPassingMarks = data.minPassingMarks !== undefined ? Number(data.minPassingMarks) : 60;
  const initialStudentCount = allottedStudents ? allottedStudents.length : (data.studentCount || 0);

  const form: PracticalForm = {
    ...data,
    maxMarks,
    minPassingMarks,
    studentCount: initialStudentCount,
    id,
    token,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'practicalForms', id), form);
    await logActivity(
      'PRACTICAL_FORM_CREATED',
      `Created practical examination form "${form.title}" (${form.subjectCode}) - Max: ${maxMarks}, Min Pass: ${minPassingMarks}, Students: ${initialStudentCount}`,
      'PracticalForm',
      id
    );

    // Automatically batch enroll all allotted students
    if (allottedStudents && allottedStudents.length > 0) {
      await enrollPaperStudentsInForm(form, allottedStudents);
    }

    invalidateCrossModuleCaches();
    return form;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'practicalForms');
  }
}

export {
  isPracticalFormSubjectLocked,
  findSubjectLockEntry,
  isSubjectAdminUnlocked,
  hasAnyLockedOrUnlockedSubjects,
  getLockedSubjectsSummary,
  resolveSubjectLockKey,
  type SubjectTargetInput,
};

export function isPracticalFormMarksLocked(
  form: Partial<PracticalForm> | null | undefined,
  subject?: SubjectTargetInput | null
): boolean {
  return checkPracticalFormMarksLocked(form, subject);
}

export async function assertPracticalFormMarksUnlocked(
  practicalFormId: string,
  subjectOrSubjects?: SubjectTargetInput | SubjectTargetInput[] | null,
  options?: { requireNoLockedSubjects?: boolean }
): Promise<void> {
  let snap;
  try {
    snap = await getDoc(doc(db, 'practicalForms', practicalFormId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `practicalForms/${practicalFormId}`);
  }
  if (snap && snap.exists()) {
    const formData = snap.data() as PracticalForm;
    const subjectsList = Array.isArray(subjectOrSubjects)
      ? subjectOrSubjects.filter(Boolean)
      : subjectOrSubjects
      ? [subjectOrSubjects]
      : [];

    if (subjectsList.length > 0) {
      for (const subj of subjectsList) {
        if (checkPracticalFormMarksLocked(formData, subj)) {
          const label =
            typeof subj === 'string'
              ? subj
              : subj.subjectName || subj.subjectCode || subj.subjectId || 'this subject';
          throw new Error(
            `Marks for "${label}" are locked after final submission. Only an authorized Administrator can unlock marks for editing.`
          );
        }
      }
      return;
    }

    if (checkPracticalFormMarksLocked(formData)) {
      throw new Error(
        'Marks are permanently locked after final submission. Only an authorized Administrator can unlock marks for editing.'
      );
    }

    if (options?.requireNoLockedSubjects && hasSubjectLockEntries(formData)) {
      const hasAnyLocked = Object.values(formData.subjectLocks || {}).some((entry) =>
        isSubjectEntryLocked(entry)
      );
      if (hasAnyLocked) {
        throw new Error(
          'One or more subjects in this form are locked after final submission. Select an unlocked subject or have an Administrator unlock the locked subject first.'
        );
      }
    }
  }
}

export async function finalSubmitPracticalForm(
  formId: string,
  submittedBy = 'Subject Incharge',
  subjectTarget?: SubjectTargetInput | null
): Promise<{
  finalSubmittedAt: string;
  finalSubmittedBy: string;
  subjectKey: string;
  subjectName: string;
  allLocked: boolean;
  updatedFields: Partial<PracticalForm>;
}> {
  const formRef = doc(db, 'practicalForms', formId);
  const now = new Date().toISOString();
  const cleanSubmitter = (submittedBy || 'Subject Incharge').trim();

  try {
    const snap = await getDoc(formRef);
    if (!snap.exists()) {
      throw new Error('Practical examination form not found.');
    }
    const existing = snap.data() as PracticalForm;

    const { subjectKey, subjectName, allLocked, updates } = computeSubjectFinalSubmitUpdate(
      existing,
      cleanSubmitter,
      subjectTarget,
      now
    );

    await updateDoc(formRef, updates);

    invalidateCrossModuleCaches();

    await logActivity(
      'FORM_FINAL_SUBMITTED',
      `Final submitted and locked marks for subject "${subjectName}" in "${existing.title || formId}" by ${cleanSubmitter}${
        allLocked ? ' (All assigned subjects locked)' : ' (Other subjects remain open)'
      }`,
      'PracticalForm',
      formId,
      cleanSubmitter
    );

    return {
      finalSubmittedAt: now,
      finalSubmittedBy: cleanSubmitter,
      subjectKey,
      subjectName,
      allLocked,
      updatedFields: updates,
    };
  } catch (err: any) {
    if (err?.message === 'Practical examination form not found.') throw err;
    handleFirestoreError(err, OperationType.UPDATE, `practicalForms/${formId}`);
  }
}

export interface AdminUnlockMarksOptions {
  reason?: string;
  subjectKey?: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName?: string;
  unlockAll?: boolean;
}

export async function unlockFormMarksAsAdmin(
  formId: string,
  token: string | null | undefined,
  reasonOrOptions?: string | AdminUnlockMarksOptions
): Promise<{ success: boolean; form?: PracticalForm; unlockEntry?: any; error?: string }> {
  if (!token) {
    return {
      success: false,
      error: 'Administrator authentication is required to unlock marks.',
    };
  }

  const payload: AdminUnlockMarksOptions =
    typeof reasonOrOptions === 'string'
      ? { reason: reasonOrOptions }
      : reasonOrOptions || {};

  try {
    const res = await fetch(`/api/admin/forms/${encodeURIComponent(formId)}/unlock-marks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      return {
        success: false,
        error: data.message || data.error || 'Failed to unlock marks.',
      };
    }
    invalidateCrossModuleCaches();
    return {
      success: true,
      form: data.form,
      unlockEntry: data.unlockEntry,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network error while unlocking marks.',
    };
  }
}

export async function updatePracticalForm(id: string, updates: Partial<PracticalForm>): Promise<void> {
  try {
    const formRef = doc(db, 'practicalForms', id);
    const attemptsUnlock =
      updates.isMarksLocked === false ||
      updates.isGlobalMarksLocked === false ||
      updates.marksLockStatus === 'unlocked' ||
      updates.marksLockStatus === 'open' ||
      (updates.status !== undefined && updates.status !== 'closed') ||
      updates.subjectLocks !== undefined;

    if (attemptsUnlock) {
      const snap = await getDoc(formRef);
      if (snap.exists()) {
        const existing = snap.data() as PracticalForm;
        const existingHasLockedSubject = Object.values(existing.subjectLocks || {}).some((entry) =>
          isSubjectEntryLocked(entry)
        );
        const triesGlobalUnlock =
          updates.isMarksLocked === false ||
          updates.isGlobalMarksLocked === false ||
          updates.marksLockStatus === 'unlocked' ||
          updates.marksLockStatus === 'open' ||
          (updates.status !== undefined && updates.status !== 'closed');

        if (
          triesGlobalUnlock &&
          (existing.isMarksLocked === true ||
            existing.isGlobalMarksLocked === true ||
            existing.marksLockStatus === 'locked' ||
            existing.status === 'closed')
        ) {
          throw new Error(
            'Unauthorized: Submitted marks are locked and can only be unlocked by an authenticated Administrator.'
          );
        }

        if (updates.subjectLocks && (existingHasLockedSubject || existing.isGlobalMarksLocked === true)) {
          for (const [key, prevEntry] of Object.entries(existing.subjectLocks || {})) {
            const nextEntry = updates.subjectLocks[key];
            if (
              isSubjectEntryLocked(prevEntry) &&
              (!nextEntry || !isSubjectEntryLocked(nextEntry))
            ) {
              throw new Error(
                'Unauthorized: Submitted subject marks are locked and can only be unlocked by an authenticated Administrator.'
              );
            }
          }
        }
      }
    }

    await updateDoc(formRef, {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    invalidateCrossModuleCaches();
    await logActivity('PRACTICAL_FORM_UPDATED', `Updated practical form ${id}`, 'PracticalForm', id);
  } catch (err: any) {
    if (err?.message?.startsWith('Unauthorized:')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `practicalForms/${id}`);
  }
}

export function getFormActiveSubjects(form: PracticalForm): PracticalFormSubjectAssignment[] {
  if (form.subjectAssignments && form.subjectAssignments.length > 0) {
    const active = form.subjectAssignments.filter((s) => s.status !== 'archived');
    if (active.length > 0) return active;
  }
  return [
    {
      subjectId: form.subjectId || 'subj_default',
      subjectName: (form.subjectName || 'GEOGRAPHY').trim().toUpperCase(),
      subjectCode: form.subjectCode || 'GEO',
      departmentId: form.departmentId,
      departmentName: form.departmentName,
      studentCount: form.studentCount || 0,
      status: 'active',
      addedAt: form.createdAt || new Date().toISOString(),
    },
  ];
}

export async function addSubjectToPracticalForm(
  formId: string,
  subjectAssignment: PracticalFormSubjectAssignment,
  studentsToEnroll?: PaperStudent[]
): Promise<PracticalForm> {
  try {
    const formRef = doc(db, 'practicalForms', formId);
    const formSnap = await getDoc(formRef);
    if (!formSnap.exists()) throw new Error('Practical form not found');
    const existingForm = formSnap.data() as PracticalForm;

    const existingAssignments = existingForm.subjectAssignments || getFormActiveSubjects(existingForm);
    const cleanSubj = subjectAssignment.subjectName.trim().toUpperCase();

    // Check if subject already exists
    const existingIndex = existingAssignments.findIndex(
      (s) => s.subjectName.trim().toUpperCase() === cleanSubj
    );

    let updatedAssignments: PracticalFormSubjectAssignment[];
    if (existingIndex >= 0) {
      // Re-activate if was archived
      updatedAssignments = existingAssignments.map((s, idx) =>
        idx === existingIndex ? { ...s, ...subjectAssignment, status: 'active' as const } : s
      );
    } else {
      updatedAssignments = [
        ...existingAssignments,
        {
          ...subjectAssignment,
          subjectName: cleanSubj,
          status: 'active' as const,
          addedAt: new Date().toISOString(),
        },
      ];
    }

    // Auto enroll students for this subject if provided
    if (studentsToEnroll && studentsToEnroll.length > 0) {
      await enrollPaperStudentsInForm(
        { ...existingForm, id: formId, subjectName: cleanSubj },
        studentsToEnroll,
        cleanSubj
      );
    }

    // Recalculate total students enrolled across all active subjects
    const enrollmentsSnap = await getDocs(
      query(collection(db, 'formEnrollments'), where('practicalFormId', '==', formId))
    );
    const totalCount = enrollmentsSnap.size;

    await updateDoc(formRef, {
      subjectAssignments: updatedAssignments,
      studentCount: totalCount,
      updatedAt: new Date().toISOString(),
    });

    await logActivity(
      'SUBJECT_ADDED_TO_FORM',
      `Assigned subject ${cleanSubj} to Practical Form "${existingForm.title}" (Incharge: ${existingForm.inchargeName || 'Incharge'})`,
      'PracticalForm',
      formId
    );

    const updated = await getPracticalFormById(formId);
    return updated!;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `practicalForms/${formId}`);
  }
}

export async function removeSubjectFromPracticalForm(
  formId: string,
  subjectName: string,
  archiveOnly = true
): Promise<PracticalForm> {
  try {
    const formRef = doc(db, 'practicalForms', formId);
    const formSnap = await getDoc(formRef);
    if (!formSnap.exists()) throw new Error('Practical form not found');
    const existingForm = formSnap.data() as PracticalForm;

    const cleanSubj = subjectName.trim().toUpperCase();
    const existingAssignments = existingForm.subjectAssignments || getFormActiveSubjects(existingForm);

    let updatedAssignments: PracticalFormSubjectAssignment[];
    if (archiveOnly) {
      // Preserve historical marks and enrollments; mark assignment archived
      updatedAssignments = existingAssignments.map((s) =>
        s.subjectName.trim().toUpperCase() === cleanSubj ? { ...s, status: 'archived' as const } : s
      );
    } else {
      updatedAssignments = existingAssignments.filter(
        (s) => s.subjectName.trim().toUpperCase() !== cleanSubj
      );
    }

    await updateDoc(formRef, {
      subjectAssignments: updatedAssignments,
      updatedAt: new Date().toISOString(),
    });

    await logActivity(
      'SUBJECT_REMOVED_FROM_FORM',
      `Archived/Removed subject ${cleanSubj} from Practical Form "${existingForm.title}"`,
      'PracticalForm',
      formId
    );

    const updated = await getPracticalFormById(formId);
    return updated!;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `practicalForms/${formId}`);
  }
}

export async function duplicatePracticalForm(id: string): Promise<PracticalForm> {
  const existing = await getPracticalFormById(id);
  if (!existing) throw new Error('Original practical form not found');

  const {
    finalSubmittedAt: _omitSubAt,
    finalSubmittedBy: _omitSubBy,
    lastUnlockedAt: _omitUnlAt,
    lastUnlockedBy: _omitUnlBy,
    unlockHistory: _omitHist,
    subjectLocks: _omitSubjLocks,
    isGlobalMarksLocked: _omitGlobalLock,
    ...restExisting
  } = existing;

  const newForm = await createPracticalForm({
    ...restExisting,
    title: `${existing.title} (Copy)`,
    status: 'draft',
    isStudentListLocked: false,
    isMarksLocked: false,
    isGlobalMarksLocked: false,
    marksLockStatus: 'open',
    isActive: true,
  });

  // Also duplicate student enrollments
  const enrollments = await getFormEnrollments(id);
  if (enrollments.length > 0) {
    const batch = writeBatch(db);
    enrollments.forEach((e) => {
      const newEnrollmentId = `enr_${newForm.id}_${e.studentId}`;
      batch.set(doc(db, 'formEnrollments', newEnrollmentId), {
        ...e,
        id: newEnrollmentId,
        practicalFormId: newForm.id,
        enrolledAt: new Date().toISOString(),
      });
    });
    await batch.commit();
  }

  await logActivity('PRACTICAL_FORM_DUPLICATED', `Duplicated form ${existing.title} into new form ${newForm.id}`, 'PracticalForm', newForm.id);
  return newForm;
}

export async function deletePracticalForm(id: string): Promise<void> {
  try {
    // 1. Delete associated form enrollments in safe chunks (<=400 per batch)
    const enrSnap = await getDocs(query(collection(db, 'formEnrollments'), where('practicalFormId', '==', id)));
    if (!enrSnap.empty) {
      const docs = enrSnap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }

    // 2. Delete the practical form document from practicalForms
    await deleteDoc(doc(db, 'practicalForms', id));
    invalidateCrossModuleCaches();
    await logActivity('PRACTICAL_FORM_DELETED', `Deleted practical examination form ${id}`, 'PracticalForm', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `practicalForms/${id}`);
  }
}

export async function deleteAllPracticalForms(formIds?: string[]): Promise<void> {
  try {
    const formsSnap = await getDocs(collection(db, 'practicalForms'));
    if (!formsSnap.empty) {
      const formDocs = formsSnap.docs;
      for (let i = 0; i < formDocs.length; i += 400) {
        const batch = writeBatch(db);
        formDocs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }

    // Clean up all form enrollments in safe chunks
    const enrSnap = await getDocs(collection(db, 'formEnrollments'));
    if (!enrSnap.empty) {
      const enrDocs = enrSnap.docs;
      for (let i = 0; i < enrDocs.length; i += 400) {
        const batchEnr = writeBatch(db);
        enrDocs.slice(i, i + 400).forEach((d) => batchEnr.delete(d.ref));
        await batchEnr.commit();
      }
    }

    invalidateCrossModuleCaches();
    await logActivity('ALL_PRACTICAL_FORMS_DELETED', 'Deleted all practical examination forms from system', 'PracticalForm');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'practicalForms/all');
  }
}

export async function regenerateFormToken(id: string): Promise<string> {
  const newToken = generateSecureToken();
  try {
    await updateDoc(doc(db, 'practicalForms', id), {
      token: newToken,
      updatedAt: new Date().toISOString(),
    });
    await logActivity('FORM_LINK_REGENERATED', `Regenerated public access token for form ${id}`, 'PracticalForm', id);
    return newToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `practicalForms/${id}`);
  }
}

// ==================== STUDENTS ====================

export function generatePermanentStudentId(
  departmentId: string,
  course: string,
  semester: string,
  rollNumber: string,
  academicSession?: string
): string {
  const cleanRoll = rollNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const cleanDept = (departmentId || 'gen').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const cleanCourse = (course || 'GEN').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const cleanSem = (semester || 'SEM').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const cleanSess = (academicSession || 'CURR').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
  return `std_${cleanDept}_${cleanCourse}_${cleanSem}_${cleanSess}_${cleanRoll}`;
}

export async function transferSubjectDepartment(subjectId: string, targetDepartmentId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'subjects', subjectId), {
      departmentId: targetDepartmentId,
    });
    await logActivity('SUBJECT_TRANSFERRED', `Transferred subject ${subjectId} to parent department/group ${targetDepartmentId}`, 'Subject', subjectId);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `subjects/${subjectId}`);
  }
}

export function subscribeToStudents(
  callback: (students: Student[]) => void,
  departmentId?: string,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'students');
  const q = departmentId ? query(colRef, where('departmentId', '==', departmentId)) : colRef;
  return onSnapshot(
    q,
    (snap) => {
      const list: Student[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as Student));
      list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
      callback(list);
    },
    (error) => {
      console.warn('Real-time students subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'students');
    }
  );
}

export async function getStudents(departmentId?: string): Promise<Student[]> {
  try {
    const colRef = collection(db, 'students');
    const q = departmentId ? query(colRef, where('departmentId', '==', departmentId)) : colRef;
    const snap = await getDocs(q);
    const list: Student[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as Student));
    return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }
}

export async function createStudent(data: Omit<Student, 'id' | 'createdAt'>): Promise<Student> {
  const cleanRoll = data.rollNumber.trim().toUpperCase();
  const id = generatePermanentStudentId(data.departmentId, data.course, data.semester, cleanRoll, data.academicSession);

  const student: Student = {
    ...data,
    id,
    rollNumber: cleanRoll,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'students', id), student, { merge: true });
    invalidateCrossModuleCaches(['collegeStats']);
    await logActivity('STUDENT_ADDED', `Registered candidate ${student.studentName} (Roll: ${cleanRoll}, Course: ${data.course}, Sem: ${data.semester})`, 'Student', id);
    return student;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'students');
  }
}

export async function batchImportStudents(
  studentsList: Array<Omit<Student, 'id' | 'createdAt'>>
): Promise<{ added: number; updated: number }> {
  try {
    const batch = writeBatch(db);
    let count = 0;

    for (const data of studentsList) {
      const cleanRoll = data.rollNumber.trim().toUpperCase();
      const id = generatePermanentStudentId(data.departmentId, data.course, data.semester, cleanRoll, data.academicSession);
      const student: Student = {
        ...data,
        id,
        rollNumber: cleanRoll,
        createdAt: new Date().toISOString(),
      };
      batch.set(doc(db, 'students', id), student, { merge: true });
      count++;
    }

    await batch.commit();
    invalidateCrossModuleCaches(['collegeStats']);
    await logActivity('STUDENTS_BATCH_IMPORTED', `Imported / updated ${count} student records via Excel/CSV`, 'Student');
    return { added: count, updated: 0 };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'students/batch');
  }
}

export async function updateStudent(id: string, updates: Partial<Student>): Promise<void> {
  try {
    await updateDoc(doc(db, 'students', id), updates);
    invalidateCrossModuleCaches(['collegeStats']);
    await logActivity('STUDENT_UPDATED', `Updated profile of student ${id}`, 'Student', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `students/${id}`);
  }
}

export async function deleteStudent(id: string): Promise<void> {
  try {
    // 1. Retrieve student doc to get rollNumber
    let rollNumber = '';
    try {
      const sDoc = await getDoc(doc(db, 'students', id));
      if (sDoc.exists()) {
        rollNumber = (sDoc.data() as any).rollNumber || '';
      }
    } catch {}

    const cleanRoll = rollNumber.trim().toUpperCase();

    // 2. Delete from students collection
    await deleteDoc(doc(db, 'students', id));

    // 3. Delete from paperStudents collection where id == id OR rollNumber == cleanRoll
    try {
      const pSnap = await getDocs(collection(db, 'paperStudents'));
      const batchP = writeBatch(db);
      let pCount = 0;
      pSnap.forEach((d) => {
        const data = d.data();
        if (d.id === id || (cleanRoll && data.rollNumber && data.rollNumber.trim().toUpperCase() === cleanRoll)) {
          batchP.delete(d.ref);
          pCount++;
        }
      });
      if (pCount > 0) await batchP.commit();
    } catch (e) {
      console.warn('Error cleaning paperStudents on student deletion:', e);
    }

    // 4. Delete from formEnrollments where studentId == id OR rollNumber == cleanRoll
    const affectedFormIds = new Set<string>();
    try {
      const enrSnap = await getDocs(collection(db, 'formEnrollments'));
      const batchE = writeBatch(db);
      let eCount = 0;
      enrSnap.forEach((d) => {
        const data = d.data() as FormEnrollment;
        if (data.studentId === id || (cleanRoll && data.rollNumber && data.rollNumber.trim().toUpperCase() === cleanRoll)) {
          batchE.delete(d.ref);
          if (data.practicalFormId) affectedFormIds.add(data.practicalFormId);
          eCount++;
        }
      });
      if (eCount > 0) await batchE.commit();
    } catch (e) {
      console.warn('Error cleaning formEnrollments on student deletion:', e);
    }

    // 5. Update studentCount on affected practicalForms
    for (const fId of affectedFormIds) {
      try {
        const remaining = await getDocs(query(collection(db, 'formEnrollments'), where('practicalFormId', '==', fId)));
        await updateDoc(doc(db, 'practicalForms', fId), {
          studentCount: remaining.size,
          updatedAt: new Date().toISOString(),
        });
      } catch {}
    }

    invalidateCrossModuleCaches();
    await logActivity('STUDENT_DELETED', `Deleted student candidate ${id} (${cleanRoll}) from all active rosters and forms`, 'Student', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `students/${id}`);
  }
}

// ==================== FORM ENROLLMENTS ====================

export function subscribeToFormEnrollments(
  practicalFormId: string,
  callback: (enrollments: FormEnrollment[]) => void,
  subjectName?: string,
  onError?: (err: any) => void
): Unsubscribe {
  const q = query(collection(db, 'formEnrollments'), where('practicalFormId', '==', practicalFormId));
  const normSubj = subjectName ? subjectName.trim().toUpperCase() : null;

  return onSnapshot(
    q,
    (snap) => {
      const list: FormEnrollment[] = [];
      snap.forEach((d) => {
        const data = d.data() as FormEnrollment;
        const record = { ...(data as object), id: d.id } as FormEnrollment;
        if (normSubj) {
          if (record.subject && record.subject.trim().toUpperCase() === normSubj) {
            list.push(record);
          } else if (!record.subject) {
            list.push(record);
          }
        } else {
          list.push(record);
        }
      });
      list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
      callback(list);
    },
    (error) => {
      console.warn('Real-time form enrollments subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'formEnrollments');
    }
  );
}

export async function getFormEnrollments(
  practicalFormId: string,
  subjectName?: string
): Promise<FormEnrollment[]> {
  try {
    const q = query(collection(db, 'formEnrollments'), where('practicalFormId', '==', practicalFormId));
    const snap = await getDocs(q);
    const list: FormEnrollment[] = [];
    const normSubj = subjectName ? subjectName.trim().toUpperCase() : null;

    snap.forEach((d) => {
      const data = d.data() as FormEnrollment;
      const record = { ...(data as object), id: d.id } as FormEnrollment;
      if (normSubj) {
        if (record.subject && record.subject.trim().toUpperCase() === normSubj) {
          list.push(record);
        } else if (!record.subject) {
          // Fallback if older record had no subject tag
          list.push(record);
        }
      } else {
        list.push(record);
      }
    });

    if (list.length > 0) {
      return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
    }

    // Auto-Recovery Fallback: If formEnrollments are empty, check if form has linked paperStudents in Firestore
    const formRef = doc(db, 'practicalForms', practicalFormId);
    const formSnap = await getDoc(formRef);
    if (formSnap.exists()) {
      const formData = formSnap.data() as PracticalForm;
      const activeSubjects = getFormActiveSubjects(formData);

      for (const subjAsgn of activeSubjects) {
        const matchingStudents = await getMatchingAllottedStudents({
          session: formData.session || formData.examYear || '2025-29',
          semester: formData.semester || 'Semester 2',
          subjectType: formData.subjectType,
          paperId: formData.paperId,
          paperName: formData.paperName,
          subject: subjAsgn.subjectName,
        });

        if (matchingStudents.length > 0) {
          await enrollPaperStudentsInForm(
            { ...formData, id: practicalFormId, subjectName: subjAsgn.subjectName },
            matchingStudents,
            subjAsgn.subjectName
          );
        }
      }

      const refreshedSnap = await getDocs(q);
      const refreshedList: FormEnrollment[] = [];
      refreshedSnap.forEach((d) => {
        const data = d.data() as FormEnrollment;
        const record = { ...(data as object), id: d.id } as FormEnrollment;
        if (normSubj) {
          if (record.subject && record.subject.trim().toUpperCase() === normSubj) {
            refreshedList.push(record);
          } else if (!record.subject) {
            refreshedList.push(record);
          }
        } else {
          refreshedList.push(record);
        }
      });
      return refreshedList.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
    }

    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'formEnrollments');
  }
}

export async function enrollPaperStudentsInForm(
  practicalForm: PracticalForm,
  paperStudents: PaperStudent[],
  subjectName?: string
): Promise<number> {
  try {
    const now = new Date().toISOString();
    const batchSize = 400;
    let count = 0;

    for (let i = 0; i < paperStudents.length; i += batchSize) {
      const chunk = paperStudents.slice(i, i + batchSize);
      const batch = writeBatch(db);

      chunk.forEach((std) => {
        const stdSubj = (std.subject || subjectName || practicalForm.subjectName || 'PRACTICAL').trim().toUpperCase();
        const enrollmentId = `enr_${practicalForm.id}_${stdSubj.replace(/[^a-zA-Z0-9]/g, '_')}_${std.id}`;
        const enrollment: FormEnrollment = {
          id: enrollmentId,
          practicalFormId: practicalForm.id,
          studentId: std.id,
          rollNumber: std.rollNumber,
          studentName: std.studentName,
          fatherName: std.fatherName || '',
          departmentId: practicalForm.departmentId,
          course: practicalForm.course || `B.A ${stdSubj}`,
          semester: practicalForm.semester,
          section: std.section || practicalForm.section || 'A',
          academicSession: practicalForm.session || practicalForm.examYear || '2025-29',
          status: 'verified',
          enrolledAt: now,
          subject: stdSubj,
          subjectId: std.paperId || practicalForm.subjectId,
        };
        batch.set(doc(db, 'formEnrollments', enrollmentId), enrollment, { merge: true });
        count++;
      });

      await batch.commit();
    }

    // Update form studentCount atomically
    const allEnrollmentsSnap = await getDocs(
      query(collection(db, 'formEnrollments'), where('practicalFormId', '==', practicalForm.id))
    );
    await updateDoc(doc(db, 'practicalForms', practicalForm.id), {
      studentCount: allEnrollmentsSnap.size,
      updatedAt: now,
    });

    invalidateCrossModuleCaches();

    await logActivity(
      'STUDENTS_ENROLLED_IN_FORM',
      `Auto-enrolled ${count} allotted students into practical form "${practicalForm.title}" (${subjectName || practicalForm.subjectName})`,
      'FormEnrollment',
      practicalForm.id
    );

    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'formEnrollments');
  }
}

export async function getMatchingAllottedStudents(params: {
  session: string;
  semester: string;
  subjectType?: SubjectType;
  paperId?: string;
  paperName?: string;
  subject: string;
}): Promise<PaperStudent[]> {
  try {
    const colRef = collection(db, 'paperStudents');
    const normSubject = params.subject.trim().toUpperCase();
    const normSemester = normalizeSemester(params.semester);

    // Direct match by paperId if provided
    if (params.paperId) {
      const q = query(colRef, where('paperId', '==', params.paperId));
      const snap = await getDocs(q);
      const list: PaperStudent[] = [];
      snap.forEach((d) => {
        const data = d.data() as PaperStudent;
        if (data.subject?.trim().toUpperCase() === normSubject) {
          list.push({ ...(data as object), id: d.id } as PaperStudent);
        }
      });
      if (list.length > 0) {
        return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
      }
    }

    // Match by session and iterate
    const q = query(colRef, where('session', '==', params.session));
    const snap = await getDocs(q);
    const list: PaperStudent[] = [];
    snap.forEach((d) => {
      const data = d.data() as PaperStudent;
      const semMatches = normalizeSemester(data.semester) === normSemester;
      const typeMatches = !params.subjectType || data.subjectType === params.subjectType;
      const subjMatches = data.subject?.trim().toUpperCase() === normSubject;
      const paperMatches =
        !params.paperName ||
        data.paperName?.trim().toUpperCase() === params.paperName.trim().toUpperCase() ||
        data.paperName?.replace(/[^a-zA-Z0-9]/g, '') === params.paperName.replace(/[^a-zA-Z0-9]/g, '');

      if (semMatches && typeMatches && subjMatches && paperMatches) {
        list.push({ ...(data as object), id: d.id } as PaperStudent);
      }
    });

    return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
  } catch (err) {
    console.warn('Error fetching matching allotted students:', err);
    return [];
  }
}

export async function getPaperDistinctSubjects(
  paperId: string
): Promise<Array<{ subject: string; studentCount: number }>> {
  try {
    const q = query(collection(db, 'paperStudents'), where('paperId', '==', paperId));
    const snap = await getDocs(q);
    const countMap: Record<string, number> = {};
    snap.forEach((d) => {
      const data = d.data() as PaperStudent;
      const subj = (data.subject || 'PRACTICAL').trim().toUpperCase();
      countMap[subj] = (countMap[subj] || 0) + 1;
    });
    return Object.entries(countMap)
      .map(([subject, studentCount]) => ({
        subject,
        studentCount,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject));
  } catch (err) {
    console.warn('Error fetching distinct subjects for paper:', err);
    return [];
  }
}

export async function getAcademicPapersForBuilder(
  session?: string,
  semester?: string,
  subjectType?: SubjectType
): Promise<AcademicPaper[]> {
  try {
    const colRef = collection(db, 'academicPapers');
    const snap = await getDocs(colRef);
    let list: AcademicPaper[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicPaper));

    if (session && session !== 'ALL') {
      list = list.filter((p) => p.session === session);
    }
    if (semester && semester !== 'ALL') {
      const normSem = normalizeSemester(semester);
      list = list.filter((p) => normalizeSemester(p.semester) === normSem);
    }
    if (subjectType && subjectType !== ('ALL' as any)) {
      list = list.filter((p) => p.subjectType === subjectType);
    }
    return list.sort((a, b) => a.paperName.localeCompare(b.paperName, undefined, { numeric: true }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'academicPapers');
  }
}

export async function enrollStudentsInForm(
  practicalForm: PracticalForm,
  students: Student[]
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const now = new Date().toISOString();

    students.forEach((s) => {
      const enrollmentId = `enr_${practicalForm.id}_${s.id}`;
      const enrollment: FormEnrollment = {
        id: enrollmentId,
        practicalFormId: practicalForm.id,
        studentId: s.id,
        rollNumber: s.rollNumber,
        studentName: s.studentName,
        fatherName: s.fatherName || '',
        departmentId: s.departmentId || practicalForm.departmentId,
        course: s.course || practicalForm.course,
        semester: s.semester || practicalForm.semester,
        section: s.section || practicalForm.section || '',
        academicSession: s.academicSession || practicalForm.examYear || '',
        status: 'verified',
        enrolledAt: now,
      };
      batch.set(doc(db, 'formEnrollments', enrollmentId), enrollment, { merge: true });
    });

    await batch.commit();
    invalidateCrossModuleCaches();
    await logActivity('STUDENTS_ENROLLED_IN_FORM', `Enrolled ${students.length} students into form ${practicalForm.title}`, 'FormEnrollment', practicalForm.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'formEnrollments');
  }
}

export async function removeStudentFromForm(practicalFormId: string, studentId: string): Promise<void> {
  const enrollmentId = `enr_${practicalFormId}_${studentId}`;
  try {
    await deleteDoc(doc(db, 'formEnrollments', enrollmentId));
    invalidateCrossModuleCaches();
    await logActivity('STUDENT_REMOVED_FROM_FORM', `Removed student ${studentId} from form ${practicalFormId}`, 'FormEnrollment');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `formEnrollments/${enrollmentId}`);
  }
}

// ==================== MARKS ====================

export function subscribeToFormMarks(
  practicalFormId: string,
  callback: (marks: MarksRecord[]) => void,
  subjectName?: string,
  onError?: (err: any) => void
): Unsubscribe {
  const q = query(collection(db, 'marks'), where('practicalFormId', '==', practicalFormId));
  const normSubj = subjectName ? subjectName.trim().toUpperCase() : null;

  return onSnapshot(
    q,
    (snap) => {
      const list: MarksRecord[] = [];
      snap.forEach((d) => {
        const data = d.data() as MarksRecord;
        const record = { ...(data as object), id: d.id } as MarksRecord;
        if (normSubj) {
          if (record.subject && record.subject.trim().toUpperCase() === normSubj) {
            list.push(record);
          } else if (!record.subject) {
            list.push(record);
          }
        } else {
          list.push(record);
        }
      });
      callback(list);
    },
    (error) => {
      console.warn('Real-time form marks subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'marks');
    }
  );
}

export async function getFormMarks(
  practicalFormId: string,
  subjectName?: string
): Promise<MarksRecord[]> {
  try {
    const q = query(collection(db, 'marks'), where('practicalFormId', '==', practicalFormId));
    const snap = await getDocs(q);
    const list: MarksRecord[] = [];
    const normSubj = subjectName ? subjectName.trim().toUpperCase() : null;

    snap.forEach((d) => {
      const data = d.data() as MarksRecord;
      const record = { ...(data as object), id: d.id } as MarksRecord;
      if (normSubj) {
        if (record.subject && record.subject.trim().toUpperCase() === normSubj) {
          list.push(record);
        } else if (!record.subject) {
          // If existing marks had no subject tag, allow if evaluating primary subject
          list.push(record);
        }
      } else {
        list.push(record);
      }
    });

    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'marks');
  }
}

export async function saveSingleMark(
  record: Omit<MarksRecord, 'id' | 'updatedAt'>,
  subjectName?: string
): Promise<void> {
  const targetSubj = (subjectName || record.subject || '').trim().toUpperCase();
  await assertPracticalFormMarksUnlocked(record.practicalFormId, targetSubj || undefined);

  const normSubj = targetSubj;
  const sId = record.studentId || (record as any).enrollmentId || record.rollNumber || 'unknown';
  const id = normSubj
    ? `mark_${record.practicalFormId}_${normSubj.replace(/[^a-zA-Z0-9]/g, '_')}_${sId}`
    : `mark_${record.practicalFormId}_${sId}`;
  const now = new Date().toISOString();
  const data: MarksRecord = {
    ...record,
    id,
    studentId: sId,
    subject: normSubj || record.subject,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'marks', id), data, { merge: true });
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `marks/${id}`);
  }
}

export interface SaveBulkMarksOptions {
  skipVerifyRead?: boolean;
  skipActivityLog?: boolean;
}

export async function saveBulkMarks(
  practicalFormId: string,
  records: Array<{
    studentId?: string;
    enrollmentId?: string;
    rollNumber: string;
    studentName: string;
    marksObtained: number | null;
    isPresent?: boolean;
    remarks?: string;
    minPassingMarks?: number;
    subject?: string;
  }>,
  updatedBy = 'Examiner',
  subjectName?: string,
  options?: SaveBulkMarksOptions
): Promise<{ savedCount: number; verified: boolean }> {
  if (!records || records.length === 0) {
    return { savedCount: 0, verified: true };
  }

  const touchedSubjects = Array.from(
    new Set(
      [subjectName, ...records.map((r) => r.subject)]
        .map((s) => (s || '').trim().toUpperCase())
        .filter(Boolean)
    )
  );
  await assertPracticalFormMarksUnlocked(
    practicalFormId,
    touchedSubjects.length > 0 ? touchedSubjects : undefined
  );

  try {
    const batchSize = 400;
    const now = new Date().toISOString();
    const cleanSubj = (subjectName || (records[0]?.subject) || '').trim().toUpperCase();

    let totalSaved = 0;

    for (let i = 0; i < records.length; i += batchSize) {
      const chunk = records.slice(i, i + batchSize);
      const batch = writeBatch(db);

      chunk.forEach((r) => {
        const sId = (r.studentId || r.enrollmentId || r.rollNumber || 'unknown').trim();
        const rowSubj = (r.subject || cleanSubj || '').trim().toUpperCase();
        const id = rowSubj
          ? `mark_${practicalFormId}_${rowSubj.replace(/[^a-zA-Z0-9]/g, '_')}_${sId.replace(/[^a-zA-Z0-9]/g, '_')}`
          : `mark_${practicalFormId}_${sId.replace(/[^a-zA-Z0-9]/g, '_')}`;
        const minPass = r.minPassingMarks ?? 17;
        const isPres = r.isPresent !== false;
        const resultStatus = calculateResultStatus(r.marksObtained, isPres, minPass);

        const data: MarksRecord = {
          id,
          practicalFormId,
          studentId: sId,
          rollNumber: r.rollNumber.trim().toUpperCase(),
          studentName: r.studentName.trim(),
          subject: rowSubj || undefined,
          marksObtained: isPres ? r.marksObtained : null,
          isPresent: isPres,
          remarks: r.remarks || '',
          resultStatus,
          updatedAt: now,
          updatedBy,
        };
        batch.set(doc(db, 'marks', id), data, { merge: true });
        totalSaved++;
      });

      await batch.commit();
    }

    let verified = true;
    if (!options?.skipVerifyRead) {
      // Bounded 1-doc verification query instead of reading every mark in the form
      const verifySnap = await getDocs(
        query(collection(db, 'marks'), where('practicalFormId', '==', practicalFormId), limit(1))
      );
      verified = verifySnap.size > 0;
    }

    if (!options?.skipActivityLog) {
      await logActivity(
        'MARKS_BULK_SAVED',
        `Saved & verified evaluation marks for ${records.length} candidates in form ${practicalFormId}${cleanSubj ? ` (${cleanSubj})` : ''}`,
        'MarksRecord',
        practicalFormId,
        updatedBy
      );
    }

    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    return { savedCount: totalSaved, verified };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'marks/bulk');
    throw err;
  }
}

export function subscribeToAllMarks(
  callback: (marks: MarksRecord[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'marks');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: MarksRecord[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as MarksRecord));
      callback(list);
    },
    (error) => {
      console.warn('Real-time all marks subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'marks');
    }
  );
}

export async function resetFormMarks(
  practicalFormId: string,
  subjectName?: string
): Promise<void> {
  const cleanSubj = (subjectName || '').trim().toUpperCase();
  await assertPracticalFormMarksUnlocked(
    practicalFormId,
    cleanSubj || undefined,
    cleanSubj ? undefined : { requireNoLockedSubjects: true }
  );

  try {
    const existing = await getFormMarks(practicalFormId, cleanSubj || undefined);
    const batch = writeBatch(db);
    existing.forEach((m) => {
      batch.delete(doc(db, 'marks', m.id));
    });
    await batch.commit();
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    await logActivity(
      'FORM_MARKS_RESET',
      cleanSubj
        ? `Reset marks for subject ${cleanSubj} in form ${practicalFormId}`
        : `Reset all marks in form ${practicalFormId}`,
      'MarksRecord',
      practicalFormId
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `marks/reset/${practicalFormId}`);
  }
}

// ==================== DASHBOARD STATS ====================

export interface GetCollegeStatsOptions {
  departments?: Department[];
  subjects?: Subject[];
  practicalForms?: PracticalForm[];
  students?: Student[];
  forceRefresh?: boolean;
}

let statsInFlightPromise: Promise<CollegeStats> | null = null;
let cachedStats: { value: CollegeStats; timestamp: number } | null = null;
const STATS_CACHE_TTL_MS = 15000;

export function invalidateCollegeStatsCache(): void {
  cachedStats = null;
}

registerCacheInvalidator('collegeStats', invalidateCollegeStatsCache);

export async function getCollegeStats(options?: GetCollegeStatsOptions): Promise<CollegeStats> {
  const now = Date.now();
  if (!options?.forceRefresh && cachedStats && now - cachedStats.timestamp < STATS_CACHE_TTL_MS) {
    return cachedStats.value;
  }
  if (!options?.forceRefresh && statsInFlightPromise) {
    return statsInFlightPromise;
  }

  const run = async (): Promise<CollegeStats> => {
    try {
      const emptySnap = { size: 0, forEach: () => {} };
      const [
        deptsSnap,
        subjsSnap,
        formsSnap,
        studentsSnap,
        marksSnap,
        assignmentsSnap,
        pStudentsSnap,
      ] = await Promise.all([
        options?.departments
          ? Promise.resolve(null)
          : getDocs(collection(db, 'departments')).catch(() => emptySnap),
        options?.subjects
          ? Promise.resolve(null)
          : getDocs(collection(db, 'subjects')).catch(() => emptySnap),
        options?.practicalForms
          ? Promise.resolve(null)
          : getDocs(collection(db, 'practicalForms')).catch(() => emptySnap),
        options?.students
          ? Promise.resolve(null)
          : getDocs(collection(db, 'students')).catch(() => emptySnap),
        getDocs(collection(db, 'marks')).catch(() => emptySnap),
        getDocs(collection(db, 'examinerAssignments')).catch(() => emptySnap),
        getDocs(collection(db, 'paperStudents')).catch(() => emptySnap),
      ]);

      const totalDepartments = options?.departments
        ? options.departments.length
        : (deptsSnap?.size || 0);
      const totalSubjects = options?.subjects
        ? options.subjects.length
        : (subjsSnap?.size || 0);

      // 1. Total Practical Forms & Active / Closed Forms
      let totalPracticalForms = 0;
      let activeLinks = 0;
      let closedForms = 0;
      let totalEnrolledInActiveForms = 0;
      const validFormIds = new Set<string>();

      if (options?.practicalForms) {
        totalPracticalForms = options.practicalForms.length;
        options.practicalForms.forEach((d) => {
          validFormIds.add(d.id);
          if (d.status === 'closed') {
            closedForms++;
          } else if (d.isActive !== false && d.status !== 'draft') {
            activeLinks++;
          }
          totalEnrolledInActiveForms += Number(d.studentCount || 0);
        });
      } else if (formsSnap) {
        totalPracticalForms = formsSnap.size || 0;
        formsSnap.forEach((f: any) => {
          validFormIds.add(f.id);
          const d = f.data();
          if (d.status === 'closed') {
            closedForms++;
          } else if (d.isActive !== false && d.status !== 'draft') {
            activeLinks++;
          }
          totalEnrolledInActiveForms += Number(d.studentCount || 0);
        });
      }

      // Also include assignments if any
      assignmentsSnap.forEach((a: any) => {
        validFormIds.add(a.id);
        const d = a.data();
        if (d.isLocked || d.status === 'Final Submitted') {
          closedForms++;
        } else {
          activeLinks++;
        }
      });

      // 2. Total Students - Unique candidates across students & paperStudents (excluding removed)
      const uniqueRolls = new Set<string>();
      if (options?.students) {
        options.students.forEach((d) => {
          if ((d as any).status !== 'removed') {
            const roll = (d.rollNumber || d.id).trim().toUpperCase();
            if (roll) uniqueRolls.add(roll);
          }
        });
      } else if (studentsSnap) {
        studentsSnap.forEach((s: any) => {
          const d = s.data();
          if (d.status !== 'removed') {
            const roll = (d.rollNumber || s.id).trim().toUpperCase();
            if (roll) uniqueRolls.add(roll);
          }
        });
      }

      pStudentsSnap.forEach((ps: any) => {
        const d = ps.data();
        if (d.status !== 'removed') {
          const roll = (d.rollNumber || ps.id).trim().toUpperCase();
          if (roll) uniqueRolls.add(roll);
        }
      });
      const totalStudents = uniqueRolls.size;

      // 3. Total Marks Entries & Submitted Marks
      // Exclude marks belonging to deleted practical forms
      let totalMarksSubmitted = 0;
      marksSnap.forEach((m: any) => {
        const d = m.data();
        const parentFormId = d.practicalFormId || d.assignmentId;
        if (parentFormId && !validFormIds.has(parentFormId)) {
          return; // Exclude deleted forms
        }
        if (d.isPresent === false || (d.marksObtained !== null && d.marksObtained !== undefined)) {
          totalMarksSubmitted++;
        }
      });

      // 4. Pending Marks Entries
      const pendingMarksEntries =
        totalPracticalForms === 0 ? 0 : Math.max(0, totalEnrolledInActiveForms - totalMarksSubmitted);

      const result: CollegeStats = {
        totalDepartments,
        totalSubjects,
        totalPracticalForms,
        totalStudents,
        totalMarksSubmitted,
        pendingMarksEntries,
        activeFormLinks: activeLinks,
        closedForms,
      };
      cachedStats = { value: result, timestamp: Date.now() };
      return result;
    } catch (err) {
      console.warn('Could not compute stats:', err);
      return {
        totalDepartments: 0,
        totalSubjects: 0,
        totalPracticalForms: 0,
        totalStudents: 0,
        totalMarksSubmitted: 0,
        pendingMarksEntries: 0,
        activeFormLinks: 0,
        closedForms: 0,
      };
    }
  };

  statsInFlightPromise = run().finally(() => {
    statsInFlightPromise = null;
  });
  return statsInFlightPromise;
}

// ==================== SEED INITIAL COLLEGE ARCHITECTURE ====================

export async function seedInitialCollegeData(): Promise<void> {
  try {
    const deptsSnap = await getDocs(collection(db, 'departments'));
    if (!deptsSnap.empty) return; // Already seeded

    console.log('[Seeding] Initializing college architecture...');

    // 1. Departments
    const deptCS = await createDepartment({
      code: 'CS',
      name: 'Department of Computer Science',
      description: 'Computing, Software Engineering & Data Science',
    });

    const deptPhysics = await createDepartment({
      code: 'PHY',
      name: 'Department of Physics',
      description: 'Physical Sciences & Electronics',
    });

    const deptChem = await createDepartment({
      code: 'CHEM',
      name: 'Department of Chemistry',
      description: 'Organic, Analytical & Physical Chemistry',
    });

    const deptBCA = await createDepartment({
      code: 'BCA',
      name: 'Department of Computer Applications',
      description: 'Bachelor of Computer Applications',
    });

    // Parent Department / Group (History & AIH&C Group managed by same faculty)
    const deptHistoryGroup = await createDepartment({
      code: 'HIST-GRP',
      name: 'History & AIH&C Group',
      description: 'Joint humanities division managing History and Ancient Indian History & Culture',
      coordinator: 'Dr. R. P. Sharma (Faculty in-charge for History & AIH&C)',
      isGroup: true,
    });

    // 2. Subjects
    const subjDSA = await createSubject({
      departmentId: deptCS.id,
      code: 'CS301P',
      name: 'Data Structures & Algorithms Practical',
      course: 'B.Sc. Computer Science',
      semester: 'Semester III',
      section: 'Section A',
    });

    const subjDBMS = await createSubject({
      departmentId: deptBCA.id,
      code: 'BCA402P',
      name: 'Relational Database Management Systems Lab',
      course: 'BCA',
      semester: 'Semester IV',
      section: 'Section B',
    });

    const subjOptics = await createSubject({
      departmentId: deptPhysics.id,
      code: 'PHY201P',
      name: 'Optics & Spectroscopy Practical',
      course: 'B.Sc. Physics',
      semester: 'Semester II',
      section: 'Section A',
    });

    // Subjects under Parent Department "History & AIH&C Group"
    const subjHistory = await createSubject({
      departmentId: deptHistoryGroup.id,
      code: 'HIST301P',
      name: 'History - Historical Methods & Source Analysis Practical',
      course: 'B.A. History',
      semester: 'Semester III',
      section: 'Section A',
    });

    const subjAIHC = await createSubject({
      departmentId: deptHistoryGroup.id,
      code: 'AIHC302P',
      name: 'AIH&C - Epigraphy & Numismatics Practical Evaluation',
      course: 'B.A. AIH&C',
      semester: 'Semester III',
      section: 'Section A',
    });

    // 3. Students
    const sampleStudents: Array<Omit<Student, 'id' | 'createdAt'>> = [
      { rollNumber: '24CS001', studentName: 'Aarav Sharma', fatherName: 'Mr. Rajesh Sharma', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24CS002', studentName: 'Priya Patel', fatherName: 'Mr. Suresh Patel', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24CS003', studentName: 'Rohan Iyer', fatherName: 'Mr. Venkat Iyer', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24CS004', studentName: 'Ananya Roy', fatherName: 'Mr. Subhash Roy', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24CS005', studentName: 'Vikram Singh', fatherName: 'Mr. Mahendra Singh', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24CS006', studentName: 'Neha Kulkarni', fatherName: 'Mr. Nitin Kulkarni', departmentId: deptCS.id, course: 'B.Sc. Computer Science', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24BCA101', studentName: 'Siddharth Gupta', fatherName: 'Mr. Ashok Gupta', departmentId: deptBCA.id, course: 'BCA', semester: 'Semester IV', section: 'B', academicSession: '2024-2025' },
      { rollNumber: '24BCA102', studentName: 'Meera Joshi', fatherName: 'Mr. Hemant Joshi', departmentId: deptBCA.id, course: 'BCA', semester: 'Semester IV', section: 'B', academicSession: '2024-2025' },
      { rollNumber: '24BCA103', studentName: 'Aditya Rao', fatherName: 'Mr. Krishna Rao', departmentId: deptBCA.id, course: 'BCA', semester: 'Semester IV', section: 'B', academicSession: '2024-2025' },
      { rollNumber: '24PHY201', studentName: 'Tanvi Deshmukh', fatherName: 'Mr. Sanjay Deshmukh', departmentId: deptPhysics.id, course: 'B.Sc. Physics', semester: 'Semester II', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24HA001', studentName: 'Vivek Upadhyay', fatherName: 'Mr. C. P. Upadhyay', departmentId: deptHistoryGroup.id, course: 'B.A. History', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
      { rollNumber: '24HA002', studentName: 'Pooja Tiwari', fatherName: 'Mr. Sunil Tiwari', departmentId: deptHistoryGroup.id, course: 'B.A. AIH&C', semester: 'Semester III', section: 'A', academicSession: '2024-2025' },
    ];

    await batchImportStudents(sampleStudents);
    const allStudents = await getStudents();

    // 4. Practical Form
    const csStudents = allStudents.filter((s) => s.departmentId === deptCS.id);

    const practicalForm = await createPracticalForm({
      title: 'Data Structures Lab - End Semester Practical Examination',
      departmentId: deptCS.id,
      course: 'B.Sc. Computer Science',
      semester: 'Semester III',
      section: 'Section A',
      subjectId: subjDSA.id,
      subjectCode: 'CS301P',
      subjectName: 'Data Structures & Algorithms Practical',
      examName: 'Winter 2024 End Semester Practical Evaluation',
      examYear: '2024-2025',
      maxMarks: 50,
      minPassingMarks: 17,
      instructions: '1. Verify candidate identity with college admit card.\n2. Record execution output and viva score.\n3. Decimal marks allowed up to 1 decimal place.\n4. Save marks before leaving.',
      examDate: new Date().toISOString().slice(0, 10),
      allowDecimals: true,
      status: 'published',
      isActive: true,
      isStudentListLocked: true,
    });

    // 5. Enroll Students in Form
    await enrollStudentsInForm(practicalForm, csStudents);

    // 6. Seed sample marks for initial testing
    await saveBulkMarks(
      practicalForm.id,
      [
        { studentId: csStudents[0].id, rollNumber: csStudents[0].rollNumber, studentName: csStudents[0].studentName, marksObtained: 46.5, isPresent: true, remarks: 'Excellent binary tree implementation', minPassingMarks: 17 },
        { studentId: csStudents[1].id, rollNumber: csStudents[1].rollNumber, studentName: csStudents[1].studentName, marksObtained: 42.0, isPresent: true, remarks: 'Good viva performance', minPassingMarks: 17 },
        { studentId: csStudents[2].id, rollNumber: csStudents[2].rollNumber, studentName: csStudents[2].studentName, marksObtained: 15.0, isPresent: true, remarks: 'Below passing threshold in coding viva', minPassingMarks: 17 },
        { studentId: csStudents[3].id, rollNumber: csStudents[3].rollNumber, studentName: csStudents[3].studentName, marksObtained: 49.0, isPresent: true, remarks: 'Outstanding graph traversal', minPassingMarks: 17 },
        { studentId: csStudents[4].id, rollNumber: csStudents[4].rollNumber, studentName: csStudents[4].studentName, marksObtained: null, isPresent: false, remarks: 'Reported absent', minPassingMarks: 17 },
      ],
      'Prof. Dr. V. K. Verma (Examiner)'
    );

    console.log('[Seeding] College architecture successfully initialized.');
  } catch (err) {
    console.error('Seeding error:', err);
  }
}

// ==================== ACADEMIC SESSIONS ====================

export function subscribeToAcademicSessions(
  callback: (sessions: AcademicSession[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'academicSessions');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: AcademicSession[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicSession));
      list.sort((a, b) => a.sessionName.localeCompare(b.sessionName));
      callback(list);
    },
    (error) => {
      console.warn('Real-time academic sessions subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'academicSessions');
    }
  );
}

export async function getAcademicSessions(): Promise<AcademicSession[]> {
  try {
    const snap = await getDocs(collection(db, 'academicSessions'));
    if (snap.empty) {
      // Initialize only the four required sessions: 2023-27, 2024-28, 2025-29, 2026-30
      const batch = writeBatch(db);
      const initialList: AcademicSession[] = ALL_ACADEMIC_SESSIONS.map((sess) => ({
        id: `sess_${sess.replace(/[^a-zA-Z0-9]/g, '_')}`,
        sessionName: sess,
        isActive: true,
        createdAt: new Date().toISOString(),
      }));

      initialList.forEach((s) => {
        batch.set(doc(db, 'academicSessions', s.id), s);
      });
      await batch.commit();
      return initialList;
    }

    const list: AcademicSession[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicSession));
    return list.sort((a, b) => a.sessionName.localeCompare(b.sessionName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'academicSessions');
  }
}

export async function createAcademicSession(sessionName: string): Promise<AcademicSession> {
  const clean = sessionName.trim();
  const id = `sess_${clean.replace(/[^a-zA-Z0-9]/g, '_')}`;
  const sess: AcademicSession = {
    id,
    sessionName: clean,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'academicSessions', id), sess);
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SESSION_CREATED', `Added academic session ${clean}`, 'AcademicSession', id);
    return sess;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'academicSessions');
  }
}

export async function updateAcademicSession(id: string, updates: Partial<AcademicSession>): Promise<void> {
  try {
    await updateDoc(doc(db, 'academicSessions', id), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SESSION_UPDATED', `Updated session ${id}`, 'AcademicSession', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `academicSessions/${id}`);
  }
}

export async function deleteAcademicSession(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'academicSessions', id));
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SESSION_DELETED', `Deleted academic session ${id}`, 'AcademicSession', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `academicSessions/${id}`);
  }
}

// ==================== ACADEMIC SEMESTERS ====================

export function subscribeToAcademicSemesters(
  callback: (semesters: AcademicSemester[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'academicSemesters');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: AcademicSemester[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicSemester));
      list.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      callback(list);
    },
    (error) => {
      console.warn('Real-time academic semesters subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'academicSemesters');
    }
  );
}

export async function getAcademicSemesters(): Promise<AcademicSemester[]> {
  try {
    const snap = await getDocs(collection(db, 'academicSemesters'));
    if (snap.empty) {
      // Initialize the eight standard semesters: Semester 1 through Semester 8
      const batch = writeBatch(db);
      const initialList: AcademicSemester[] = ALL_SEMESTERS.map((sem, idx) => ({
        id: `sem_${idx + 1}`,
        semesterName: sem,
        order: idx + 1,
        isActive: true,
        createdAt: new Date().toISOString(),
      }));

      initialList.forEach((s) => {
        batch.set(doc(db, 'academicSemesters', s.id), s);
      });
      await batch.commit();
      return initialList;
    }

    const list: AcademicSemester[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicSemester));
    return list.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'academicSemesters');
  }
}

export async function createAcademicSemester(
  semesterName: string,
  order?: number
): Promise<AcademicSemester> {
  const clean = semesterName.trim();
  const id = `sem_${clean.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
  const sem: AcademicSemester = {
    id,
    semesterName: clean,
    order: order ?? 1,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'academicSemesters', id), sem);
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SEMESTER_CREATED', `Added academic semester ${clean}`, 'AcademicSemester', id);
    return sem;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'academicSemesters');
  }
}

export async function updateAcademicSemester(
  id: string,
  updates: Partial<AcademicSemester>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'academicSemesters', id), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SEMESTER_UPDATED', `Updated semester ${id}`, 'AcademicSemester', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `academicSemesters/${id}`);
  }
}

export async function deleteAcademicSemester(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'academicSemesters', id));
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity('SEMESTER_DELETED', `Deleted academic semester ${id}`, 'AcademicSemester', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `academicSemesters/${id}`);
  }
}

// ==================== DYNAMIC SUBJECT TYPES (systemSettings/subjectTypes) ====================

const BUILT_IN_SUBJECT_TYPES: DynamicSubjectType[] = DEFAULT_SUBJECT_TYPES.map((item, idx) => ({
  id: `stype_${item.code.toLowerCase()}`,
  code: item.code,
  name: item.name,
  isDefault: true,
  isActive: true,
  order: idx + 1,
  createdAt: '',
}));

let subjectTypesInFlight: Promise<DynamicSubjectType[]> | null = null;
let cachedSubjectTypes: { value: DynamicSubjectType[]; timestamp: number } | null = null;
const SUBJECT_TYPES_CACHE_TTL_MS = 60000;

export function invalidateSubjectTypesCache(): void {
  cachedSubjectTypes = null;
}

registerCacheInvalidator('subjectTypes', invalidateSubjectTypesCache);

export async function getSubjectTypes(forceRefresh = false): Promise<DynamicSubjectType[]> {
  const now = Date.now();
  if (!forceRefresh && cachedSubjectTypes && now - cachedSubjectTypes.timestamp < SUBJECT_TYPES_CACHE_TTL_MS) {
    return cachedSubjectTypes.value;
  }
  if (!forceRefresh && subjectTypesInFlight) {
    return subjectTypesInFlight;
  }

  const run = async (): Promise<DynamicSubjectType[]> => {
    try {
      const snap = await getDoc(doc(db, 'systemSettings', 'subjectTypes'));
      const rawItems = snap.exists() && Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
      const seenCodes = new Set(BUILT_IN_SUBJECT_TYPES.map((t) => t.code.toUpperCase()));
      const customItems: DynamicSubjectType[] = [];

      rawItems.forEach((raw: any, index: number) => {
        const cleanCode = String(raw?.code || '').trim().toUpperCase();
        const cleanName = String(raw?.name || cleanCode).trim();
        if (!cleanCode || seenCodes.has(cleanCode)) return;
        seenCodes.add(cleanCode);
        customItems.push({
          id: String(raw?.id || `stype_${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`),
          code: cleanCode,
          name: cleanName,
          isDefault: false,
          isActive: raw?.isActive !== false,
          order: typeof raw?.order === 'number' ? raw.order : BUILT_IN_SUBJECT_TYPES.length + index + 1,
          createdAt: String(raw?.createdAt || ''),
          updatedAt: raw?.updatedAt ? String(raw.updatedAt) : undefined,
        });
      });

      const merged = [...BUILT_IN_SUBJECT_TYPES, ...customItems];
      cachedSubjectTypes = { value: merged, timestamp: Date.now() };
      return merged;
    } catch (err) {
      console.warn('Could not load custom subject types, falling back to defaults:', err);
      return [...BUILT_IN_SUBJECT_TYPES];
    }
  };

  subjectTypesInFlight = run().finally(() => {
    subjectTypesInFlight = null;
  });
  return subjectTypesInFlight;
}

export async function createSubjectType(input: {
  name: string;
  code: string;
}): Promise<DynamicSubjectType> {
  const cleanName = input.name.trim();
  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  if (!cleanName) {
    throw new Error('Please enter a Subject Type name.');
  }
  if (!cleanCode) {
    throw new Error('Please enter a valid Subject Type code (e.g. AEC, SEC, VAC).');
  }

  const existing = await getSubjectTypes(true);
  if (existing.some((t) => t.code.toUpperCase() === cleanCode)) {
    throw new Error(`Subject Type code "${cleanCode}" already exists.`);
  }
  if (existing.some((t) => t.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`Subject Type name "${cleanName}" already exists.`);
  }

  const now = new Date().toISOString();
  const newItem: DynamicSubjectType = {
    id: `stype_${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
    code: cleanCode,
    name: cleanName,
    isDefault: false,
    isActive: true,
    order: existing.length + 1,
    createdAt: now,
    updatedAt: now,
  };

  const existingCustom = existing.filter((t) => !t.isDefault);
  const updatedCustom = [...existingCustom, newItem];

  try {
    await setDoc(
      doc(db, 'systemSettings', 'subjectTypes'),
      {
        items: updatedCustom,
        updatedAt: now,
      },
      { merge: true }
    );
    invalidateSubjectTypesCache();
    invalidateCrossModuleCaches(['practicalMarks', 'memoSelection']);
    await logActivity(
      'SUBJECT_TYPE_CREATED',
      `Added subject type "${cleanName}" (${cleanCode})`,
      'SubjectType',
      newItem.id
    );
    return newItem;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'systemSettings/subjectTypes');
  }
}

// ==================== PRACTICAL SUBJECTS MASTER ====================

export function subscribeToPracticalSubjects(
  callback: (subjects: PracticalSubject[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'practicalSubjects');
  return onSnapshot(
    colRef,
    (snap) => {
      const list: PracticalSubject[] = [];
      snap.forEach((d) => list.push({ ...(d.data() as Omit<PracticalSubject, 'id'>), id: d.id } as PracticalSubject));
      list.sort((a, b) => a.name.localeCompare(b.name));
      callback(list);
    },
    (error) => {
      console.warn('Real-time practical subjects subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'practicalSubjects');
    }
  );
}

export async function getPracticalSubjects(): Promise<PracticalSubject[]> {
  try {
    const snap = await getDocs(collection(db, 'practicalSubjects'));
    if (snap.empty) {
      // Initialize only the seven required practical subjects:
      // BOTANY, CHEMISTRY, PHYSICS, ZOOLOGY, GEOGRAPHY, PSYCHOLOGY, HOME SCIENCE
      const batch = writeBatch(db);
      const initial: PracticalSubject[] = INITIAL_PRACTICAL_SUBJECTS.map((name) => ({
        id: `psubj_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
        name,
        code: name.slice(0, 4).toUpperCase(),
        isActive: true,
        createdAt: new Date().toISOString(),
      }));

      initial.forEach((s) => {
        batch.set(doc(db, 'practicalSubjects', s.id), s);
      });
      await batch.commit();
      return initial;
    }

    const list: PracticalSubject[] = [];
    snap.forEach((d) => list.push({ ...(d.data() as Omit<PracticalSubject, 'id'>), id: d.id } as PracticalSubject));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'practicalSubjects');
  }
}

export async function createPracticalSubject(name: string, code?: string): Promise<PracticalSubject> {
  const cleanName = name.trim().toUpperCase();
  const id = `psubj_${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  const subj: PracticalSubject = {
    id,
    name: cleanName,
    code: (code || cleanName.slice(0, 4)).trim().toUpperCase(),
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'practicalSubjects', id), subj);
    invalidateCrossModuleCaches(['memoSelection']);
    await logActivity('PRACTICAL_SUBJECT_CREATED', `Added practical subject ${cleanName}`, 'PracticalSubject', id);
    return subj;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'practicalSubjects');
  }
}

export async function updatePracticalSubject(id: string, updates: Partial<PracticalSubject>): Promise<void> {
  try {
    const finalUpdates: any = { ...updates, updatedAt: new Date().toISOString() };
    if (updates.name) {
      finalUpdates.name = updates.name.trim().toUpperCase();
    }
    await updateDoc(doc(db, 'practicalSubjects', id), finalUpdates);
    invalidateCrossModuleCaches(['memoSelection']);
    await logActivity('PRACTICAL_SUBJECT_UPDATED', `Updated practical subject ${id}`, 'PracticalSubject', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `practicalSubjects/${id}`);
  }
}

export async function deletePracticalSubject(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'practicalSubjects', id));
    invalidateCrossModuleCaches(['memoSelection']);
    await logActivity('PRACTICAL_SUBJECT_DELETED', `Deleted practical subject ${id}`, 'PracticalSubject', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `practicalSubjects/${id}`);
  }
}

export { matchPracticalSubject } from '../lib/practicalSubjectMatcher';

// ==================== ACADEMIC PAPERS (MJC, MIC, MDC) ====================

export function subscribeToAcademicPapers(
  callback: (papers: AcademicPaper[]) => void,
  session?: string,
  semester?: string,
  subjectType?: SubjectType,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'academicPapers');
  const constraints: any[] = [];
  if (session && session !== 'ALL') constraints.push(where('session', '==', session));
  if (semester && semester !== 'ALL') constraints.push(where('semester', '==', semester));
  if (subjectType && subjectType !== ('ALL' as any)) constraints.push(where('subjectType', '==', subjectType));

  const q = constraints.length > 0 ? query(colRef, ...constraints) : colRef;
  return onSnapshot(
    q,
    (snap) => {
      const list: AcademicPaper[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicPaper));
      list.sort((a, b) => a.paperName.localeCompare(b.paperName, undefined, { numeric: true }));
      callback(list);
    },
    (error) => {
      console.warn('Real-time academic papers subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'academicPapers');
    }
  );
}

export async function getAcademicPapers(
  session?: string,
  semester?: string,
  subjectType?: SubjectType
): Promise<AcademicPaper[]> {
  try {
    const colRef = collection(db, 'academicPapers');
    const constraints: any[] = [];
    if (session) constraints.push(where('session', '==', session));
    if (semester) constraints.push(where('semester', '==', semester));
    if (subjectType) constraints.push(where('subjectType', '==', subjectType));

    const q = constraints.length > 0 ? query(colRef, ...constraints) : colRef;
    const snap = await getDocs(q);
    const list: AcademicPaper[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AcademicPaper));
    return list.sort((a, b) => a.paperName.localeCompare(b.paperName, undefined, { numeric: true }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'academicPapers');
  }
}

export async function createAcademicPaper(data: {
  session: string;
  semester: string;
  subjectType: SubjectType;
  paperName: string;
  description?: string;
}): Promise<AcademicPaper> {
  const cleanSession = data.session.trim().replace(/[^a-zA-Z0-9]/g, '_');
  const cleanSem = data.semester.trim().replace(/[^a-zA-Z0-9]/g, '_');
  const cleanName = data.paperName.trim().toUpperCase();
  const cleanPaperKey = cleanName.replace(/[^A-Z0-9]/g, '_');

  const id = `paper_${cleanSession}_${cleanSem}_${data.subjectType}_${cleanPaperKey}`;

  const paper: AcademicPaper = {
    id,
    session: data.session.trim(),
    semester: data.semester.trim(),
    subjectType: data.subjectType,
    paperName: cleanName,
    description: data.description || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'academicPapers', id), paper);
    await logActivity(
      'PAPER_CREATED',
      `Created ${data.subjectType} paper "${cleanName}" for ${data.session} (${data.semester})`,
      'AcademicPaper',
      id
    );
    return paper;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'academicPapers');
  }
}

export async function updateAcademicPaper(id: string, updates: Partial<AcademicPaper>): Promise<void> {
  try {
    const finalUpdates: any = { ...updates, updatedAt: new Date().toISOString() };
    if (updates.paperName) {
      finalUpdates.paperName = updates.paperName.trim().toUpperCase();
    }
    await updateDoc(doc(db, 'academicPapers', id), finalUpdates);
    await logActivity('PAPER_UPDATED', `Updated paper ${id}`, 'AcademicPaper', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `academicPapers/${id}`);
  }
}

export async function deleteAcademicPaper(id: string): Promise<void> {
  try {
    // 1. Cascade delete associated paper students in batches
    const studSnap = await getDocs(query(collection(db, 'paperStudents'), where('paperId', '==', id)));
    if (!studSnap.empty) {
      const batch = writeBatch(db);
      studSnap.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    // 2. Cascade delete associated examiner assignments in batches
    const asgnSnap = await getDocs(query(collection(db, 'examinerAssignments'), where('paperId', '==', id)));
    if (!asgnSnap.empty) {
      const batch = writeBatch(db);
      asgnSnap.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    await deleteDoc(doc(db, 'academicPapers', id));
    await logActivity('PAPER_DELETED', `Deleted paper ${id} and cleaned up linked students and assignments`, 'AcademicPaper', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `academicPapers/${id}`);
  }
}

// ==================== PAPER STUDENTS (EXCEL UPLOAD PER PAPER) ====================

export function generatePermanentPaperStudentId(
  session: string,
  semester: string,
  subjectType: string,
  paperName: string,
  rollNumber: string
): string {
  const cSess = session.replace(/[^a-zA-Z0-9]/g, '_');
  const cSem = semester.replace(/[^a-zA-Z0-9]/g, '_');
  const cType = subjectType.trim().toUpperCase();
  const cPaper = paperName.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const cRoll = rollNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return `std_${cSess}_${cSem}_${cType}_${cPaper}_${cRoll}`;
}

export function subscribeToPaperStudents(
  paperId: string,
  callback: (students: PaperStudent[]) => void,
  onError?: (err: any) => void
): Unsubscribe {
  const colRef = collection(db, 'paperStudents');
  const q = query(colRef, where('paperId', '==', paperId));
  return onSnapshot(
    q,
    (snap) => {
      const list: PaperStudent[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as PaperStudent));
      list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
      callback(list);
    },
    (error) => {
      console.warn('Real-time paper students subscription error:', error);
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'paperStudents');
    }
  );
}

export async function getPaperStudents(paperId?: string): Promise<PaperStudent[]> {
  try {
    const colRef = collection(db, 'paperStudents');
    const q = paperId ? query(colRef, where('paperId', '==', paperId)) : colRef;
    const snap = await getDocs(q);
    const list: PaperStudent[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as PaperStudent));
    return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'paperStudents');
  }
}

export async function batchImportPaperStudents(
  studentsList: Array<Omit<PaperStudent, 'id' | 'createdAt'>>,
  onProgress?: (done: number, total: number) => void
): Promise<{ added: number; updated: number; groupedBySubject: Record<string, number> }> {
  try {
    if (!Array.isArray(studentsList) || studentsList.length === 0) {
      return { added: 0, updated: 0, groupedBySubject: {} };
    }

    const CHUNK_SIZE = 350;
    let count = 0;
    const groupedBySubject: Record<string, number> = {};
    const nowIso = new Date().toISOString();

    for (let i = 0; i < studentsList.length; i += CHUNK_SIZE) {
      const chunk = studentsList.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const data of chunk) {
        const cleanRoll = String(data.rollNumber || '').trim().toUpperCase();
        const cleanName = String(data.studentName || '').trim();
        const cleanSubject = String(data.subject || '').trim().toUpperCase();
        if (!cleanRoll || !cleanName || !cleanSubject) continue;

        const id = generatePermanentPaperStudentId(
          data.session,
          data.semester,
          data.subjectType,
          data.paperName,
          cleanRoll
        );

        const record: PaperStudent = {
          id,
          paperId: String(data.paperId || ''),
          session: String(data.session || ''),
          semester: String(data.semester || ''),
          subjectType: String(data.subjectType || 'MJC'),
          paperName: String(data.paperName || ''),
          rollNumber: cleanRoll,
          studentName: cleanName,
          subject: cleanSubject,
          fatherName: String(data.fatherName || '').trim(),
          section: String(data.section || 'A').trim() || 'A',
          serialNo: data.serialNo !== undefined && data.serialNo !== null ? data.serialNo : count + 1,
          status: 'active',
          createdAt: nowIso,
        };

        batch.set(doc(db, 'paperStudents', id), record, { merge: true });
        count++;
        groupedBySubject[cleanSubject] = (groupedBySubject[cleanSubject] || 0) + 1;
      }

      await batch.commit();
      if (onProgress) {
        onProgress(Math.min(i + chunk.length, studentsList.length), studentsList.length);
      }
    }

    invalidateCrossModuleCaches();
    await logActivity(
      'PAPER_STUDENTS_IMPORTED',
      `Imported ${count} student records across ${Object.keys(groupedBySubject).length} practical subjects for paper`,
      'PaperStudent'
    );

    return { added: count, updated: 0, groupedBySubject };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'paperStudents/batch');
  }
}

export async function deletePaperStudent(id: string): Promise<void> {
  try {
    let rollNumber = '';
    let paperId = '';
    try {
      const psDoc = await getDoc(doc(db, 'paperStudents', id));
      if (psDoc.exists()) {
        const d = psDoc.data() as any;
        rollNumber = d.rollNumber || '';
        paperId = d.paperId || '';
      }
    } catch {}

    const cleanRoll = rollNumber.trim().toUpperCase();

    // 1. Delete from paperStudents
    await deleteDoc(doc(db, 'paperStudents', id));

    // 2. Delete from students where id == id or rollNumber == cleanRoll
    try {
      if (cleanRoll) {
        const sSnap = await getDocs(query(collection(db, 'students'), where('rollNumber', '==', cleanRoll)));
        if (!sSnap.empty) {
          const batchS = writeBatch(db);
          sSnap.forEach((d) => batchS.delete(d.ref));
          await batchS.commit();
        }
      }
    } catch {}

    // 3. Delete from formEnrollments where studentId == id or rollNumber == cleanRoll
    const affectedFormIds = new Set<string>();
    try {
      const enrSnap = await getDocs(collection(db, 'formEnrollments'));
      const batchE = writeBatch(db);
      let eCount = 0;
      enrSnap.forEach((d) => {
        const data = d.data() as FormEnrollment;
        if (data.studentId === id || (cleanRoll && data.rollNumber && data.rollNumber.trim().toUpperCase() === cleanRoll)) {
          batchE.delete(d.ref);
          if (data.practicalFormId) affectedFormIds.add(data.practicalFormId);
          eCount++;
        }
      });
      if (eCount > 0) await batchE.commit();
    } catch {}

    // 4. Update studentCount on affected forms
    for (const fId of affectedFormIds) {
      try {
        const remaining = await getDocs(query(collection(db, 'formEnrollments'), where('practicalFormId', '==', fId)));
        await updateDoc(doc(db, 'practicalForms', fId), {
          studentCount: remaining.size,
          updatedAt: new Date().toISOString(),
        });
      } catch {}
    }

    // 5. Update examinerAssignments if paperId exists
    if (paperId) {
      try {
        const asgns = await getDocs(query(collection(db, 'examinerAssignments'), where('paperId', '==', paperId)));
        for (const aDoc of asgns.docs) {
          const aData = aDoc.data() as any;
          const remainingStudents = await getDocs(
            query(collection(db, 'paperStudents'), where('paperId', '==', paperId), where('subject', '==', aData.subjectName))
          );
          await updateDoc(aDoc.ref, {
            totalStudents: remainingStudents.size,
            pendingCount: Math.max(0, remainingStudents.size - (aData.evaluatedCount || 0) - (aData.absentCount || 0)),
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {}
    }

    invalidateCrossModuleCaches();
    await logActivity('PAPER_STUDENT_DELETED', `Deleted candidate ${id} (${cleanRoll}) from all active rosters`, 'PaperStudent', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `paperStudents/${id}`);
  }
}

// ==================== EXAMINER ASSIGNMENTS ====================

export function generateSecureExaminerToken(): string {
  const time = Date.now().toString(36);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `tok_${time}_${hex}`;
  }
  const rand = Math.random().toString(36).substring(2, 12);
  return `tok_${time}_${rand}`;
}

export async function getExaminerAssignments(filters?: {
  session?: string;
  semester?: string;
  subjectType?: SubjectType | 'ALL';
  paperId?: string;
  subjectName?: string;
}): Promise<ExaminerAssignment[]> {
  try {
    const colRef = collection(db, 'examinerAssignments');
    const constraints: any[] = [];
    if (filters?.session && filters.session !== 'ALL') constraints.push(where('session', '==', filters.session));
    if (filters?.semester && filters.semester !== 'ALL') constraints.push(where('semester', '==', filters.semester));
    if (filters?.subjectType && filters.subjectType !== 'ALL') constraints.push(where('subjectType', '==', filters.subjectType));
    if (filters?.paperId && filters.paperId !== 'ALL') constraints.push(where('paperId', '==', filters.paperId));
    if (filters?.subjectName && filters.subjectName !== 'ALL') constraints.push(where('subjectName', '==', filters.subjectName));

    const q = constraints.length > 0 ? query(colRef, ...constraints) : colRef;
    const snap = await getDocs(q);
    const list: ExaminerAssignment[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as ExaminerAssignment));
    return list.sort((a, b) => a.subjectName.localeCompare(b.subjectName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'examinerAssignments');
  }
}

export async function getExaminerAssignmentByToken(token: string): Promise<ExaminerAssignment | null> {
  try {
    const q = query(collection(db, 'examinerAssignments'), where('token', '==', token.trim()), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const docData = snap.docs[0];
    return { id: docData.id, ...docData.data() } as ExaminerAssignment;
  } catch (err) {
    console.warn('Error fetching assignment by token:', err);
    return null;
  }
}

export async function saveExaminerAssignment(
  data: Omit<ExaminerAssignment, 'id' | 'createdAt' | 'updatedAt' | 'token'> & {
    id?: string;
    token?: string;
  }
): Promise<ExaminerAssignment> {
  const isNew = !data.id;
  const id = data.id || `asgn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();
  const token = data.token || generateSecureExaminerToken();

  const assignment: ExaminerAssignment = {
    ...data,
    id,
    token,
    status: data.status || 'Not Started',
    isLocked: data.isLocked || false,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'examinerAssignments', id), assignment, { merge: true });
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    await logActivity(
      isNew ? 'EXAMINER_ASSIGNMENT_CREATED' : 'EXAMINER_ASSIGNMENT_UPDATED',
      `Configured assignment for ${assignment.paperName} (${assignment.subjectName}) - Examiner: ${assignment.examinerName}`,
      'ExaminerAssignment',
      id
    );
    return assignment;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `examinerAssignments/${id}`);
  }
}

export async function deleteExaminerAssignment(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'examinerAssignments', id));
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    await logActivity('EXAMINER_ASSIGNMENT_DELETED', `Deleted assignment ${id}`, 'ExaminerAssignment', id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `examinerAssignments/${id}`);
  }
}

export async function regenerateAssignmentToken(assignmentId: string): Promise<string> {
  const newToken = generateSecureExaminerToken();
  try {
    await updateDoc(doc(db, 'examinerAssignments', assignmentId), {
      token: newToken,
      updatedAt: new Date().toISOString(),
    });
    await logActivity('ASSIGNMENT_TOKEN_REGENERATED', `Regenerated token for assignment ${assignmentId}`, 'ExaminerAssignment', assignmentId);
    return newToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `examinerAssignments/${assignmentId}`);
  }
}

export async function reopenExaminerAssignment(assignmentId: string, reopenedBy = 'Administrator'): Promise<void> {
  try {
    await updateDoc(doc(db, 'examinerAssignments', assignmentId), {
      isLocked: false,
      status: 'In Progress',
      reopenedAt: new Date().toISOString(),
      reopenedBy,
      updatedAt: new Date().toISOString(),
    });
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    await logActivity('ASSIGNMENT_REOPENED', `Admin reopened assignment ${assignmentId} for marks revision`, 'ExaminerAssignment', assignmentId, reopenedBy);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `examinerAssignments/${assignmentId}`);
  }
}

export async function finalSubmitExaminerAssignment(assignmentId: string, examinerName: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'examinerAssignments', assignmentId), {
      isLocked: true,
      status: 'Final Submitted',
      submittedAt: new Date().toISOString(),
      submittedBy: examinerName,
      updatedAt: new Date().toISOString(),
    });
    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    await logActivity('ASSIGNMENT_FINAL_SUBMITTED', `Examiner ${examinerName} finalized and locked marks submission for ${assignmentId}`, 'ExaminerAssignment', assignmentId, examinerName);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `examinerAssignments/${assignmentId}`);
  }
}

// ==================== ASSIGNMENT MARKS (CLOUD DRAFTS & AUTO-SAVE) ====================

export async function getAssignmentMarks(assignmentId: string): Promise<AssignmentMarkRecord[]> {
  try {
    const q = query(collection(db, 'marks'), where('assignmentId', '==', assignmentId));
    const snap = await getDocs(q);
    const list: AssignmentMarkRecord[] = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() } as AssignmentMarkRecord));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'marks');
  }
}

export interface SaveAssignmentMarksOptions {
  skipVerifyRead?: boolean;
  skipActivityLog?: boolean;
  statsOverride?: {
    totalStudents: number;
    evaluatedCount: number;
    absentCount: number;
    pendingCount: number;
  };
}

export async function saveAssignmentMarks(
  assignment: ExaminerAssignment,
  records: Array<{
    studentId: string;
    rollNumber: string;
    studentName: string;
    subject: string;
    marksObtained: number | null;
    isPresent: boolean;
    remarks?: string;
  }>,
  updatedBy = 'Examiner',
  options?: SaveAssignmentMarksOptions
): Promise<{ savedCount: number; verified: boolean }> {
  if (!records || records.length === 0) {
    return { savedCount: 0, verified: true };
  }

  let liveSnap;
  try {
    liveSnap = await getDoc(doc(db, 'examinerAssignments', assignment.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `examinerAssignments/${assignment.id}`);
  }
  if (liveSnap && liveSnap.exists()) {
    const liveData = liveSnap.data() as ExaminerAssignment;
    if (liveData.isLocked || liveData.status === 'Final Submitted') {
      throw new Error(
        'Marks are permanently locked after final submission. Administrator unlock is required before editing.'
      );
    }
  }

  try {
    const now = new Date().toISOString();
    const batchSize = 400;

    let recEvaluated = 0;
    let recAbsent = 0;
    let recPending = 0;

    for (let i = 0; i < records.length; i += batchSize) {
      const chunk = records.slice(i, i + batchSize);
      const batch = writeBatch(db);
      const isLastChunk = i + batchSize >= records.length;

      chunk.forEach((r) => {
        const sId = r.studentId.trim().replace(/[^a-zA-Z0-9]/g, '_');
        const id = `mark_${assignment.id}_${sId}`;
        const resStatus = calculateResultStatus(r.marksObtained, r.isPresent, assignment.minMarks);

        if (!r.isPresent) recAbsent++;
        else if (r.marksObtained !== null && r.marksObtained !== undefined) recEvaluated++;
        else recPending++;

        const markData = {
          id,
          assignmentId: assignment.id,
          practicalFormId: assignment.paperId || assignment.id,
          studentId: r.studentId,
          rollNumber: r.rollNumber.trim().toUpperCase(),
          studentName: r.studentName.trim(),
          subject: r.subject.trim().toUpperCase(),
          marksObtained: r.isPresent ? r.marksObtained : null,
          isPresent: r.isPresent,
          remarks: r.remarks || '',
          resultStatus: resStatus,
          updatedAt: now,
          updatedBy,
        };

        batch.set(doc(db, 'marks', id), markData, { merge: true });
      });

      if (isLastChunk) {
        const totalStudents = options?.statsOverride?.totalStudents ?? records.length;
        const evaluatedCount = options?.statsOverride?.evaluatedCount ?? recEvaluated;
        const absentCount = options?.statsOverride?.absentCount ?? recAbsent;
        const pendingCount = options?.statsOverride?.pendingCount ?? recPending;

        // Update assignment stats & progress status atomically
        let newStatus: AssignmentStatus = 'Draft Saved';
        if (evaluatedCount + absentCount === 0) newStatus = 'Not Started';
        else if (pendingCount > 0) newStatus = 'In Progress';
        else if (pendingCount === 0 && totalStudents > 0) newStatus = 'Ready to Submit';

        batch.update(doc(db, 'examinerAssignments', assignment.id), {
          totalStudents,
          evaluatedCount,
          absentCount,
          pendingCount,
          status: assignment.isLocked ? 'Final Submitted' : newStatus,
          updatedAt: now,
        });
      }

      await batch.commit();
    }

    let verified = true;
    if (!options?.skipVerifyRead) {
      // Bounded 1-doc verification query instead of reading every mark in the assignment
      const verifySnap = await getDocs(
        query(collection(db, 'marks'), where('assignmentId', '==', assignment.id), limit(1))
      );
      verified = verifySnap.size > 0;
    }

    if (!options?.skipActivityLog) {
      await logActivity(
        'ASSIGNMENT_MARKS_SAVED',
        `Saved & verified marks for ${records.length} candidates in assignment ${assignment.id}`,
        'AssignmentMarkRecord',
        assignment.id,
        updatedBy
      );
    }

    invalidateCrossModuleCaches(['collegeStats', 'practicalMarks']);
    return { savedCount: records.length, verified };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'marks/assignment');
    throw err;
  }
}

// ==================== SYSTEM APPEARANCE SETTINGS ====================

const DEFAULT_APPEARANCE: AppearanceSettings = {
  appearanceMode: 'dark',
  selectedFont: 'Inter',
  selectedTheme: 'blue',
};

export async function getAppearanceSettings(): Promise<AppearanceSettings> {
  try {
    const docRef = doc(db, 'systemSettings', 'appearance');
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return {
        ...DEFAULT_APPEARANCE,
        ...snap.data(),
      } as AppearanceSettings;
    }
  } catch (err) {
    console.warn('Could not load appearance settings from Firestore:', err);
  }
  return DEFAULT_APPEARANCE;
}

export async function saveAppearanceSettings(
  settings: Partial<AppearanceSettings>,
  updatedBy = 'Administrator'
): Promise<AppearanceSettings> {
  const merged: AppearanceSettings = {
    ...DEFAULT_APPEARANCE,
    ...settings,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  try {
    await setDoc(doc(db, 'systemSettings', 'appearance'), merged, { merge: true });
    await logActivity(
      'APPEARANCE_UPDATED',
      `Appearance customized: Mode=${merged.appearanceMode}, Font=${merged.selectedFont}, Theme=${merged.selectedTheme}`,
      'AppearanceSettings',
      'appearance',
      updatedBy
    );
  } catch (err) {
    console.warn('Could not save appearance settings to Firestore:', err);
  }

  return merged;
}

// ==================== ADMIN PROFILE & PASSWORD ====================

export async function fetchAdminProfile(token: string): Promise<AdminProfile | null> {
  try {
    const res = await fetch('/api/admin/profile', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.profile || null;
  } catch (err) {
    console.error('fetchAdminProfile error:', err);
    return null;
  }
}

export async function updateAdminProfile(
  updates: Partial<AdminProfile>,
  token: string
): Promise<{ success: boolean; profile?: AdminProfile; error?: string }> {
  try {
    const res = await fetch('/api/admin/profile', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.error || data.message || 'Failed to update profile' };
    }
    return { success: true, profile: data.profile };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function changeAdminPassword(
  payload: { currentPassword: string; newPassword: string; confirmPassword: string },
  token: string
): Promise<{ success: boolean; message?: string; newToken?: string; error?: string }> {
  try {
    const res = await fetch('/api/admin/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.error || data.message || 'Failed to change password' };
    }
    return { success: true, message: data.message, newToken: data.newToken };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

export async function updateAdminUsername(
  newUsername: string,
  token: string
): Promise<{ success: boolean; profile?: AdminProfile; newToken?: string; message?: string; error?: string }> {
  try {
    const res = await fetch('/api/admin/change-username', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ newUsername }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.error || data.message || 'Failed to update User ID' };
    }
    return {
      success: true,
      profile: data.profile,
      newToken: data.newToken,
      message: data.message,
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Network error' };
  }
}

