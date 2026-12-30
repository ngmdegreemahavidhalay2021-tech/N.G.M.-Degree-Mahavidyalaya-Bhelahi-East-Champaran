import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { invalidateCrossModuleCaches } from '../lib/cacheInvalidation';
import { findSubjectLockEntry } from '../lib/practicalFormLock';
import {
  FormArchiveEntry,
  FormEnrollment,
  MarksRecord,
  PracticalForm,
  PracticalFormSubjectAssignment,
} from '../types';

export const ARCHIVE_RETENTION_DAYS = 10;
const ARCHIVE_RETENTION_MS = ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const BATCH_CHUNK_SIZE = 200;

function stripUndefined<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map((item) => stripUndefined(item)) as unknown as T;
  if (typeof obj === 'object') {
    const out: Record<string, any> = {};
    Object.entries(obj as Record<string, any>).forEach(([k, v]) => {
      if (v !== undefined) out[k] = stripUndefined(v);
    });
    return out as T;
  }
  return obj;
}

function makeArchiveId(prefix: string, formId: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const safeForm = formId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  return `arch_${prefix}_${safeForm}_${Date.now()}_${rand}`;
}

async function copyDocsToSubcollection(
  archiveId: string,
  subName: 'enrollments' | 'marks',
  docs: Array<{ id: string; data: Record<string, any> }>
): Promise<void> {
  if (docs.length === 0) return;
  for (let i = 0; i < docs.length; i += BATCH_CHUNK_SIZE) {
    const batch = writeBatch(db);
    docs.slice(i, i + BATCH_CHUNK_SIZE).forEach((item) => {
      const ref = doc(db, 'formArchives', archiveId, subName, item.id);
      batch.set(ref, stripUndefined(item.data));
    });
    await batch.commit();
  }
}

async function deleteDocRefsInChunks(
  refs: Array<ReturnType<typeof doc>>
): Promise<void> {
  if (refs.length === 0) return;
  for (let i = 0; i < refs.length; i += BATCH_CHUNK_SIZE) {
    const batch = writeBatch(db);
    refs.slice(i, i + BATCH_CHUNK_SIZE).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

async function writeArchiveActivityLog(
  action: string,
  details: string,
  entityId: string,
  actor: string
): Promise<void> {
  try {
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await setDoc(doc(db, 'activityLogs', id), {
      id,
      action,
      details,
      entityType: 'FormArchive',
      entityId,
      performedBy: actor || 'Admin',
      timestamp: new Date().toISOString(),
    });
  } catch {
    // non-fatal audit log write
  }
}

/**
 * Moves a PracticalForm + all its formEnrollments + all its marks into the 10-day
 * Settings -> Archive (`formArchives/{archiveId}`) and removes them from live collections
 * so nothing appears in Export, Memo, Marks File, or Analytics unless restored.
 */
export async function archiveAndDeletePracticalForm(
  formId: string,
  deletedBy = 'Admin'
): Promise<FormArchiveEntry | null> {
  const formRef = doc(db, 'practicalForms', formId);
  const formSnap = await getDoc(formRef);
  if (!formSnap.exists()) {
    return null;
  }
  const existingForm = { id: formSnap.id, ...(formSnap.data() as Omit<PracticalForm, 'id'>) } as PracticalForm;

  const [enrSnap, marksSnap] = await Promise.all([
    getDocs(query(collection(db, 'formEnrollments'), where('practicalFormId', '==', formId))),
    getDocs(query(collection(db, 'marks'), where('practicalFormId', '==', formId))),
  ]);

  const enrItems = enrSnap.docs.map((d) => ({
    id: d.id,
    data: { id: d.id, ...d.data() },
  }));
  const markItems = marksSnap.docs.map((d) => ({
    id: d.id,
    data: { id: d.id, ...d.data() },
  }));

  const nowDate = new Date();
  const deletedAt = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + ARCHIVE_RETENTION_MS).toISOString();
  const archiveId = makeArchiveId('form', formId);
  const actor = (deletedBy || 'Admin').trim() || 'Admin';

  const archiveMeta: FormArchiveEntry = {
    id: archiveId,
    type: 'FORM_DELETE',
    status: 'archived',
    formId,
    formTitle: existingForm.title || existingForm.subjectName || formId,
    session: (existingForm.session || existingForm.examYear || '').trim(),
    semester: (existingForm.semester || '').trim(),
    subjectType: String(existingForm.subjectType || 'MJC').trim().toUpperCase(),
    ...(existingForm.paperName ? { paperName: existingForm.paperName } : {}),
    departmentId: existingForm.departmentId || '',
    departmentName: existingForm.departmentName || existingForm.departmentId || '',
    ...(existingForm.inchargeName ? { inchargeName: existingForm.inchargeName } : {}),
    formSnapshot: stripUndefined(existingForm),
    enrollmentCount: enrItems.length,
    marksCount: markItems.length,
    auditNote: `Deleted form "${existingForm.title || formId}" (${enrItems.length} students, ${markItems.length} marks). Restorable for ${ARCHIVE_RETENTION_DAYS} days.`,
    deletedBy: actor,
    deletedAt,
    expiresAt,
  };

  // 1. Save metadata + subcollection backups FIRST (never lose data if step 2 fails)
  await setDoc(doc(db, 'formArchives', archiveId), stripUndefined(archiveMeta));
  await copyDocsToSubcollection(archiveId, 'enrollments', enrItems);
  await copyDocsToSubcollection(archiveId, 'marks', markItems);

  // 2. Delete live enrollments, live marks, and live form
  await deleteDocRefsInChunks([
    ...enrSnap.docs.map((d) => d.ref),
    ...marksSnap.docs.map((d) => d.ref),
  ]);
  await deleteDoc(formRef);

  invalidateCrossModuleCaches();
  await writeArchiveActivityLog('PRACTICAL_FORM_ARCHIVED', archiveMeta.auditNote, archiveId, actor);
  return archiveMeta;
}

/**
 * Moves a single unchecked/removed subject's enrollments + marks from a parent-department
 * PracticalForm into the 10-day Settings -> Archive and deletes them from live collections
 * so the removed subject disappears immediately from Export, Memo, Marks File, and Analytics.
 */
export async function archiveAndRemoveSubjectFromForm(
  formId: string,
  subjectName: string,
  deletedBy = 'Admin'
): Promise<FormArchiveEntry | null> {
  const cleanSubj = String(subjectName || '').trim().toUpperCase();
  if (!cleanSubj) return null;

  const formRef = doc(db, 'practicalForms', formId);
  const formSnap = await getDoc(formRef);
  if (!formSnap.exists()) return null;

  const existingForm = { id: formSnap.id, ...(formSnap.data() as Omit<PracticalForm, 'id'>) } as PracticalForm;
  const fallbackSubj = String(existingForm.subjectName || '').trim().toUpperCase();

  const [enrSnap, marksSnap] = await Promise.all([
    getDocs(query(collection(db, 'formEnrollments'), where('practicalFormId', '==', formId))),
    getDocs(query(collection(db, 'marks'), where('practicalFormId', '==', formId))),
  ]);

  const matchingEnrDocs = enrSnap.docs.filter((d) => {
    const data = d.data() as FormEnrollment;
    const s = String(data.subject || fallbackSubj).trim().toUpperCase();
    return s === cleanSubj;
  });

  const matchingMarkDocs = marksSnap.docs.filter((d) => {
    const data = d.data() as MarksRecord;
    const s = String(data.subject || fallbackSubj).trim().toUpperCase();
    return s === cleanSubj;
  });

  const enrItems = matchingEnrDocs.map((d) => ({
    id: d.id,
    data: { id: d.id, ...d.data() },
  }));
  const markItems = matchingMarkDocs.map((d) => ({
    id: d.id,
    data: { id: d.id, ...d.data() },
  }));

  const prevAssignment = (existingForm.subjectAssignments || []).find(
    (a) => String(a.subjectName || '').trim().toUpperCase() === cleanSubj
  );
  const lockFound = findSubjectLockEntry(existingForm, {
    subjectId: prevAssignment?.subjectId,
    subjectCode: prevAssignment?.subjectCode,
    subjectName: cleanSubj,
  });

  const nowDate = new Date();
  const deletedAt = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + ARCHIVE_RETENTION_MS).toISOString();
  const archiveId = makeArchiveId('subj', formId);
  const actor = (deletedBy || 'Admin').trim() || 'Admin';

  const archiveMeta: FormArchiveEntry = {
    id: archiveId,
    type: 'SUBJECT_REMOVE',
    status: 'archived',
    formId,
    formTitle: existingForm.title || existingForm.subjectName || formId,
    session: (existingForm.session || existingForm.examYear || '').trim(),
    semester: (existingForm.semester || '').trim(),
    subjectType: String(existingForm.subjectType || 'MJC').trim().toUpperCase(),
    ...(existingForm.paperName ? { paperName: existingForm.paperName } : {}),
    departmentId: prevAssignment?.departmentId || existingForm.departmentId || '',
    departmentName:
      prevAssignment?.departmentName || existingForm.departmentName || existingForm.departmentId || '',
    ...(existingForm.inchargeName ? { inchargeName: existingForm.inchargeName } : {}),
    removedSubjectName: cleanSubj,
    ...(prevAssignment ? { removedSubjectAssignment: stripUndefined(prevAssignment) } : {}),
    ...(lockFound
      ? {
          removedSubjectLockKey: lockFound.key,
          removedSubjectLockEntry: stripUndefined(lockFound.entry),
        }
      : {}),
    enrollmentCount: enrItems.length,
    marksCount: markItems.length,
    auditNote: `Removed subject "${cleanSubj}" from "${existingForm.title || formId}" (${enrItems.length} students, ${markItems.length} marks). Restorable for ${ARCHIVE_RETENTION_DAYS} days.`,
    deletedBy: actor,
    deletedAt,
    expiresAt,
  };

  // 1. Write archive metadata + subcollections first
  await setDoc(doc(db, 'formArchives', archiveId), stripUndefined(archiveMeta));
  await copyDocsToSubcollection(archiveId, 'enrollments', enrItems);
  await copyDocsToSubcollection(archiveId, 'marks', markItems);

  // 2. Delete live enrollments & marks for that removed subject
  await deleteDocRefsInChunks([
    ...matchingEnrDocs.map((d) => d.ref),
    ...matchingMarkDocs.map((d) => d.ref),
  ]);

  // 3. Ensure assignment is marked 'archived' and recalculate active studentCount
  const remainingCount = Math.max(0, enrSnap.size - matchingEnrDocs.length);
  const nextAssignments: PracticalFormSubjectAssignment[] = (
    existingForm.subjectAssignments || []
  ).map((a) =>
    String(a.subjectName || '').trim().toUpperCase() === cleanSubj
      ? { ...a, status: 'archived' as const }
      : a
  );
  const nextLocks = { ...(existingForm.subjectLocks || {}) };
  if (lockFound && nextLocks[lockFound.key]) {
    delete nextLocks[lockFound.key];
  }

  await updateDoc(formRef, {
    subjectAssignments: nextAssignments,
    ...(lockFound ? { subjectLocks: nextLocks } : {}),
    studentCount: remainingCount,
    updatedAt: deletedAt,
  });

  invalidateCrossModuleCaches();
  await writeArchiveActivityLog('FORM_SUBJECT_ARCHIVED', archiveMeta.auditNote, archiveId, actor);
  return archiveMeta;
}

/**
 * Permanently deletes an archive record and its subcollections (`enrollments`, `marks`).
 */
export async function permanentlyDeleteFormArchive(archiveId: string): Promise<void> {
  const [enrSnap, markSnap] = await Promise.all([
    getDocs(collection(db, 'formArchives', archiveId, 'enrollments')),
    getDocs(collection(db, 'formArchives', archiveId, 'marks')),
  ]);
  await deleteDocRefsInChunks([
    ...enrSnap.docs.map((d) => d.ref),
    ...markSnap.docs.map((d) => d.ref),
  ]);
  await deleteDoc(doc(db, 'formArchives', archiveId));
}

/**
 * Auto-cleans archived entries whose 10-day retention window has expired.
 */
export async function purgeExpiredFormArchives(): Promise<number> {
  const snap = await getDocs(collection(db, 'formArchives'));
  const nowMs = Date.now();
  let purged = 0;

  for (const d of snap.docs) {
    const entry = d.data() as FormArchiveEntry;
    if (entry.status !== 'archived') continue;
    const expMs = new Date(entry.expiresAt || '').getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      await permanentlyDeleteFormArchive(d.id);
      purged += 1;
    }
  }
  return purged;
}

/**
 * Fetches archive entries (purging expired ones first).
 */
export async function getFormArchives(maxCount = 200): Promise<FormArchiveEntry[]> {
  try {
    await purgeExpiredFormArchives();
  } catch (err) {
    console.warn('Expired archive cleanup warning:', err);
  }

  let snap;
  try {
    snap = await getDocs(
      query(collection(db, 'formArchives'), orderBy('deletedAt', 'desc'), limit(maxCount))
    );
  } catch {
    snap = await getDocs(collection(db, 'formArchives'));
  }

  const list: FormArchiveEntry[] = [];
  snap.forEach((d) => {
    list.push({ id: d.id, ...(d.data() as Omit<FormArchiveEntry, 'id'>) });
  });
  list.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
  return list;
}

/**
 * Restores a deleted PracticalForm OR removed subject (with all enrollments & marks)
 * back into live Firestore collections.
 */
export async function restoreFormArchive(
  archiveId: string,
  restoredBy = 'Admin'
): Promise<{ success: boolean; message: string }> {
  const archRef = doc(db, 'formArchives', archiveId);
  const archSnap = await getDoc(archRef);
  if (!archSnap.exists()) {
    throw new Error('Archive record not found or already expired.');
  }
  const entry = { id: archSnap.id, ...(archSnap.data() as Omit<FormArchiveEntry, 'id'>) } as FormArchiveEntry;

  if (entry.status === 'restored') {
    return { success: true, message: 'This item has already been restored.' };
  }

  const expMs = new Date(entry.expiresAt || '').getTime();
  if (Number.isFinite(expMs) && expMs <= Date.now()) {
    await permanentlyDeleteFormArchive(archiveId);
    throw new Error(`Archive expired after ${ARCHIVE_RETENTION_DAYS} days and has been permanently removed.`);
  }

  const [enrSnap, markSnap] = await Promise.all([
    getDocs(collection(db, 'formArchives', archiveId, 'enrollments')),
    getDocs(collection(db, 'formArchives', archiveId, 'marks')),
  ]);

  const now = new Date().toISOString();
  const actor = (restoredBy || 'Admin').trim() || 'Admin';

  if (entry.type === 'FORM_DELETE') {
    if (!entry.formSnapshot) {
      throw new Error('Form snapshot missing; cannot restore automatically.');
    }
    // 1. Restore the PracticalForm doc
    await setDoc(
      doc(db, 'practicalForms', entry.formId),
      stripUndefined({
        ...entry.formSnapshot,
        id: entry.formId,
        isActive: true,
        updatedAt: now,
      })
    );
  } else if (entry.type === 'SUBJECT_REMOVE') {
    const formRef = doc(db, 'practicalForms', entry.formId);
    const formSnap = await getDoc(formRef);
    if (!formSnap.exists()) {
      throw new Error('Parent form no longer exists. Restore the parent form first.');
    }
    const liveForm = formSnap.data() as PracticalForm;
    const cleanSubj = String(entry.removedSubjectName || '').trim().toUpperCase();
    const existingAssignments = Array.isArray(liveForm.subjectAssignments)
      ? [...liveForm.subjectAssignments]
      : [];

    const existingIdx = existingAssignments.findIndex(
      (a) => String(a.subjectName || '').trim().toUpperCase() === cleanSubj
    );
    if (existingIdx >= 0) {
      existingAssignments[existingIdx] = {
        ...existingAssignments[existingIdx],
        status: 'active',
      };
    } else if (entry.removedSubjectAssignment) {
      existingAssignments.push({
        ...entry.removedSubjectAssignment,
        status: 'active',
      });
    }

    const nextLocks = { ...(liveForm.subjectLocks || {}) };
    if (entry.removedSubjectLockKey && entry.removedSubjectLockEntry) {
      nextLocks[entry.removedSubjectLockKey] = entry.removedSubjectLockEntry;
    }

    await updateDoc(formRef, {
      subjectAssignments: existingAssignments,
      ...(entry.removedSubjectLockKey && entry.removedSubjectLockEntry
        ? { subjectLocks: nextLocks }
        : {}),
      updatedAt: now,
    });
  }

  // 2. Restore enrollments & marks in safe chunks
  const enrDocs = enrSnap.docs;
  for (let i = 0; i < enrDocs.length; i += BATCH_CHUNK_SIZE) {
    const batch = writeBatch(db);
    enrDocs.slice(i, i + BATCH_CHUNK_SIZE).forEach((d) => {
      batch.set(doc(db, 'formEnrollments', d.id), stripUndefined(d.data()));
    });
    await batch.commit();
  }

  const markDocs = markSnap.docs;
  for (let i = 0; i < markDocs.length; i += BATCH_CHUNK_SIZE) {
    const batch = writeBatch(db);
    markDocs.slice(i, i + BATCH_CHUNK_SIZE).forEach((d) => {
      batch.set(doc(db, 'marks', d.id), stripUndefined(d.data()));
    });
    await batch.commit();
  }

  // 3. Recompute active studentCount for SUBJECT_REMOVE
  if (entry.type === 'SUBJECT_REMOVE') {
    const liveEnrs = await getDocs(
      query(collection(db, 'formEnrollments'), where('practicalFormId', '==', entry.formId))
    );
    await updateDoc(doc(db, 'practicalForms', entry.formId), {
      studentCount: liveEnrs.size,
      updatedAt: now,
    });
  }

  // 4. Mark archive entry as restored (keeps clean audit history!)
  await updateDoc(archRef, {
    status: 'restored',
    restoredBy: actor,
    restoredAt: now,
  });

  invalidateCrossModuleCaches();
  const msg =
    entry.type === 'FORM_DELETE'
      ? `Restored form "${entry.formTitle}" (${enrDocs.length} students, ${markDocs.length} marks).`
      : `Restored subject "${entry.removedSubjectName}" in "${entry.formTitle}" (${enrDocs.length} students, ${markDocs.length} marks).`;
  await writeArchiveActivityLog('FORM_ARCHIVE_RESTORED', msg, archiveId, actor);
  return { success: true, message: msg };
}
