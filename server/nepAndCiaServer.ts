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
  AssignedMajorSummary,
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

/**
 * Recursively strips keys with `undefined` values from plain objects so
 * Firestore setDoc/updateDoc/batch writes never throw "Unsupported field value: undefined".
 */
function sanitizeFirestoreData<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestoreData(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const cleaned: Record<string, any> = {};
      for (const [k, v] of Object.entries(value as Record<string, any>)) {
        if (v !== undefined) {
          cleaned[k] = sanitizeFirestoreData(v);
        }
      }
      return cleaned as T;
    }
  }
  return value;
}

/**
 * Normalizes assignedMajors[] from input or falls back to legacy single majorSubject* fields.
 * Guarantees deduplicated uppercase majorSubjectCode entries.
 */
function normalizeAssignedMajors(
  input: {
    assignedMajors?: AssignedMajorSummary[];
    majorSubjectId?: string;
    majorSubjectCode?: string;
    majorSubjectName?: string;
    departmentId?: string;
    departmentName?: string;
  },
  fallback?: {
    assignedMajors?: AssignedMajorSummary[];
    majorSubjectId?: string;
    majorSubjectCode?: string;
    majorSubjectName?: string;
    departmentId?: string;
    departmentName?: string;
  } | null
): AssignedMajorSummary[] {
  const rawList: AssignedMajorSummary[] = [];
  if (Array.isArray(input.assignedMajors) && input.assignedMajors.length > 0) {
    rawList.push(...input.assignedMajors);
  } else if (normUpper(input.majorSubjectCode)) {
    rawList.push({
      majorSubjectId: norm(input.majorSubjectId),
      majorSubjectCode: normUpper(input.majorSubjectCode),
      majorSubjectName: norm(input.majorSubjectName || input.majorSubjectCode),
      departmentId: norm(input.departmentId) || undefined,
      departmentName: norm(input.departmentName) || undefined,
    });
  } else if (Array.isArray(fallback?.assignedMajors) && fallback.assignedMajors.length > 0) {
    rawList.push(...fallback.assignedMajors);
  } else if (normUpper(fallback?.majorSubjectCode)) {
    rawList.push({
      majorSubjectId: norm(fallback?.majorSubjectId),
      majorSubjectCode: normUpper(fallback?.majorSubjectCode),
      majorSubjectName: norm(fallback?.majorSubjectName || fallback?.majorSubjectCode),
      departmentId: norm(fallback?.departmentId) || undefined,
      departmentName: norm(fallback?.departmentName) || undefined,
    });
  }

  const seen = new Set<string>();
  const result: AssignedMajorSummary[] = [];
  for (const item of rawList) {
    const code = normUpper(item?.majorSubjectCode);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    result.push({
      majorSubjectId: norm(item?.majorSubjectId),
      majorSubjectCode: code,
      majorSubjectName: norm(item?.majorSubjectName || code),
      departmentId: norm(item?.departmentId) || undefined,
      departmentName: norm(item?.departmentName) || undefined,
    });
  }
  return result;
}

function getAssignedMajorCodes(entity: {
  assignedMajors?: AssignedMajorSummary[];
  majorSubjectCode?: string;
}): string[] {
  const codes = new Set<string>();
  if (Array.isArray(entity.assignedMajors)) {
    for (const m of entity.assignedMajors) {
      const code = normUpper(m?.majorSubjectCode);
      if (code) codes.add(code);
    }
  }
  const primary = normUpper(entity.majorSubjectCode);
  if (primary) codes.add(primary);
  return Array.from(codes);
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

  const cleanRecord = sanitizeFirestoreData(record);
  await setDoc(doc(db, 'masterSubjects', id), cleanRecord, { merge: true });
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
    const assignedCodes = getAssignedMajorCodes(inc);
    const assignedIds = (inc.assignedMajors || []).map((m) => m.majorSubjectId);
    if (
      inc.majorSubjectId === id ||
      assignedIds.includes(id) ||
      normUpper(inc.majorSubjectCode) === code ||
      assignedCodes.includes(code)
    ) {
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
    const assignedCodes = getAssignedMajorCodes(c);
    const assignedIds = (c.assignedMajors || []).map((m) => m.majorSubjectId);
    if (
      c.majorSubjectId === id ||
      assignedIds.includes(id) ||
      c.targetSubjectId === id ||
      normUpper(c.majorSubjectCode) === code ||
      assignedCodes.includes(code)
    ) {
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

  const cleanRule = sanitizeFirestoreData(rule);
  await setDoc(doc(db, 'nepEligibilityRules', ruleId), cleanRule, { merge: true });
  await writeNepActivityLog(
    existingData ? 'NEP_ELIGIBILITY_RULE_UPDATED' : 'NEP_ELIGIBILITY_RULE_CREATED',
    'NepEligibilityRule',
    ruleId,
    `Configured ${subjectType} eligibility for Major ${majorSubjectCode} (${session}, ${semester}): ${cleanAllowed.length} allowed subject(s), select ${minSelect}-${maxSelect}`,
    performedBy
  );
  return rule;
}

export async function bulkUpsertNepEligibilityRulesServer(
  input: {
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
  },
  performedBy: string
): Promise<{
  savedCount: number;
  createdCount: number;
  updatedCount: number;
  rules: NepEligibilityRule[];
}> {
  const db = getDb();
  const incoming = Array.isArray(input?.rules) ? input.rules : [];
  if (incoming.length === 0) {
    throw new Error('No valid Major-wise combination rules were provided for import.');
  }

  const [masterSnap, existingRulesSnap] = await Promise.all([
    getDocs(collection(db, 'masterSubjects')),
    getDocs(collection(db, 'nepEligibilityRules')),
  ]);

  const masterById = new Map<string, MasterSubject>();
  const masterByCode = new Map<string, MasterSubject>();
  masterSnap.docs.forEach((d) => {
    const m = { ...(d.data() as Omit<MasterSubject, 'id'>), id: d.id };
    masterById.set(m.id, m);
    masterByCode.set(normUpper(m.subjectCode), m);
  });

  const existingById = new Map<string, NepEligibilityRule>();
  existingRulesSnap.docs.forEach((d) => {
    existingById.set(d.id, { ...(d.data() as Omit<NepEligibilityRule, 'id'>), id: d.id });
  });

  const now = new Date().toISOString();
  const mergeExisting = Boolean(input?.mergeExisting);

  // Deduplicate rules by deterministic ruleId in case payload has duplicates
  const ruleMap = new Map<string, NepEligibilityRule>();
  let createdCount = 0;
  let updatedCount = 0;

  for (const row of incoming) {
    const session = norm(row.session);
    const semester = norm(row.semester);
    const rawMajorCode = normUpper(row.majorSubjectCode);
    const subjectType = normUpper(row.subjectType);

    if (!session || !semester || !rawMajorCode || !subjectType) {
      throw new Error(
        `Invalid rule row: Session, Semester, Major Subject (${rawMajorCode || 'missing'}), and Subject Type (${subjectType || 'missing'}) are required.`
      );
    }

    const masterMajor =
      (row.majorSubjectId ? masterById.get(norm(row.majorSubjectId)) : undefined) ||
      masterByCode.get(rawMajorCode);
    const majorSubjectId = norm(masterMajor?.id || row.majorSubjectId);
    const majorSubjectCode = normUpper(masterMajor?.subjectCode || rawMajorCode);
    const majorSubjectName = norm(masterMajor?.subjectName || row.majorSubjectName || majorSubjectCode);
    const departmentId = norm(row.departmentId || masterMajor?.departmentId || '');
    const departmentName = norm(row.departmentName || masterMajor?.departmentName || '');

    const resolvedAllowedMap = new Map<string, AllowedSubjectSummary>();
    const rawAllowed = Array.isArray(row.allowedSubjects) ? row.allowedSubjects : [];
    for (const s of rawAllowed) {
      const mSubj =
        (s.subjectId ? masterById.get(norm(s.subjectId)) : undefined) ||
        masterByCode.get(normUpper(s.subjectCode));
      if (!mSubj) continue;
      resolvedAllowedMap.set(mSubj.id, {
        subjectId: mSubj.id,
        subjectCode: normUpper(mSubj.subjectCode),
        subjectName: norm(mSubj.subjectName),
        subjectType: normUpper(mSubj.subjectType || subjectType),
        departmentId: norm(mSubj.departmentId || ''),
        departmentName: norm(mSubj.departmentName || ''),
      });
    }

    if (resolvedAllowedMap.size === 0) {
      continue;
    }

    const ruleId = `rule_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${slug(subjectType)}`;
    const existingData = ruleMap.get(ruleId) || existingById.get(ruleId) || null;

    if (mergeExisting && existingData && Array.isArray(existingData.allowedSubjects)) {
      for (const prev of existingData.allowedSubjects) {
        if (!prev?.subjectId) continue;
        if (!resolvedAllowedMap.has(prev.subjectId)) {
          resolvedAllowedMap.set(prev.subjectId, {
            subjectId: norm(prev.subjectId),
            subjectCode: normUpper(prev.subjectCode),
            subjectName: norm(prev.subjectName),
            subjectType: normUpper(prev.subjectType || subjectType),
            departmentId: norm(prev.departmentId || ''),
            departmentName: norm(prev.departmentName || ''),
          });
        }
      }
    }

    const cleanAllowed = Array.from(resolvedAllowedMap.values()).sort((a, b) =>
      a.subjectCode.localeCompare(b.subjectCode)
    );
    const minSelect = Math.max(0, Math.min(Number(row.minSelect ?? 1), cleanAllowed.length));
    const maxSelect = Math.max(minSelect, Math.min(Number(row.maxSelect ?? 1), cleanAllowed.length));

    const rule: NepEligibilityRule = {
      id: ruleId,
      session,
      semester,
      departmentId: departmentId || existingData?.departmentId || '',
      departmentName: departmentName || existingData?.departmentName || '',
      majorSubjectId,
      majorSubjectCode,
      majorSubjectName,
      subjectType,
      allowedSubjectIds: cleanAllowed.map((s) => s.subjectId),
      allowedSubjects: cleanAllowed,
      minSelect,
      maxSelect,
      isActive: row.isActive !== undefined ? Boolean(row.isActive) : true,
      notes: norm(row.notes || existingData?.notes || 'Imported via Excel combination sheet'),
      createdAt: existingData?.createdAt || now,
      updatedAt: now,
      createdBy: performedBy,
    };

    if (!ruleMap.has(ruleId)) {
      if (existingById.has(ruleId)) updatedCount++;
      else createdCount++;
    }
    ruleMap.set(ruleId, rule);
  }

  const finalRules = Array.from(ruleMap.values());
  if (finalRules.length === 0) {
    throw new Error('None of the uploaded rows matched active subjects in Central Subject Master.');
  }

  // Commit in chunked Firestore batches (safe limit: 350 writes per batch)
  const CHUNK_SIZE = 350;
  for (let i = 0; i < finalRules.length; i += CHUNK_SIZE) {
    const chunk = finalRules.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rule of chunk) {
      batch.set(doc(db, 'nepEligibilityRules', rule.id), sanitizeFirestoreData(rule), { merge: true });
    }
    await batch.commit();
  }

  await writeNepActivityLog(
    'NEP_ELIGIBILITY_RULES_BULK_IMPORTED',
    'NepEligibilityRule',
    'bulk_import',
    `Bulk imported ${finalRules.length} Major-wise eligibility rule(s) via Excel (${createdCount} new, ${updatedCount} updated, mode: ${mergeExisting ? 'merge' : 'replace'}).`,
    performedBy
  );

  return {
    savedCount: finalRules.length,
    createdCount,
    updatedCount,
    rules: finalRules,
  };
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
  const existingSnap = input.id ? await getDoc(doc(db, 'majorIncharges', norm(input.id))) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as MajorIncharge) : null;

  const assignedMajors = normalizeAssignedMajors(input, existing);
  const primaryMajor = assignedMajors[0];
  const inchargeName = norm(input.inchargeName);
  const departmentId = norm(input.departmentId) || norm(primaryMajor?.departmentId) || existing?.departmentId || '';
  const departmentName = norm(input.departmentName) || norm(primaryMajor?.departmentName) || existing?.departmentName || '';
  const majorSubjectCode = primaryMajor?.majorSubjectCode || '';
  const majorSubjectName = primaryMajor?.majorSubjectName || majorSubjectCode;
  const majorSubjectId = primaryMajor?.majorSubjectId || '';
  const session = norm(input.session);
  const semester = norm(input.semester);

  if (!inchargeName || !departmentId || assignedMajors.length === 0 || !session || !semester) {
    throw new Error('Incharge Name, Department, at least one Major Subject, Session, and Semester are required.');
  }

  const id =
    input.id ||
    `inc_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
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
    assignedMajors,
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

  const cleanRecord = sanitizeFirestoreData(record);
  await setDoc(doc(db, 'majorIncharges', id), cleanRecord, { merge: true });
  await writeNepActivityLog(
    existing ? 'MAJOR_INCHARGE_UPDATED' : 'MAJOR_INCHARGE_ASSIGNED',
    'MajorIncharge',
    id,
    `${existing ? 'Updated' : 'Assigned'} Major Incharge "${inchargeName}" for ${assignedMajors.map((m) => m.majorSubjectCode).join(', ')} (${session}, ${semester})`,
    performedBy
  );
  return cleanRecord;
}

// ==================== CANONICAL NEP STUDENT ENROLLMENTS & SYNC ====================

export async function listNepStudentEnrollmentsServer(filters?: {
  session?: string;
  semester?: string;
  departmentId?: string;
  majorSubjectCode?: string;
  majorSubjectCodes?: string[];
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
  if (Array.isArray(filters?.majorSubjectCodes) && filters.majorSubjectCodes.length > 0) {
    const codeSet = new Set(filters.majorSubjectCodes.map((c) => normUpper(c)).filter(Boolean));
    list = list.filter((s) => codeSet.has(normUpper(s.majorSubjectCode)));
  } else if (filters?.majorSubjectCode && filters.majorSubjectCode !== 'ALL') {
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
    selectedSubjects?: Record<string, NepSubjectSelectionItem[]>;
    subjectUpdateStatus?: 'pending' | 'draft' | 'submitted';
  }>,
  performedBy: string
): Promise<{ upsertedCount: number; createdCount: number; updatedCount: number }> {
  const db = getDb();
  if (!Array.isArray(items) || items.length === 0) {
    return { upsertedCount: 0, createdCount: 0, updatedCount: 0 };
  }

  const uniqueIds = Array.from(
    new Set(
      items
        .map((item) => {
          const cleanRoll = normUpper(item.rollNumber);
          const cleanSession = norm(item.session);
          const cleanSemester = norm(item.semester);
          if (!cleanRoll || !cleanSession || !cleanSemester) return '';
          return buildNepEnrollmentId(cleanSession, cleanSemester, cleanRoll);
        })
        .filter(Boolean)
    )
  );
  const existingMap = new Map<string, NepStudentEnrollment>();
  const READ_CHUNK = 40;
  for (let r = 0; r < uniqueIds.length; r += READ_CHUNK) {
    const slice = uniqueIds.slice(r, r + READ_CHUNK);
    const snaps = await Promise.all(slice.map((docId) => getDoc(doc(db, 'nepStudentEnrollments', docId))));
    snaps.forEach((snap) => {
      if (snap.exists()) existingMap.set(snap.id, snap.data() as NepStudentEnrollment);
    });
  }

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

      // Safely apply optional pre-filled subject allocations from Excel without downgrading locked/verified students
      const incomingSubjects = item.selectedSubjects && typeof item.selectedSubjects === 'object'
        ? item.selectedSubjects
        : undefined;
      const hasIncomingSubjects = Boolean(
        incomingSubjects &&
          Object.values(incomingSubjects).some((arr) => Array.isArray(arr) && arr.length > 0)
      );
      const prevLocked = Boolean(prev?.subjectSelectionsLocked) || prev?.subjectUpdateStatus === 'verified';

      let nextSelectedSubjects: Record<string, NepSubjectSelectionItem[]> = prev?.selectedSubjects || {};
      let nextStatus = prev?.subjectUpdateStatus || 'pending';
      let nextLocked = prev?.subjectSelectionsLocked ?? false;
      let nextLastUpdateAt = prev?.lastSubjectUpdateAt;
      let nextLastUpdateBy = prev?.lastSubjectUpdateBy;

      if (hasIncomingSubjects && incomingSubjects) {
        const sanitizedIncoming: Record<string, NepSubjectSelectionItem[]> = {};
        for (const [tKey, list] of Object.entries(incomingSubjects)) {
          const cleanType = normUpper(tKey);
          if (!cleanType || !Array.isArray(list) || list.length === 0) continue;
          sanitizedIncoming[cleanType] = list.map((sub) => ({
            subjectId: norm(sub.subjectId),
            subjectCode: normUpper(sub.subjectCode),
            subjectName: norm(sub.subjectName),
            subjectType: cleanType,
          }));
        }

        if (Object.keys(sanitizedIncoming).length > 0 && !prevLocked) {
          nextSelectedSubjects = { ...(prev?.selectedSubjects || {}), ...sanitizedIncoming };
          if (item.subjectUpdateStatus === 'submitted') {
            nextStatus = 'submitted';
            nextLocked = true;
            nextLastUpdateAt = now;
            nextLastUpdateBy = performedBy;
          } else if (item.subjectUpdateStatus === 'draft') {
            nextStatus = prev?.subjectUpdateStatus === 'submitted' ? 'submitted' : 'draft';
            nextLocked = nextStatus === 'submitted';
            nextLastUpdateAt = now;
            nextLastUpdateBy = performedBy;
          }
        }
      }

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
        selectedSubjects: nextSelectedSubjects,
        subjectUpdateStatus: nextStatus,
        inchargeAssignmentId: prev?.inchargeAssignmentId || '',
        inchargeName: prev?.inchargeName || '',
        lastSubjectUpdateAt: nextLastUpdateAt,
        lastSubjectUpdateBy: nextLastUpdateBy,
        subjectSelectionsLocked: nextLocked,
        ciaMismatchAlert: prev?.ciaMismatchAlert ?? false,
        ciaMismatchDetails: prev?.ciaMismatchDetails || '',
        sourceStudentId: item.sourceStudentId || prev?.sourceStudentId || '',
        sourcePaperStudentId: item.sourcePaperStudentId || prev?.sourcePaperStudentId || '',
        createdAt: prev?.createdAt || now,
        updatedAt: now,
      };

      batch.set(doc(db, 'nepStudentEnrollments', id), sanitizeFirestoreData(docPayload), { merge: true });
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

export async function deleteNepStudentEnrollmentServer(
  enrollmentId: string,
  performedBy: string
): Promise<void> {
  const db = getDb();
  const cleanId = norm(enrollmentId);
  if (!cleanId) throw new Error('Enrollment ID is required.');
  const ref = doc(db, 'nepStudentEnrollments', cleanId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('NEP student profile not found.');

  const data = snap.data() as NepStudentEnrollment;
  const ciaSnap = await getDocs(collection(db, 'ciaMarks'));
  const hasCiaMarks = ciaSnap.docs.some((d) => {
    const m = d.data() as CiaMarkRecord;
    return (
      m.nepEnrollmentId === cleanId ||
      (normUpper(m.rollNumber) === normUpper(data.rollNumber) &&
        norm(m.session) === norm(data.session) &&
        normUpper(m.semester) === normUpper(data.semester))
    );
  });
  if (hasCiaMarks) {
    throw new Error(
      `Cannot delete ${data.studentName} (${data.rollNumber}) because CIA marks already exist for this student.`
    );
  }

  await deleteDoc(ref);
  await writeNepActivityLog(
    'NEP_STUDENT_ENROLLMENT_DELETED',
    'NepStudentEnrollment',
    cleanId,
    `Deleted NEP student profile ${data.studentName} (${data.rollNumber}, ${data.majorSubjectCode}, ${data.session} ${data.semester}).`,
    performedBy
  );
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
    majorSubjectCodes?: string[];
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
  const allowedCodes = new Set(getAssignedMajorCodes(inc));
  const requestedCodes =
    Array.isArray(expectedScope.majorSubjectCodes) && expectedScope.majorSubjectCodes.length > 0
      ? expectedScope.majorSubjectCodes.map((c) => normUpper(c)).filter(Boolean)
      : [normUpper(expectedScope.majorSubjectCode)].filter(Boolean);
  const allRequestedAllowed = requestedCodes.every((code) => allowedCodes.has(code));
  if (
    norm(inc.session) !== norm(expectedScope.session) ||
    normUpper(inc.semester) !== normUpper(expectedScope.semester) ||
    !allRequestedAllowed
  ) {
    throw new Error('Authorization scope mismatch: Incharge assignment does not match requested Major(s)/Session/Semester.');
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
  const existingSnap = input.id ? await getDoc(doc(db, 'nepSubjectUpdateForms', norm(input.id))) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as NepSubjectUpdateForm) : null;

  const assignedMajors = normalizeAssignedMajors(input, existing);
  const primaryMajor = assignedMajors[0];
  const departmentId = norm(input.departmentId) || norm(primaryMajor?.departmentId) || existing?.departmentId || '';
  const majorSubjectCode = primaryMajor?.majorSubjectCode || '';
  const majorSubjectName = primaryMajor?.majorSubjectName || majorSubjectCode;
  const majorSubjectId = primaryMajor?.majorSubjectId || '';
  const majorCodes = assignedMajors.map((m) => m.majorSubjectCode);
  const inchargeName = norm(input.inchargeName) || 'Admin Managed';

  if (!session || !semester || assignedMajors.length === 0) {
    throw new Error('Session, Semester, and at least one Major Subject are required.');
  }

  const effectiveInchargeId = input.inchargeId !== undefined ? input.inchargeId : existing?.inchargeId;
  if (effectiveInchargeId) {
    await assertInchargeScopePermission(
      effectiveInchargeId,
      {
        session,
        semester,
        departmentId,
        majorSubjectCode,
        majorSubjectCodes: majorCodes,
      },
      'subjectUpdate'
    );
  }

  const id =
    input.id ||
    `su_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  // Scope count check across ALL allotted Majors
  const scopedStudents = await listNepStudentEnrollmentsServer({
    session,
    semester,
    majorSubjectCodes: majorCodes,
  });

  const draftCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'draft').length;
  const submittedCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'submitted').length;
  const verifiedCount = scopedStudents.filter((s) => s.subjectUpdateStatus === 'verified').length;

  const accessToken =
    input.regenerateToken || !existing?.accessToken
      ? generateSecurePortalToken('su')
      : existing.accessToken;

  const defaultTitle =
    assignedMajors.length > 1
      ? `${session} ${semester} - ${assignedMajors.map((m) => m.majorSubjectCode).join(', ')} Subject Update`
      : `${session} ${semester} - ${majorSubjectName} (${majorSubjectCode}) Subject Update`;

  const resolvedInchargeId =
    input.inchargeId !== undefined
      ? norm(input.inchargeId)
      : existing?.inchargeId || '';

  const form: NepSubjectUpdateForm = {
    id,
    title: norm(input.title) || defaultTitle,
    session,
    semester,
    departmentId,
    departmentName: norm(input.departmentName || primaryMajor?.departmentName || existing?.departmentName || ''),
    majorSubjectId: majorSubjectId || existing?.majorSubjectId || '',
    majorSubjectCode,
    majorSubjectName,
    assignedMajors,
    inchargeId: resolvedInchargeId || undefined,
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
      '1. Verify each student belonging to your assigned Major subject(s).\n2. Assign only Major-permitted subjects per category.\n3. Save Draft or Final Submit once verified.',
    submittedAt: existing?.submittedAt,
    submittedBy: existing?.submittedBy,
    unlockedAt: existing?.unlockedAt,
    unlockedBy: existing?.unlockedBy,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const cleanForm = sanitizeFirestoreData(form);
  const writePayload = existing
    ? {
        ...cleanForm,
        inchargeId: resolvedInchargeId || '',
        tokenExpiresAt:
          input.tokenExpiresAt !== undefined
            ? input.tokenExpiresAt || ''
            : existing.tokenExpiresAt || '',
      }
    : cleanForm;
  await setDoc(doc(db, 'nepSubjectUpdateForms', id), writePayload, { merge: true });
  await writeNepActivityLog(
    existing ? 'SUBJECT_UPDATE_FORM_UPDATED' : 'SUBJECT_UPDATE_FORM_CREATED',
    'NepSubjectUpdate',
    id,
    `${existing ? 'Updated' : 'Created'} Subject Update link form for Major(s) ${majorCodes.join(', ')} (${session}, ${semester}) - Incharge: ${inchargeName}`,
    performedBy
  );
  return cleanForm;
}

export async function deleteSubjectUpdateFormServer(
  formId: string,
  performedBy: string
): Promise<void> {
  const cleanId = norm(formId);
  if (!cleanId) throw new Error('Subject Update form ID is required.');
  const db = getDb();
  const fRef = doc(db, 'nepSubjectUpdateForms', cleanId);
  const fSnap = await getDoc(fRef);
  if (!fSnap.exists()) {
    throw new Error('Subject Update form not found.');
  }
  const existing = fSnap.data() as NepSubjectUpdateForm;
  // Delete only the Subject Update form/link document; never delete student enrollments or marks
  await deleteDoc(fRef);
  await writeNepActivityLog(
    'SUBJECT_UPDATE_FORM_DELETED',
    'NepSubjectUpdate',
    cleanId,
    `Deleted Subject Update form "${existing.title || cleanId}" (${existing.session}, ${existing.semester}). Student records and marks preserved.`,
    performedBy
  );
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

  const majorCodes = getAssignedMajorCodes(form);
  const majorCodeSet = new Set(majorCodes);

  await assertInchargeScopePermission(
    form.inchargeId,
    {
      session: form.session,
      semester: form.semester,
      departmentId: form.departmentId,
      majorSubjectCode: form.majorSubjectCode,
      majorSubjectCodes: majorCodes,
    },
    'subjectUpdate'
  );

  // Strict server-side scoping: ONLY students & rules matching this form's Session, Semester & allotted Major Subject(s)
  const [students, allRules] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCodes: majorCodes,
    }),
    listNepEligibilityRulesServer(),
  ]);

  const rules = allRules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      majorCodeSet.has(normUpper(r.majorSubjectCode))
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

  const formMajorCodes = getAssignedMajorCodes(form);
  const formMajorCodeSet = new Set(formMajorCodes);

  // Load rules strictly matching (session, semester, and ANY allotted majorSubjectCode), keyed per Major -> subjectType
  const allRules = await listNepEligibilityRulesServer();
  const rulesByMajorAndType = new Map<string, Map<string, NepEligibilityRule>>();
  for (const r of allRules) {
    const rMajor = normUpper(r.majorSubjectCode);
    if (
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      formMajorCodeSet.has(rMajor)
    ) {
      if (!rulesByMajorAndType.has(rMajor)) {
        rulesByMajorAndType.set(rMajor, new Map());
      }
      rulesByMajorAndType.get(rMajor)!.set(normUpper(r.subjectType), r);
    }
  }

  // Load strict scoped students across ALL allotted Majors
  const scopedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCodes: formMajorCodes,
  });
  const studentMap = new Map<string, NepStudentEnrollment>();
  scopedStudents.forEach((s) => studentMap.set(s.id, s));

  // Check existing CIA marks for mismatch preservation (do NOT delete CIA marks if subject selection changes!)
  const existingCiaMarksSnap = await getDocs(
    query(collection(db, 'ciaMarks'), where('session', '==', form.session))
  );
  const ciaMarksByEnrollment = new Map<string, CiaMarkRecord[]>();
  existingCiaMarksSnap.docs.forEach((d) => {
    const m = { id: d.id, ...(d.data() as Omit<CiaMarkRecord, 'id'>) };
    if (!formMajorCodeSet.has(normUpper(m.majorSubjectCode))) return;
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
        `Scope violation: Student record "${entry.nepEnrollmentId}" does not belong to allotted Major(s) ${formMajorCodes.join(', ')} (${form.session}, ${form.semester}).`
      );
      continue;
    }

    if (student.subjectSelectionsLocked && !params.adminUsername) {
      validationErrors.push(
        `Roll ${student.rollNumber}: Student selection is locked and requires Administrator unlock.`
      );
      continue;
    }

    const studentMajorCode = normUpper(student.majorSubjectCode);
    const rulesByType = rulesByMajorAndType.get(studentMajorCode) || new Map<string, NepEligibilityRule>();

    const normalizedAllocations: Record<string, NepSubjectSelectionItem[]> = {};
    const selectedCodesSet = new Set<string>([studentMajorCode]);

    for (const [rawType, rawItems] of Object.entries(entry.allocations || {})) {
      const sType = normUpper(rawType);
      const items = Array.isArray(rawItems) ? rawItems : [];
      const rule = rulesByType.get(sType);

      if (items.length > 0 && !rule && sType !== 'MJC') {
        validationErrors.push(
          `Roll ${student.rollNumber}: No active Major-wise eligibility rule configured for "${sType}" under Major ${studentMajorCode}.`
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
              `Roll ${student.rollNumber}: Subject "${item.subjectName || itemCode}" is NOT permitted under ${sType} for Major ${studentMajorCode}.`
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

    const studentActiveRules = Array.from(rulesByType.values());
    if ((params.actionMode === 'submit' || params.actionMode === 'verify') && studentActiveRules.length > 0) {
      for (const rule of studentActiveRules) {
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
      const safeData = sanitizeFirestoreData(op.data);
      if (op.type === 'set') {
        if (op.merge) {
          batch.set(op.ref, safeData, { merge: true });
        } else {
          batch.set(op.ref, safeData);
        }
      } else {
        batch.update(op.ref, safeData);
      }
    }
    await batch.commit();
  }

  // Recompute counts on Subject Update Form across ALL allotted Majors
  const refreshedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCodes: formMajorCodes,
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

  await updateDoc(doc(db, 'nepSubjectUpdateForms', form.id), sanitizeFirestoreData(updatedFormFields));
  await writeNepActivityLog(
    params.actionMode === 'submit' ? 'SUBJECT_UPDATE_FINAL_SUBMITTED' : 'SUBJECT_UPDATE_SAVED',
    'NepSubjectUpdate',
    form.id,
    `${actor} saved Subject Update (${params.actionMode}) for ${savedCount} students in ${formMajorCodes.join(', ')} (${form.session}, ${form.semester}).`,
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
  const majorCodes = getAssignedMajorCodes(form);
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
    majorSubjectCodes: majorCodes,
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
    `Admin ${adminUsername} unlocked Subject Update for ${majorCodes.join(', ')} (${toUnlock.length} students).`,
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
  const existingSnap = input.id ? await getDoc(doc(db, 'ciaForms', norm(input.id))) : null;
  const existing = existingSnap?.exists() ? (existingSnap.data() as CiaForm) : null;

  const assignedMajors = normalizeAssignedMajors(input, existing);
  const primaryMajor = assignedMajors[0];
  const departmentId = norm(input.departmentId) || norm(primaryMajor?.departmentId) || existing?.departmentId || '';
  const majorSubjectCode = primaryMajor?.majorSubjectCode || '';
  const majorSubjectName = primaryMajor?.majorSubjectName || majorSubjectCode;
  const majorCodes = assignedMajors.map((m) => m.majorSubjectCode);
  const inchargeName = norm(input.inchargeName) || 'Admin Managed';
  const maxMarks = Number(input.maxMarks ?? 29);
  const minPassingMarks = Number(input.minPassingMarks ?? (maxMarks === 29 ? 25 : Math.round(maxMarks * 0.4)));

  if (!session || !semester || assignedMajors.length === 0) {
    throw new Error('Session, Semester, and at least one Major Subject are required.');
  }
  if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
    throw new Error('CIA Full Marks must be greater than 0.');
  }
  if (!Number.isFinite(minPassingMarks) || minPassingMarks < 0 || minPassingMarks > maxMarks) {
    throw new Error('CIA Minimum Passing Marks must be between 0 and Full Marks.');
  }

  const effectiveInchargeId = input.inchargeId !== undefined ? input.inchargeId : existing?.inchargeId;
  if (effectiveInchargeId) {
    await assertInchargeScopePermission(
      effectiveInchargeId,
      {
        session,
        semester,
        departmentId,
        majorSubjectCode,
        majorSubjectCodes: majorCodes,
      },
      'ciaMarks'
    );
  }

  const id =
    input.id ||
    `ciaf_${slug(session)}_${slug(semester)}_${slug(majorSubjectCode)}_${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();

  const scopedStudents = await listNepStudentEnrollmentsServer({
    session,
    semester,
    majorSubjectCodes: majorCodes,
  });

  const accessToken =
    input.regenerateToken || !existing?.accessToken
      ? generateSecurePortalToken('cia')
      : existing.accessToken;

  const defaultTitle =
    assignedMajors.length > 1
      ? `${session} ${semester} - ${majorCodes.join(', ')} CIA Evaluation`
      : `${session} ${semester} - ${majorSubjectName} (${majorSubjectCode}) CIA Evaluation`;

  const form: CiaForm = {
    id,
    title: norm(input.title) || defaultTitle,
    session,
    semester,
    departmentId,
    departmentName: norm(input.departmentName || primaryMajor?.departmentName || existing?.departmentName || ''),
    majorSubjectId: norm(primaryMajor?.majorSubjectId || existing?.majorSubjectId || ''),
    majorSubjectCode,
    majorSubjectName,
    assignedMajors,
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

  const cleanForm = sanitizeFirestoreData(form);
  await setDoc(doc(db, 'ciaForms', id), cleanForm, { merge: true });
  await writeNepActivityLog(
    existing ? 'CIA_FORM_UPDATED' : 'CIA_FORM_CREATED',
    'CiaForm',
    id,
    `${existing ? 'Updated' : 'Created'} separate CIA Form "${cleanForm.title}" (FM: ${maxMarks}, Incharge: ${inchargeName})`,
    performedBy
  );
  return cleanForm;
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

  const majorCodes = getAssignedMajorCodes(form);
  const majorCodeSet = new Set(majorCodes);

  await assertInchargeScopePermission(
    form.inchargeId,
    {
      session: form.session,
      semester: form.semester,
      departmentId: form.departmentId,
      majorSubjectCode: form.majorSubjectCode,
      majorSubjectCodes: majorCodes,
    },
    'ciaMarks'
  );

  const [students, rules, existingMarksSnap] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCodes: majorCodes,
    }),
    listNepEligibilityRulesServer(),
    getDocs(query(collection(db, 'ciaMarks'), where('ciaFormId', '==', form.id))),
  ]);

  const scopedRules = rules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      majorCodeSet.has(normUpper(r.majorSubjectCode))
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

  const majorCodes = getAssignedMajorCodes(form);
  const majorCodeSet = new Set(majorCodes);

  const [students, rules, marksSnap] = await Promise.all([
    listNepStudentEnrollmentsServer({
      session: form.session,
      semester: form.semester,
      majorSubjectCodes: majorCodes,
    }),
    listNepEligibilityRulesServer(),
    getDocs(query(collection(db, 'ciaMarks'), where('ciaFormId', '==', form.id))),
  ]);

  const scopedRules = rules.filter(
    (r) =>
      r.isActive !== false &&
      norm(r.session) === norm(form.session) &&
      normUpper(r.semester) === normUpper(form.semester) &&
      majorCodeSet.has(normUpper(r.majorSubjectCode))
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

  const formMajorCodes = getAssignedMajorCodes(form);
  const scopedStudents = await listNepStudentEnrollmentsServer({
    session: form.session,
    semester: form.semester,
    majorSubjectCodes: formMajorCodes,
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
        `Roll ${cleanRoll || '?'}: Candidate does not belong to allotted Major(s) ${formMajorCodes.join(', ')} (${form.session}, ${form.semester}).`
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
      batch.set(doc(db, 'ciaMarks', docId), sanitizeFirestoreData(rec), { merge: true });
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

  await updateDoc(doc(db, 'ciaForms', form.id), sanitizeFirestoreData(formUpdates));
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

  await updateDoc(ref, sanitizeFirestoreData(updates));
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
