import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { registerCacheInvalidator } from '../lib/cacheInvalidation';
import {
  FormEnrollment,
  PaperStudent,
  PracticalForm,
  SubjectType,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getPracticalSubjects,
  logActivity,
  normalizeSemester,
} from './collegeService';
import { MemoSheetConfig, MemoSubjectOption } from '../types/memo';

export { getAcademicSessions, getAcademicSemesters };

export function buildMemoConfigId(
  session: string,
  semester: string,
  category: SubjectType,
  subject: string
): string {
  const cSess = session.trim().replace(/[^a-zA-Z0-9]/g, '_');
  const cSem = normalizeSemester(semester).replace(/[^a-zA-Z0-9]/g, '_');
  const cCat = category.trim().toUpperCase();
  const cSubj = subject.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return `memo_${cSess}_${cSem}_${cCat}_${cSubj}`;
}

interface MemoSelectionDataset {
  paperStudents: PaperStudent[];
  matchingForms: PracticalForm[];
  enrollmentsByFormId: Record<string, FormEnrollment[]>;
  timestamp: number;
}

const MEMO_CACHE_TTL_MS = 60000;
const memoSelectionCache = new Map<string, MemoSelectionDataset>();
const memoSelectionInFlight = new Map<string, Promise<MemoSelectionDataset>>();
let allMemoConfigsCache: { list: MemoSheetConfig[]; timestamp: number } | null = null;
let allMemoConfigsInFlight: Promise<MemoSheetConfig[]> | null = null;

export function invalidateMemoCache(): void {
  memoSelectionCache.clear();
  allMemoConfigsCache = null;
}

registerCacheInvalidator('memoSelection', invalidateMemoCache);

async function getAllMemoSheetConfigsCached(forceRefresh = false): Promise<MemoSheetConfig[]> {
  if (
    !forceRefresh &&
    allMemoConfigsCache &&
    Date.now() - allMemoConfigsCache.timestamp < MEMO_CACHE_TTL_MS
  ) {
    return allMemoConfigsCache.list;
  }
  if (!forceRefresh && allMemoConfigsInFlight) {
    return allMemoConfigsInFlight;
  }

  const run = async (): Promise<MemoSheetConfig[]> => {
    const snap = await getDocs(collection(db, 'memoSheetConfigs'));
    const list: MemoSheetConfig[] = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...d.data() } as MemoSheetConfig);
    });
    // Most recently updated first so latest saved professor names win as default
    list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    allMemoConfigsCache = { list, timestamp: Date.now() };
    return list;
  };

  allMemoConfigsInFlight = run().finally(() => {
    allMemoConfigsInFlight = null;
  });

  return allMemoConfigsInFlight;
}

async function getMemoSelectionDataset(
  session: string,
  semester: string,
  category: SubjectType,
  forceRefresh = false
): Promise<MemoSelectionDataset> {
  const normSession = session.trim();
  const normSem = normalizeSemester(semester);
  const normCat = category.trim().toUpperCase();
  const key = `${normSession}::${normSem}::${normCat}`;

  const now = Date.now();
  const cached = !forceRefresh ? memoSelectionCache.get(key) : undefined;
  if (cached && now - cached.timestamp < MEMO_CACHE_TTL_MS) {
    return cached;
  }

  const inFlight = !forceRefresh ? memoSelectionInFlight.get(key) : undefined;
  if (inFlight) {
    return inFlight;
  }

  const run = async (): Promise<MemoSelectionDataset> => {
    const [psSnap, pfSnap] = await Promise.all([
      getDocs(query(collection(db, 'paperStudents'), where('session', '==', normSession))),
      getDocs(collection(db, 'practicalForms')),
    ]);

    const paperStudents: PaperStudent[] = [];
    psSnap.forEach((d) => {
      const data = d.data() as PaperStudent;
      if (data.status === 'removed') return;
      if (normalizeSemester(data.semester) !== normSem) return;
      if ((data.subjectType || '').trim().toUpperCase() !== normCat) return;
      paperStudents.push({ ...data, id: d.id });
    });

    const matchingForms: PracticalForm[] = [];
    pfSnap.forEach((d) => {
      const f = { id: d.id, ...d.data() } as PracticalForm;
      const formSess = (f.session || f.examYear || '').trim();
      const formSem = normalizeSemester(f.semester);
      const formCat = (f.subjectType || 'MJC').trim().toUpperCase();
      if (formSess === normSession && formSem === normSem && formCat === normCat) {
        matchingForms.push(f);
      }
    });

    const enrollmentsByFormId: Record<string, FormEnrollment[]> = {};
    if (matchingForms.length > 0) {
      await Promise.all(
        matchingForms.map(async (form) => {
          const enrSnap = await getDocs(
            query(collection(db, 'formEnrollments'), where('practicalFormId', '==', form.id))
          );
          const list: FormEnrollment[] = [];
          enrSnap.forEach((d) => {
            const enr = { id: d.id, ...d.data() } as FormEnrollment;
            if (enr.status !== 'removed') {
              list.push(enr);
            }
          });
          enrollmentsByFormId[form.id] = list;
        })
      );
    }

    const dataset: MemoSelectionDataset = {
      paperStudents,
      matchingForms,
      enrollmentsByFormId,
      timestamp: Date.now(),
    };
    memoSelectionCache.set(key, dataset);
    return dataset;
  };

  const promise = run().finally(() => {
    memoSelectionInFlight.delete(key);
  });
  memoSelectionInFlight.set(key, promise);
  return promise;
}

/**
 * Fetches all subjects that have students or configured practical forms/papers
 * for the selected Session + Semester + Category (MJC/MIC/MDC), plus active master subjects.
 * Strictly read-only against existing ERP collections.
 */
export async function fetchMemoSubjectsForSelection(
  session: string,
  semester: string,
  category: SubjectType,
  forceRefresh = false
): Promise<MemoSubjectOption[]> {
  const subjectMap = new Map<
    string,
    { rollSet: Set<string>; paperSet: Set<string> }
  >();

  const ensureSubject = (subjName: string) => {
    const clean = subjName.trim().toUpperCase();
    if (!clean) return null;
    if (!subjectMap.has(clean)) {
      subjectMap.set(clean, { rollSet: new Set<string>(), paperSet: new Set<string>() });
    }
    return subjectMap.get(clean)!;
  };

  try {
    const [dataset, masterSubjects] = await Promise.all([
      getMemoSelectionDataset(session, semester, category, forceRefresh),
      getPracticalSubjects().catch(() => []),
    ]);

    dataset.paperStudents.forEach((data) => {
      const subj = (data.subject || '').trim().toUpperCase();
      const roll = String(data.rollNumber ?? '').trim();
      if (!subj) return;

      const entry = ensureSubject(subj);
      if (entry) {
        if (roll) entry.rollSet.add(roll);
        if (data.paperName) entry.paperSet.add(data.paperName.trim());
      }
    });

    dataset.matchingForms.forEach((form) => {
      const enrs = dataset.enrollmentsByFormId[form.id] || [];
      enrs.forEach((enr) => {
        const subj = (enr.subject || form.subjectName || '').trim().toUpperCase();
        const roll = String(enr.rollNumber ?? '').trim();
        if (!subj) return;
        const entry = ensureSubject(subj);
        if (entry) {
          if (roll) entry.rollSet.add(roll);
          if (form.paperName) entry.paperSet.add(form.paperName.trim());
        }
      });
    });

    masterSubjects.forEach((ms) => {
      if (ms.isActive !== false && ms.name) {
        ensureSubject(ms.name);
      }
    });
  } catch (err) {
    console.warn('Error fetching subjects for Memo Sheet:', err);
  }

  return Array.from(subjectMap.entries())
    .map(([subject, info]) => ({
      subject,
      studentCount: info.rollSet.size,
      papers: Array.from(info.paperSet).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    }))
    .sort((a, b) => {
      // Put subjects with students first, then alphabetical
      if (a.studentCount > 0 && b.studentCount === 0) return -1;
      if (a.studentCount === 0 && b.studentCount > 0) return 1;
      return a.subject.localeCompare(b.subject);
    });
}

/**
 * Fetches unique Roll Numbers in original database order for the selected
 * Session, Semester, Category (MJC/MIC/MDC), and Subject.
 * Preserves exact string values including leading zeros.
 * Strictly read-only against existing student/enrollment records.
 */
export async function fetchMemoRollNumbers(params: {
  session: string;
  semester: string;
  category: SubjectType;
  subject: string;
  paperFilter?: string;
  forceRefresh?: boolean;
}): Promise<string[]> {
  const normSubj = params.subject.trim().toUpperCase();
  const normPaper = params.paperFilter && params.paperFilter !== 'ALL'
    ? params.paperFilter.trim().toUpperCase()
    : null;

  const seenKeys = new Set<string>();
  const collected: Array<{ roll: string; serialNo?: number }> = [];

  const addRollIfUnique = (rawRoll: unknown, serialNo?: number | string) => {
    const exactRoll = String(rawRoll ?? '').trim();
    if (!exactRoll) return;
    const dedupKey = exactRoll.toUpperCase();
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    const parsedSerial =
      serialNo !== undefined && serialNo !== null && String(serialNo).trim() !== ''
        ? Number(serialNo)
        : NaN;

    collected.push({
      roll: exactRoll,
      serialNo: Number.isFinite(parsedSerial) ? parsedSerial : undefined,
    });
  };

  const dataset = await getMemoSelectionDataset(
    params.session,
    params.semester,
    params.category,
    Boolean(params.forceRefresh)
  );

  // 1. Primary source: cached paperStudents subset
  const matchedPaperDocs = dataset.paperStudents.filter((data) => {
    if ((data.subject || '').trim().toUpperCase() !== normSubj) return false;
    if (normPaper && (data.paperName || '').trim().toUpperCase() !== normPaper) return false;
    return true;
  });

  // Sort matched paperStudents preserving original serialNo / roll ordering
  matchedPaperDocs.sort((a, b) => {
    const sA = a.serialNo !== undefined && a.serialNo !== '' ? Number(a.serialNo) : NaN;
    const sB = b.serialNo !== undefined && b.serialNo !== '' ? Number(b.serialNo) : NaN;
    if (Number.isFinite(sA) && Number.isFinite(sB) && sA !== sB) {
      return sA - sB;
    }
    return String(a.rollNumber).localeCompare(String(b.rollNumber), undefined, {
      numeric: true,
    });
  });

  matchedPaperDocs.forEach((docItem) => {
    addRollIfUnique(docItem.rollNumber, docItem.serialNo);
  });

  // 2. Secondary fallback/merge: cached practicalForms + formEnrollments
  const matchingForms = dataset.matchingForms.filter((f) => {
    if (normPaper && (f.paperName || '').trim().toUpperCase() !== normPaper) return false;
    return true;
  });

  matchingForms.forEach((form) => {
    const enrs = (dataset.enrollmentsByFormId[form.id] || []).filter((enr) => {
      const enrSubj = (enr.subject || form.subjectName || '').trim().toUpperCase();
      return enrSubj === normSubj;
    });
    enrs.sort((a, b) =>
      String(a.rollNumber).localeCompare(String(b.rollNumber), undefined, {
        numeric: true,
      })
    );
    enrs.forEach((enr) => {
      addRollIfUnique(enr.rollNumber);
    });
  });

  return collected
    .map((item) => item.roll)
    .sort((a, b) => {
      const sa = String(a).trim();
      const sb = String(b).trim();
      const aIsNum = /^\d+$/.test(sa);
      const bIsNum = /^\d+$/.test(sb);
      if (aIsNum && bIsNum) {
        const ba = BigInt(sa);
        const bb = BigInt(sb);
        if (ba < bb) return -1;
        if (ba > bb) return 1;
        return sa.localeCompare(sb);
      }
      return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
    });
}

/**
 * Loads Memo Sheet examination & professor config for a subject from `memoSheetConfigs`.
 * If no override exists for this exact session/semester/category, carries forward the
 * most recently saved professor names & college defaults for the same subject from
 * previous sessions (preferring same category, then any category).
 */
export async function getMemoSheetConfig(
  session: string,
  semester: string,
  category: SubjectType,
  subject: string
): Promise<MemoSheetConfig | null> {
  try {
    const id = buildMemoConfigId(session, semester, category, subject);
    const snap = await getDoc(doc(db, 'memoSheetConfigs', id));
    if (snap.exists()) {
      return { id: snap.id, ...snap.data() } as MemoSheetConfig;
    }

    // Fallback: reuse saved professor/centre names from previous sessions for this subject
    const targetSubj = subject.trim().toUpperCase();
    const targetCat = category.trim().toUpperCase();
    if (!targetSubj) return null;

    const allConfigs = await getAllMemoSheetConfigsCached();
    const sameSubject = allConfigs.filter(
      (c) =>
        String(c.subject || '').trim().toUpperCase() === targetSubj &&
        (String(c.professor1Name || '').trim() || String(c.professor2Name || '').trim())
    );

    if (sameSubject.length === 0) return null;

    const bestMatch =
      sameSubject.find((c) => String(c.category || '').trim().toUpperCase() === targetCat) ||
      sameSubject[0];

    return {
      ...bestMatch,
      id,
      session,
      semester,
      category,
      subject,
      inheritedFrom: {
        session: bestMatch.session,
        semester: bestMatch.semester,
        category: bestMatch.category,
      },
    };
  } catch (err) {
    console.warn('Could not fetch memo sheet config:', err);
    return null;
  }
}

/**
 * Saves Memo Sheet examination & professor details to the additive `memoSheetConfigs` collection.
 * Always writes to this specific session/semester/category/subject so previous sessions stay untouched.
 */
export async function saveMemoSheetConfig(
  config: Omit<MemoSheetConfig, 'id' | 'updatedAt' | 'inheritedFrom'>
): Promise<MemoSheetConfig> {
  const id = buildMemoConfigId(
    config.session,
    config.semester,
    config.category,
    config.subject
  );
  const { inheritedFrom: _ignored, ...cleanConfig } = config as MemoSheetConfig;
  const payload: MemoSheetConfig = {
    ...cleanConfig,
    id,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'memoSheetConfigs', id), payload, { merge: true });
  allMemoConfigsCache = null;
  await logActivity(
    'MEMO_CONFIG_SAVED',
    `Saved Memo Sheet details for ${config.subject} (${config.category}) - ${config.session} / ${config.semester}`,
    'MemoSheetConfig',
    id
  );
  return payload;
}
