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
import { isSubjectArchivedInForm } from '../lib/practicalFormLock';
import {
  FormEnrollment,
  PaperStudent,
  PracticalForm,
  SubjectType,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  logActivity,
  normalizeSemester,
} from './collegeService';
import { MemoSheetConfig, MemoSubjectOption } from '../types/memo';

export { getAcademicSessions, getAcademicSemesters };

export function normalizePaperName(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function normalizeSubjectKey(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function hasProfessorDetails(cfg?: Partial<MemoSheetConfig> | null): boolean {
  if (!cfg) return false;
  return Boolean(
    String(cfg.professor1Name || '').trim() || String(cfg.professor2Name || '').trim()
  );
}

export function buildMemoOptionKey(subject: string, paperName?: string | null): string {
  const cleanSubj = normalizeSubjectKey(subject);
  const cleanPaper = normalizePaperName(paperName);
  return cleanPaper ? `${cleanSubj}::${cleanPaper}` : cleanSubj;
}

export function buildMemoConfigId(
  session: string,
  semester: string,
  category: SubjectType,
  subject: string,
  paperName?: string
): string {
  const cSess = session.trim().replace(/[^a-zA-Z0-9]/g, '_');
  const cSem = normalizeSemester(semester).replace(/[^a-zA-Z0-9]/g, '_');
  const cCat = category.trim().toUpperCase();
  const cPaper = normalizePaperName(paperName).replace(/[^A-Z0-9]/g, '_');
  const cSubj = subject.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
  if (cPaper) {
    return `memo_${cSess}_${cSem}_${cCat}_${cPaper}_${cSubj}`;
  }
  return `memo_${cSess}_${cSem}_${cCat}_${cSubj}`;
}

function getFormCoveredSubjects(form: PracticalForm, enrollments: FormEnrollment[]): string[] {
  const subjSet = new Set<string>();
  const add = (raw?: string | null) => {
    const clean = String(raw || '').trim().toUpperCase();
    if (!clean) return;
    if (isSubjectArchivedInForm(form, clean)) return;
    subjSet.add(clean);
  };

  if (Array.isArray(form.subjectAssignments)) {
    form.subjectAssignments.forEach((a) => {
      if (a?.status === 'archived') return;
      add(a?.subjectName);
    });
  }
  const legacySelected = (form as PracticalForm & { selectedSubjects?: string[] }).selectedSubjects;
  if (Array.isArray(legacySelected)) {
    legacySelected.forEach((s) => add(s));
  }
  if (subjSet.size === 0 && form.subjectName) {
    add(form.subjectName);
  }
  // Ensure any active (non-archived) subject present in actual enrollments for this form is included
  enrollments.forEach((enr) => add(enr.subject || form.subjectName));

  return Array.from(subjSet);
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
 * Fetches ONLY (Subject, Paper) combinations that have an actual created Practical Form
 * for the selected Session + Semester + Category (MJC/MIC/MDC).
 *
 * - Students allotted in `paperStudents` WITHOUT a Practical Form are intentionally excluded.
 * - Multiple papers of the same subject (e.g., MJC 5, MJC 6, MJC 7) are returned as
 *   SEPARATE entries so each paper gets its own memo and exact heading.
 */
export async function fetchMemoSubjectsForSelection(
  session: string,
  semester: string,
  category: SubjectType,
  forceRefresh = false
): Promise<MemoSubjectOption[]> {
  const entryMap = new Map<
    string,
    {
      key: string;
      subject: string;
      paperName: string;
      rollSet: Set<string>;
      formIdSet: Set<string>;
    }
  >();

  const ensureEntry = (subject: string, paperName: string) => {
    const normSubj = subject.trim().toUpperCase();
    const normPaper = normalizePaperName(paperName);
    if (!normSubj) return null;
    const key = buildMemoOptionKey(normSubj, normPaper);
    if (!entryMap.has(key)) {
      entryMap.set(key, {
        key,
        subject: normSubj,
        paperName: normPaper,
        rollSet: new Set<string>(),
        formIdSet: new Set<string>(),
      });
    }
    return entryMap.get(key)!;
  };

  try {
    const dataset = await getMemoSelectionDataset(session, semester, category, forceRefresh);

    // Strictly build options ONLY from created Practical Forms
    dataset.matchingForms.forEach((form) => {
      const formPaper = normalizePaperName(form.paperName);
      const enrs = dataset.enrollmentsByFormId[form.id] || [];
      const coveredSubjects = getFormCoveredSubjects(form, enrs);

      coveredSubjects.forEach((subj) => {
        const entry = ensureEntry(subj, formPaper);
        if (entry) {
          entry.formIdSet.add(form.id);
        }
      });

      enrs.forEach((enr) => {
        const subj = (enr.subject || form.subjectName || '').trim().toUpperCase();
        const roll = String(enr.rollNumber ?? '').trim().toUpperCase();
        if (!subj || isSubjectArchivedInForm(form, subj)) return;
        const entry = ensureEntry(subj, formPaper);
        if (entry) {
          entry.formIdSet.add(form.id);
          if (roll) entry.rollSet.add(roll);
        }
      });
    });

    // If a Practical Form exists for a (Subject, Paper) pair but has 0 formEnrollments yet,
    // allow fallback count from exact matching paperStudents for that SAME form paper + subject.
    entryMap.forEach((entry) => {
      if (entry.rollSet.size > 0) return;
      dataset.paperStudents.forEach((ps) => {
        const psSubj = (ps.subject || '').trim().toUpperCase();
        const psPaper = normalizePaperName(ps.paperName);
        if (psSubj !== entry.subject) return;
        if (entry.paperName && psPaper !== entry.paperName) return;
        const roll = String(ps.rollNumber ?? '').trim().toUpperCase();
        if (roll) entry.rollSet.add(roll);
      });
    });
  } catch (err) {
    console.warn('Error fetching subjects for Memo Sheet:', err);
  }

  return Array.from(entryMap.values())
    .map((info) => ({
      key: info.key,
      subject: info.subject,
      paperName: info.paperName,
      studentCount: info.rollSet.size,
      papers: info.paperName ? [info.paperName] : [],
      formIds: Array.from(info.formIdSet),
    }))
    .sort((a, b) => {
      // Put entries with students first, then sort by paperName (MJC 5, MJC 6, MJC 7), then subject
      if (a.studentCount > 0 && b.studentCount === 0) return -1;
      if (a.studentCount === 0 && b.studentCount > 0) return 1;
      const paperCmp = a.paperName.localeCompare(b.paperName, undefined, { numeric: true });
      if (paperCmp !== 0) return paperCmp;
      return a.subject.localeCompare(b.subject);
    });
}

/**
 * Fetches unique Roll Numbers strictly from created Practical Forms matching
 * Session, Semester, Category (MJC/MIC/MDC), Subject, and specific Paper (e.g. MJC 5).
 * Returns [] if no Practical Form exists for that subject/paper.
 * Preserves exact string values including leading zeros.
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
  const normPaper =
    params.paperFilter && params.paperFilter !== 'ALL'
      ? normalizePaperName(params.paperFilter)
      : null;

  const seenKeys = new Set<string>();
  const collected: string[] = [];

  const addRollIfUnique = (rawRoll: unknown) => {
    const exactRoll = String(rawRoll ?? '').trim();
    if (!exactRoll) return;
    const dedupKey = exactRoll.toUpperCase();
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    collected.push(exactRoll);
  };

  const dataset = await getMemoSelectionDataset(
    params.session,
    params.semester,
    params.category,
    Boolean(params.forceRefresh)
  );

  // Strictly match created Practical Forms covering this subject (+ exact paper when specified)
  const matchingForms = dataset.matchingForms.filter((form) => {
    const formPaper = normalizePaperName(form.paperName);
    if (normPaper && formPaper !== normPaper) return false;
    const enrs = dataset.enrollmentsByFormId[form.id] || [];
    const covered = getFormCoveredSubjects(form, enrs);
    return covered.includes(normSubj);
  });

  // If NO Practical Form exists for this subject/paper, do NOT generate a memo
  if (matchingForms.length === 0) {
    return [];
  }

  // 1. Primary source: formEnrollments of matching created Practical Forms
  matchingForms.forEach((form) => {
    const enrs = (dataset.enrollmentsByFormId[form.id] || []).filter((enr) => {
      const enrSubj = (enr.subject || form.subjectName || '').trim().toUpperCase();
      if (isSubjectArchivedInForm(form, enrSubj)) return false;
      return enrSubj === normSubj;
    });
    enrs.forEach((enr) => {
      addRollIfUnique(enr.rollNumber);
    });
  });

  // 2. Fallback ONLY when a matching Practical Form exists but has 0 formEnrollments yet
  if (collected.length === 0) {
    const matchedPaperDocs = dataset.paperStudents.filter((data) => {
      if ((data.subject || '').trim().toUpperCase() !== normSubj) return false;
      if (normPaper && normalizePaperName(data.paperName) !== normPaper) return false;
      return true;
    });
    matchedPaperDocs.forEach((docItem) => {
      addRollIfUnique(docItem.rollNumber);
    });
  }

  return collected.sort((a, b) => {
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
 * Loads Memo Sheet examination & professor config from `memoSheetConfigs`.
 * Resolution priority:
 * 1. Exact paper-specific doc (`session + semester + category + paperName + subject`)
 *    - If it has blank professor names, fills professors from the latest saved config for the same subject.
 * 2. Legacy subject-level doc (`session + semester + category + subject`) — date kept blank when inherited across papers.
 * 3. Most recently saved config from the same `session + semester + category + subject` (e.g. MJC 5 -> MJC 6) — date kept blank.
 * 4. Most recently saved config from previous sessions/semesters for the same `subject` (preferring same category) — date kept blank.
 */
export async function getMemoSheetConfig(
  session: string,
  semester: string,
  category: SubjectType,
  subject: string,
  paperName?: string
): Promise<MemoSheetConfig | null> {
  const normPaper = normalizePaperName(paperName);
  const normSubj = normalizeSubjectKey(subject);
  const normCat = category.trim().toUpperCase();
  const normSem = normalizeSemester(semester);
  const targetId = buildMemoConfigId(session, semester, category, subject, normPaper || undefined);

  const findBestInherited = async (): Promise<MemoSheetConfig | null> => {
    if (!normSubj) return null;
    const allConfigs = await getAllMemoSheetConfigsCached();
    const sameSubject = allConfigs.filter(
      (c) => normalizeSubjectKey(c.subject) === normSubj && hasProfessorDetails(c)
    );
    if (sameSubject.length === 0) return null;

    return (
      sameSubject.find(
        (c) =>
          String(c.session || '').trim() === session.trim() &&
          normalizeSemester(c.semester) === normSem &&
          String(c.category || '').trim().toUpperCase() === normCat
      ) ||
      sameSubject.find((c) => String(c.category || '').trim().toUpperCase() === normCat) ||
      sameSubject[0]
    );
  };

  try {
    // 1. Exact paper-specific config (or legacy doc when no paperName)
    const exactSnap = await getDoc(doc(db, 'memoSheetConfigs', targetId));
    if (exactSnap.exists()) {
      const exactData = { id: exactSnap.id, ...exactSnap.data() } as MemoSheetConfig;
      if (hasProfessorDetails(exactData)) {
        return {
          ...exactData,
          examDate: String(exactData.examDate || '').trim(),
        };
      }
      const fallback = await findBestInherited();
      if (!fallback) {
        return {
          ...exactData,
          examDate: String(exactData.examDate || '').trim(),
        };
      }
      return {
        ...exactData,
        examDate: String(exactData.examDate || '').trim(),
        collegeCentre: exactData.collegeCentre || fallback.collegeCentre,
        professor1Name: fallback.professor1Name || '',
        professor1College: fallback.professor1College || '',
        professor2Name: fallback.professor2Name || '',
        professor2College: fallback.professor2College || '',
        columnCount: exactData.columnCount || fallback.columnCount || 5,
        inheritedFrom: {
          session: fallback.session,
          semester: fallback.semester,
          category: fallback.category,
          paperName: fallback.paperName || undefined,
        },
      };
    }

    // 2. Legacy subject-level config in the same session + semester + category
    if (normPaper) {
      const legacyId = buildMemoConfigId(session, semester, category, subject);
      const legacySnap = await getDoc(doc(db, 'memoSheetConfigs', legacyId));
      if (legacySnap.exists()) {
        const legacyData = { id: legacySnap.id, ...legacySnap.data() } as MemoSheetConfig;
        if (hasProfessorDetails(legacyData)) {
          return {
            ...legacyData,
            id: targetId,
            paperName: normPaper,
            examDate: '',
            inheritedFrom: {
              session: legacyData.session,
              semester: legacyData.semester,
              category: legacyData.category,
              paperName: legacyData.paperName || undefined,
            },
          };
        }
      }
    }

    // 3. & 4. Fallback from cached configs (always keep examDate blank when inherited)
    const bestMatch = await findBestInherited();
    if (!bestMatch) return null;

    return {
      ...bestMatch,
      id: targetId,
      session,
      semester,
      category,
      subject,
      paperName: normPaper || undefined,
      examDate: '',
      inheritedFrom: {
        session: bestMatch.session,
        semester: bestMatch.semester,
        category: bestMatch.category,
        paperName: bestMatch.paperName || undefined,
      },
    };
  } catch (err) {
    console.warn('Could not fetch memo sheet config:', err);
    return null;
  }
}

/**
 * Saves Memo Sheet examination & professor details to `memoSheetConfigs`.
 * When `paperName` is set (e.g. MJC 5), writes to a paper-specific document so
 * MJC 5, MJC 6, and MJC 7 can each store their own date/professor overrides cleanly.
 */
export async function saveMemoSheetConfig(
  config: Omit<MemoSheetConfig, 'id' | 'updatedAt' | 'inheritedFrom'>
): Promise<MemoSheetConfig> {
  const normPaper = normalizePaperName(config.paperName);
  const id = buildMemoConfigId(
    config.session,
    config.semester,
    config.category,
    config.subject,
    normPaper || undefined
  );
  const { inheritedFrom: _ignored, ...cleanConfig } = config as MemoSheetConfig;
  const payload: MemoSheetConfig = {
    ...cleanConfig,
    examDate: String(cleanConfig.examDate || '').trim(),
    ...(normPaper ? { paperName: normPaper } : {}),
    id,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'memoSheetConfigs', id), payload, { merge: true });
  allMemoConfigsCache = null;
  const paperLabel = normPaper || config.category;
  await logActivity(
    'MEMO_CONFIG_SAVED',
    `Saved Memo Sheet details for ${config.subject} (${paperLabel}) - ${config.session} / ${config.semester}`,
    'MemoSheetConfig',
    id
  );
  return payload;
}
