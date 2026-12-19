import crypto from 'node:crypto';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDb } from './firestoreServer.ts';
import type {
  AllowedSubjectSummary,
  CiaForm,
  CiaMarkRecord,
  MajorIncharge,
  MasterSubject,
  NepEligibilityRule,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
  NepSubjectUpdateForm,
  StudentSubjectSelection,
  SubjectUpdateWorkflowStatus,
} from '../src/types/index.ts';

function norm(val: unknown): string {
  return String(val ?? '').trim();
}

function normUpper(val: unknown): string {
  return norm(val).toUpperCase();
}

function slug(val: unknown): string {
  return norm(val)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function buildNepEnrollmentId(session: string, semester: string, rollNumber: string): string {
  return `nep_${slug(session)}_${slug(semester)}_${slug(normUpper(rollNumber))}`;
}

export function generateSecurePortalToken(prefix: 'su' | 'cia' | 'inc'): string {
  return `${prefix}_${crypto.randomBytes(18).toString('base64url')}`;
}

async function writeNepActivityLog(
  action: string,
  entityType: string,
  entityId: string,
  details: string,
  performedBy: string
): Promise<void> {
  try {
    const db = getDb();
    const id = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await setDoc(doc(db, 'activityLogs', id), {
      id,
      action,
      entityType,
      entityId,
      details,
      performedBy: performedBy || 'System',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[NEP Server] Activity log notice:', (err as Error).message);
  }
}

// ==================== MASTER SUBJECTS (CENTRAL SUBJECT MASTER) ====================

const SUBJECT_TYPE_SORT_ORDER = ['MJC', 'MIC', 'MDC', 'AEC', 'SEC', 'VAC'];

export async function listMasterSubjectsServer(): Promise<MasterSubject[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'masterSubjects'));
  const list = snap.docs.map((d) => ({ ...(d.data() as Omit<MasterSubject, 'id'>), id: d.id }));
  return list.sort((a, b) => {
    const typeA = String(a.subjectType || '').trim().toUpperCase();
    const typeB = String(b.subjectType || '').trim().toUpperCase();
    const rankA = SUBJECT_TYPE_SORT_ORDER.indexOf(typeA);
    const rankB = SUBJECT_TYPE_SORT_ORDER.indexOf(typeB);
    const effA = rankA === -1 ? 999 : rankA;
    const effB = rankB === -1 ? 999 : rankB;
    if (effA !== effB) return effA - effB;
    if (typeA !== typeB) return typeA.localeCompare(typeB);
    const nameCmp = String(a.subjectName || '').localeCompare(String(b.subjectName || ''));
    if (nameCmp !== 0) return nameCmp;
    return String(a.subjectCode || '').localeCompare(String(b.subjectCode || ''));
  });
}

export async function upsertMasterSubjectServer(
  input: Partial<MasterSubject> & { id?: string },
  performedBy: string
): Promise<MasterSubject> {
  const db = getDb();
  const subjectCode = normUpper(input.subjectCode);
  const subjectName = norm(input.subjectName);
  const subjectType = normUpper(input.subjectType);
  const departmentId = norm(input.departmentId) || 'GENERAL';
  const departmentName = norm(input.departmentName) || (departmentId === 'GENERAL' ? 'General / Inter-departmental' : '');

  if (!subjectCode) throw new Error('Subject Code is required.');
  if (!subjectName) throw new Error('Subject Name is required.');
  if (!subjectType) throw new Error('Subject Type is required.');

  const all = await listMasterSubjectsServer();
  const dup = all.find(
    (s) => normUpper(s.subjectCode) === subjectCode && s.id !== input.id
  );
  if (dup) {
    throw new Error(
      `Duplicate Subject Code "${subjectCode}" already exists as "${dup.subjectName}" (${dup.subjectType}).`
    );
  }

  const now = new Date().toISOString();
  const id = input.id || `msubj_${slug(subjectCode)}_${slug(subjectType)}`;
  const existingSnap = input.id ? await getDoc(doc(db, 'masterSubjects', id)) : null;
  const existingData = existingSnap?.exists() ? (existingSnap.data() as MasterSubject) : null;

  const record: MasterSubject = {
    id,
    subjectCode,
    subjectName,
    subjectType,
    departmentId,
    departmentName: departmentName || existingData?.departmentName || '',
    applicableSessions: Array.isArray(input.applicableSessions)
      ? input.applicableSessions.map(norm).filter(Boolean)
      : existingData?.applicableSessions || [],
    applicableSemesters: Array.isArray(input.applicableSemesters)
      ? input.applicableSemesters.map(norm).filter(Boolean)
      : existingData?.applicableSemesters || [],
    isActive: input.isActive !== undefined ? Boolean(input.isActive) : existingData?.isActive ?? true,
    isMajorEligible:
      input.isMajorEligible !== undefined
        ? Boolean(input.isMajorEligible)
        : subjectType === 'MJC',
    hasPractical: input.hasPractical !== undefined ? Boolean(input.hasPractical) : Boolean(existingData?.hasPractical),
    hasCia: input.hasCia !== undefined ? Boolean(input.hasCia) : existingData?.hasCia ?? true,
    credits: input.credits !== undefined ? Number(input.credits) : existingData?.credits ?? 4,
    maxMarks: input.maxMarks !== undefined ? Number(input.maxMarks) : existingData?.maxMarks ?? 100,
    ciaMaxMarks: input.ciaMaxMarks !== undefined ? Number(input.ciaMaxMarks) : existingData?.ciaMaxMarks ?? 30,
    practicalMaxMarks:
      input.practicalMaxMarks !== undefined ? Number(input.practicalMaxMarks) : existingData?.practicalMaxMarks ?? 50,
    description: norm(input.description ?? existingData?.description ?? ''),
    createdAt: existingData?.createdAt || now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'masterSubjects', id), record, { merge: true });
  await writeNepActivityLog(
    existingData ? 'MASTER_SUBJECT_UPDATED' : 'MASTER_SUBJECT_CREATED',
    'MasterSubject',
    id,
    `${existingData ? 'Updated' : 'Created'} Central Subject ${subjectCode} - ${subjectName} (${subjectType})`,
    performedBy
  );
  return record;
}

export async function deleteMasterSubjectServer(id: string, performedBy: string): Promise<void> {
  const db = getDb();
  const ref = doc(db, 'masterSubjects', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error('Master subject record not found.');
  }
  const subj = snap.data() as MasterSubject;
  const code = normUpper(subj.subjectCode);

  const [rulesSnap, inchargeSnap, enrollmentsSnap, ciaFormsSnap, ciaMarksSnap, practicalSnap] =
    await Promise.all([
      getDocs(collection(db, 'nepEligibilityRules')),
      getDocs(collection(db, 'majorIncharges')),
      getDocs(collection(db, 'nepStudentEnrollments')),
      getDocs(collection(db, 'ciaForms')),
      getDocs(collection(db, 'ciaMarks')),
      getDocs(collection(db, 'practicalForms')),
    ]);

  const referencedIn: string[] = [];

  for (const d of rulesSnap.docs) {
    const r = d.data() as NepEligibilityRule;
    if (r.majorSubjectId === id || normUpper(r.majorSubjectCode) === code || (r.allowedSubjectIds || []).includes(id)) {
      referencedIn.push('Major-wise Eligibility Rules');
      break;
    }
  }
  for (const d of inchargeSnap.docs) {
    const inc = d.data() as MajorIncharge;
    if (inc.majorSubjectId === id || normUpper(inc.majorSubjectCode) === code) {
      referencedIn.push('Major Incharge Assignments');
      break;
    }
  }
  for (const d of enrollmentsSnap.docs) {
    const e = d.data() as NepStudentEnrollment;
    if (e.majorSubjectId === id || normUpper(e.majorSubjectCode) === code) {
      referencedIn.push('NEP Student Enrollments');
      break;
    }
    const selLists = Object.values(e.selectedSubjects || {}).flat();
    if (selLists.some((s) => s.subjectId === id || normUpper(s.subjectCode) === code)) {
      referencedIn.push('Student Subject Selections');
      break;
    }
  }
  for (const d of ciaFormsSnap.docs) {
    const c = d.data() as CiaForm;
    if (c.majorSubjectId === id || c.targetSubjectId === id || normUpper(c.majorSubjectCode) === code) {
      referencedIn.push('CIA Forms');
      break;
    }
  }
  for (const d of ciaMarksSnap.docs) {
    const m = d.data() as CiaMarkRecord;
    if (m.subjectId === id || normUpper(m.subjectCode) === code) {
      referencedIn.push('CIA Marks Records');
      break;
    }
  }
  for (const d of practicalSnap.docs) {
    const p = d.data() as any;
    if (p.subjectId === id || normUpper(p.subjectCode) === code) {
      referencedIn.push('Practical Forms');
      break;
    }
  }

  if (referencedIn.length > 0) {
    throw new Error(
      `Cannot permanently delete "${subj.subjectName}" (${code}) because it is referenced in: ${referencedIn.join(', ')}. Deactivate it instead so historical records remain intact.`
    );
  }

  await deleteDoc(ref);
  await writeNepActivityLog(
    'MASTER_SUBJECT_DELETED',
    'MasterSubject',
    id,
    `Deleted unused Master Subject ${code} - ${subj.subjectName}`,
    performedBy
  );
}

// ==================== MAJOR-WISE NEP ELIGIBILITY CONFIGURATION ====================

export async function listNepEligibilityRulesServer(): Promise<NepEligibilityRule[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'nepEligibilityRules'));
  return snap.docs
    .map((d) => ({ ...(d.data() as Omit<NepEligibilityRule, 'id'>), id: d.id }))
    .sort((a, b) =>
      `${a.session || ''}_${a.semester || ''}_${a.majorSubjectCode || ''}_${a.subjectType || ''}`.localeCompare(
        `${b.session || ''}_${b.semester || ''}_${b.majorSubjectCode || ''}_${b.subjectType || ''}`
      )
    );
}

export async function upsertNepEligibilityRuleServer(
  input: {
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
  },
  performedBy: string
): Promise<NepEligibilityRule> {
  const db = getDb();
  const session = norm(input.session);
  const semester = norm(input.semester);
  const departmentId = norm(input.departmentId);
  const majorSubjectCode = normUpper(input.majorSubjectCode);
  const majorSubjectName = norm(input.majorSubjectName);
  const subjectType = normUpper(input.subjectType);
  const minSelect = Math.max(0, Number(input.minSelect ?? 1));
  const maxSelect = Math.max(minSelect, Number(input.maxSelect ?? 1));

  if (!session || !semester || !majorSubjectCode || !subjectType) {
    throw new Error('Session, Semester, Major Subject (MJC), and Target Subject Type are required.');
  }
  if (!Array.isArray(input.allowedSubjects) || input.allowedSubjects.length === 0) {
    throw new Error('Please choose at least one allowed subject for this Major-wise rule.');
  }
  if (minSelect > input.allowedSubjects.length) {
    throw new Error(`Minimum required selections (${minSelect}) cannot exceed total allowed subjects (${input.allowedSubjects.length}).`);
  }

  const ruleId =
    input.id ||
    `rule_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${slug(subjectType)}`;
  const existingSnap = await getDoc(doc(db, 'nepEligibilityRules', ruleId));
  const existingData = existingSnap.exists() ? (existingSnap.data() as NepEligibilityRule) : null;
  const now = new Date().toISOString();

  const cleanAllowed: AllowedSubjectSummary[] = input.allowedSubjects.map((s) => ({
    subjectId: norm(s.subjectId),
    subjectCode: normUpper(s.subjectCode),
    subjectName: norm(s.subjectName),
    subjectType: normUpper(s.subjectType || subjectType),
    departmentId: norm(s.departmentId),
    departmentName: norm(s.departmentName),
  }));

  const rule: NepEligibilityRule = {
    id: ruleId,
    session,
    semester,
    departmentId,
    departmentName: norm(input.departmentName || existingData?.departmentName || ''),
    majorSubjectId: norm(input.majorSubjectId),
    majorSubjectCode,
    majorSubjectName,
    subjectType,
    allowedSubjectIds: cleanAllowed.map((s) => s.subjectId),
    allowedSubjects: cleanAllowed,
    minSelect,
    maxSelect,
    isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
    notes: norm(input.notes),
    createdAt: existingData?.createdAt || now,
    updatedAt: now,
    createdBy: performedBy,
  };

  await setDoc(doc(db, 'nepEligibilityRules', ruleId), rule, { merge: true });
  await writeNepActivityLog(
    existingData ? 'NEP_ELIGIBILITY_RULE_UPDATED' : 'NEP_ELIGIBILITY_RULE_CREATED',
    'NepEligibilityRule',
    ruleId,
    `Configured ${subjectType} eligibility for Major ${majorSubjectCode} (${session}, ${semester}): ${cleanAllowed.length} allowed subject(s), select ${minSelect}-${maxSelect}`,
    performedBy
  );
  return rule;
}

export async function deleteNepEligibilityRuleServer(ruleId: string, performedBy: string): Promise<void> {
  const db = getDb();
  const ref = doc(db, 'nepEligibilityRules', ruleId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Eligibility rule not found.');
  await deleteDoc(ref);
  await writeNepActivityLog(
    'NEP_ELIGIBILITY_RULE_DELETED',
    'NepEligibilityRule',
    ruleId,
    `Removed eligibility rule ${ruleId}`,
    performedBy
  );
}

// ==================== MAJOR INCHARGE MANAGEMENT ====================

export async function listMajorInchargesServer(): Promise<MajorIncharge[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'majorIncharges'));
  return snap.docs
    .map((d) => ({ ...(d.data() as Omit<MajorIncharge, 'id'>), id: d.id }))
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
}

export async function upsertMajorInchargeServer(
  input: Partial<MajorIncharge> & { id?: string; regenerateToken?: boolean },
  performedBy: string
): Promise<MajorIncharge> {
  const db = getDb();
  const inchargeName = norm(input.inchargeName);
  const departmentId = norm(input.departmentId);
  const departmentName = norm(input.departmentName);
  const majorSubjectCode = normUpper(input.majorSubjectCode);
  const majorSubjectName = norm(input.majorSubjectName);
  const majorSubjectId = norm(input.majorSubjectId);
  const session = norm(input.session);
  const semester = norm(input.semester);

  if (!inchargeName || !departmentId || !majorSubjectCode || !session || !semester) {
    throw new Error('Incharge Name, Department, Major Subject, Session, and Semester are required.');
  }

  const id =
    input.id ||
    `inc_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
  const existingSnap = input.id ? await getDoc(doc(db, 'majorIncharges', id)) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as MajorIncharge) : null;
  const now = new Date().toISOString();

  const token =
    input.regenerateToken || !existing?.accessToken
      ? generateSecurePortalToken('inc')
      : existing.accessToken;

  const record: MajorIncharge = {
    id,
    inchargeName,
    inchargeEmail: norm(input.inchargeEmail || existing?.inchargeEmail || ''),
    inchargePhone: norm(input.inchargePhone || existing?.inchargePhone || ''),
    userId: norm(input.userId || existing?.userId || ''),
    departmentId,
    departmentName: departmentName || existing?.departmentName || '',
    majorSubjectId: majorSubjectId || existing?.majorSubjectId || '',
    majorSubjectCode,
    majorSubjectName: majorSubjectName || existing?.majorSubjectName || majorSubjectCode,
    session,
    semester,
    permissions: {
      subjectUpdate: input.permissions?.subjectUpdate ?? existing?.permissions?.subjectUpdate ?? true,
      ciaMarks: input.permissions?.ciaMarks ?? existing?.permissions?.ciaMarks ?? true,
      viewReports: input.permissions?.viewReports ?? existing?.permissions?.viewReports ?? true,
    },
    accessToken: token,
    tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : existing?.tokenExpiresAt,
    isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing?.isActive ?? true,
    isRevoked: input.isRevoked !== undefined ? Boolean(input.isRevoked) : existing?.isRevoked ?? false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    createdBy: existing?.createdBy || performedBy,
  };

  await setDoc(doc(db, 'majorIncharges', id), record, { merge: true });
  await writeNepActivityLog(
    existing ? 'MAJOR_INCHARGE_UPDATED' : 'MAJOR_INCHARGE_ASSIGNED',
    'MajorIncharge',
    id,
    `${existing ? 'Updated' : 'Assigned'} Major Incharge "${inchargeName}" for ${majorSubjectCode} (${session}, ${semester})`,
    performedBy
  );
  return record;
}

// ==================== CANONICAL NEP STUDENT ENROLLMENTS & SYNC ====================

export async function listNepStudentEnrollmentsServer(filters?: {
  session?: string;
  semester?: string;
  departmentId?: string;
  majorSubjectCode?: string;
}): Promise<NepStudentEnrollment[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'nepStudentEnrollments'));
  let list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NepStudentEnrollment, 'id'>) }));

  if (filters?.session && filters.session !== 'ALL') {
    list = list.filter((s) => norm(s.session) === norm(filters.session));
  }
  if (filters?.semester && filters.semester !== 'ALL') {
    list = list.filter((s) => normUpper(s.semester) === normUpper(filters.semester));
  }
  if (filters?.departmentId && filters.departmentId !== 'ALL') {
    list = list.filter((s) => s.departmentId === filters.departmentId);
  }
  if (filters?.majorSubjectCode && filters.majorSubjectCode !== 'ALL') {
    list = list.filter((s) => normUpper(s.majorSubjectCode) === normUpper(filters.majorSubjectCode));
  }

  return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
}

export async function upsertNepStudentEnrollmentsBatchServer(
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
  }>,
  performedBy: string
): Promise<{ upsertedCount: number; createdCount: number; updatedCount: number }> {
  const db = getDb();
  if (!Array.isArray(items) || items.length === 0) {
    return { upsertedCount: 0, createdCount: 0, updatedCount: 0 };
  }

  const existingSnap = await getDocs(collection(db, 'nepStudentEnrollments'));
  const existingMap = new Map<string, NepStudentEnrollment>();
  existingSnap.docs.forEach((d) => existingMap.set(d.id, d.data() as NepStudentEnrollment));

  const now = new Date().toISOString();
  let createdCount = 0;
  let updatedCount = 0;
  const CHUNK = 350;

  for (let i = 0; i < items.length; i += CHUNK) {
    const chunk = items.slice(i, i + CHUNK);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const cleanRoll = normUpper(item.rollNumber);
      const cleanSession = norm(item.session);
      const cleanSemester = norm(item.semester);
      if (!cleanRoll || !cleanSession || !cleanSemester) continue;

      const id = buildNepEnrollmentId(cleanSession, cleanSemester, cleanRoll);
      const prev = existingMap.get(id);
      if (prev) updatedCount++;
      else createdCount++;

      const docPayload: NepStudentEnrollment = {
        id,
        rollNumber: cleanRoll,
        studentName: norm(item.studentName) || prev?.studentName || cleanRoll,
        fatherName: norm(item.fatherName) || prev?.fatherName || '',
        section: norm(item.section) || prev?.section || 'A',
        session: cleanSession,
        semester: cleanSemester,
        departmentId: norm(item.departmentId) || prev?.departmentId || '',
        departmentName: norm(item.departmentName) || prev?.departmentName || '',
        majorSubjectId: norm(item.majorSubjectId) || prev?.majorSubjectId || '',
        majorSubjectCode: normUpper(item.majorSubjectCode) || prev?.majorSubjectCode || '',
        majorSubjectName: norm(item.majorSubjectName) || prev?.majorSubjectName || '',
        selectedSubjects: prev?.selectedSubjects || {},
        subjectUpdateStatus: prev?.subjectUpdateStatus || 'pending',
        inchargeAssignmentId: prev?.inchargeAssignmentId || '',
        inchargeName: prev?.inchargeName || '',
        lastSubjectUpdateAt: prev?.lastSubjectUpdateAt,
        lastSubjectUpdateBy: prev?.lastSubjectUpdateBy,
        subjectSelectionsLocked: prev?.subjectSelectionsLocked ?? false,
        ciaMismatchAlert: prev?.ciaMismatchAlert ?? false,
        ciaMismatchDetails: prev?.ciaMismatchDetails || '',
        sourceStudentId: item.sourceStudentId || prev?.sourceStudentId || '',
        sourcePaperStudentId: item.sourcePaperStudentId || prev?.sourcePaperStudentId || '',
        createdAt: prev?.createdAt || now,
        updatedAt: now,
      };

      batch.set(doc(db, 'nepStudentEnrollments', id), docPayload, { merge: true });
    }

    await batch.commit();
  }

  await writeNepActivityLog(
    'NEP_STUDENT_ENROLLMENTS_SYNCED',
    'NepStudentEnrollment',
    'batch',
    `Synced ${createdCount + updatedCount} NEP student profiles (${createdCount} new, ${updatedCount} updated).`,
    performedBy
  );

  return { upsertedCount: createdCount + updatedCount, createdCount, updatedCount };
}

// ==================== TOKEN SCOPE & AUTHORIZATION VALIDATION ====================

function isExpired(expiresAt?: string): boolean {
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return false;
  return Date.now() > ms;
}

async function assertInchargeScopePermission(
  inchargeId: string | undefined,
  expectedScope: {
    session: string;
    semester: string;
    departmentId: string;
    majorSubjectCode: string;
  },
  requiredPerm: 'subjectUpdate' | 'ciaMarks'
): Promise<MajorIncharge | null> {
  if (!inchargeId) return null;
  const db = getDb();
  const snap = await getDoc(doc(db, 'majorIncharges', inchargeId));
  if (!snap.exists()) {
    throw new Error('Assigned Major Incharge record no longer exists.');
  }
  const inc = { id: snap.id, ...(snap.data() as Omit<MajorIncharge, 'id'>) };
  if (!inc.isActive || inc.isRevoked) {
    throw new Error('This Incharge access assignment has been disabled or revoked by Administrator.');
  }
  if (isExpired(inc.tokenExpiresAt)) {
    throw new Error('This Incharge access link has expired.');
  }
  if (
    norm(inc.session) !== norm(expectedScope.session) ||
    normUpper(inc.semester) !== normUpper(expectedScope.semester) ||
    normUpper(inc.majorSubjectCode) !== normUpper(expectedScope.majorSubjectCode)
  ) {
    throw new Error('Authorization scope mismatch: Incharge assignment does not match requested Major/Session/Semester.');
  }
  if (!inc.permissions?.[requiredPerm]) {
    throw new Error(
      `Permission denied: Incharge "${inc.inchargeName}" is not authorized for ${
        requiredPerm === 'subjectUpdate' ? 'Subject Update' : 'CIA Marks Entry'
      }.`
    );
  }
  return inc;
}

// ==================== SUBJECT UPDATE MODULE SERVER ENGINE ====================

export async function listSubjectUpdateFormsServer(): Promise<NepSubjectUpdateForm[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'nepSubjectUpdateForms'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<NepSubjectUpdateForm, 'id'>) }))
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
}

export async function createOrUpdateSubjectUpdateFormServer(
  input: Partial<NepSubjectUpdateForm> & { regenerateToken?: boolean },
  performedBy: string
): Promise<NepSubjectUpdateForm> {
  const db = getDb();
  const session = norm(input.session);
  const semester = norm(input.semester);
  const departmentId = norm(input.departmentId);
  const majorSubjectCode = normUpper(input.majorSubjectCode);
  const majorSubjectName = norm(input.majorSubjectName || majorSubjectCode);
  const majorSubjectId = norm(input.majorSubjectId);
  const inchargeName = norm(input.inchargeName) || 'Admin Managed';

  if (!session || !semester || !majorSubjectCode) {
    throw new Error('Session, Semester, and Major Subject are required.');
  }

  const id =
    input.id ||
    `su_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
  const existingSnap = input.id ? await getDoc(doc(db, 'nepSubjectUpdateForms', id)) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as NepSubjectUpdateForm) : null;
  const now = new Date().toISOString();

  // Scope count check
  const scopedStudents = await listNepStudentEnrollmentsServer({
    session,
    semester,
    majorSubjectCode,
  });

  const draftCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'draft').length;
  const submittedCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'submitted').length;
  const verifiedCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'verified').length;

  const accessToken =
    input.regenerateToken || !existing?.accessToken
      ? generateSecurePortalToken('su')
      : existing.accessToken;

  const form: NepSubjectUpdateForm = {
    id,
    title:
      norm(input.title) ||
      `${session} ${semester} - ${majorSubjectName} (${majorSubjectCode}) Subject Update`,
    session,
    semester,
    departmentId: departmentId || existing?.departmentId || '',
    departmentName: norm(input.departmentName || existing?.departmentName || ''),
    majorSubjectId: majorSubjectId || existing?.majorSubjectId || '',
    majorSubjectCode,
    majorSubjectName,
    inchargeId: input.inchargeId ?? existing?.inchargeId,
    inchargeName,
    inchargeEmail: norm(input.inchargeEmail ?? existing?.inchargeEmail ?? ''),
    accessToken,
    tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : existing?.tokenExpiresAt,
    isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing?.isActive ?? true,
    isRevoked: input.isRevoked !== undefined ? Boolean(input.isRevoked) : existing?.isRevoked ?? false,
    status: input.status || existing?.status || 'published',
    totalStudents: scopedStudents.length,
    draftCount,
    submittedCount,
    verifiedCount,
    instructions:
      norm(input.instructions) ||
      existing?.instructions ||
      '1. Verify each student belonging to your assigned Major subject.\n2. Assign only Major-permitted subjects per category.\n3. Save Draft or Final Submit once verified.',
    submittedAt: existing?.submittedAt,
    submittedBy: existing?.submittedBy,
    unlockedAt: existing?.unlockedAt,
    unlockedBy: existing?.unlockedBy,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'nepSubjectUpdateForms', id), form, { merge: true });
  await writeNepActivityLog(
    existing ? 'SUBJECT_UPDATE_FORM_UPDATED' : 'SUBJECT_UPDATE_FORM_CREATED',
    'NepSubjectUpdate',
    id,
    `${existing ? 'Updated' : 'Created'} Subject Update link form for Major ${majorSubjectCode} (${session}, ${semester}) - Incharge: ${inchargeName}`,
    performedBy
  );
  return form;
}

export async function getSubjectUpdatePortalPayloadByTokenServer(token: string) {
  const cleanToken = norm(token);
  if (!cleanToken) throw new Error('Access token is required.');

  const db = getDb();
  const formsSnap = await getDocs(
    query(collection(db, 'nepSubjectUpdateForms'), where('accessToken', '==', cleanToken))
  );
  if (formsSnap.empty) {
    throw new Error('Invalid or expired Subject Update link.');
  }

  const formDoc = formsSnap.docs[0];
  const form = { id: formDoc.id, ...(formDoc.data() as Omit<NepSubjectUpdateForm, 'id'>) };

  if (!form.isActive || form.isRevoked) {
    throw new Error('This Subject Update link has been revoked or deactivated by the Administrator.');
  }
  if (isExpired(form.tokenExpiresAt)) {
    throw new Error('This Subject Update link has expired. Please request a fresh link from Administrator.');
  }

  await assertInchargeScopePermission(
    form.inchargeId,
    {
      session: form.session,
      semester: form.semester,
      departmentId: form.departmentId,
      majorSubjectCode: form.majorSubjectCode,
    },
    'subjectUpdate'
  );

  // Strict server-side scoping: ONLY students matching this form's Session, Semester & Major Subject
  const [students, allRules] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCode: form.majorSubjectCode,
    }),
    listNepEligibilityRulesServer(),
  ]);

  const rules = allRules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      normUpper(r.majorSubjectCode) === normUpper(form.majorSubjectCode)
  );

  return {
    form,
    students,
    rules,
  };
}

export async function saveSubjectUpdateSelectionsServer(params: {
  token?: string;
  formId?: string;
  adminUsername?: string;
  actionMode: 'draft' | 'submit' | 'verify';
  entries: Array<{
    nepEnrollmentId: string;
    allocations: Record<string, NepSubjectSelectionItem[]>;
  }>;
}): Promise<{
  savedCount: number;
  mismatchFlaggedCount: number;
  form: NepSubjectUpdateForm;
}> {
  const db = getDb();
  let form: NepSubjectUpdateForm;
  let actor = norm(params.adminUsername || '');

  if (params.token) {
    const resolved = await getSubjectUpdatePortalPayloadByTokenServer(params.token);
    form = resolved.form;
    actor = actor || `Incharge: ${form.inchargeName}`;
    if (form.status === 'submitted' || form.status === 'closed') {
      throw new Error('This Subject Update form is locked after final submission. Administrator unlock is required.');
    }
  } else if (params.formId && params.adminUsername) {
    const fSnap = await getDoc(doc(db, 'nepSubjectUpdateForms', params.formId));
    if (!fSnap.exists()) throw new Error('Subject Update form not found.');
    form = { id: fSnap.id, ...(fSnap.data() as Omit<NepSubjectUpdateForm, 'id'>) };
    actor = params.adminUsername;
  } else {
    throw new Error('Unauthorized: Valid Subject Update token or Administrator session required.');
  }

  // Load rules strictly matching (session, semester, majorSubjectCode)
  const allRules = await listNepEligibilityRulesServer();
  const activeRules = allRules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      normUpper(r.majorSubjectCode) === normUpper(form.majorSubjectCode)
  );
  const rulesByType = new Map<string, NepEligibilityRule>();
  activeRules.forEach((r) => rulesByType.set(normUpper(r.subjectType), r));

  // Load strict scoped students for validation
  const scopedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCode: form.majorSubjectCode,
  });
  const studentMap = new Map<string, NepStudentEnrollment>();
  scopedStudents.forEach((s) => studentMap.set(s.id, s));

  // Check existing CIA marks for mismatch preservation (do NOT delete CIA marks if subject selection changes!)
  const existingCiaMarksSnap = await getDocs(
    query(
      collection(db, 'ciaMarks'),
      where('session', '==', form.session),
      where('majorSubjectCode', '==', form.majorSubjectCode)
    )
  );
  const ciaMarksByEnrollment = new Map<string, CiaMarkRecord[]>();
  existingCiaMarksSnap.docs.forEach((d) => {
    const m = { id: d.id, ...(d.data() as Omit<CiaMarkRecord, 'id'>) };
    if (!ciaMarksByEnrollment.has(m.nepEnrollmentId)) {
      ciaMarksByEnrollment.set(m.nepEnrollmentId, []);
    }
    ciaMarksByEnrollment.get(m.nepEnrollmentId)!.push(m);
  });

  const nextStatus: SubjectUpdateWorkflowStatus =
    params.actionMode === 'verify'
      ? 'verified'
      : params.actionMode === 'submit'
      ? 'submitted'
      : 'draft';

  const now = new Date().toISOString();
  const validationErrors: string[] = [];
  let savedCount = 0;
  let mismatchFlaggedCount = 0;

  type PlannedWrite =
    | { type: 'set'; ref: ReturnType<typeof doc>; data: any; merge?: boolean }
    | { type: 'update'; ref: ReturnType<typeof doc>; data: any };

  const plannedWrites: PlannedWrite[] = [];

  for (const entry of params.entries) {
    const student = studentMap.get(entry.nepEnrollmentId);
    if (!student) {
      validationErrors.push(
        `Scope violation: Student record "${entry.nepEnrollmentId}" does not belong to Major ${form.majorSubjectCode} (${form.session}, ${form.semester}).`
      );
      continue;
    }

    if (student.subjectSelectionsLocked && !params.adminUsername) {
      validationErrors.push(
        `Roll ${student.rollNumber}: Student selection is locked and requires Administrator unlock.`
      );
      continue;
    }

    const normalizedAllocations: Record<string, NepSubjectSelectionItem[]> = {};
    const selectedCodesSet = new Set<string>([normUpper(student.majorSubjectCode)]);

    for (const [rawType, rawItems] of Object.entries(entry.allocations || {})) {
      const sType = normUpper(rawType);
      const items = Array.isArray(rawItems) ? rawItems : [];
      const rule = rulesByType.get(sType);

      if (items.length > 0 && !rule && sType !== 'MJC') {
        validationErrors.push(
          `Roll ${student.rollNumber}: No active Major-wise eligibility rule configured for "${sType}" under Major ${form.majorSubjectCode}.`
        );
        continue;
      }

      const validatedItems: NepSubjectSelectionItem[] = [];
      for (const item of items) {
        const itemCode = normUpper(item.subjectCode);
        if (rule) {
          const permitted = rule.allowedSubjects.find(
            (a) => a.subjectId === item.subjectId || normUpper(a.subjectCode) === itemCode
          );
          if (!permitted) {
            validationErrors.push(
              `Roll ${student.rollNumber}: Subject "${item.subjectName || itemCode}" is NOT permitted under ${sType} for Major ${form.majorSubjectCode}.`
            );
            continue;
          }
          validatedItems.push({
            subjectType: sType,
            subjectId: permitted.subjectId,
            subjectCode: permitted.subjectCode,
            subjectName: permitted.subjectName,
          });
          selectedCodesSet.add(permitted.subjectCode);
        } else if (sType === 'MJC') {
          validatedItems.push({
            subjectType: 'MJC',
            subjectId: item.subjectId || student.majorSubjectId,
            subjectCode: itemCode || student.majorSubjectCode,
            subjectName: norm(item.subjectName || student.majorSubjectName),
          });
          selectedCodesSet.add(itemCode || student.majorSubjectCode);
        }
      }

      if (rule && (params.actionMode === 'submit' || params.actionMode === 'verify')) {
        if (validatedItems.length < rule.minSelect) {
          validationErrors.push(
            `Roll ${student.rollNumber}: Select at least ${rule.minSelect} subject(s) for ${sType}.`
          );
        }
        if (validatedItems.length > rule.maxSelect) {
          validationErrors.push(
            `Roll ${student.rollNumber}: Maximum ${rule.maxSelect} subject(s) allowed for ${sType}.`
          );
        }
      }

      if (validatedItems.length > 0) {
        normalizedAllocations[sType] = validatedItems;
      }
    }

    if ((params.actionMode === 'submit' || params.actionMode === 'verify') && activeRules.length > 0) {
      for (const rule of activeRules) {
        const sType = normUpper(rule.subjectType);
        const count = (normalizedAllocations[sType] || []).length;
        if (rule.minSelect > 0 && count < rule.minSelect) {
          validationErrors.push(
            `Roll ${student.rollNumber}: ${sType} requires at least ${rule.minSelect} subject(s) before final submission.`
          );
        }
      }
    }

    // Check if previously saved CIA marks now refer to a removed subject -> flag cleanly, NEVER delete marks
    const studentCiaMarks = ciaMarksByEnrollment.get(student.id) || [];
    const removedMarkedSubjects: string[] = [];
    for (const cm of studentCiaMarks) {
      if (cm.marksObtained !== null || cm.isPresent === false) {
        if (!selectedCodesSet.has(normUpper(cm.subjectCode))) {
          removedMarkedSubjects.push(`${cm.subjectName} (${cm.subjectCode})`);
          plannedWrites.push({
            type: 'update',
            ref: doc(db, 'ciaMarks', cm.id),
            data: {
              subjectMismatchFlag: true,
              mismatchReason: `Subject removed from Subject Update selection on ${now} by ${actor}. Saved CIA marks preserved for Admin review.`,
              updatedAt: now,
            },
          });
        } else if (cm.subjectMismatchFlag) {
          plannedWrites.push({
            type: 'update',
            ref: doc(db, 'ciaMarks', cm.id),
            data: {
              subjectMismatchFlag: false,
              mismatchReason: '',
              updatedAt: now,
            },
          });
        }
      }
    }

    const hasMismatch = removedMarkedSubjects.length > 0;
    if (hasMismatch) mismatchFlaggedCount++;

    const selId = `sel_${slug(form.session)}_${slug(form.semester)}_${slug(student.rollNumber)}`;
    const selectionDoc: StudentSubjectSelection = {
      id: selId,
      subjectUpdateFormId: form.id,
      nepEnrollmentId: student.id,
      rollNumber: student.rollNumber,
      studentName: student.studentName,
      fatherName: student.fatherName || '',
      section: student.section || 'A',
      session: form.session,
      semester: form.semester,
      departmentId: student.departmentId,
      majorSubjectId: student.majorSubjectId,
      majorSubjectCode: student.majorSubjectCode,
      majorSubjectName: student.majorSubjectName,
      allocations: normalizedAllocations,
      status: nextStatus === 'verified' ? 'verified' : nextStatus === 'submitted' ? 'submitted' : 'draft',
      mismatchFlagged: hasMismatch,
      mismatchDetails: hasMismatch
        ? `CIA marks already saved for deselected subjects: ${removedMarkedSubjects.join(', ')}`
        : '',
      updatedAt: now,
      updatedBy: actor,
    };

    plannedWrites.push({
      type: 'set',
      ref: doc(db, 'studentSubjectSelections', selId),
      data: selectionDoc,
      merge: true,
    });
    plannedWrites.push({
      type: 'update',
      ref: doc(db, 'nepStudentEnrollments', student.id),
      data: {
        selectedSubjects: normalizedAllocations,
        subjectUpdateStatus: nextStatus,
        inchargeAssignmentId: form.inchargeId || form.id,
        inchargeName: form.inchargeName,
        lastSubjectUpdateAt: now,
        lastSubjectUpdateBy: actor,
        subjectSelectionsLocked: nextStatus === 'submitted' || nextStatus === 'verified',
        ciaMismatchAlert: hasMismatch,
        ciaMismatchDetails: selectionDoc.mismatchDetails || '',
        updatedAt: now,
      },
    });

    savedCount++;
  }

  // Fail cleanly before committing ANY chunk if any entry failed validation
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0]);
  }

  const MAX_OPS_PER_BATCH = 400;
  for (let i = 0; i < plannedWrites.length; i += MAX_OPS_PER_BATCH) {
    const chunk = plannedWrites.slice(i, i + MAX_OPS_PER_BATCH);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'set') {
        if (op.merge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      } else {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
  }

  // Recompute counts on Subject Update Form
  const refreshedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCode: form.majorSubjectCode,
  });

  const draftCount = refreshedStudents.filter((s) => s.subjectUpdateStatus === 'draft').length;
  const submittedCount = refreshedStudents.filter((s) => s.subjectUpdateStatus === 'submitted').length;
  const verifiedCount = refreshedStudents.filter((s) => s.subjectUpdateStatus === 'verified').length;

  const updatedFormFields: Partial<NepSubjectUpdateForm> = {
    totalStudents: refreshedStudents.length,
    draftCount,
    submittedCount,
    verifiedCount,
    updatedAt: now,
  };

  if (params.actionMode === 'submit') {
    updatedFormFields.status = 'submitted';
    updatedFormFields.submittedAt = now;
    updatedFormFields.submittedBy = actor;
  }

  await updateDoc(doc(db, 'nepSubjectUpdateForms', form.id), updatedFormFields);
  await writeNepActivityLog(
    params.actionMode === 'submit' ? 'SUBJECT_UPDATE_FINAL_SUBMITTED' : 'SUBJECT_UPDATE_SAVED',
    'NepSubjectUpdate',
    form.id,
    `${actor} saved Subject Update (${params.actionMode}) for ${savedCount} students in ${form.majorSubjectCode} (${form.session}, ${form.semester}).`,
    actor
  );

  return {
    savedCount,
    mismatchFlaggedCount,
    form: { ...form, ...updatedFormFields } as NepSubjectUpdateForm,
  };
}

export async function unlockSubjectUpdateFormServer(
  formId: string,
  adminUsername: string,
  rollNumbers?: string[]
): Promise<void> {
  const db = getDb();
  const fRef = doc(db, 'nepSubjectUpdateForms', formId);
  const fSnap = await getDoc(fRef);
  if (!fSnap.exists()) throw new Error('Subject Update form not found.');
  const form = fSnap.data() as NepSubjectUpdateForm;
  const now = new Date().toISOString();

  await updateDoc(fRef, {
    status: 'published',
    unlockedAt: now,
    unlockedBy: adminUsername,
    updatedAt: now,
  });

  const scoped = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCode: form.majorSubjectCode,
  });

  const targetRolls = rollNumbers ? new Set(rollNumbers.map(normUpper)) : null;
  const toUnlock = scoped.filter((s) => !targetRolls || targetRolls.has(normUpper(s.rollNumber)));

  const batch = writeBatch(db);
  toUnlock.forEach((s) => {
    batch.update(doc(db, 'nepStudentEnrollments', s.id), {
      subjectSelectionsLocked: false,
      subjectUpdateStatus: s.subjectUpdateStatus === 'pending' ? 'pending' : 'draft',
      updatedAt: now,
    });
  });
  await batch.commit();

  await writeNepActivityLog(
    'SUBJECT_UPDATE_UNLOCKED',
    'NepSubjectUpdate',
    formId,
    `Admin ${adminUsername} unlocked Subject Update for ${form.majorSubjectCode} (${toUnlock.length} students).`,
    adminUsername
  );
}

// ==================== SEPARATE CIA MARKS ENGINE (STRICT SUBJECT-WISE GATING) ====================

export interface CiaGatedSubjectStatus {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  subjectType: string;
  isAllowedForStudent: boolean;
  lockReason?: string;
}

export function resolveStudentConfirmedSubjectsForCia(
  student: NepStudentEnrollment
): Map<string, CiaGatedSubjectStatus> {
  const result = new Map<string, CiaGatedSubjectStatus>();
  const isUpdateConfirmed =
    student.subjectUpdateStatus === 'submitted' || student.subjectUpdateStatus === 'verified';

  if (!isUpdateConfirmed) {
    return result;
  }

  // Confirmed MJC major subject
  if (student.majorSubjectCode) {
    result.set(normUpper(student.majorSubjectCode), {
      subjectId: student.majorSubjectId || `mjc_${slug(student.majorSubjectCode)}`,
      subjectCode: normUpper(student.majorSubjectCode),
      subjectName: student.majorSubjectName || student.majorSubjectCode,
      subjectType: 'MJC',
      isAllowedForStudent: true,
    });
  }

  // All subjects allocated & confirmed in Subject Update selections
  for (const [sType, list] of Object.entries(student.selectedSubjects || {})) {
    for (const item of list || []) {
      const code = normUpper(item.subjectCode);
      if (!code) continue;
      result.set(code, {
        subjectId: item.subjectId,
        subjectCode: code,
        subjectName: item.subjectName,
        subjectType: normUpper(sType),
        isAllowedForStudent: true,
      });
    }
  }

  return result;
}

export async function listCiaFormsServer(): Promise<CiaForm[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'ciaForms'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CiaForm, 'id'>) }))
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
}

export async function createOrUpdateCiaFormServer(
  input: Partial<CiaForm> & { regenerateToken?: boolean },
  performedBy: string
): Promise<CiaForm> {
  const db = getDb();
  const session = norm(input.session);
  const semester = norm(input.semester);
  const departmentId = norm(input.departmentId);
  const majorSubjectCode = normUpper(input.majorSubjectCode);
  const majorSubjectName = norm(input.majorSubjectName || majorSubjectCode);
  const inchargeName = norm(input.inchargeName) || 'Admin Managed';
  const maxMarks = Number(input.maxMarks ?? 30);
  const minPassingMarks = Number(input.minPassingMarks ?? Math.round(maxMarks * 0.4));

  if (!session || !semester || !majorSubjectCode) {
    throw new Error('Session, Semester, and Major Subject are required.');
  }
  if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
    throw new Error('CIA Full Marks must be greater than 0.');
  }
  if (!Number.isFinite(minPassingMarks) || minPassingMarks < 0 || minPassingMarks > maxMarks) {
    throw new Error('CIA Minimum Passing Marks must be between 0 and Full Marks.');
  }

  const id =
    input.id ||
    `ciaf_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
  const existingSnap = input.id ? await getDoc(doc(db, 'ciaForms', id)) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as CiaForm) : null;
  const now = new Date().toISOString();

  const scopedStudents = await listNepStudentEnrollmentsServer({
    session,
    semester,
    majorSubjectCode,
  });

  const accessToken =
    input.regenerateToken || !existing?.accessToken
      ? generateSecurePortalToken('cia')
      : existing.accessToken;

  const form: CiaForm = {
    id,
    title:
      norm(input.title) ||
      `${session} ${semester} - ${majorSubjectName} (${majorSubjectCode}) CIA Evaluation`,
    session,
    semester,
    departmentId: departmentId || existing?.departmentId || '',
    departmentName: norm(input.departmentName || existing?.departmentName || ''),
    majorSubjectId: norm(input.majorSubjectId || existing?.majorSubjectId || ''),
    majorSubjectCode,
    majorSubjectName,
    subjectType: input.subjectType ? normUpper(input.subjectType) : existing?.subjectType,
    targetSubjectId: norm(input.targetSubjectId ?? existing?.targetSubjectId ?? ''),
    targetSubjectCode: normUpper(input.targetSubjectCode ?? existing?.targetSubjectCode ?? ''),
    targetSubjectName: norm(input.targetSubjectName ?? existing?.targetSubjectName ?? ''),
    inchargeId: input.inchargeId ?? existing?.inchargeId,
    inchargeName,
    inchargeEmail: norm(input.inchargeEmail ?? existing?.inchargeEmail ?? ''),
    accessToken,
    tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : existing?.tokenExpiresAt,
    maxMarks,
    minPassingMarks,
    allowDecimals: input.allowDecimals ?? existing?.allowDecimals ?? false,
    isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing?.isActive ?? true,
    isRevoked: input.isRevoked !== undefined ? Boolean(input.isRevoked) : existing?.isRevoked ?? false,
    isLocked: input.isLocked !== undefined ? Boolean(input.isLocked) : existing?.isLocked ?? false,
    status: input.status || existing?.status || 'published',
    totalStudents: scopedStudents.length,
    enteredCount: existing?.enteredCount ?? 0,
    absentCount: existing?.absentCount ?? 0,
    mismatchCount: existing?.mismatchCount ?? 0,
    instructions:
      norm(input.instructions) ||
      existing?.instructions ||
      '1. Subject-wise CIA gating is enforced automatically from verified Subject Update allocations.\n2. Subjects showing "Please fill Subject Update first." remain locked until Subject Update is submitted.\n3. Marks cannot exceed Full Marks.',
    submittedAt: existing?.submittedAt,
    submittedBy: existing?.submittedBy,
    unlockedAt: existing?.unlockedAt,
    unlockedBy: existing?.unlockedBy,
    unlockHistory: existing?.unlockHistory || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await setDoc(doc(db, 'ciaForms', id), form, { merge: true });
  await writeNepActivityLog(
    existing ? 'CIA_FORM_UPDATED' : 'CIA_FORM_CREATED',
    'CiaForm',
    id,
    `${existing ? 'Updated' : 'Created'} separate CIA Form "${form.title}" (FM: ${maxMarks}, Incharge: ${inchargeName})`,
    performedBy
  );
  return form;
}

export async function getCiaPortalPayloadByTokenServer(token: string) {
  const cleanToken = norm(token);
  if (!cleanToken) throw new Error('CIA access token is required.');

  const db = getDb();
  const snap = await getDocs(
    query(collection(db, 'ciaForms'), where('accessToken', '==', cleanToken))
  );
  if (snap.empty) {
    throw new Error('Invalid or expired CIA Marks link.');
  }

  const formDoc = snap.docs[0];
  const form = { id: formDoc.id, ...(formDoc.data() as Omit<CiaForm, 'id'>) };

  if (!form.isActive || form.isRevoked) {
    throw new Error('This CIA Marks link has been revoked or deactivated by Administrator.');
  }
  if (isExpired(form.tokenExpiresAt)) {
    throw new Error('This CIA Marks link has expired.');
  }

  await assertInchargeScopePermission(
    form.inchargeId,
    {
      session: form.session,
      semester: form.semester,
      departmentId: form.departmentId,
      majorSubjectCode: form.majorSubjectCode,
    },
    'ciaMarks'
  );

  const [students, rules, existingMarksSnap] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCode: form.majorSubjectCode,
    }),
    listNepEligibilityRulesServer(),
    getDocs(query(collection(db, 'ciaMarks'), where('ciaFormId', '==', form.id))),
  ]);

  const scopedRules = rules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      normUpper(r.majorSubjectCode) === normUpper(form.majorSubjectCode)
  );

  const marks = existingMarksSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<CiaMarkRecord, 'id'>),
  }));

  // Compute subject-wise eligibility gate matrix per student
  const gatingByStudent: Record<
    string,
    {
      isSubjectUpdateSubmitted: boolean;
      confirmedSubjects: CiaGatedSubjectStatus[];
      lockMessage: string;
    }
  > = {};

  for (const std of students) {
    const confirmedMap = resolveStudentConfirmedSubjectsForCia(std);
    const isSubmitted =
      std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified';
    gatingByStudent[std.id] = {
      isSubjectUpdateSubmitted: isSubmitted,
      confirmedSubjects: Array.from(confirmedMap.values()),
      lockMessage: isSubmitted ? '' : 'Please fill Subject Update first.',
    };
  }

  return {
    form,
    students,
    rules: scopedRules,
    marks,
    gatingByStudent,
  };
}

export async function getCiaFormDetailsForAdminServer(formId: string) {
  const db = getDb();
  const fSnap = await getDoc(doc(db, 'ciaForms', formId));
  if (!fSnap.exists()) throw new Error('CIA Form not found.');
  const form = { id: fSnap.id, ...(fSnap.data() as Omit<CiaForm, 'id'>) };

  const [students, rules, marksSnap] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCode: form.majorSubjectCode,
    }),
    listNepEligibilityRulesServer(),
    getDocs(query(collection(db, 'ciaMarks'), where('ciaFormId', '==', form.id))),
  ]);

  const scopedRules = rules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      normUpper(r.majorSubjectCode) === normUpper(form.majorSubjectCode)
  );

  const marks = marksSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<CiaMarkRecord, 'id'>),
  }));

  const gatingByStudent: Record<
    string,
    {
      isSubjectUpdateSubmitted: boolean;
      confirmedSubjects: CiaGatedSubjectStatus[];
      lockMessage: string;
    }
  > = {};

  for (const std of students) {
    const confirmedMap = resolveStudentConfirmedSubjectsForCia(std);
    const isSubmitted =
      std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified';
    gatingByStudent[std.id] = {
      isSubjectUpdateSubmitted: isSubmitted,
      confirmedSubjects: Array.from(confirmedMap.values()),
      lockMessage: isSubmitted ? '' : 'Please fill Subject Update first.',
    };
  }

  return { form, students, rules: scopedRules, marks, gatingByStudent };
}

export async function saveCiaMarksServer(params: {
  token?: string;
  formId?: string;
  adminUsername?: string;
  finalSubmit?: boolean;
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
  }>;
}): Promise<{
  savedCount: number;
  rejectedCount: number;
  rejectedReasons: string[];
  form: CiaForm;
}> {
  const db = getDb();
  let form: CiaForm;
  let actor = norm(params.adminUsername || '');

  if (params.token) {
    const resolved = await getCiaPortalPayloadByTokenServer(params.token);
    form = resolved.form;
    actor = actor || `Incharge: ${form.inchargeName}`;
    if (form.isLocked || form.status === 'submitted' || form.status === 'closed') {
      throw new Error('CIA Marks are locked after final submission. Administrator unlock is required.');
    }
  } else if (params.formId && params.adminUsername) {
    const fSnap = await getDoc(doc(db, 'ciaForms', params.formId));
    if (!fSnap.exists()) throw new Error('CIA Form not found.');
    form = { id: fSnap.id, ...(fSnap.data() as Omit<CiaForm, 'id'>) };
    actor = params.adminUsername;
  } else {
    throw new Error('Unauthorized: Valid CIA token or Administrator session required.');
  }

  const scopedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCode: form.majorSubjectCode,
  });

  const byId = new Map<string, NepStudentEnrollment>();
  const byRoll = new Map<string, NepStudentEnrollment>();
  scopedStudents.forEach((s) => {
    byId.set(s.id, s);
    byRoll.set(normUpper(s.rollNumber), s);
  });

  const rejectedReasons: string[] = [];
  const validToSave: Array<{
    student: NepStudentEnrollment;
    confirmed: CiaGatedSubjectStatus;
    marksObtained: number | null;
    isPresent: boolean;
    resultStatus: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
    remarks: string;
  }> = [];

  for (const entry of params.entries || []) {
    const cleanRoll = normUpper(entry.rollNumber);
    const subjCode = normUpper(entry.subjectCode);
    const student =
      (entry.nepEnrollmentId ? byId.get(entry.nepEnrollmentId) : undefined) ||
      byRoll.get(cleanRoll);

    if (!student) {
      rejectedReasons.push(
        `Roll ${cleanRoll || '?'}: Candidate does not belong to Major ${form.majorSubjectCode} (${form.session}, ${form.semester}).`
      );
      continue;
    }

    const confirmedSubjects = resolveStudentConfirmedSubjectsForCia(student);
    const confirmed = confirmedSubjects.get(subjCode);

    // STRICT SUBJECT-WISE GATING (both manual entry and Excel import)
    if (!confirmed) {
      rejectedReasons.push(
        `Roll ${student.rollNumber} (${subjCode}): Please fill Subject Update first. Subject is not confirmed in student's Subject Update record.`
      );
      continue;
    }

    let finalMark: number | null = null;
    let resStatus: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING' = 'PENDING';

    if (!entry.isPresent) {
      finalMark = null;
      resStatus = 'ABSENT';
    } else if (
      entry.marksObtained !== null &&
      entry.marksObtained !== undefined &&
      String(entry.marksObtained).trim() !== ''
    ) {
      const strVal = String(entry.marksObtained).trim();
      if (!form.allowDecimals && strVal.includes('.')) {
        rejectedReasons.push(`Roll ${student.rollNumber} (${subjCode}): Decimal marks are not allowed.`);
        continue;
      }
      const numVal = Number(strVal);
      if (Number.isNaN(numVal) || numVal < 0 || numVal > form.maxMarks) {
        rejectedReasons.push(
          `Roll ${student.rollNumber} (${subjCode}): Marks (${strVal}) must be between 0 and Full Marks (${form.maxMarks}).`
        );
        continue;
      }
      finalMark = numVal;
      resStatus = numVal >= form.minPassingMarks ? 'PASS' : 'FAIL';
    }

    validToSave.push({
      student,
      confirmed,
      marksObtained: finalMark,
      isPresent: entry.isPresent,
      resultStatus: resStatus,
      remarks: norm(entry.remarks),
    });
  }

  if (params.finalSubmit && rejectedReasons.length > 0) {
    throw new Error(
      `Cannot complete final submission while ${rejectedReasons.length} entry/entries failed validation or Subject Update gating: ${rejectedReasons[0]}`
    );
  }

  if (validToSave.length === 0 && rejectedReasons.length > 0) {
    throw new Error(rejectedReasons[0]);
  }

  const now = new Date().toISOString();
  const CHUNK = 300;
  for (let i = 0; i < validToSave.length; i += CHUNK) {
    const chunk = validToSave.slice(i, i + CHUNK);
    const batch = writeBatch(db);

    for (const row of chunk) {
      const docId = `cia_${form.id}_${slug(row.student.rollNumber)}_${slug(row.confirmed.subjectCode)}`;
      const rec: CiaMarkRecord = {
        id: docId,
        ciaFormId: form.id,
        nepEnrollmentId: row.student.id,
        rollNumber: row.student.rollNumber,
        studentName: row.student.studentName,
        fatherName: row.student.fatherName || '',
        session: form.session,
        semester: form.semester,
        departmentId: row.student.departmentId,
        majorSubjectCode: row.student.majorSubjectCode,
        subjectId: row.confirmed.subjectId,
        subjectCode: row.confirmed.subjectCode,
        subjectName: row.confirmed.subjectName,
        subjectType: row.confirmed.subjectType,
        marksObtained: row.marksObtained,
        isPresent: row.isPresent,
        maxMarks: form.maxMarks,
        minPassingMarks: form.minPassingMarks,
        resultStatus: row.resultStatus,
        remarks: row.remarks,
        subjectUpdateVerified: true,
        subjectMismatchFlag: false,
        mismatchReason: '',
        updatedAt: now,
        updatedBy: actor,
      };
      batch.set(doc(db, 'ciaMarks', docId), rec, { merge: true });
    }

    await batch.commit();
  }

  // Recompute counts on CIA Form
  const marksSnap = await getDocs(
    query(collection(db, 'ciaMarks'), where('ciaFormId', '==', form.id))
  );
  let enteredCount = 0;
  let absentCount = 0;
  let mismatchCount = 0;
  marksSnap.docs.forEach((d) => {
    const m = d.data() as CiaMarkRecord;
    if (m.subjectMismatchFlag) mismatchCount++;
    if (!m.isPresent) absentCount++;
    else if (m.marksObtained !== null && m.marksObtained !== undefined) enteredCount++;
  });

  const formUpdates: Partial<CiaForm> = {
    totalStudents: scopedStudents.length,
    enteredCount,
    absentCount,
    mismatchCount,
    updatedAt: now,
  };

  if (params.finalSubmit) {
    formUpdates.isLocked = true;
    formUpdates.status = 'submitted';
    formUpdates.submittedAt = now;
    formUpdates.submittedBy = actor;
  }

  await updateDoc(doc(db, 'ciaForms', form.id), formUpdates);
  await writeNepActivityLog(
    params.finalSubmit ? 'CIA_MARKS_FINAL_SUBMITTED' : 'CIA_MARKS_SAVED',
    'CiaMark',
    form.id,
    `${actor} saved ${validToSave.length} CIA mark record(s) in "${form.title}"${
      rejectedReasons.length > 0 ? ` (${rejectedReasons.length} skipped by gating/validation)` : ''
    }.`,
    actor
  );

  return {
    savedCount: validToSave.length,
    rejectedCount: rejectedReasons.length,
    rejectedReasons,
    form: { ...form, ...formUpdates } as CiaForm,
  };
}

export async function unlockCiaFormServer(
  formId: string,
  adminUsername: string,
  reason?: string
): Promise<CiaForm> {
  const db = getDb();
  const ref = doc(db, 'ciaForms', formId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('CIA Form not found.');

  const existing = { id: snap.id, ...(snap.data() as Omit<CiaForm, 'id'>) };
  const now = new Date().toISOString();
  const history = [...(existing.unlockHistory || []), { unlockedBy: adminUsername, unlockedAt: now, reason: norm(reason) }];

  const updates: Partial<CiaForm> = {
    isLocked: false,
    status: 'published',
    unlockedAt: now,
    unlockedBy: adminUsername,
    unlockHistory: history,
    updatedAt: now,
  };

  await updateDoc(ref, updates);
  await writeNepActivityLog(
    'CIA_FORM_UNLOCKED_BY_ADMIN',
    'CiaForm',
    formId,
    `Admin ${adminUsername} unlocked CIA marks form "${existing.title}"${reason ? ` (${reason})` : ''}.`,
    adminUsername
  );

  return { ...existing, ...updates } as CiaForm;
}

export async function listAllCiaMarksForReportsServer(filters?: {
  session?: string;
  semester?: string;
  departmentId?: string;
  majorSubjectCode?: string;
  subjectType?: string;
  subjectCode?: string;
}): Promise<CiaMarkRecord[]> {
  const db = getDb();
  const snap = await getDocs(collection(db, 'ciaMarks'));
  let list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CiaMarkRecord, 'id'>) }));

  if (filters?.session && filters.session !== 'ALL') {
    list = list.filter((m) => norm(m.session) === norm(filters.session));
  }
  if (filters?.semester && filters.semester !== 'ALL') {
    list = list.filter((m) => normUpper(m.semester) === normUpper(filters.semester));
  }
  if (filters?.departmentId && filters.departmentId !== 'ALL') {
    list = list.filter((m) => m.departmentId === filters.departmentId);
  }
  if (filters?.majorSubjectCode && filters.majorSubjectCode !== 'ALL') {
    list = list.filter((m) => normUpper(m.majorSubjectCode) === normUpper(filters.majorSubjectCode));
  }
  if (filters?.subjectType && filters.subjectType !== 'ALL') {
    list = list.filter((m) => normUpper(m.subjectType) === normUpper(filters.subjectType));
  }
  if (filters?.subjectCode && filters.subjectCode !== 'ALL') {
    list = list.filter((m) => normUpper(m.subjectCode) === normUpper(filters.subjectCode));
  }

  return list.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));
}

export async function getNepAndCiaSummaryServer() {
  const db = getDb();
  const [masterSnap, rulesSnap, inchargesSnap, nepStudentsSnap, suFormsSnap, ciaFormsSnap, ciaMarksSnap] =
    await Promise.all([
      getDocs(collection(db, 'masterSubjects')),
      getDocs(collection(db, 'nepEligibilityRules')),
      getDocs(collection(db, 'majorIncharges')),
      getDocs(collection(db, 'nepStudentEnrollments')),
      getDocs(collection(db, 'nepSubjectUpdateForms')),
      getDocs(collection(db, 'ciaForms')),
      getDocs(collection(db, 'ciaMarks')),
    ]);

  const masterSubjects = masterSnap.docs.map((d) => d.data() as MasterSubject);
  const nepStudents = nepStudentsSnap.docs.map((d) => d.data() as NepStudentEnrollment);
  const ciaMarks = ciaMarksSnap.docs.map((d) => d.data() as CiaMarkRecord);

  const completedSu = nepStudents.filter(
    (s) => s.subjectUpdateStatus === 'submitted' || s.subjectUpdateStatus === 'verified'
  ).length;

  return {
    totalMasterSubjects: masterSubjects.length,
    activeMasterSubjects: masterSubjects.filter((s) => s.isActive !== false).length,
    totalEligibilityRules: rulesSnap.size,
    totalMajorIncharges: inchargesSnap.size,
    totalNepStudents: nepStudents.length,
    subjectUpdateCompletedCount: completedSu,
    subjectUpdatePendingCount: Math.max(0, nepStudents.length - completedSu),
    totalSubjectUpdateForms: suFormsSnap.size,
    totalCiaForms: ciaFormsSnap.size,
    totalCiaMarksSubmitted: ciaMarks.filter((m) => m.marksObtained !== null || !m.isPresent).length,
    totalCiaMismatches: ciaMarks.filter((m) => m.subjectMismatchFlag).length,
  };
}
