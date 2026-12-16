import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  GraduationCap,
  Save,
  CheckCircle2,
  AlertCircle,
  Clock,
  Lock,
  Unlock,
  Search,
  FileSpreadsheet,
  Send,
  Upload,
  Download,
  AlertTriangle,
  X,
  Check,
  RotateCcw,
  BookOpen,
  Layers,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  ExaminerAssignment,
  PaperStudent,
  PracticalForm,
  FormEnrollment,
  PracticalFormSubjectAssignment,
  MarksRecord,
} from '../types';
import {
  getExaminerAssignmentByToken,
  getPaperStudents,
  getAssignmentMarks,
  saveAssignmentMarks,
  finalSubmitExaminerAssignment,
  finalSubmitPracticalForm,
  isPracticalFormMarksLocked,
  isPracticalFormSubjectLocked,
  findSubjectLockEntry,
  isSubjectAdminUnlocked,
  getPracticalFormByToken,
  getFormEnrollments,
  getFormMarks,
  subscribeToFormMarks,
  saveBulkMarks,
  saveSingleMark,
  calculateResultStatus,
  getFormActiveSubjects,
  logActivity,
} from '../services/collegeService';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import * as XLSX from 'xlsx';
import { usePortalTheme } from '../lib/themeManager';
import { PortalThemeSelector } from './PortalThemeSelector';
import {
  buildUniversalSearchIndex,
  searchUniversalStudents,
  UniversalSearchEntry,
} from '../lib/universalStudentSearch';
import {
  loadOfflineDraftState,
  resolveInitialCandidateInput,
  saveOfflineDraftState,
} from '../lib/practicalDraftStorage';

interface PublicPracticalFormProps {
  token: string;
  collegeName?: string;
  onExit?: () => void;
}

interface EvaluatedStudentItem {
  studentId: string;
  rollNumber: string;
  studentName: string;
  subject: string;
  fatherName?: string;
}

interface ExcelImportRowError {
  rowNumber: number;
  rollNumber: string;
  studentName?: string;
  marks?: any;
  reason: string;
}

export const PublicPracticalForm: React.FC<PublicPracticalFormProps> = ({
  token,
  collegeName = 'NGM Degree Mahavidyalaya',
}) => {
  usePortalTheme('staff');
  // Form entities
  const [assignment, setAssignment] = useState<ExaminerAssignment | null>(null);
  const [practicalForm, setPracticalForm] = useState<PracticalForm | null>(null);

  // Multiple Subjects state
  const [assignedSubjects, setAssignedSubjects] = useState<PracticalFormSubjectAssignment[]>([]);
  const [activeSubject, setActiveSubject] = useState<string>('');
  const [subjectCandidateCounts, setSubjectCandidateCounts] = useState<Record<string, number>>({});

  // Candidates & Marks for active subject
  const [allEnrollments, setAllEnrollments] = useState<FormEnrollment[]>([]);
  const [candidates, setCandidates] = useState<EvaluatedStudentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Auto-Save / Save status
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);

  // Evaluation Input Map: studentId -> { marks: string; isPresent: boolean; remarks: string }
  const [inputMap, setInputMap] = useState<
    Record<string, { marks: string; isPresent: boolean; remarks: string }>
  >({});

  // Examiner name & table search
  const [inchargeDisplayName, setInchargeDisplayName] = useState('');
  const [tableSearch, setTableSearch] = useState('');

  // Universal Student Search state (Staff & Incharge isolated UI enhancement)
  const [universalQuery, setUniversalQuery] = useState('');
  const [universalDropdownOpen, setUniversalDropdownOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const [selectedUniversalStudent, setSelectedUniversalStudent] = useState<UniversalSearchEntry | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<UniversalSearchEntry | null>(null);
  const [highlightedStudentId, setHighlightedStudentId] = useState<string | null>(null);
  const universalSearchContainerRef = useRef<HTMLDivElement | null>(null);
  const candidateRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const candidateInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Secure Access Gate (In-Charge Verification)
  const [accessVerified, setAccessVerified] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(`incharge_access_verified_${token}`) === 'true';
    } catch {
      return false;
    }
  });

  // Final submission state
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);

  // Auto-Save Sequence Ref, Timer Ref, Dirty Tracking & Enrollments Cache
  const autoSaveSeqRef = useRef<number>(0);
  const autoSaveTimerRef = useRef<any>(null);
  const dirtyStudentIdsRef = useRef<Set<string>>(new Set());
  const enrollmentsCacheRef = useRef<Map<string, FormEnrollment[]>>(new Map());
  const candidatesRef = useRef<EvaluatedStudentItem[]>(candidates);
  const inputMapRef = useRef<Record<string, { marks: string; isPresent: boolean; remarks: string }>>(inputMap);
  const activeSubjectRef = useRef<string>(activeSubject);
  const practicalFormRef = useRef<PracticalForm | null>(practicalForm);
  const assignmentRef = useRef<ExaminerAssignment | null>(assignment);
  const isLockedRef = useRef<boolean>(false);
  const latestSaveDraftRef = useRef<any>(null);
  candidatesRef.current = candidates;
  inputMapRef.current = inputMap;
  activeSubjectRef.current = activeSubject;
  practicalFormRef.current = practicalForm;
  assignmentRef.current = assignment;

  // Excel Import Modal State
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [parsingImport, setParsingImport] = useState(false);
  const [importingToDb, setImportingToDb] = useState(false);
  const [importSuccessAlert, setImportSuccessAlert] = useState<string | null>(null);
  const [importMismatchError, setImportMismatchError] = useState<string | null>(null);
  const [importStats, setImportStats] = useState<{
    totalRows: number;
    validRows: number;
    newCount: number;
    updatedCount: number;
    skippedCount: number;
    invalidRows: number;
    duplicateRows: number;
    studentsNotFound: number;
    marksOutOfRange: number;
    errors: ExcelImportRowError[];
    validRecords: Array<{
      studentId: string;
      rollNumber: string;
      studentName: string;
      marksObtained: number | null;
      isPresent: boolean;
      remarks?: string;
      actionType?: 'new' | 'update' | 'skip';
    }>;
  }>({
    totalRows: 0,
    validRows: 0,
    newCount: 0,
    updatedCount: 0,
    skippedCount: 0,
    invalidRows: 0,
    duplicateRows: 0,
    studentsNotFound: 0,
    marksOutOfRange: 0,
    errors: [],
    validRecords: [],
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    loadExaminationData();
  }, [token]);

  // Auto-flush unsynced offline dirty marks immediately when browser connectivity returns
  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const handleOnlineReconnect = () => {
      if (isLockedRef.current || dirtyStudentIdsRef.current.size === 0) return;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (latestSaveDraftRef.current) {
        latestSaveDraftRef.current(inputMapRef.current, {
          targetSubject: activeSubjectRef.current,
          targetCandidates: candidatesRef.current,
        });
      }
    };
    window.addEventListener('online', handleOnlineReconnect);
    return () => window.removeEventListener('online', handleOnlineReconnect);
  }, []);

  // Pre-indexed Universal Student Search index across existing student records in this form
  const universalSearchIndex = useMemo(() => {
    const sourceRecords = allEnrollments.length > 0 ? allEnrollments : candidates;
    const allowedSubjects = assignedSubjects.map((s) => s.subjectName);
    return buildUniversalSearchIndex(sourceRecords, {
      defaultSubject: practicalForm?.subjectName || activeSubject || 'PRACTICAL',
      allowedSubjects,
    });
  }, [allEnrollments, candidates, assignedSubjects, practicalForm?.subjectName, activeSubject]);

  const universalSearchResults = useMemo(
    () =>
      searchUniversalStudents(universalSearchIndex, universalQuery, {
        activeSubject,
        limit: 40,
      }),
    [universalSearchIndex, universalQuery, activeSubject]
  );

  // Close Universal Search dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        universalSearchContainerRef.current &&
        !universalSearchContainerRef.current.contains(e.target as Node)
      ) {
        setUniversalDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Scroll to, highlight, and focus the selected student's row once active subject candidates render
  useEffect(() => {
    if (!pendingScrollTarget) return;
    if (activeSubject.trim().toUpperCase() !== pendingScrollTarget.subject.trim().toUpperCase()) {
      return;
    }

    const matched = candidates.find(
      (c) =>
        c.studentId === pendingScrollTarget.studentId ||
        c.rollNumber.trim().toUpperCase() === pendingScrollTarget.rollUpper
    );
    if (!matched) return;

    const targetId = matched.studentId;
    setHighlightedStudentId(targetId);

    const timer = setTimeout(() => {
      const rowEl = candidateRowRefs.current[targetId];
      if (rowEl) {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const inpEl = candidateInputRefs.current[targetId];
      if (inpEl && !inpEl.disabled) {
        inpEl.focus({ preventScroll: true });
        inpEl.select();
      }
      setPendingScrollTarget(null);
    }, 60);

    return () => clearTimeout(timer);
  }, [candidates, activeSubject, pendingScrollTarget]);

  const handleSelectUniversalStudent = async (entry: UniversalSearchEntry) => {
    setUniversalDropdownOpen(false);
    setSelectedUniversalStudent(entry);
    setTableSearch('');
    setPendingScrollTarget(entry);

    if (
      practicalForm &&
      entry.subject.trim().toUpperCase() !== activeSubject.trim().toUpperCase()
    ) {
      await handleSwitchSubject(entry.subject);
    }
  };

  // Handle In-Charge verification confirmation
  const handleVerifyAccess = () => {
    try {
      sessionStorage.setItem(`incharge_access_verified_${token}`, 'true');
    } catch {
      // ignore
    }
    setAccessVerified(true);
  };

  // Live real-time sync for form metadata (lock state, status, active toggle, deactivation)
  useEffect(() => {
    if (!practicalForm?.id) return;
    const unsub = onSnapshot(
      doc(db, 'practicalForms', practicalForm.id),
      (snap) => {
        if (!snap.exists()) {
          setError('This practical examination form has been deleted or archived by College Administration.');
          return;
        }
        const data = snap.data() as PracticalForm;
        setPracticalForm((prev) => (prev ? { ...prev, ...data } : null));
        if (!data.isActive) {
          setError('This practical examination link has been disabled by College Administration.');
        } else if (!isPracticalFormSubjectLocked(data, activeSubjectRef.current)) {
          setSubmittedSuccess(false);
        }
      },
      (err) => {
        console.warn('Real-time practicalForm snapshot notice:', err);
      }
    );
    return () => unsub();
  }, [practicalForm?.id]);

  // Live real-time sync for ExaminerAssignment lock/reopen state
  useEffect(() => {
    if (!assignment?.id) return;
    const unsub = onSnapshot(
      doc(db, 'examinerAssignments', assignment.id),
      (snap) => {
        if (!snap.exists()) {
          setError('This practical examination assignment is no longer available.');
          return;
        }
        const data = snap.data() as ExaminerAssignment;
        setAssignment((prev) => (prev ? { ...prev, ...data } : null));
        if (!data.isLocked && data.status !== 'Final Submitted') {
          setSubmittedSuccess(false);
        }
      },
      (err) => {
        console.warn('Real-time assignment snapshot notice:', err);
      }
    );
    return () => unsub();
  }, [assignment?.id]);

  // Live real-time sync for marks: reflect imports and changes immediately in In-Charge interface
  const hasCandidates = candidates.length > 0;
  useEffect(() => {
    const targetFormId = practicalForm?.id || assignment?.paperId || assignment?.id;
    if (!targetFormId || !hasCandidates) return;

    const unsubMarks = subscribeToFormMarks(
      targetFormId,
      (liveMarks) => {
        const activeCandidates = candidatesRef.current;
        if (!liveMarks || liveMarks.length === 0 || activeCandidates.length === 0) return;
        const marksByStudentId = new Map(liveMarks.map((m) => [m.studentId, m]));
        const marksByRoll = new Map(
          liveMarks.filter((m) => m.rollNumber).map((m) => [m.rollNumber.trim().toUpperCase(), m])
        );

        setInputMap((prev) => {
          const next = { ...prev };
          let changed = false;
          activeCandidates.forEach((c) => {
            // Never clobber an in-flight/unflushed local edit or failed autosave waiting to retry
            if (dirtyStudentIdsRef.current.has(c.studentId)) return;

            const m = marksByStudentId.get(c.studentId) || marksByRoll.get(c.rollNumber.trim().toUpperCase());
            if (m) {
              const liveMarksStr = m.marksObtained !== null && m.marksObtained !== undefined ? String(m.marksObtained) : '';
              const cur = prev[c.studentId];
              if (
                !cur ||
                cur.marks !== liveMarksStr ||
                cur.isPresent !== m.isPresent ||
                cur.remarks !== (m.remarks || '')
              ) {
                next[c.studentId] = {
                  marks: liveMarksStr,
                  isPresent: m.isPresent,
                  remarks: m.remarks || '',
                };
                changed = true;
              }
            }
          });
          return changed ? next : prev;
        });
      },
      activeSubject,
      (err: any) => {
        console.warn('Real-time form marks subscription notice:', err?.message || err);
      }
    );

    return () => unsubMarks();
  }, [practicalForm?.id, assignment?.paperId, assignment?.id, activeSubject, hasCandidates]);

  const loadExaminationData = async () => {
    try {
      setLoading(true);
      setError(null);

      // 1. Check ExaminerAssignment (Single Subject Assignment Model)
      const asgn = await getExaminerAssignmentByToken(token);
      if (asgn) {
        setAssignment(asgn);
        setInchargeDisplayName(asgn.inchargeName || asgn.examinerName || 'Subject Incharge');
        const asgnSubject = asgn.subjectName.trim().toUpperCase();
        setActiveSubject(asgnSubject);
        setAssignedSubjects([
          {
            subjectId: asgn.id,
            subjectName: asgnSubject,
            subjectCode: asgn.subjectType,
            status: 'active',
            studentCount: asgn.totalStudents || 0,
            addedAt: asgn.createdAt,
          },
        ]);

        const paperStudents = await getPaperStudents(asgn.paperId);
        const filtered = paperStudents.filter(
          (s) => s.subject.toUpperCase() === asgnSubject && s.status !== 'removed'
        );

        const mapped: EvaluatedStudentItem[] = filtered.map((s) => ({
          studentId: s.id,
          rollNumber: s.rollNumber,
          studentName: s.studentName,
          subject: s.subject,
          fatherName: s.fatherName,
        }));
        setCandidates(mapped);
        setSubjectCandidateCounts({ [asgnSubject]: mapped.length });

        const savedMarks = await getAssignmentMarks(asgn.id);
        const marksByStudentId = new Map(savedMarks.map((m) => [m.studentId, m]));
        const marksByRoll = new Map(
          savedMarks.filter((m) => m.rollNumber).map((m) => [m.rollNumber.trim().toUpperCase(), m])
        );

        // Fallback to local draft + offline-dirty storage if available
        const { draftMap: localDraftMap, dirtyIds: offlineDirtyIds } = loadOfflineDraftState(
          asgn.id,
          asgnSubject
        );

        dirtyStudentIdsRef.current.clear();
        const initialInputs: Record<string, { marks: string; isPresent: boolean; remarks: string }> = {};
        mapped.forEach((c) => {
          const m = marksByStudentId.get(c.studentId) || marksByRoll.get(c.rollNumber.trim().toUpperCase());
          const draft = localDraftMap[c.studentId];
          const resolved = resolveInitialCandidateInput({
            savedMark: m,
            draftEntry: draft,
            isDirtyOffline: offlineDirtyIds.has(c.studentId),
          });
          initialInputs[c.studentId] = resolved.input;
          if (resolved.markDirty) {
            dirtyStudentIdsRef.current.add(c.studentId);
          }
        });

        inputMapRef.current = initialInputs;
        setInputMap(initialInputs);
        return;
      }

      // 2. PracticalForm Model (Supports Multiple Subjects assigned to one Incharge)
      const form = await getPracticalFormByToken(token);
      if (form) {
        if (!form.isActive) {
          setError('This practical examination link has been disabled by College Administration.');
          return;
        }
        if (form.status === 'draft') {
          setError('This practical examination form is currently in Draft status.');
          return;
        }

        setPracticalForm(form);
        setInchargeDisplayName(form.inchargeName || 'Subject Incharge');

        // Resolve all active subjects allotted to this Incharge
        const activeSubjs = getFormActiveSubjects(form);
        setAssignedSubjects(activeSubjs);

        // Pick initial active subject
        const initialSubj = activeSubject && activeSubjs.some((s) => s.subjectName.toUpperCase() === activeSubject.toUpperCase())
          ? activeSubject
          : activeSubjs[0]?.subjectName || form.subjectName || 'GEOGRAPHY';
        setActiveSubject(initialSubj);

        // Fetch all form enrollments and marks from database
        await loadSubjectData(form, initialSubj, activeSubjs);
        return;
      }

      setError('Invalid or expired practical examination link. Please check your token URL.');
    } catch (err: any) {
      setError(err.message || 'Failed to load examination form');
    } finally {
      setLoading(false);
    }
  };

  // Switch or reload active subject candidates & marks
  const loadSubjectData = async (
    form: PracticalForm,
    subjectName: string,
    subjectsList?: PracticalFormSubjectAssignment[],
    forceReloadEnrollments = false
  ) => {
    try {
      const cleanSubj = subjectName.trim().toUpperCase();

      // Reuse cached form enrollments when switching subjects within the same form
      let enrs = !forceReloadEnrollments ? enrollmentsCacheRef.current.get(form.id) : undefined;
      if (!enrs) {
        enrs = await getFormEnrollments(form.id);
        enrollmentsCacheRef.current.set(form.id, enrs);
      }
      setAllEnrollments(enrs);

      // Compute counts per subject
      const counts: Record<string, number> = {};
      const subjs = subjectsList || assignedSubjects;
      subjs.forEach((s) => {
        const matching = enrs.filter(
          (e) => (e.subject || form.subjectName || '').trim().toUpperCase() === s.subjectName.toUpperCase()
        );
        counts[s.subjectName.toUpperCase()] = matching.length;
      });
      setSubjectCandidateCounts(counts);

      // Filter enrollments for the currently active subject
      const currentEnrs = enrs.filter(
        (e) => (e.subject || form.subjectName || '').trim().toUpperCase() === cleanSubj
      );

      const mapped: EvaluatedStudentItem[] = currentEnrs.map((e) => ({
        studentId: e.studentId,
        rollNumber: e.rollNumber,
        studentName: e.studentName,
        subject: cleanSubj,
        fatherName: e.fatherName,
      }));
      candidatesRef.current = mapped;
      setCandidates(mapped);

      // Fetch saved marks specifically for this subject
      const marks = await getFormMarks(form.id, cleanSubj);
      const marksByStudentId = new Map(marks.map((m) => [m.studentId, m]));
      const marksByRoll = new Map(
        marks.filter((m) => m.rollNumber).map((m) => [m.rollNumber.trim().toUpperCase(), m])
      );

      // Fallback to local draft + offline-dirty storage if available
      const { draftMap: localDraftMap, dirtyIds: offlineDirtyIds } = loadOfflineDraftState(
        form.id,
        cleanSubj
      );

      dirtyStudentIdsRef.current.clear();
      const inputs: Record<string, { marks: string; isPresent: boolean; remarks: string }> = {};
      mapped.forEach((c) => {
        const m = marksByStudentId.get(c.studentId) || marksByRoll.get(c.rollNumber.trim().toUpperCase());
        const draft = localDraftMap[c.studentId];
        const resolved = resolveInitialCandidateInput({
          savedMark: m,
          draftEntry: draft,
          isDirtyOffline: offlineDirtyIds.has(c.studentId),
        });
        inputs[c.studentId] = resolved.input;
        if (resolved.markDirty) {
          dirtyStudentIdsRef.current.add(c.studentId);
        }
      });

      inputMapRef.current = inputs;
      setInputMap(inputs);
    } catch (err) {
      console.error('Error loading subject data:', err);
    }
  };

  const handleSwitchSubject = async (newSubject: string) => {
    if (newSubject.toUpperCase() === activeSubject.toUpperCase()) return;

    // Flush any pending unsaved edits for the outgoing subject before switching
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (!isLocked && dirtyStudentIdsRef.current.size > 0) {
      await handleSaveDraftToFirestore(inputMapRef.current, {
        targetSubject: activeSubject,
        targetCandidates: candidatesRef.current,
      });
    }

    setSubmittedSuccess(false);
    setActiveSubject(newSubject);
    if (practicalForm) {
      await loadSubjectData(practicalForm, newSubject, assignedSubjects);
    }
  };

  const activeSubjectAssignment = assignedSubjects.find(
    (s) => s.subjectName.trim().toUpperCase() === activeSubject.trim().toUpperCase()
  );
  const activeSubjectTarget = activeSubjectAssignment || activeSubject;
  const activeSubjectLockEntry = practicalForm
    ? findSubjectLockEntry(practicalForm, activeSubjectTarget)
    : null;

  const isLocked = Boolean(
    assignment?.isLocked ||
      assignment?.status === 'Final Submitted' ||
      isPracticalFormSubjectLocked(practicalForm, activeSubjectTarget)
  );
  isLockedRef.current = isLocked;
  const isAdminUnlocked = Boolean(
    !isLocked &&
      ((practicalForm && isSubjectAdminUnlocked(practicalForm, activeSubjectTarget)) ||
        (assignment && assignment.reopenedAt))
  );
  const maxMarks = assignment ? assignment.maxMarks : practicalForm?.maxMarks || 50;
  const minMarks = assignment ? assignment.minMarks : practicalForm?.minPassingMarks ?? Math.round(maxMarks * 0.33);
  const allowDecimals = assignment ? assignment.allowDecimals : practicalForm?.allowDecimals ?? false;
  const examSubTitle = assignment
    ? `Academic Session: ${assignment.session} • ${assignment.semester} (${assignment.subjectType})`
    : `Session: ${practicalForm?.session || practicalForm?.examYear || '2025-29'} • ${practicalForm?.semester || 'Semester 2'} (${practicalForm?.subjectType || 'MJC'})`;
  const paperLabel = assignment ? assignment.paperName : practicalForm?.paperName || 'Practical Paper';

  // Save to Database (Dirty-Only Incremental Auto-Save & Manual with Sequence + Retry Safety)
  const handleSaveDraftToFirestore = async (
    customMap?: Record<string, { marks: string; isPresent: boolean; remarks: string }>,
    options?: {
      isManual?: boolean;
      targetSubject?: string;
      targetCandidates?: EvaluatedStudentItem[];
    }
  ) => {
    if (isLocked) return;

    const currentSeq = ++autoSaveSeqRef.current;
    const currentInputMap = customMap || inputMapRef.current;
    const subjectKey = options?.targetSubject || activeSubject;
    const targetCandidates = options?.targetCandidates || candidatesRef.current;

    // Immediately cache full subject state + dirty IDs to localStorage as guaranteed offline-resilient draft
    const targetFormId = practicalForm?.id || assignment?.id;
    saveOfflineDraftState(targetFormId, subjectKey, currentInputMap, dirtyStudentIdsRef.current);

    const dirtyIds = Array.from(dirtyStudentIdsRef.current);
    if (dirtyIds.length === 0) {
      if (options?.isManual) {
        setSaveStatus('saved');
        setTimeout(() => {
          setSaveStatus((s) => (s === 'saved' ? 'idle' : s));
        }, 3000);
      }
      return;
    }

    const dirtySet = new Set(dirtyIds);
    const dirtyCandidates = targetCandidates.filter((c) => dirtySet.has(c.studentId));
    if (dirtyCandidates.length === 0) {
      return;
    }

    // Snapshot saved field signatures so concurrent edits to the same row aren't accidentally cleared
    const savedSnapshots = new Map<string, { marks: string; isPresent: boolean; remarks: string }>();
    dirtyCandidates.forEach((c) => {
      const inp = currentInputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
      savedSnapshots.set(c.studentId, { ...inp });
    });

    try {
      setSaveStatus('saving');
      setSaveErrorMsg(null);

      if (assignment) {
        // Compute assignment-wide counts across all candidates so header stats stay accurate
        let evaluatedCount = 0;
        let absentCount = 0;
        let pendingCount = 0;
        targetCandidates.forEach((c) => {
          const inp = currentInputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
          if (!inp.isPresent) absentCount++;
          else if (inp.marks !== '' && inp.marks !== null && inp.marks !== undefined) evaluatedCount++;
          else pendingCount++;
        });

        const records = dirtyCandidates.map((c) => {
          const inp = currentInputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
          return {
            studentId: c.studentId,
            rollNumber: c.rollNumber,
            studentName: c.studentName,
            subject: c.subject,
            marksObtained: inp.isPresent && inp.marks !== '' ? Number(inp.marks) : null,
            isPresent: inp.isPresent,
            remarks: inp.remarks,
          };
        });

        await saveAssignmentMarks(assignment, records, inchargeDisplayName || 'Examiner', {
          skipVerifyRead: true,
          skipActivityLog: !options?.isManual,
          statsOverride: {
            totalStudents: targetCandidates.length,
            evaluatedCount,
            absentCount,
            pendingCount,
          },
        });
      } else if (practicalForm) {
        const records = dirtyCandidates.map((c) => {
          const inp = currentInputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
          return {
            studentId: c.studentId,
            rollNumber: c.rollNumber,
            studentName: c.studentName,
            subject: subjectKey,
            marksObtained: inp.isPresent && inp.marks !== '' ? Number(inp.marks) : null,
            isPresent: inp.isPresent,
            remarks: inp.remarks,
            minPassingMarks: minMarks,
          };
        });

        await saveBulkMarks(
          practicalForm.id,
          records,
          inchargeDisplayName || 'Incharge',
          subjectKey,
          {
            skipVerifyRead: true,
            skipActivityLog: !options?.isManual,
          }
        );
      }

      // Clear only rows whose latest local state still matches what we just persisted
      savedSnapshots.forEach((savedVal, sId) => {
        const latestVal = inputMapRef.current[sId] || { marks: '', isPresent: true, remarks: '' };
        if (
          latestVal.marks === savedVal.marks &&
          latestVal.isPresent === savedVal.isPresent &&
          latestVal.remarks === savedVal.remarks
        ) {
          dirtyStudentIdsRef.current.delete(sId);
        }
      });
      saveOfflineDraftState(targetFormId, subjectKey, inputMapRef.current, dirtyStudentIdsRef.current);

      // Check if a newer edit happened while this save was executing
      if (currentSeq === autoSaveSeqRef.current) {
        setSaveStatus('saved');
        setTimeout(() => {
          setSaveStatus((s) => (s === 'saved' ? 'idle' : s));
        }, 3000);
      }
    } catch (err: any) {
      console.error('Error saving marks:', err);
      // Retain dirty IDs in dirtyStudentIdsRef and localStorage so failed saves are retried automatically or on reconnect
      saveOfflineDraftState(targetFormId, subjectKey, inputMapRef.current, dirtyStudentIdsRef.current);
      if (currentSeq === autoSaveSeqRef.current) {
        setSaveStatus('error');
        setSaveErrorMsg(err.message || 'Connection problem or write error');
      }
      if (options?.isManual) {
        throw err;
      }
    }
  };
  latestSaveDraftRef.current = handleSaveDraftToFirestore;

  // Trigger debounced autosave (700ms)
  const scheduleAutoSave = (updatedMap: Record<string, { marks: string; isPresent: boolean; remarks: string }>) => {
    if (isLocked) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    setSaveStatus('idle');
    autoSaveTimerRef.current = setTimeout(() => {
      handleSaveDraftToFirestore(updatedMap);
    }, 700);
  };

  // Mark change with strict validation & debounced auto-save
  const handleMarkChange = (studentId: string, val: string) => {
    if (isLocked) return;

    if (!allowDecimals && val.includes('.')) {
      alert('This examination is configured for integer marks only.');
      return;
    }

    const trimmed = val.trim();
    if (trimmed !== '') {
      if (/[eE+]/.test(trimmed)) {
        alert('Please enter a valid numeric mark.');
        return;
      }
      const num = Number(trimmed);
      if (Number.isNaN(num) || !Number.isFinite(num)) {
        alert('Please enter a valid numeric mark.');
        return;
      }
      if (num > maxMarks) {
        alert(`Marks cannot exceed maximum marks (${maxMarks}).`);
        return;
      }
      if (num < 0) {
        alert('Marks cannot be negative.');
        return;
      }
    }

    dirtyStudentIdsRef.current.add(studentId);
    const updated = {
      ...inputMapRef.current,
      [studentId]: {
        ...(inputMapRef.current[studentId] || { isPresent: true, remarks: '' }),
        marks: val,
        isPresent: true,
      },
    };

    inputMapRef.current = updated;
    setInputMap(updated);
    saveOfflineDraftState(
      practicalFormRef.current?.id || assignmentRef.current?.id,
      activeSubjectRef.current,
      updated,
      dirtyStudentIdsRef.current
    );
    scheduleAutoSave(updated);
  };

  // Toggle Attendance (Absent / Present) with auto-save
  const handleAttendanceToggle = (studentId: string) => {
    if (isLocked) return;
    const cur = inputMapRef.current[studentId] || { marks: '', isPresent: true, remarks: '' };
    const nextPresent = !cur.isPresent;
    dirtyStudentIdsRef.current.add(studentId);
    const updated = {
      ...inputMapRef.current,
      [studentId]: {
        ...cur,
        isPresent: nextPresent,
        marks: nextPresent ? cur.marks : '',
      },
    };

    inputMapRef.current = updated;
    setInputMap(updated);
    saveOfflineDraftState(
      practicalFormRef.current?.id || assignmentRef.current?.id,
      activeSubjectRef.current,
      updated,
      dirtyStudentIdsRef.current
    );
    scheduleAutoSave(updated);
  };

  // Final Submit & Form Locking
  const handleFinalSubmit = async () => {
    if (isLocked) return;

    // Check if every candidate in the current subject has marks or is marked absent
    const pendingList = candidates.filter((c) => {
      const inp = inputMap[c.studentId];
      if (!inp) return true;
      if (inp.isPresent && (inp.marks === '' || inp.marks === null || inp.marks === undefined)) return true;
      return false;
    });

    if (pendingList.length > 0) {
      alert(
        `Final Submit Incomplete: There are ${pendingList.length} candidate(s) in ${activeSubject} awaiting marks or attendance. All candidates must have evaluated marks or be marked Absent before final submission.`
      );
      return;
    }

    const ok = window.confirm(
      `Confirm Final Submission for ${activeSubject}?\n\nAfter submission, practical examination evaluation for this subject will be locked. Incharge: ${inchargeDisplayName}`
    );
    if (!ok) return;

    try {
      setSubmitting(true);
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      if (dirtyStudentIdsRef.current.size > 0) {
        await handleSaveDraftToFirestore(inputMapRef.current, {
          isManual: true,
          targetSubject: activeSubject,
          targetCandidates: candidatesRef.current,
        });
      }

      if (assignment) {
        await finalSubmitExaminerAssignment(assignment.id, inchargeDisplayName || 'Examiner');
        setAssignment((prev) => (prev ? { ...prev, isLocked: true, status: 'Final Submitted' } : null));
      } else if (practicalForm) {
        const res = await finalSubmitPracticalForm(
          practicalForm.id,
          inchargeDisplayName || 'Incharge',
          activeSubjectTarget
        );
        setPracticalForm((prev) =>
          prev
            ? {
                ...prev,
                ...res.updatedFields,
              }
            : null
        );
      }

      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });

      setSubmittedSuccess(true);
    } catch (err: any) {
      alert(`Final submission failed: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // ==================== EXCEL EXPORT (EXACT 6 COLUMNS + SAFE METADATA SHEET) ====================
  const handleExportExcel = async () => {
    const formId = practicalForm?.id || assignment?.id || 'exam';
    const cleanSubj = activeSubject.trim().toUpperCase();

    const wb = XLSX.utils.book_new();

    // Main Sheet: EXACT 6 columns specified in the brief
    const mainHeaders = [
      'SN.',
      'ROLL NO.',
      'NAME OF STUDENT',
      "FATHER'S NAME",
      'MARKS',
      'STATUS',
    ];

    const mainRows = candidates.map((c, idx) => {
      const inp = inputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
      const hasMarks = inp.isPresent && inp.marks !== '' && !isNaN(Number(inp.marks));
      const statusText = isLocked
        ? 'Submitted'
        : !inp.isPresent
        ? 'Absent'
        : hasMarks
        ? 'Saved'
        : 'Pending';

      const markVal = !inp.isPresent ? 'ABSENT' : inp.marks !== '' ? Number(inp.marks) : '';

      return [
        idx + 1,
        c.rollNumber,
        c.studentName,
        c.fatherName || '—',
        markVal,
        statusText,
      ];
    });

    const wsMain = XLSX.utils.aoa_to_sheet([mainHeaders, ...mainRows]);

    // Format column widths for clarity
    wsMain['!cols'] = [
      { wch: 8 },  // SN.
      { wch: 18 }, // ROLL NO.
      { wch: 28 }, // NAME OF STUDENT
      { wch: 26 }, // FATHER'S NAME
      { wch: 12 }, // MARKS
      { wch: 14 }, // STATUS
    ];

    // Technical Verification Sheet: Holds Form ID, Subject, Range constraints
    const metaRows = [
      ['METADATA_VERSION', '1.0'],
      ['FORM_ID', formId],
      ['SUBJECT_NAME', cleanSubj],
      ['SUBJECT_ID', practicalForm?.subjectId || assignment?.id || ''],
      ['PAPER_NAME', paperLabel],
      ['SESSION', practicalForm?.session || assignment?.session || ''],
      ['SEMESTER', practicalForm?.semester || assignment?.semester || ''],
      ['INCHARGE_NAME', inchargeDisplayName],
      ['MAX_MARKS', maxMarks],
      ['MIN_PASS_MARKS', minMarks],
      ['ALLOW_DECIMALS', allowDecimals ? 'YES' : 'NO'],
      [],
      ['STUDENT_ID', 'ROLL_NO', 'STUDENT_NAME', 'SUBJECT'],
      ...candidates.map((c) => [c.studentId, c.rollNumber, c.studentName, c.subject]),
    ];

    const wsMeta = XLSX.utils.aoa_to_sheet(metaRows);

    XLSX.utils.book_append_sheet(wb, wsMain, 'Marksheet');
    XLSX.utils.book_append_sheet(wb, wsMeta, '_METADATA_');

    const fileName = `Practical_Marks_${cleanSubj.replace(/[^a-zA-Z0-9]/g, '_')}_${paperLabel.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
    XLSX.writeFile(wb, fileName);

    await logActivity(
      'EXCEL_EXPORTED',
      `Exported marksheet template for subject "${cleanSubj}" in form "${formId}" (${candidates.length} students)`,
      'PracticalForm',
      formId,
      inchargeDisplayName
    );
  };

  // ==================== EXCEL IMPORT WITH STRICT VALIDATION ====================
  const handleOpenImportModal = () => {
    setImportFile(null);
    setImportMismatchError(null);
    setImportSuccessAlert(null);
    setImportStats({
      totalRows: 0,
      validRows: 0,
      newCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      invalidRows: 0,
      duplicateRows: 0,
      studentsNotFound: 0,
      marksOutOfRange: 0,
      errors: [],
      validRecords: [],
    });
    setShowImportModal(true);
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setImportFile(file);
      parseExcelFile(file);
    }
  };

  const parseExcelFile = (file: File) => {
    setParsingImport(true);
    setImportMismatchError(null);
    setImportSuccessAlert(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        const wb = XLSX.read(buffer, { type: 'array' });

        const formId = practicalForm?.id || assignment?.id || '';
        const currentSubj = activeSubject.trim().toUpperCase();

        // 1. Verify Metadata if present
        let detectedFormId = '';
        let detectedSubject = '';

        if (wb.Sheets['_METADATA_']) {
          const metaAoa: any[][] = XLSX.utils.sheet_to_json(wb.Sheets['_METADATA_'], { header: 1 });
          metaAoa.forEach((row) => {
            if (row[0] === 'FORM_ID') detectedFormId = String(row[1] || '').trim();
            if (row[0] === 'SUBJECT_NAME') detectedSubject = String(row[1] || '').trim().toUpperCase();
          });

          if (detectedFormId && detectedFormId !== formId) {
            const msg = `Security Mismatch: This Excel file belongs to Form ID "${detectedFormId}", but this portal is for Form ID "${formId}". Import rejected to prevent accidental cross-form overwrites.`;
            setImportMismatchError(msg);
            setParsingImport(false);
            return;
          }

          if (detectedSubject && detectedSubject !== currentSubj) {
            const msg = `Subject Mismatch: This Excel file contains marks for subject "${detectedSubject}", but you are currently evaluating "${currentSubj}". Please select the "${detectedSubject}" tab or upload the matching file.`;
            setImportMismatchError(msg);
            setParsingImport(false);
            return;
          }
        }

        // 2. Parse Main Marksheet
        const sheetName = wb.SheetNames[0];
        const sheet = wb.Sheets[sheetName];
        if (!sheet) {
          throw new Error('Excel sheet contains no data.');
        }

        const rawRows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        if (rawRows.length <= 1) {
          throw new Error('Excel file has no student data rows.');
        }

        // Identify column indexes from header row
        let headerRowIndex = 0;
        let rollCol = -1;
        let idCol = -1;
        let nameCol = -1;
        let marksCol = -1;
        let attendanceCol = -1;
        let remarksCol = -1;

        for (let r = 0; r < Math.min(rawRows.length, 6); r++) {
          const row = rawRows[r];
          if (!row) continue;
          row.forEach((cell: any, cIdx: number) => {
            const str = String(cell || '').trim().toUpperCase();
            if (!str) return;

            // Student ID column
            if (['STUDENT ID', 'STUDENT_ID', 'STUDENTID', 'ID', 'ENROLLMENT NO', 'REG_NO'].includes(str)) {
              idCol = cIdx;
              headerRowIndex = r;
            }

            // Roll number column
            if (
              str === 'ROLL NO.' || str === 'ROLL NO' || str === 'ROLL_NO' ||
              str === 'ROLL NUMBER' || str === 'ROLLNUMBER' || str === 'ROLL' ||
              str === 'UNIVERSITY ROLL' || str === 'COLLEGE ROLL'
            ) {
              rollCol = cIdx;
              headerRowIndex = r;
            }

            // Candidate Name column
            if (
              (str.includes('NAME') || str === 'CANDIDATE') &&
              !str.includes('FATHER') && !str.includes('SUBJECT') && !str.includes('PAPER') && !str.includes('COLLEGE')
            ) {
              nameCol = cIdx;
            }

            // Marks column (Strict: ignore MAX MARKS, MIN MARKS, PASS MARKS)
            const isExcludedMark =
              str.includes('MAX') || str.includes('MIN') || str.includes('PASS') ||
              str.includes('FULL') || str.includes('TOTAL') || str.includes('CUTOFF');

            if (!isExcludedMark) {
              if (
                str === 'MARKS OBTAINED' || str === 'MARKS_OBTAINED' ||
                str === 'OBTAINED MARKS' || str === 'PRACTICAL MARKS' ||
                str === 'MARKS' || str === 'MARKS SECURED' || str === 'FINAL MARKS'
              ) {
                marksCol = cIdx;
                headerRowIndex = r;
              } else if (marksCol === -1 && (str.includes('MARK') || str.includes('OBTAINED'))) {
                marksCol = cIdx;
              }
            }

            // Attendance column
            if (str.includes('ATTEND') || str === 'STATUS' || str === 'P/A') {
              attendanceCol = cIdx;
            }

            // Remarks column
            if (str.includes('REMARK') || str.includes('COMMENT')) {
              remarksCol = cIdx;
            }
          });
          if (rollCol !== -1 && marksCol !== -1) break;
        }

        // Safe Fallbacks
        if (rollCol === -1) rollCol = idCol !== -1 ? idCol : 1;
        if (marksCol === -1) {
          for (let c = (rawRows[headerRowIndex]?.length || 5) - 1; c >= 0; c--) {
            if (c !== rollCol && c !== nameCol && c !== idCol) {
              marksCol = c;
              break;
            }
          }
          if (marksCol === -1) marksCol = 4;
        }

        // Multi-Index Candidate Lookup Map
        const candidateMapByRoll = new Map<string, EvaluatedStudentItem>();
        const candidateMapById = new Map<string, EvaluatedStudentItem>();
        const candidateMapByDigitsOnly = new Map<string, EvaluatedStudentItem>();
        const candidateMapByName = new Map<string, EvaluatedStudentItem>();

        candidates.forEach((c) => {
          if (c.rollNumber) {
            const rollKey = c.rollNumber.trim().toUpperCase();
            candidateMapByRoll.set(rollKey, c);
            const digits = c.rollNumber.replace(/\D/g, '');
            if (digits) candidateMapByDigitsOnly.set(digits, c);
          }
          if (c.studentId) {
            candidateMapById.set(c.studentId.trim().toUpperCase(), c);
          }
          if (c.studentName) {
            candidateMapByName.set(c.studentName.trim().toUpperCase(), c);
          }
        });

        const seenRolls = new Set<string>();
        const errors: ExcelImportRowError[] = [];
        const validRecords: Array<{
          studentId: string;
          rollNumber: string;
          studentName: string;
          marksObtained: number | null;
          isPresent: boolean;
          remarks?: string;
          actionType?: 'new' | 'update' | 'skip';
        }> = [];

        let totalRows = 0;
        let validRows = 0;
        let newCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;
        let duplicateRows = 0;
        let studentsNotFound = 0;
        let marksOutOfRange = 0;

        for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
          const row = rawRows[i];
          if (!row || row.length === 0) continue;

          const rollRaw = row[rollCol];
          const idRaw = idCol !== -1 ? row[idCol] : undefined;
          const nameRaw = nameCol !== -1 ? row[nameCol] : undefined;

          if (
            (rollRaw === undefined || rollRaw === null || String(rollRaw).trim() === '') &&
            (idRaw === undefined || idRaw === null || String(idRaw).trim() === '')
          ) {
            continue; // Skip trailing empty row
          }

          totalRows++;
          const rollStr = String(rollRaw ?? '').trim().toUpperCase();
          const idStr = String(idRaw ?? '').trim().toUpperCase();
          const nameStr = String(nameRaw ?? '').trim().toUpperCase();
          const digitsRoll = rollStr.replace(/\D/g, '');
          const markRaw = row[marksCol];
          const remarkRaw = remarksCol !== -1 ? String(row[remarksCol] ?? '').trim() : '';

          // Deduplication check
          const primaryKey = idStr || rollStr;
          if (seenRolls.has(primaryKey)) {
            duplicateRows++;
            errors.push({
              rowNumber: i + 1,
              rollNumber: rollStr || idStr,
              studentName: nameStr,
              marks: markRaw,
              reason: `Duplicate row identifier "${primaryKey}" in uploaded file.`,
            });
            continue;
          }
          seenRolls.add(primaryKey);

          // Find candidate in current subject roster
          let candidate =
            (idStr ? candidateMapById.get(idStr) : undefined) ||
            candidateMapByRoll.get(rollStr) ||
            candidateMapById.get(rollStr);

          if (!candidate && digitsRoll) {
            candidate = candidateMapByDigitsOnly.get(digitsRoll);
          }
          if (!candidate && nameStr) {
            candidate = candidateMapByName.get(nameStr);
          }

          if (!candidate) {
            studentsNotFound++;
            errors.push({
              rowNumber: i + 1,
              rollNumber: rollStr || idStr,
              studentName: nameStr,
              marks: markRaw,
              reason: `Student with identifier "${rollStr || idStr}" is not in the active candidate roster for ${currentSubj}.`,
            });
            continue;
          }

          // Validate Marks & Attendance
          const markStr = String(markRaw ?? '').trim().toUpperCase();
          let isPresent = true;
          let parsedMarks: number | null = null;

          if (attendanceCol !== -1 && row[attendanceCol] !== undefined) {
            const attVal = String(row[attendanceCol]).trim().toUpperCase();
            if (attVal === 'A' || attVal === 'ABS' || attVal === 'ABSENT' || attVal === 'FALSE') {
              isPresent = false;
            }
          }

          if (markStr === 'ABS' || markStr === 'ABSENT' || markStr === 'AB') {
            isPresent = false;
            parsedMarks = null;
          } else if (markStr === '' || markStr === 'PENDING' || markStr === 'NULL' || markStr === '-') {
            parsedMarks = null;
          } else {
            const num = Number(markStr);
            if (isNaN(num)) {
              marksOutOfRange++;
              errors.push({
                rowNumber: i + 1,
                rollNumber: candidate.rollNumber,
                studentName: candidate.studentName,
                marks: markRaw,
                reason: `Invalid non-numeric marks value "${markRaw}". Enter number or "ABSENT".`,
              });
              continue;
            }

            if (!allowDecimals && markStr.includes('.')) {
              errors.push({
                rowNumber: i + 1,
                rollNumber: candidate.rollNumber,
                studentName: candidate.studentName,
                marks: markRaw,
                reason: `Decimal marks are not permitted for this examination. Please enter integers only.`,
              });
              continue;
            }

            if (num < 0 || num > maxMarks) {
              marksOutOfRange++;
              errors.push({
                rowNumber: i + 1,
                rollNumber: candidate.rollNumber,
                studentName: candidate.studentName,
                marks: markRaw,
                reason: `Marks (${num}) outside permitted range [0 - ${maxMarks}].`,
              });
              continue;
            }

            parsedMarks = num;
            if (isPresent) isPresent = true;
          }

          // Compare with existing entry to determine New vs Update vs Skip
          const existingEntry = inputMap[candidate.studentId];
          const existingMarksStr = existingEntry?.marks ?? '';
          const newMarksStr = parsedMarks !== null ? String(parsedMarks) : '';
          const isExistingPresent = existingEntry ? existingEntry.isPresent : true;

          let actionType: 'new' | 'update' | 'skip' = 'new';
          if (existingEntry && (existingMarksStr !== '' || !isExistingPresent)) {
            if (existingMarksStr === newMarksStr && isExistingPresent === isPresent) {
              actionType = 'skip';
              skippedCount++;
            } else {
              actionType = 'update';
              updatedCount++;
            }
          } else {
            actionType = 'new';
            newCount++;
          }

          validRows++;
          validRecords.push({
            studentId: candidate.studentId,
            rollNumber: candidate.rollNumber,
            studentName: candidate.studentName,
            marksObtained: parsedMarks,
            isPresent,
            remarks: remarkRaw,
            actionType,
          });
        }

        setImportStats({
          totalRows,
          validRows,
          newCount,
          updatedCount,
          skippedCount,
          invalidRows: errors.length,
          duplicateRows,
          studentsNotFound,
          marksOutOfRange,
          errors,
          validRecords,
        });
      } catch (err: any) {
        setImportMismatchError(err.message || 'Failed to parse Excel file.');
      } finally {
        setParsingImport(false);
      }
    };

    reader.readAsArrayBuffer(file);
  };

  const handleConfirmImport = async () => {
    if (isLocked || importStats.validRecords.length === 0) return;

    try {
      setImportingToDb(true);
      const formId = practicalForm?.id || assignment?.id || '';
      const cleanSubj = activeSubject.trim().toUpperCase();

      // Only write new or updated records; skip unchanged ('skip') rows to save Firestore writes
      const changedRecords = importStats.validRecords.filter((r) => r.actionType !== 'skip');

      if (changedRecords.length > 0) {
        // Compute merged inputMap snapshot first for accurate assignment stats & local cache
        const mergedMap = { ...inputMapRef.current };
        changedRecords.forEach((r) => {
          mergedMap[r.studentId] = {
            marks: r.isPresent && r.marksObtained !== null ? String(r.marksObtained) : '',
            isPresent: r.isPresent,
            remarks: r.remarks || '',
          };
        });

        if (assignment) {
          let evaluatedCount = 0;
          let absentCount = 0;
          let pendingCount = 0;
          candidatesRef.current.forEach((c) => {
            const inp = mergedMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
            if (!inp.isPresent) absentCount++;
            else if (inp.marks !== '' && inp.marks !== null && inp.marks !== undefined) evaluatedCount++;
            else pendingCount++;
          });

          const records = changedRecords.map((r) => ({
            studentId: r.studentId,
            rollNumber: r.rollNumber,
            studentName: r.studentName,
            subject: cleanSubj,
            marksObtained: r.marksObtained,
            isPresent: r.isPresent,
            remarks: r.remarks,
          }));
          await saveAssignmentMarks(assignment, records, inchargeDisplayName || 'Incharge', {
            skipVerifyRead: false,
            skipActivityLog: true,
            statsOverride: {
              totalStudents: candidatesRef.current.length,
              evaluatedCount,
              absentCount,
              pendingCount,
            },
          });
        } else if (practicalForm) {
          const records = changedRecords.map((r) => ({
            studentId: r.studentId,
            rollNumber: r.rollNumber,
            studentName: r.studentName,
            subject: cleanSubj,
            marksObtained: r.marksObtained,
            isPresent: r.isPresent,
            remarks: r.remarks,
            minPassingMarks: minMarks,
          }));
          await saveBulkMarks(
            practicalForm.id,
            records,
            inchargeDisplayName || 'Incharge',
            cleanSubj,
            { skipVerifyRead: false, skipActivityLog: true }
          );
        }

        changedRecords.forEach((r) => dirtyStudentIdsRef.current.delete(r.studentId));
        inputMapRef.current = mergedMap;
        setInputMap(mergedMap);

        const targetFormId = practicalForm?.id || assignment?.id;
        saveOfflineDraftState(targetFormId, cleanSubj, mergedMap, dirtyStudentIdsRef.current);

        await logActivity(
          'MARKS_UPDATED_VIA_IMPORT',
          `Imported & verified marks for ${changedRecords.length} changed candidates (${importStats.skippedCount} unchanged skipped) in subject ${cleanSubj}`,
          'MarksRecord',
          formId,
          inchargeDisplayName
        );
      }

      setImportSuccessAlert(
        changedRecords.length > 0
          ? `Successfully saved and verified ${changedRecords.length} student marks! (${importStats.newCount} new, ${importStats.updatedCount} updated, ${importStats.skippedCount} unchanged)`
          : `All ${importStats.skippedCount} rows match existing saved marks. No database writes were needed.`
      );
      setTimeout(() => {
        setShowImportModal(false);
      }, 1800);
    } catch (err: any) {
      alert(`Import save failed: ${err.message}`);
    } finally {
      setImportingToDb(false);
    }
  };

  if (loading) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-600 font-semibold">Loading Practical Examination Link...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl shadow-xl p-8 text-center space-y-4">
          <AlertCircle className="w-12 h-12 text-rose-500 mx-auto" />
          <h2 className="text-lg font-bold text-slate-800">Examination Link Inaccessible</h2>
          <p className="text-xs text-slate-500 leading-relaxed">{error}</p>
          <span className="text-[11px] text-slate-400 block pt-2">
            Please verify the token URL with College Administration.
          </span>
        </div>
      </div>
    );
  }

  // Live count summary for active subject
  let evaluatedCount = 0;
  let absentCount = 0;
  let pendingCount = 0;

  candidates.forEach((c) => {
    const inp = inputMap[c.studentId];
    if (!inp) pendingCount++;
    else if (!inp.isPresent) absentCount++;
    else if (inp.marks !== '') evaluatedCount++;
    else pendingCount++;
  });

  const filteredCandidates = candidates.filter(
    (c) =>
      c.rollNumber.toLowerCase().includes(tableSearch.toLowerCase()) ||
      c.studentName.toLowerCase().includes(tableSearch.toLowerCase())
  );

  // Secure In-Charge Access Gate screen if not yet verified
  if (!accessVerified) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 relative">
        <div className="w-full max-w-md flex justify-end mb-3">
          <PortalThemeSelector scope="staff" compact />
        </div>
        <div className="max-w-md w-full bg-slate-900/90 border border-slate-800 rounded-3xl p-8 shadow-2xl space-y-6 relative overflow-hidden backdrop-blur-xl">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center text-white mx-auto shadow-lg shadow-blue-500/30">
              <ShieldCheck className="w-9 h-9" />
            </div>
            <div>
              <h2 className="text-xl font-black text-white tracking-tight">
                Practical Examination Portal
              </h2>
              <p className="text-xs text-blue-400 font-medium mt-1">
                {collegeName}
              </p>
            </div>
          </div>

          <div className="p-4 bg-slate-950/70 border border-slate-800/80 rounded-2xl space-y-3 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-slate-400">
              <span>Assigned In-Charge:</span>
              <strong className="text-slate-100 font-semibold">{inchargeDisplayName || 'Subject In-Charge'}</strong>
            </div>
            <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-slate-400">
              <span>Academic Paper:</span>
              <strong className="text-slate-100 font-mono">{paperLabel}</strong>
            </div>
            <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-slate-400">
              <span>Session / Semester:</span>
              <span className="text-slate-200">{examSubTitle}</span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>Total Candidates:</span>
              <strong className="text-emerald-400 font-mono">{candidates.length} Registered</strong>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={handleVerifyAccess}
              className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm shadow-lg shadow-blue-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Access Examination Form</span>
            </button>
            <p className="text-[11px] text-slate-500 text-center">
              Confidential examination evaluation link. Authorized access only.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="staff-marks-portal min-h-screen bg-slate-50 text-slate-800 antialiased font-sans pb-16">
      {/* Top Academic Header */}
      <header className="bg-white border-b border-blue-100 shadow-sm sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
              <GraduationCap className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 leading-tight">{collegeName}</h1>
              <p className="text-xs text-blue-600 font-medium">
                Practical Examination Marks Evaluation Portal
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Staff Theme Switcher (Light / Dark / System Default) */}
            <PortalThemeSelector scope="staff" compact />

            {/* Auto-Save Status */}
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium border bg-slate-50 border-slate-200">
              {saveStatus === 'saving' && (
                <>
                  <div className="w-3 h-3 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                  <span className="text-blue-600 font-semibold">Saving...</span>
                </>
              )}
              {saveStatus === 'saved' && (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700 font-semibold">Saved</span>
                </>
              )}
              {saveStatus === 'error' && (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                  <span className="text-rose-700 font-semibold">Network Error — Retrying</span>
                </>
              )}
              {saveStatus === 'idle' && (
                <>
                  <div className="w-2 h-2 rounded-full bg-slate-400" />
                  <span className="text-slate-500">Draft Status</span>
                </>
              )}
            </div>

            {/* Export Excel Button */}
            <button
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors shadow-sm cursor-pointer"
              title="Download Excel Template for this subject"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>Export Excel</span>
            </button>

            {/* Import Excel Button */}
            {!isLocked && (
              <button
                onClick={handleOpenImportModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition-colors shadow-sm cursor-pointer"
                title="Upload evaluated marks from Excel"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                <span>Import Excel</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-5xl mx-auto px-4 pt-6 space-y-5">
        {/* UNIVERSAL STUDENT SEARCH BAR (STAFF & INCHARGE) */}
        <div
          ref={universalSearchContainerRef}
          className="relative z-20 bg-white border border-slate-200 rounded-2xl p-3.5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <label
              htmlFor="universal-student-search-input"
              className="text-xs font-bold text-slate-700 flex items-center gap-1.5"
            >
              <Search className="w-3.5 h-3.5 text-blue-600" />
              <span>Universal Student Search</span>
            </label>
            <span className="text-[11px] font-mono text-slate-500">
              {universalQuery.trim()
                ? `${universalSearchResults.totalMatches} match${universalSearchResults.totalMatches === 1 ? '' : 'es'}`
                : `${universalSearchIndex.length} students indexed`}
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              id="universal-student-search-input"
              type="text"
              value={universalQuery}
              onFocus={() => {
                if (universalQuery.trim()) setUniversalDropdownOpen(true);
              }}
              onChange={(e) => {
                const next = e.target.value;
                setUniversalQuery(next);
                setActiveSuggestionIdx(0);
                setUniversalDropdownOpen(next.trim().length > 0);
              }}
              onKeyDown={(e) => {
                const list = universalSearchResults.matches;
                if (e.key === 'Escape') {
                  setUniversalDropdownOpen(false);
                  return;
                }
                if (!universalDropdownOpen || list.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveSuggestionIdx((prev) => Math.min(list.length - 1, prev + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveSuggestionIdx((prev) => Math.max(0, prev - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const chosen = list[activeSuggestionIdx] || list[0];
                  if (chosen) handleSelectUniversalStudent(chosen);
                }
              }}
              placeholder="Search by Roll No., Last 6 Digits, Partial Roll, or Student Name..."
              autoComplete="off"
              className="w-full pl-10 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
            {universalQuery && (
              <button
                type="button"
                onClick={() => {
                  setUniversalQuery('');
                  setUniversalDropdownOpen(false);
                }}
                aria-label="Clear student search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Live Instant Suggestions Dropdown */}
            {universalDropdownOpen && universalQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-30">
                {universalSearchResults.matches.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-slate-500 text-center">
                    No matching students found for &ldquo;{universalQuery.trim()}&rdquo;.
                  </div>
                ) : (
                  <>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {universalSearchResults.matches.map((item, idx) => {
                        const isKeyboardActive = idx === activeSuggestionIdx;
                        const isInActiveSubject =
                          item.subject.toUpperCase() === activeSubject.trim().toUpperCase();
                        const existingInput = isInActiveSubject ? inputMap[item.studentId] : undefined;
                        const statusText = !isInActiveSubject
                          ? `Switch to ${item.subject}`
                          : !existingInput
                            ? 'Pending'
                            : !existingInput.isPresent
                              ? 'Absent'
                              : existingInput.marks !== ''
                                ? `Marks: ${existingInput.marks}`
                                : 'Pending';

                        return (
                          <button
                            key={item.key}
                            type="button"
                            onMouseEnter={() => setActiveSuggestionIdx(idx)}
                            onClick={() => handleSelectUniversalStudent(item)}
                            className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                              isKeyboardActive ? 'bg-blue-50' : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {item.studentName}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-blue-700">
                                  {item.rollNumber}
                                </span>
                                {assignedSubjects.length > 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-700">
                                    {item.subject}
                                  </span>
                                )}
                              </div>
                              {item.fatherName && (
                                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                  Father&apos;s Name: {item.fatherName}
                                </div>
                              )}
                            </div>

                            <span className="shrink-0 text-[11px] font-mono font-semibold text-slate-500">
                              {statusText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="px-3.5 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <span>
                        {universalSearchResults.totalMatches > universalSearchResults.matches.length
                          ? `Showing top ${universalSearchResults.matches.length} of ${universalSearchResults.totalMatches} matches — type more to narrow`
                          : `${universalSearchResults.totalMatches} matching record${universalSearchResults.totalMatches === 1 ? '' : 's'}`}
                      </span>
                      <span>Click a student to open record</span>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {selectedUniversalStudent && (
            <div className="mt-2.5 px-3 py-2 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-blue-900">
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  Selected: <strong>{selectedUniversalStudent.studentName}</strong>{' '}
                  <span className="font-mono font-bold">({selectedUniversalStudent.rollNumber})</span>
                  {assignedSubjects.length > 1 ? ` • ${selectedUniversalStudent.subject}` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectUniversalStudent(selectedUniversalStudent)}
                  className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                >
                  Jump to Row
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedUniversalStudent(null);
                    setHighlightedStudentId(null);
                  }}
                  aria-label="Dismiss selected student"
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* PERSONALIZED WELCOME BANNER (UPGRADE 04 REQUIREMENT) */}
        <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 rounded-2xl p-5 text-white shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/15 text-blue-100 backdrop-blur-sm mb-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              <span>Assigned Subject In-Charge</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              Welcome Back, {inchargeDisplayName || 'In-Charge'}!
            </h2>
            <p className="text-xs text-blue-100/90 mt-1">
              {examSubTitle} • <span className="font-mono font-semibold">{paperLabel}</span>
            </p>
          </div>

          <div className="shrink-0 self-stretch sm:self-auto flex items-center justify-end">
            {isLocked ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-100 px-3.5 py-1.5 rounded-xl bg-rose-600/80 border border-rose-400/40 shadow-sm">
                <Lock className="w-4 h-4" />
                {assignedSubjects.length > 1
                  ? `Locked (${activeSubject})`
                  : 'Final Submitted & Locked'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-100 px-3.5 py-1.5 rounded-xl bg-emerald-600/80 border border-emerald-400/40 shadow-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-200" />
                {assignedSubjects.length > 1
                  ? `Open (${activeSubject})`
                  : 'Open for Evaluation'}
              </span>
            )}
          </div>
        </div>

        {/* PROMINENT INCHARGE & ALLOTTED SUBJECTS HEADER CARD */}
        <div className="bg-white border-t-8 border-t-blue-600 border-x border-b border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] uppercase tracking-wider font-extrabold text-blue-600 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Authorized Examination Evaluation</span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight mt-1">
                Evaluation Roster for {inchargeDisplayName}
              </h3>
              <p className="text-xs text-slate-500 font-medium mt-1">
                Active Subject: <strong className="text-blue-700 font-bold">{activeSubject}</strong> • Roster Count: <span className="font-mono font-bold text-slate-800">{candidates.length} candidates</span>
              </p>
            </div>
          </div>

          {/* Allotted Subjects Selector Tabs */}
          <div className="pt-3 border-t border-slate-100">
            <div className="text-xs font-bold text-slate-700 mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-blue-600" />
                Allotted Subjects for this Incharge ({assignedSubjects.length}):
              </span>
              <span className="text-[11px] text-slate-400 font-normal">
                Click a subject tab below to switch student marks entry
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {assignedSubjects.map((asgn) => {
                const isSelected = asgn.subjectName.toUpperCase() === activeSubject.toUpperCase();
                const count = subjectCandidateCounts[asgn.subjectName.toUpperCase()] ?? asgn.studentCount ?? 0;
                const subjLocked = practicalForm
                  ? isPracticalFormSubjectLocked(practicalForm, asgn)
                  : Boolean(assignment?.isLocked || assignment?.status === 'Final Submitted');
                const subjUnlocked = practicalForm
                  ? isSubjectAdminUnlocked(practicalForm, asgn)
                  : false;
                return (
                  <button
                    key={asgn.subjectName}
                    type="button"
                    onClick={() => handleSwitchSubject(asgn.subjectName)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30 ring-2 ring-blue-600 ring-offset-2'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {subjLocked ? (
                      <Lock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-rose-200' : 'text-rose-500'
                        }`}
                        aria-label="Locked"
                      />
                    ) : subjUnlocked ? (
                      <Unlock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-amber-200' : 'text-amber-600'
                        }`}
                        aria-label="Unlocked by Admin"
                      />
                    ) : null}
                    <span>{asgn.subjectName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        isSelected ? 'bg-blue-800 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {count} Candidates
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Subject Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">Active Subject:</span>
              <strong className="text-sm text-blue-700 font-bold">{activeSubject}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Maximum Marks:</span>
              <strong className="text-base text-slate-900 font-mono">{maxMarks}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Format:</span>
              <strong className="text-slate-700 font-medium">
                {allowDecimals ? 'Decimals Allowed' : 'Integers Only'}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block">Allotted Candidates:</span>
              <strong className="text-slate-900 font-mono font-bold">{candidates.length}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Saved / Absent:</span>
              <strong className="text-emerald-700 font-mono font-bold">
                {evaluatedCount} / {absentCount}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block">Pending Students:</span>
              <strong className="text-amber-700 font-mono font-bold">
                {pendingCount} / {candidates.length}
              </strong>
            </div>
          </div>
        </div>

        {isAdminUnlocked && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2 shadow-sm">
            <Unlock className="w-5 h-5 text-amber-600 shrink-0" />
            <span className="font-semibold">
              Marks Unlocked for {activeSubject} by Administration
              {(activeSubjectLockEntry?.entry.unlockedAt || practicalForm?.lastUnlockedAt)
                ? ` on ${new Date(
                    activeSubjectLockEntry?.entry.unlockedAt || practicalForm?.lastUnlockedAt || ''
                  ).toLocaleString()}`
                : ''}
              . You may correct marks for {activeSubject} and click Final Submit &amp; Lock again.
            </span>
          </div>
        )}

        {submittedSuccess && isLocked && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2 shadow-sm">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="font-semibold">
              Practical marks for {activeSubject} have been finalized, saved, and locked successfully!
            </span>
          </div>
        )}

        {isLocked && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <Lock className="w-5 h-5 text-rose-600 shrink-0" />
            <span className="font-semibold">
              Marks for <strong>{activeSubject}</strong> have been finalized and locked
              {(activeSubjectLockEntry?.entry.submittedAt || practicalForm?.finalSubmittedAt)
                ? ` (${new Date(
                    activeSubjectLockEntry?.entry.submittedAt || practicalForm?.finalSubmittedAt || ''
                  ).toLocaleString()})`
                : ''}
              . Marks for {activeSubject} are read-only unless unlocked by College Administration.
            </span>
          </div>
        )}

        {/* INCHARGE MARKS ENTRY TABLE (EXACT 5 COLUMNS) */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden p-5 space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder={`Search in ${activeSubject} by roll or student name...`}
                className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-500"
              />
            </div>

            {!isLocked && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveDraftToFirestore(undefined, { isManual: true })}
                  disabled={saveStatus === 'saving'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition-all shadow-sm cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>

                <button
                  type="button"
                  onClick={handleFinalSubmit}
                  disabled={submitting || pendingCount > 0}
                  className="inline-flex items-center gap-1.5 px-6 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/30 disabled:opacity-50 transition-all"
                  title={pendingCount > 0 ? `Please record marks or mark Absent for all ${pendingCount} pending candidates` : 'Final Submit'}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Final Submit & Lock</span>
                </button>
              </div>
            )}
          </div>

          {/* SIMPLIFIED 5-COLUMN TABLE */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold uppercase text-[11px] tracking-wider">
                <tr>
                  <th className="py-3 px-3 w-16 text-center">1. SN.</th>
                  <th className="py-3 px-4 w-36">2. ROLL NO.</th>
                  <th className="py-3 px-4">3. NAME OF STUDENT</th>
                  <th className="py-3 px-4 w-40 text-center">4. MARKS</th>
                  <th className="py-3 px-4 w-32 text-center">5. STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-sans">
                {filteredCandidates.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      No candidates found matching search for {activeSubject}.
                    </td>
                  </tr>
                ) : (
                  filteredCandidates.map((c, idx) => {
                    const inp = inputMap[c.studentId] || { marks: '', isPresent: true, remarks: '' };
                    const isPresent = inp.isPresent;
                    const hasMark = isPresent && inp.marks !== '' && !isNaN(Number(inp.marks));
                    const isHighlighted = highlightedStudentId === c.studentId;

                    return (
                      <tr
                        key={c.studentId}
                        ref={(el) => {
                          candidateRowRefs.current[c.studentId] = el;
                        }}
                        className={
                          isHighlighted
                            ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-500 transition-colors'
                            : !isPresent
                              ? 'bg-rose-50/50'
                              : 'hover:bg-slate-50/80 transition-colors'
                        }
                      >
                        {/* 1. SN. */}
                        <td className="py-3 px-3 text-center font-mono text-slate-400 font-medium">
                          {idx + 1}
                        </td>

                        {/* 2. ROLL NO. */}
                        <td className="py-3 px-4 font-mono font-bold text-slate-900">
                          {c.rollNumber}
                        </td>

                        {/* 3. NAME OF STUDENT (with Father's Name directly below) */}
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 leading-snug flex items-center gap-2">
                            <span>{c.studentName}</span>
                            {isHighlighted && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold">
                                Selected
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                            {c.fatherName ? `Father's Name: ${c.fatherName}` : "Father's Name: —"}
                          </div>
                        </td>

                        {/* 4. MARKS (Editable Input Box) */}
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <input
                              ref={(el) => {
                                candidateInputRefs.current[c.studentId] = el;
                              }}
                              type="number"
                              step={allowDecimals ? '0.1' : '1'}
                              min={0}
                              max={maxMarks}
                              disabled={isLocked || !isPresent}
                              value={inp.marks}
                              onChange={(e) => handleMarkChange(c.studentId, e.target.value)}
                              placeholder={isPresent ? '0' : 'ABS'}
                              className={`w-20 py-1.5 px-2 text-center font-mono font-bold text-xs rounded-lg border transition-all ${
                                !isPresent
                                  ? 'bg-rose-100 border-rose-300 text-rose-700 font-black cursor-not-allowed'
                                  : 'bg-white border-slate-300 text-slate-900 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100'
                              }`}
                            />
                            {!isLocked && (
                              <button
                                type="button"
                                onClick={() => handleAttendanceToggle(c.studentId)}
                                title={isPresent ? 'Click to mark candidate Absent' : 'Click to mark candidate Present'}
                                className={`px-2 py-1 text-[10px] font-bold rounded-md border transition-all ${
                                  !isPresent
                                    ? 'bg-rose-200 text-rose-800 border-rose-300'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-200'
                                }`}
                              >
                                {!isPresent ? 'ABS' : 'AB?'}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 5. STATUS (Pending, Saved, or Submitted) */}
                        <td className="py-3 px-4 text-center">
                          {isLocked ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                              <Lock className="w-3 h-3" /> Submitted
                            </span>
                          ) : !isPresent ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              Absent
                            </span>
                          ) : hasMark ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Saved
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              <Clock className="w-3 h-3 text-amber-500" /> Pending
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* ==================== EXCEL IMPORT MODAL ==================== */}
      {showImportModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Import Evaluated Marks from Excel
                  </h3>
                  <p className="text-xs text-slate-500">
                    Active Subject: <strong className="text-blue-600 font-bold">{activeSubject}</strong> • Max Marks: {maxMarks}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Instructions */}
              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl text-blue-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />
                  Excel Import Verification & Safety Rules:
                </p>
                <ul className="list-disc list-inside text-[11px] text-blue-800 space-y-0.5">
                  <li>Upload the Excel template previously exported for <strong>{activeSubject}</strong>.</li>
                  <li>Matching uses stable roll numbers against the active subject roster.</li>
                  <li>Only the <strong>MARKS</strong> field is updated; student identities are never overwritten.</li>
                </ul>
              </div>

              {/* Upload Input Area */}
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-6 text-center cursor-pointer bg-slate-50 hover:bg-blue-50/30 transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx, .xls"
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <FileSpreadsheet className="w-10 h-10 text-blue-600 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-800">
                  {importFile ? importFile.name : 'Click to browse or drop evaluated Excel file (.xlsx)'}
                </p>
                <span className="text-[11px] text-slate-400 block mt-1">
                  Supports standard Excel format exported from this portal
                </span>
              </div>

              {parsingImport && (
                <div className="flex items-center justify-center gap-2 py-4 text-slate-600">
                  <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                  <span className="font-semibold">Validating Excel rows and marks constraints...</span>
                </div>
              )}

              {importMismatchError && (
                <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-rose-900">
                    <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                    <span>Upload Rejected – File Mismatch</span>
                  </div>
                  <p className="text-xs leading-relaxed">{importMismatchError}</p>
                </div>
              )}

              {importSuccessAlert && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 flex items-center gap-2 font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>{importSuccessAlert}</span>
                </div>
              )}

              {/* Preview Stats Strip */}
              {importStats.totalRows > 0 && !importMismatchError && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                    <div className="p-2.5 bg-slate-100 rounded-xl">
                      <span className="text-slate-500 block text-[10px]">Total Rows</span>
                      <strong className="text-sm font-bold text-slate-800">{importStats.totalRows}</strong>
                    </div>
                    <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <span className="text-emerald-700 block text-[10px]">Valid Marks</span>
                      <strong className="text-sm font-bold text-emerald-700">{importStats.validRows}</strong>
                    </div>
                    <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                      <span className="text-blue-700 block text-[10px]">New Entries</span>
                      <strong className="text-sm font-bold text-blue-700">{importStats.newCount}</strong>
                    </div>
                    <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl">
                      <span className="text-indigo-700 block text-[10px]">Updated</span>
                      <strong className="text-sm font-bold text-indigo-700">{importStats.updatedCount}</strong>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                      <span className="text-slate-600 block text-[10px]">Unchanged</span>
                      <strong className="text-sm font-bold text-slate-700">{importStats.skippedCount}</strong>
                    </div>
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl">
                      <span className="text-rose-700 block text-[10px]">Issues / Rejected</span>
                      <strong className="text-sm font-bold text-rose-700">{importStats.invalidRows}</strong>
                    </div>
                  </div>

                  {/* Errors Table if any */}
                  {importStats.errors.length > 0 && (
                    <div className="border border-rose-200 rounded-xl p-3 bg-rose-50/50 space-y-2">
                      <div className="font-bold text-rose-900 flex items-center justify-between text-xs">
                        <span>Row-wise Validation Issues ({importStats.errors.length}):</span>
                        <span className="text-[11px] text-rose-600 font-normal">
                          Only valid rows ({importStats.validRows}) will be imported
                        </span>
                      </div>
                      <div className="max-h-44 overflow-y-auto space-y-1">
                        {importStats.errors.map((err, i) => (
                          <div key={i} className="text-[11px] text-rose-800 bg-white p-2 rounded-lg border border-rose-200 flex items-start gap-2">
                            <span className="font-mono font-bold shrink-0">Row {err.rowNumber}:</span>
                            <span className="font-mono shrink-0">[{err.rollNumber}]</span>
                            {err.studentName && <span className="font-semibold shrink-0">({err.studentName})</span>}
                            <span className="flex-1 text-rose-700">{err.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importStats.validRows === 0 || importingToDb || !!importMismatchError}
                className="inline-flex items-center gap-1.5 px-6 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/30 disabled:opacity-50 transition-all cursor-pointer"
              >
                {importingToDb ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Saving Marks...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Confirm & Save {importStats.validRows} Marks</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
