import {
  collection,
  deleteDoc,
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
import { MemoProfessorDefault, MemoSheetConfig, MemoSubjectOption } from '../types/memo';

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
let memoDefaultsCache: { list: MemoProfessorDefault[]; bySubject: Map<string, MemoProfessorDefault>; timestamp: number } | null = null;
let memoDefaultsInFlight: Promise<{ list: MemoProfessorDefault[]; bySubject: Map<string, MemoProfessorDefault> }> | null = null;

export function invalidateMemoCache(): void {
  memoSelectionCache.clear();
  memoDefaultsCache = null;
}

registerCacheInvalidator('memoSelection', invalidateMemoCache);

export function buildMemoDefaultId(subject: string): string {
  const clean = normalizeSubjectKey(subject).replace(/[^A-Z0-9]/g, '_');
  return `def_${clean}`;
}

async function getMemoDefaultsMapCached(
  forceRefresh = false
): Promise<{ list: MemoProfessorDefault[]; bySubject: Map<string, MemoProfessorDefault> }> {
  if (
    !forceRefresh &&
    memoDefaultsCache &&
    Date.now() - memoDefaultsCache.timestamp < MEMO_CACHE_TTL_MS
  ) {
    return { list: memoDefaultsCache.list, bySubject: memoDefaultsCache.bySubject };
  }
  if (!forceRefresh && memoDefaultsInFlight) {
    return memoDefaultsInFlight;
  }

  const run = async () => {
    const snap = await getDocs(collection(db, 'memoProfessorDefaults'));
    const list: MemoProfessorDefault[] = [];
    const bySubject = new Map<string, MemoProfessorDefault>();
    snap.forEach((d) => {
      const item = { id: d.id, ...d.data() } as MemoProfessorDefault;
      list.push(item);
      const key = normalizeSubjectKey(item.subject);
      if (key) bySubject.set(key, item);
    });
    list.sort((a, b) => a.subject.localeCompare(b.subject));
    memoDefaultsCache = { list, bySubject, timestamp: Date.now() };
    return { list, bySubject };
  };

  memoDefaultsInFlight = run().finally(() => {
    memoDefaultsInFlight = null;
  });
  return memoDefaultsInFlight;
}

/** Fetches all fixed default Memo Professor records from `memoProfessorDefaults`. */
export async function getMemoProfessorDefaults(
  forceRefresh = false
): Promise<MemoProfessorDefault[]> {
  const res = await getMemoDefaultsMapCached(forceRefresh);
  return res.list;
}

/** Fetches the fixed default Memo Professor record for a single subject, if configured. */
export async function getMemoProfessorDefaultForSubject(
  subject: string,
  forceRefresh = false
): Promise<MemoProfessorDefault | null> {
  const key = normalizeSubjectKey(subject);
  if (!key) return null;
  const res = await getMemoDefaultsMapCached(forceRefresh);
  return res.bySubject.get(key) || null;
}

/** Saves (or updates) the fixed master default Memo Professors & optional default date for a subject. */
export async function saveMemoProfessorDefault(
  input: Omit<MemoProfessorDefault, 'id' | 'updatedAt'>
): Promise<MemoProfessorDefault> {
  const normSubj = normalizeSubjectKey(input.subject);
  if (!normSubj) {
    throw new Error('Subject name is required for saving default professors.');
  }
  const id = buildMemoDefaultId(normSubj);
  const payload: MemoProfessorDefault = {
    id,
    subject: normSubj,
    collegeCentre: String(input.collegeCentre || '').trim(),
    professor1Name: String(input.professor1Name || '').trim(),
    professor1College: String(input.professor1College || '').trim(),
    professor2Name: String(input.professor2Name || '').trim(),
    professor2College: String(input.professor2College || '').trim(),
    defaultExamDate: String(input.defaultExamDate || '').trim(),
    columnCount: input.columnCount === 4 ? 4 : 5,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'memoProfessorDefaults', id), payload, { merge: true });
  memoDefaultsCache = null;
  await logActivity(
    'MEMO_DEFAULT_SAVED',
    `Updated fixed default Memo professors for ${normSubj}`,
    'MemoProfessorDefault',
    id
  );
  return payload;
}

/** Deletes a fixed default Memo Professor record for a subject. */
export async function deleteMemoProfessorDefault(subject: string): Promise<void> {
  const normSubj = normalizeSubjectKey(subject);
  if (!normSubj) return;
  const id = buildMemoDefaultId(normSubj);
  await deleteDoc(doc(db, 'memoProfessorDefaults', id));
  memoDefaultsCache = null;
  await logActivity(
    'MEMO_DEFAULT_DELETED',
    `Removed fixed default Memo professors for ${normSubj}`,
    'MemoProfessorDefault',
    id
  );
}

/**
 * Explicit one-time helper (user button triggered ONLY — never called automatically on mount):
 * Copies existing professor names from `memoSheetConfigs` into `memoProfessorDefaults`
 * for subjects that do not yet have a fixed default. Leaves `defaultExamDate` blank (`''`).
 */
export async function importExistingMemoConfigsToDefaults(): Promise<{
  importedCount: number;
  skippedCount: number;
}> {
  const [existingDefaults, configsSnap] = await Promise.all([
    getMemoDefaultsMapCached(true),
    getDocs(collection(db, 'memoSheetConfigs')),
  ]);

  const allConfigs: MemoSheetConfig[] = [];
  configsSnap.forEach((d) => {
    allConfigs.push({ id: d.id, ...d.data() } as MemoSheetConfig);
  });
  // Prefer most recently updated entry per subject
  allConfigs.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const latestBySubj = new Map<string, MemoSheetConfig>();
  for (const cfg of allConfigs) {
    if (!hasProfessorDetails(cfg)) continue;
    const key = normalizeSubjectKey(cfg.subject);
    if (!key || latestBySubj.has(key)) continue;
    latestBySubj.set(key, cfg);
  }

  let importedCount = 0;
  let skippedCount = 0;
  for (const [subjKey, cfg] of latestBySubj.entries()) {
    if (existingDefaults.bySubject.has(subjKey)) {
      skippedCount += 1;
      continue;
    }
    const id = buildMemoDefaultId(subjKey);
    const payload: MemoProfessorDefault = {
      id,
      subject: subjKey,
      collegeCentre: String(cfg.collegeCentre || '').trim(),
      professor1Name: String(cfg.professor1Name || '').trim(),
      professor1College: String(cfg.professor1College || '').trim(),
      professor2Name: String(cfg.professor2Name || '').trim(),
      professor2College: String(cfg.professor2College || '').trim(),
      defaultExamDate: '', // Always blank by default for handwritten fill-in space
      columnCount: cfg.columnCount === 4 ? 4 : 5,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'memoProfessorDefaults', id), payload, { merge: true });
    importedCount += 1;
  }

  memoDefaultsCache = null;
  if (importedCount > 0) {
    await logActivity(
      'MEMO_DEFAULTS_IMPORTED',
      `Imported ${importedCount} existing subject professor default(s) into Memo Defaults (date kept blank)`,
      'MemoProfessorDefault',
      'bulk_import'
    );
  }
  return { importedCount, skippedCount };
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
 * Loads Memo Sheet examination & professor config.
 * Resolution order (strictly NO scanning/retrieving from older session documents):
 * 1. Exact session/semester/category/paper override doc in `memoSheetConfigs/{targetId}`.
 *    - If it exists with blank professor names, fills professors from fixed default (`memoProfessorDefaults`).
 * 2. Fixed master default doc in `memoProfessorDefaults/{subject}`.
 *    - Default examDate stays blank (`''`) unless explicitly configured in Settings -> Memo Defaults.
 * 3. Otherwise returns `null`.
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
  const targetId = buildMemoConfigId(session, semester, category, subject, normPaper || undefined);

  try {
    // 1. Exact session/semester/category/paper override
    const exactSnap = await getDoc(doc(db, 'memoSheetConfigs', targetId));
    if (exactSnap.exists()) {
      const exactData = { id: exactSnap.id, ...exactSnap.data() } as MemoSheetConfig;
      const cleanExactDate = String(exactData.examDate || '').trim();
      if (hasProfessorDetails(exactData)) {
        return {
          ...exactData,
          examDate: cleanExactDate,
          isFromFixedDefault: false,
        };
      }
      const fixedDef = normSubj ? await getMemoProfessorDefaultForSubject(normSubj) : null;
      if (!fixedDef) {
        return {
          ...exactData,
          examDate: cleanExactDate,
          isFromFixedDefault: false,
        };
      }
      return {
        ...exactData,
        examDate: cleanExactDate || String(fixedDef.defaultExamDate || '').trim(),
        collegeCentre: exactData.collegeCentre || fixedDef.collegeCentre,
        professor1Name: fixedDef.professor1Name || '',
        professor1College: fixedDef.professor1College || '',
        professor2Name: fixedDef.professor2Name || '',
        professor2College: fixedDef.professor2College || '',
        columnCount: exactData.columnCount || fixedDef.columnCount || 5,
        isFromFixedDefault: true,
      };
    }

    // 2. Fixed master default (never retrieves from older session documents)
    if (!normSubj) return null;
    const fixedDef = await getMemoProfessorDefaultForSubject(normSubj);
    if (!fixedDef) return null;

    return {
      id: targetId,
      session,
      semester,
      category,
      subject: normSubj,
      paperName: normPaper || undefined,
      examYear: String(new Date().getFullYear()),
      examDate: String(fixedDef.defaultExamDate || '').trim(),
      collegeCentre: fixedDef.collegeCentre || 'NGM DEGREE COLLEGE, BHELAHI',
      professor1Name: fixedDef.professor1Name || '',
      professor1College: fixedDef.professor1College || '',
      professor2Name: fixedDef.professor2Name || '',
      professor2College: fixedDef.professor2College || '',
      columnCount: fixedDef.columnCount === 4 ? 4 : 5,
      updatedAt: fixedDef.updatedAt,
      isFromFixedDefault: true,
    };
  } catch (err) {
    console.warn('Could not fetch memo sheet config:', err);
    return null;
  }
}

/**
 * Saves Memo Sheet examination & professor details as an override for this specific
 * session + semester + category + paper.
 * When `options.alsoUpdateFixedDefault` is true, also updates the fixed master default
 * in `memoProfessorDefaults` (preserving its blank/configured `defaultExamDate` unless specified).
 */
export async function saveMemoSheetConfig(
  config: Omit<MemoSheetConfig, 'id' | 'updatedAt' | 'inheritedFrom' | 'isFromFixedDefault'>,
  options?: { alsoUpdateFixedDefault?: boolean }
): Promise<MemoSheetConfig> {
  const normPaper = normalizePaperName(config.paperName);
  const id = buildMemoConfigId(
    config.session,
    config.semester,
    config.category,
    config.subject,
    normPaper || undefined
  );
  const {
    inheritedFrom: _ignoredInherited,
    isFromFixedDefault: _ignoredFlag,
    ...cleanConfig
  } = config as MemoSheetConfig;
  const payload: MemoSheetConfig = {
    ...cleanConfig,
    examDate: String(cleanConfig.examDate || '').trim(),
    ...(normPaper ? { paperName: normPaper } : {}),
    id,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'memoSheetConfigs', id), payload, { merge: true });

  if (options?.alsoUpdateFixedDefault) {
    const existingDef = await getMemoProfessorDefaultForSubject(config.subject);
    await saveMemoProfessorDefault({
      subject: config.subject,
      collegeCentre: config.collegeCentre,
      professor1Name: config.professor1Name,
      professor1College: config.professor1College,
      professor2Name: config.professor2Name,
      professor2College: config.professor2College,
      // Keep default date blank unless already set in Settings -> Memo Defaults
      defaultExamDate: existingDef?.defaultExamDate || '',
      columnCount: config.columnCount === 4 ? 4 : 5,
    });
  }

  const paperLabel = normPaper || config.category;
  await logActivity(
    'MEMO_CONFIG_SAVED',
    `Saved Memo Sheet details for ${config.subject} (${paperLabel}) - ${config.session} / ${config.semester}`,
    'MemoSheetConfig',
    id
  );
  return { ...payload, isFromFixedDefault: false };
}
