import React, { useState, useEffect } from 'react';
import {
  Award,
  Save,
  Users,
  Search,
  Filter,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  Lock,
  Unlock,
  RotateCcw,
  Check,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  SlidersHorizontal,
  History,
  X,
  Link2,
  Copy,
  Eye,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  PracticalForm,
  PracticalFormSubjectAssignment,
  FormEnrollment,
  MarksRecord,
  Student,
  Department,
  AdminProfile,
} from '../types';
import {
  getFormEnrollments,
  getFormMarks,
  saveSingleMark,
  saveBulkMarks,
  resetFormMarks,
  enrollStudentsInForm,
  removeStudentFromForm,
  updatePracticalForm,
  unlockFormMarksAsAdmin,
  isPracticalFormMarksLocked,
  isPracticalFormSubjectLocked,
  isSubjectAdminUnlocked,
  hasAnyLockedOrUnlockedSubjects,
  getLockedSubjectsSummary,
  getFormActiveSubjects,
  resolveSubjectLockKey,
  getStudents,
  calculateResultStatus,
  subscribeToFormMarks,
} from '../services/collegeService';
import { exportSingleFormExcel } from '../lib/collegeExport';

interface MarksModuleProps {
  forms: PracticalForm[];
  departments: Department[];
  selectedFormId?: string;
  admin?: AdminProfile | null;
  onRefresh: () => void;
  onOpenPublicPreview?: (token: string) => void;
  onOpenExaminerLinks?: () => void;
}

export const MarksModule: React.FC<MarksModuleProps> = ({
  forms,
  departments,
  selectedFormId,
  admin,
  onRefresh,
  onOpenPublicPreview,
  onOpenExaminerLinks,
}) => {
  const [activeFormId, setActiveFormId] = useState(selectedFormId || forms[0]?.id || '');
  const [mode, setMode] = useState<'bulk' | 'individual' | 'enrollment'>('bulk');
  const [enrollments, setEnrollments] = useState<FormEnrollment[]>([]);
  const [marksList, setMarksList] = useState<MarksRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Bulk input state map: studentId -> { marks: string; isPresent: boolean; remarks: string }
  const [inputMap, setInputMap] = useState<
    Record<string, { marks: string; isPresent: boolean; remarks: string }>
  >({});

  // Individual entry search
  const [indivSearch, setIndivSearch] = useState('');
  const [selectedIndivStudent, setSelectedIndivStudent] = useState<FormEnrollment | null>(null);
  const [indivMarks, setIndivMarks] = useState('');
  const [indivPresent, setIndivPresent] = useState(true);
  const [indivRemarks, setIndivRemarks] = useState('');

  // Bulk filtering and pagination
  const [tableSearch, setTableSearch] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState<'ALL' | 'PRESENT' | 'ABSENT' | 'PENDING'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 25;

  // Student Enrollment Manager state
  const [allCollegeStudents, setAllCollegeStudents] = useState<Student[]>([]);
  const [enrolSearch, setEnrolSearch] = useState('');
  const [selectedToEnrol, setSelectedToEnrol] = useState<Set<string>>(new Set());

  // Subject filter for multi-subject practical forms
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');

  // Admin Marks Unlock Modal & History state
  const [unlockTargetForm, setUnlockTargetForm] = useState<PracticalForm | null>(null);
  const [unlockTargetChoice, setUnlockTargetChoice] = useState<string>('__ALL__');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockSuccessMsg, setUnlockSuccessMsg] = useState<string | null>(null);
  const [showUnlockHistory, setShowUnlockHistory] = useState(false);

  const currentForm = forms.find((f) => f.id === activeFormId);
  const currentActiveSubjects = currentForm ? getFormActiveSubjects(currentForm) : [];
  const currentLockSummary = getLockedSubjectsSummary(currentForm);
  const isCurrentFormLocked = isPracticalFormMarksLocked(currentForm);
  const selectedSubjectAssignment =
    selectedSubject !== 'ALL'
      ? currentActiveSubjects.find(
          (s) => s.subjectName.trim().toUpperCase() === selectedSubject.trim().toUpperCase()
        )
      : undefined;
  const isSelectedSubjectLocked =
    selectedSubject !== 'ALL'
      ? isPracticalFormSubjectLocked(currentForm, selectedSubjectAssignment || selectedSubject)
      : isCurrentFormLocked;
  const isSelectedSubjectUnlocked =
    selectedSubject !== 'ALL'
      ? isSubjectAdminUnlocked(currentForm, selectedSubjectAssignment || selectedSubject)
      : Boolean(
          currentForm &&
            !isCurrentFormLocked &&
            (currentForm.marksLockStatus === 'unlocked' || currentLockSummary.unlockedCount > 0)
        );
  const isCurrentFormUnlocked = isSelectedSubjectUnlocked;
  const submittedOrUnlockedForms = forms.filter(
    (f) => isPracticalFormMarksLocked(f) || hasAnyLockedOrUnlockedSubjects(f)
  );

  const getEnrollmentSubject = (enr: Pick<FormEnrollment, 'subject'>): string =>
    (enr.subject || currentForm?.subjectName || '').trim().toUpperCase();

  const isEnrollmentSubjectLocked = (enr: Pick<FormEnrollment, 'subject'>): boolean => {
    if (!currentForm) return false;
    const subj = getEnrollmentSubject(enr);
    return isPracticalFormSubjectLocked(currentForm, subj || currentForm.subjectName);
  };

  useEffect(() => {
    if (!forms.some((f) => f.id === activeFormId)) {
      if (forms.length > 0) {
        setActiveFormId(forms[0].id);
      }
    }
  }, [forms, activeFormId]);

  useEffect(() => {
    setSelectedSubject('ALL');
    setSelectedIndivStudent(null);
    setCurrentPage(1);
  }, [activeFormId]);

  const dirtyStudentIdsRef = React.useRef<Set<string>>(new Set());

  const rebuildInputMapFromData = (
    enrs: FormEnrollment[],
    mrks: MarksRecord[],
    preserveDirty = true
  ) => {
    setInputMap((prev) => {
      const map: Record<string, { marks: string; isPresent: boolean; remarks: string }> = {};
      const savedByStudentSubject = new Map<string, MarksRecord>();
      const savedByStudent = new Map<string, MarksRecord>();
      const savedByRollSubject = new Map<string, MarksRecord>();
      const savedByRoll = new Map<string, MarksRecord>();

      mrks.forEach((m) => {
        const mSubj = (m.subject || '').trim().toUpperCase();
        if (m.studentId) {
          savedByStudent.set(m.studentId, m);
          if (mSubj) savedByStudentSubject.set(`${m.studentId}__${mSubj}`, m);
        }
        if (m.rollNumber) {
          const rUpper = m.rollNumber.trim().toUpperCase();
          savedByRoll.set(rUpper, m);
          if (mSubj) savedByRollSubject.set(`${rUpper}__${mSubj}`, m);
        }
      });

      enrs.forEach((e) => {
        if (preserveDirty && dirtyStudentIdsRef.current.has(e.studentId) && prev[e.studentId]) {
          map[e.studentId] = prev[e.studentId];
          return;
        }
        const eSubj = (e.subject || currentForm?.subjectName || '').trim().toUpperCase();
        const rUpper = e.rollNumber.trim().toUpperCase();
        const saved =
          (eSubj ? savedByStudentSubject.get(`${e.studentId}__${eSubj}`) : undefined) ||
          (eSubj ? savedByRollSubject.get(`${rUpper}__${eSubj}`) : undefined) ||
          savedByStudent.get(e.studentId) ||
          savedByRoll.get(rUpper) ||
          (e.studentId ? savedByRoll.get(e.studentId.trim().toUpperCase()) : undefined);

        if (saved) {
          map[e.studentId] = {
            marks: saved.marksObtained !== null && saved.marksObtained !== undefined ? String(saved.marksObtained) : '',
            isPresent: saved.isPresent,
            remarks: saved.remarks || '',
          };
        } else {
          map[e.studentId] = {
            marks: '',
            isPresent: true,
            remarks: '',
          };
        }
      });
      return map;
    });
    if (!preserveDirty) {
      dirtyStudentIdsRef.current.clear();
      setHasUnsavedChanges(false);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!activeFormId) return;

    let active = true;
    setLoading(true);
    dirtyStudentIdsRef.current.clear();
    setHasUnsavedChanges(false);

    let currentEnrs: FormEnrollment[] = [];
    let currentMarks: MarksRecord[] = [];
    let enrollmentsLoaded = false;

    getFormEnrollments(activeFormId)
      .then((enrs) => {
        if (!active) return;
        enrollmentsLoaded = true;
        currentEnrs = enrs;
        setEnrollments(enrs);
        rebuildInputMapFromData(currentEnrs, currentMarks, false);
      })
      .catch((err: any) => {
        console.warn('Form enrollments fetch notice:', err?.message || err);
        if (active) setLoading(false);
      });

    const unsubMarks = subscribeToFormMarks(
      activeFormId,
      (mrks) => {
        if (!active) return;
        currentMarks = mrks;
        setMarksList(mrks);
        if (enrollmentsLoaded) {
          rebuildInputMapFromData(currentEnrs, currentMarks, true);
        }
      },
      undefined,
      (err: any) => console.warn('Form marks subscription notice:', err?.message || err)
    );

    return () => {
      active = false;
      unsubMarks();
    };
  }, [activeFormId]);

  // Bulk Mark Input Change with validation
  const handleBulkMarkChange = (enr: FormEnrollment, val: string) => {
    if (!currentForm || isEnrollmentSubjectLocked(enr)) return;
    const studentId = enr.studentId;

    // Check decimal configuration
    if (!currentForm.allowDecimals && val.includes('.')) {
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
      if (num > currentForm.maxMarks) {
        alert(`Marks cannot exceed maximum marks (${currentForm.maxMarks}).`);
        return;
      }
      if (num < 0) {
        alert('Marks cannot be negative.');
        return;
      }
    }

    dirtyStudentIdsRef.current.add(studentId);
    setInputMap((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || { isPresent: true, remarks: '' }),
        marks: val,
      },
    }));
    setHasUnsavedChanges(true);
  };

  const handleBulkAttendanceToggle = (enr: FormEnrollment) => {
    if (isEnrollmentSubjectLocked(enr)) return;
    const studentId = enr.studentId;
    dirtyStudentIdsRef.current.add(studentId);
    setInputMap((prev) => {
      const current = prev[studentId] || { marks: '', isPresent: true, remarks: '' };
      const nextPresent = !current.isPresent;
      return {
        ...prev,
        [studentId]: {
          ...current,
          isPresent: nextPresent,
          marks: nextPresent ? current.marks : '',
        },
      };
    });
    setHasUnsavedChanges(true);
  };

  const handleBulkRemarksChange = (enr: FormEnrollment, remarks: string) => {
    if (isEnrollmentSubjectLocked(enr)) return;
    const studentId = enr.studentId;
    dirtyStudentIdsRef.current.add(studentId);
    setInputMap((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || { marks: '', isPresent: true }),
        remarks,
      },
    }));
    setHasUnsavedChanges(true);
  };

  // Save Modified Bulk Marks (Dirty-Only)
  const handleSaveBulk = async () => {
    if (!currentForm || isSelectedSubjectLocked) return;

    try {
      setSaving(true);
      const minPass = currentForm.minPassingMarks ?? Math.round(currentForm.maxMarks * 0.33);
      const dirtyIds = Array.from(dirtyStudentIdsRef.current);

      if (dirtyIds.length === 0) {
        setHasUnsavedChanges(false);
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2000);
        return;
      }

      const dirtySet = new Set(dirtyIds);
      const targetEnrollments = enrollments.filter(
        (enr) => dirtySet.has(enr.studentId) && !isEnrollmentSubjectLocked(enr)
      );
      if (targetEnrollments.length === 0) {
        alert('All modified rows belong to locked subjects.');
        return;
      }

      const recordsToSave = targetEnrollments.map((enr) => {
        const input = inputMap[enr.studentId] || { marks: '', isPresent: true, remarks: '' };
        const numMarks = input.marks !== '' ? Number(input.marks) : null;
        const rowSubj = getEnrollmentSubject(enr);

        return {
          studentId: enr.studentId,
          rollNumber: enr.rollNumber,
          studentName: enr.studentName,
          subject: rowSubj || undefined,
          marksObtained: input.isPresent ? numMarks : null,
          isPresent: input.isPresent,
          remarks: input.remarks,
          minPassingMarks: minPass,
        };
      });

      const scopedSubj = selectedSubject !== 'ALL' ? selectedSubject : undefined;
      await saveBulkMarks(currentForm.id, recordsToSave, 'Administrator', scopedSubj);
      targetEnrollments.forEach((enr) => dirtyStudentIdsRef.current.delete(enr.studentId));
      setHasUnsavedChanges(dirtyStudentIdsRef.current.size > 0);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to save marks');
    } finally {
      setSaving(false);
    }
  };

  // Individual Mode Handlers
  const handleSelectIndivStudent = (enr: FormEnrollment) => {
    setSelectedIndivStudent(enr);
    const existing = inputMap[enr.studentId];
    if (existing) {
      setIndivMarks(existing.marks);
      setIndivPresent(existing.isPresent);
      setIndivRemarks(existing.remarks);
    } else {
      setIndivMarks('');
      setIndivPresent(true);
      setIndivRemarks('');
    }
  };

  const handleSaveIndividual = async () => {
    if (!currentForm || !selectedIndivStudent || isEnrollmentSubjectLocked(selectedIndivStudent)) return;

    const trimmedIndiv = indivMarks.trim();
    if (trimmedIndiv !== '' && /[eE+]/.test(trimmedIndiv)) {
      alert('Please enter a valid numeric mark.');
      return;
    }
    const numMarks = trimmedIndiv !== '' ? Number(trimmedIndiv) : null;

    if (numMarks !== null) {
      if (Number.isNaN(numMarks) || !Number.isFinite(numMarks)) {
        alert('Please enter a valid numeric mark.');
        return;
      }
      if (numMarks > currentForm.maxMarks) {
        alert(`Marks cannot exceed ${currentForm.maxMarks}`);
        return;
      }
      if (numMarks < 0) {
        alert('Marks cannot be negative.');
        return;
      }
      if (!currentForm.allowDecimals && trimmedIndiv.includes('.')) {
        alert('Decimals are not permitted.');
        return;
      }
    }

    try {
      setSaving(true);
      const minPass = currentForm.minPassingMarks ?? Math.round(currentForm.maxMarks * 0.33);
      const resStatus = calculateResultStatus(indivPresent ? numMarks : null, indivPresent, minPass);
      const subjName = getEnrollmentSubject(selectedIndivStudent);

      await saveSingleMark(
        {
          practicalFormId: currentForm.id,
          studentId: selectedIndivStudent.studentId,
          rollNumber: selectedIndivStudent.rollNumber,
          studentName: selectedIndivStudent.studentName,
          subject: subjName || undefined,
          marksObtained: indivPresent ? numMarks : null,
          isPresent: indivPresent,
          remarks: indivRemarks,
          resultStatus: resStatus,
          updatedBy: 'Administrator (Individual Mode)',
        },
        subjName || undefined
      );

      dirtyStudentIdsRef.current.delete(selectedIndivStudent.studentId);
      // Synchronize in inputMap immediately
      setInputMap((prev) => ({
        ...prev,
        [selectedIndivStudent.studentId]: {
          marks: indivMarks,
          isPresent: indivPresent,
          remarks: indivRemarks,
        },
      }));

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to save marks');
    } finally {
      setSaving(false);
    }
  };

  // Reset All Marks in Form (or active subject)
  const handleResetMarks = async () => {
    if (!currentForm || isSelectedSubjectLocked) return;
    if (selectedSubject === 'ALL' && currentLockSummary.lockedCount > 0) {
      alert(
        'One or more subjects in this form are locked. Please select a specific unlocked subject tab to reset only that subject, or unlock the locked subjects first.'
      );
      return;
    }

    const scopeLabel = selectedSubject !== 'ALL' ? `subject "${selectedSubject}" in ` : '';
    const ok = window.confirm(
      `Reset all marks in ${scopeLabel}"${currentForm.title}"?\nAll entered scores will be cleared. This action cannot be undone.`
    );
    if (!ok) return;

    try {
      await resetFormMarks(
        currentForm.id,
        selectedSubject !== 'ALL' ? selectedSubject : undefined
      );
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to reset marks');
    }
  };

  // Lock / Unlock Student List
  const handleToggleLock = async () => {
    if (!currentForm) return;
    const nextLocked = !currentForm.isStudentListLocked;
    try {
      await updatePracticalForm(currentForm.id, { isStudentListLocked: nextLocked });
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to update lock state');
    }
  };

  // Admin Unlock Submitted Marks Handlers
  const handleOpenUnlockModal = (
    form: PracticalForm,
    subjectTarget?: PracticalFormSubjectAssignment | string | null
  ) => {
    setActiveFormId(form.id);
    setUnlockError(null);
    const summary = getLockedSubjectsSummary(form);
    if (subjectTarget) {
      const key = resolveSubjectLockKey(subjectTarget, form);
      setUnlockTargetChoice(key);
    } else if (summary.lockedSubjects.length > 0) {
      setUnlockTargetChoice(resolveSubjectLockKey(summary.lockedSubjects[0], form));
    } else {
      setUnlockTargetChoice('__ALL__');
    }
    setUnlockTargetForm(form);
  };

  const handleConfirmAdminUnlock = async () => {
    if (!unlockTargetForm) return;
    const token =
      typeof window !== 'undefined' ? localStorage.getItem('admin_session_token') : null;

    if (!admin || !token) {
      setUnlockError('Authenticated Administrator session is required to unlock marks.');
      return;
    }

    const activeSubjs = getFormActiveSubjects(unlockTargetForm);
    const isUnlockAll = unlockTargetChoice === '__ALL__' || activeSubjs.length <= 1;
    const chosenSubj = !isUnlockAll
      ? activeSubjs.find((s) => resolveSubjectLockKey(s, unlockTargetForm) === unlockTargetChoice)
      : undefined;

    try {
      setUnlocking(true);
      setUnlockError(null);
      const res = await unlockFormMarksAsAdmin(
        unlockTargetForm.id,
        token,
        isUnlockAll
          ? { unlockAll: true }
          : chosenSubj
          ? {
              subjectKey: resolveSubjectLockKey(chosenSubj, unlockTargetForm),
              subjectId: chosenSubj.subjectId,
              subjectCode: chosenSubj.subjectCode,
              subjectName: chosenSubj.subjectName,
            }
          : { unlockAll: true }
      );
      if (!res.success) {
        setUnlockError(res.error || 'Failed to unlock marks editing.');
        return;
      }

      const unlockedTitle = unlockTargetForm.title;
      const unlockedLabel = chosenSubj ? ` (${chosenSubj.subjectName})` : '';
      setUnlockTargetForm(null);
      setUnlockSuccessMsg(
        `Marks unlocked for "${unlockedTitle}"${unlockedLabel}. Status changed to MARKS UNLOCKED while other subjects kept their existing lock status.`
      );
      setTimeout(() => setUnlockSuccessMsg(null), 4500);
      onRefresh();
    } catch (err: any) {
      setUnlockError(err?.message || 'Unexpected error while unlocking marks.');
    } finally {
      setUnlocking(false);
    }
  };

  // Open Enrollment Selector
  const handleOpenEnrollmentManager = async () => {
    setMode('enrollment');
    try {
      const all = await getStudents(currentForm?.departmentId);
      setAllCollegeStudents(all);
      // Pre-select already enrolled
      const enrolledIds = new Set(enrollments.map((e) => e.studentId));
      setSelectedToEnrol(enrolledIds);
    } catch (err) {
      console.error('Error fetching students for enrollment:', err);
    }
  };

  const handleToggleEnrolSelect = (studentId: string) => {
    setSelectedToEnrol((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleSelectAllEligible = () => {
    const allIds = new Set(allCollegeStudents.map((s) => s.id));
    setSelectedToEnrol(allIds);
  };

  const handleSaveEnrollments = async () => {
    if (!currentForm) return;
    try {
      setSaving(true);
      const selectedList = allCollegeStudents.filter((s) => selectedToEnrol.has(s.id));
      await enrollStudentsInForm(currentForm, selectedList);
      const freshEnrollments = await getFormEnrollments(currentForm.id);
      setEnrollments(freshEnrollments);
      rebuildInputMapFromData(freshEnrollments, marksList, true);
      setMode('bulk');
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to save enrollments');
    } finally {
      setSaving(false);
    }
  };

  // Filtered Table rows (subject-scoped when a specific subject tab is chosen)
  const subjectScopedEnrollments =
    selectedSubject === 'ALL'
      ? enrollments
      : enrollments.filter(
          (e) => getEnrollmentSubject(e) === selectedSubject.trim().toUpperCase()
        );

  const filteredEnrollments = subjectScopedEnrollments.filter((e) => {
    const matchesSearch =
      e.rollNumber.toLowerCase().includes(tableSearch.toLowerCase()) ||
      e.studentName.toLowerCase().includes(tableSearch.toLowerCase());

    const input = inputMap[e.studentId];
    let matchesAttendance = true;
    if (attendanceFilter === 'PRESENT') matchesAttendance = input?.isPresent === true && input.marks !== '';
    if (attendanceFilter === 'ABSENT') matchesAttendance = input?.isPresent === false;
    if (attendanceFilter === 'PENDING') matchesAttendance = input?.isPresent === true && input.marks === '';

    return matchesSearch && matchesAttendance;
  });

  const totalPages = Math.ceil(filteredEnrollments.length / pageSize) || 1;
  const paginatedRows = filteredEnrollments.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Compute live statistics (for current subject view or entire form)
  let evaluatedCount = 0;
  let absentCount = 0;
  let pendingCount = 0;

  subjectScopedEnrollments.forEach((e) => {
    const inp = inputMap[e.studentId];
    if (!inp) pendingCount++;
    else if (!inp.isPresent) absentCount++;
    else if (inp.marks !== '') evaluatedCount++;
    else pendingCount++;
  });

  return (
    <div className="space-y-6">
      {/* Top Form Selector & Controls */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="w-full lg:w-auto">
            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              Active Practical Examination Form:
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={activeFormId}
                onChange={(e) => setActiveFormId(e.target.value)}
                className="w-full sm:w-96 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {forms.map((f) => {
                  const locked = isPracticalFormMarksLocked(f);
                  const lockSummary = getLockedSubjectsSummary(f);
                  const unlocked = !locked && (f.marksLockStatus === 'unlocked' || lockSummary.unlockedCount > 0);
                  const statusLabel = locked
                    ? 'MARKS LOCKED'
                    : lockSummary.total > 1 && lockSummary.lockedCount > 0
                    ? `${lockSummary.lockedCount}/${lockSummary.total} SUBJ LOCKED`
                    : unlocked
                    ? 'MARKS UNLOCKED'
                    : f.status.toUpperCase();
                  return (
                    <option key={f.id} value={f.id}>
                      {f.subjectCode} — {f.title} ({statusLabel})
                    </option>
                  );
                })}
              </select>

              {(isSelectedSubjectLocked || currentLockSummary.lockedCount > 0) && currentForm && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenUnlockModal(
                      currentForm,
                      selectedSubjectAssignment ||
                        (selectedSubject !== 'ALL' ? selectedSubject : undefined)
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold uppercase tracking-wider bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 transition-all cursor-pointer shadow-sm"
                  title="Click to unlock marks editing for a subject or form"
                >
                  <Lock className="w-3.5 h-3.5 text-rose-400" />
                  <span>
                    {isSelectedSubjectLocked
                      ? 'MARKS LOCKED'
                      : `${currentLockSummary.lockedCount}/${currentLockSummary.total} LOCKED`}
                  </span>
                </button>
              )}

              {isCurrentFormUnlocked && currentForm && (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 shadow-sm"
                  title={
                    currentForm.lastUnlockedBy
                      ? `Unlocked by ${currentForm.lastUnlockedBy}`
                      : 'Unlocked by Administrator'
                  }
                >
                  <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>MARKS UNLOCKED</span>
                </span>
              )}

              {currentForm?.unlockHistory && currentForm.unlockHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnlockHistory((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
                >
                  <History className="w-3.5 h-3.5 text-amber-400" />
                  <span>Unlock History ({currentForm.unlockHistory.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setMode('bulk')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'bulk'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Mode B: Bulk Entry
              </button>
              <button
                onClick={() => setMode('individual')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'individual'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Mode A: Individual Search
              </button>
              <button
                onClick={handleOpenEnrollmentManager}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'enrollment'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Student Roster ({enrollments.length})
              </button>
            </div>

            {currentForm && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/?token=${currentForm.token}`;
                    navigator.clipboard.writeText(url);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                  title="Copy public examiner marks entry link for this form"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                  )}
                  <span>{copiedLink ? 'Link Copied' : 'Examiner Link'}</span>
                </button>

                {onOpenPublicPreview && (
                  <button
                    type="button"
                    onClick={() => onOpenPublicPreview(currentForm.token)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-600/15 hover:bg-blue-600/25 text-blue-300 border border-blue-500/30 transition-colors cursor-pointer"
                    title="Open public examiner marks entry view"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Examiner View</span>
                  </button>
                )}

                {onOpenExaminerLinks && (
                  <button
                    type="button"
                    onClick={onOpenExaminerLinks}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
                    title="Manage all Verify & Examiner Links in Practical Forms"
                  >
                    <Link2 className="w-3.5 h-3.5 text-blue-400" />
                    <span>All Links</span>
                  </button>
                )}

                <button
                  onClick={() => exportSingleFormExcel(currentForm, enrollments, marksList)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer"
                  title="Export Form Marksheet to Excel"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  <span>Export Sheet</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Multi-Subject Independent Lock Filter Bar */}
        {currentForm && currentActiveSubjects.length > 1 && (
          <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Subjects ({currentActiveSubjects.length}):
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedSubject('ALL');
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                selectedSubject === 'ALL'
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              All Subjects ({enrollments.length})
            </button>
            {currentActiveSubjects.map((subj) => {
              const subjUpper = subj.subjectName.trim().toUpperCase();
              const isSelected = selectedSubject.trim().toUpperCase() === subjUpper;
              const subjLocked = isPracticalFormSubjectLocked(currentForm, subj);
              const subjUnlocked = isSubjectAdminUnlocked(currentForm, subj);
              const count = enrollments.filter(
                (e) => getEnrollmentSubject(e) === subjUpper
              ).length;
              return (
                <div
                  key={subjUpper}
                  className={`inline-flex items-center rounded-lg border text-[11px] font-bold overflow-hidden ${
                    isSelected
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubject(subjUpper);
                      setCurrentPage(1);
                    }}
                    className="px-2.5 py-1 inline-flex items-center gap-1.5 hover:text-white cursor-pointer"
                  >
                    {subjLocked ? (
                      <Lock className="w-3 h-3 text-rose-400 shrink-0" />
                    ) : subjUnlocked ? (
                      <Unlock className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : null}
                    <span>{subjUpper}</span>
                    <span className="font-mono text-[10px] opacity-75">({count})</span>
                  </button>
                  {subjLocked && (
                    <button
                      type="button"
                      onClick={() => handleOpenUnlockModal(currentForm, subj)}
                      className="px-2 py-1 bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border-l border-rose-500/30 text-[10px] uppercase cursor-pointer"
                      title={`Unlock ${subjUpper} only`}
                    >
                      Unlock
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* All Finally Submitted / Unlocked Forms Status Strip */}
        {submittedOrUnlockedForms.length > 0 && (
          <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
              Submitted Forms Status:
            </span>
            {submittedOrUnlockedForms.map((f) => {
              const locked = isPracticalFormMarksLocked(f);
              const summary = getLockedSubjectsSummary(f);
              const hasPartialLocks = !locked && summary.lockedCount > 0;
              const isSelected = f.id === currentForm?.id;
              return (
                <div
                  key={f.id}
                  className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border text-xs transition-all ${
                    isSelected
                      ? 'bg-slate-800/90 border-slate-600 text-slate-100'
                      : 'bg-slate-950/70 border-slate-800 text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveFormId(f.id)}
                    className="font-medium hover:text-white cursor-pointer truncate max-w-[200px]"
                    title={f.title}
                  >
                    {f.subjectCode} — {f.title}
                  </button>
                  {locked || hasPartialLocks ? (
                    <button
                      type="button"
                      onClick={() => handleOpenUnlockModal(f)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 cursor-pointer"
                      title="Click to unlock locked subject(s)"
                    >
                      <Lock className="w-3 h-3" />
                      <span>
                        {locked
                          ? 'MARKS LOCKED'
                          : `${summary.lockedCount}/${summary.total} LOCKED`}
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      <Unlock className="w-3 h-3" />
                      <span>MARKS UNLOCKED</span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Admin Unlock History Drawer */}
        {showUnlockHistory && currentForm?.unlockHistory && currentForm.unlockHistory.length > 0 && (
          <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300">
              <span className="flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-400" />
                Admin Unlock History — {currentForm.title}
              </span>
              <button
                type="button"
                onClick={() => setShowUnlockHistory(false)}
                className="text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {[...currentForm.unlockHistory].reverse().map((entry, idx) => (
                <div
                  key={`${entry.unlockedAt}_${idx}`}
                  className="text-[11px] text-slate-400 bg-slate-900/70 px-3 py-1.5 rounded-lg border border-slate-800/80 flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    Unlocked by <strong className="text-slate-200">{entry.unlockedBy}</strong>
                    {entry.unlockScope === 'subject' && entry.subjectName
                      ? ` • Subject: ${entry.subjectName}`
                      : entry.unlockScope === 'form'
                      ? ' • Scope: Entire Form'
                      : ''}
                    {entry.previousSubmittedBy ? ` (previously submitted by ${entry.previousSubmittedBy})` : ''}
                  </span>
                  <span className="font-mono text-slate-500">
                    {new Date(entry.unlockedAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Summary Statistics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
        <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl">
          <span className="text-[10px] uppercase font-bold text-slate-500 block">Enrolled Candidates</span>
          <strong className="text-base font-bold text-slate-100 font-mono">{subjectScopedEnrollments.length}</strong>
        </div>
        <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl">
          <span className="text-[10px] uppercase font-bold text-emerald-400 block">Marks Recorded</span>
          <strong className="text-base font-bold text-emerald-300 font-mono">{evaluatedCount}</strong>
        </div>
        <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl">
          <span className="text-[10px] uppercase font-bold text-rose-400 block">Marked Absent</span>
          <strong className="text-base font-bold text-rose-300 font-mono">{absentCount}</strong>
        </div>
        <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl">
          <span className="text-[10px] uppercase font-bold text-amber-400 block">Pending Entries</span>
          <strong className="text-base font-bold text-amber-300 font-mono">{pendingCount}</strong>
        </div>
      </div>

      {unlockSuccessMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
          <Unlock className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{unlockSuccessMsg}</span>
        </div>
      )}

      {isSelectedSubjectLocked && currentForm && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong>
                {selectedSubject !== 'ALL' ? `${selectedSubject} MARKS LOCKED` : 'MARKS LOCKED'}
              </strong>
              {currentForm.finalSubmittedBy ? ` — Final submitted by ${currentForm.finalSubmittedBy}` : ''}
              {currentForm.finalSubmittedAt
                ? ` on ${new Date(currentForm.finalSubmittedAt).toLocaleString()}`
                : ''}
              . Marks editing is locked until unlocked by Admin.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              handleOpenUnlockModal(
                currentForm,
                selectedSubjectAssignment ||
                  (selectedSubject !== 'ALL' ? selectedSubject : undefined)
              )
            }
            className="px-3 py-1 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
          >
            Click to Unlock
          </button>
        </div>
      )}

      {saveSuccess && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Evaluation marks saved and synchronized across both modes.</span>
        </div>
      )}

      {/* MODE B: BULK MARKS ENTRY */}
      {mode === 'bulk' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search candidates in this form..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={attendanceFilter}
                onChange={(e) => {
                  setAttendanceFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All Status</option>
                <option value="PRESENT">Present (Marks Entered)</option>
                <option value="ABSENT">Absent</option>
                <option value="PENDING">Pending Entry</option>
              </select>

              <button
                onClick={handleSaveBulk}
                disabled={saving || isSelectedSubjectLocked}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  hasUnsavedChanges
                    ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/25 animate-pulse'
                    : 'bg-blue-600 hover:bg-blue-500 shadow-blue-600/25'
                }`}
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : hasUnsavedChanges ? 'Save Unsaved Changes' : 'Save All Marks'}</span>
              </button>

              <button
                onClick={handleResetMarks}
                disabled={isSelectedSubjectLocked}
                className="p-2 text-slate-400 hover:text-rose-400 rounded-xl hover:bg-rose-500/10 border border-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                title={
                  selectedSubject !== 'ALL'
                    ? `Reset marks for ${selectedSubject}`
                    : 'Reset all marks in this form'
                }
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Bulk Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="py-3 px-3 w-10 text-center">#</th>
                    <th className="py-3 px-3 w-28">Roll Number</th>
                    <th className="py-3 px-3">Student Name</th>
                    <th className="py-3 px-3 w-24 text-center">Attendance</th>
                    <th className="py-3 px-2 w-20 text-center">Max Marks</th>
                    <th className="py-3 px-2 w-20 text-center">Min Pass</th>
                    <th className="py-3 px-3 w-32 text-center">Obtained Marks</th>
                    <th className="py-3 px-3 w-24 text-center">Result Status</th>
                    <th className="py-3 px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-sans">
                  {paginatedRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400">
                        <Users className="w-8 h-8 mx-auto text-slate-600 mb-2" />
                        <p className="text-sm font-medium">No candidates in this form</p>
                        <p className="text-xs text-slate-500">
                          Click "Student Roster" to verify and enroll candidates.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    paginatedRows.map((enr, idx) => {
                      const input = inputMap[enr.studentId] || { marks: '', isPresent: true, remarks: '' };
                      const isPresent = input.isPresent;
                      const minPass = currentForm?.minPassingMarks ?? Math.round((currentForm?.maxMarks || 50) * 0.33);
                      const numMarks = input.marks !== '' ? Number(input.marks) : null;
                      const resStatus = calculateResultStatus(numMarks, isPresent, minPass);
                      const rowLocked = isEnrollmentSubjectLocked(enr);
                      const rowSubject = getEnrollmentSubject(enr);

                      return (
                        <tr
                          key={`${enr.studentId}_${rowSubject}`}
                          className={`hover:bg-slate-800/40 transition-colors ${
                            !isPresent ? 'bg-rose-950/15' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center font-mono text-slate-500">
                            {(currentPage - 1) * pageSize + idx + 1}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-slate-200">
                            {enr.rollNumber}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-200">
                            <div className="flex items-center gap-1.5">
                              <span>{enr.studentName}</span>
                              {currentActiveSubjects.length > 1 && rowSubject && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[9px] font-mono text-slate-400">
                                  {rowSubject}
                                </span>
                              )}
                              {rowLocked && (
                                <span title={`${rowSubject} locked`} className="inline-flex">
                                  <Lock className="w-3 h-3 text-rose-400 shrink-0" />
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              disabled={rowLocked}
                              onClick={() => handleBulkAttendanceToggle(enr)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                                isPresent
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                              }`}
                            >
                              {isPresent ? 'PRESENT' : 'ABSENT'}
                            </button>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-300">
                            {currentForm?.maxMarks}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono text-amber-400 font-semibold">
                            {minPass}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {isPresent ? (
                              <input
                                type="number"
                                step={currentForm?.allowDecimals ? '0.1' : '1'}
                                min={0}
                                max={currentForm?.maxMarks}
                                disabled={rowLocked}
                                value={input.marks}
                                onChange={(e) => handleBulkMarkChange(enr, e.target.value)}
                                placeholder="Empty"
                                className="w-24 py-1 px-2 text-center font-mono text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                              />
                            ) : (
                              <span className="font-mono text-rose-400 font-semibold text-xs">
                                ABSENT
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {resStatus === 'PASS' ? (
                              <span className="inline-block px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                PASS
                              </span>
                            ) : resStatus === 'FAIL' ? (
                              <span className="inline-block px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                                FAIL
                              </span>
                            ) : resStatus === 'ABSENT' ? (
                              <span className="inline-block px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-rose-950/40 text-rose-400 border border-rose-800">
                                ABSENT
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20">
                                PENDING
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              disabled={rowLocked}
                              value={input.remarks}
                              onChange={(e) => handleBulkRemarksChange(enr, e.target.value)}
                              placeholder="Remarks"
                              className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-slate-300 focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="p-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span>
                  Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filteredEnrollments.length)} of {filteredEnrollments.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono text-slate-200">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE A: INDIVIDUAL MARKS ENTRY */}
      {mode === 'individual' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Candidate Search & Selector List */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-xl space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Select Candidate
            </h3>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
              <input
                type="text"
                value={indivSearch}
                onChange={(e) => setIndivSearch(e.target.value)}
                placeholder="Search Roll No or Name..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="max-h-96 overflow-y-auto space-y-1 pr-1">
              {subjectScopedEnrollments
                .filter(
                  (e) =>
                    e.rollNumber.toLowerCase().includes(indivSearch.toLowerCase()) ||
                    e.studentName.toLowerCase().includes(indivSearch.toLowerCase())
                )
                .map((enr) => {
                  const isSelected = selectedIndivStudent?.studentId === enr.studentId;
                  const currentMark = inputMap[enr.studentId]?.marks;
                  return (
                    <button
                      key={enr.studentId}
                      onClick={() => handleSelectIndivStudent(enr)}
                      className={`w-full text-left p-2.5 rounded-xl text-xs transition-colors flex items-center justify-between ${
                        isSelected
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'bg-slate-950/60 hover:bg-slate-800 text-slate-300'
                      }`}
                    >
                      <div>
                        <div className="font-mono font-bold">{enr.rollNumber}</div>
                        <div className="truncate max-w-[150px]">{enr.studentName}</div>
                      </div>
                      <span className="font-mono text-[11px] opacity-80">
                        {currentMark !== '' && currentMark !== undefined ? `${currentMark} pts` : 'Empty'}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Individual Entry Card */}
          <div className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col justify-between">
            {selectedIndivStudent ? (
              <div className="space-y-5">
                <div className="pb-4 border-b border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                      Roll No: {selectedIndivStudent.rollNumber}
                    </span>
                    {selectedIndivStudent.fatherName && (
                      <span className="text-xs text-slate-400">
                        Father: <strong className="text-slate-300">{selectedIndivStudent.fatherName}</strong>
                      </span>
                    )}
                  </div>
                  <h3 className="text-xl font-bold text-slate-100 mt-2">
                    {selectedIndivStudent.studentName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-slate-400">
                    <span>
                      {getEnrollmentSubject(selectedIndivStudent) || `${currentForm?.subjectCode} — ${currentForm?.subjectName}`}
                    </span>
                    <span>•</span>
                    <span>Max Marks: <strong className="text-amber-400 font-mono">{currentForm?.maxMarks}</strong></span>
                    <span>•</span>
                    <span>Min Pass Marks: <strong className="text-amber-400 font-mono">{currentForm?.minPassingMarks ?? Math.round((currentForm?.maxMarks || 50) * 0.33)}</strong></span>
                  </div>
                </div>

                {isEnrollmentSubjectLocked(selectedIndivStudent) && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Marks for <strong>{getEnrollmentSubject(selectedIndivStudent)}</strong> are locked.
                    </span>
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                      Candidate Attendance Status
                    </label>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={isEnrollmentSubjectLocked(selectedIndivStudent)}
                        onClick={() => setIndivPresent(true)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                          indivPresent
                            ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                            : 'bg-slate-950 border border-slate-700 text-slate-400'
                        }`}
                      >
                        Present
                      </button>
                      <button
                        type="button"
                        disabled={isEnrollmentSubjectLocked(selectedIndivStudent)}
                        onClick={() => setIndivPresent(false)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                          !indivPresent
                            ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                            : 'bg-slate-950 border border-slate-700 text-slate-400'
                        }`}
                      >
                        Absent
                      </button>
                    </div>
                  </div>

                  {indivPresent ? (
                    <div className="p-4 bg-slate-950/70 border border-slate-800 rounded-xl space-y-3">
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                            Marks Obtained (Max: {currentForm?.maxMarks} | Min Pass: {currentForm?.minPassingMarks ?? Math.round((currentForm?.maxMarks || 50) * 0.33)})
                          </label>
                          <input
                            type="number"
                            step={currentForm?.allowDecimals ? '0.1' : '1'}
                            min={0}
                            max={currentForm?.maxMarks}
                            disabled={isEnrollmentSubjectLocked(selectedIndivStudent)}
                            value={indivMarks}
                            onChange={(e) => setIndivMarks(e.target.value)}
                            placeholder="Enter Marks"
                            className="w-48 py-2 px-3 text-lg font-mono font-bold bg-slate-900 border border-slate-700 rounded-xl text-slate-100 focus:outline-none focus:border-blue-500 text-center disabled:opacity-60 disabled:cursor-not-allowed"
                          />
                        </div>

                        {/* Live Result Status Badge */}
                        <div className="text-left sm:text-right">
                          <span className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                            Calculated Result Status
                          </span>
                          {(() => {
                            const minPass = currentForm?.minPassingMarks ?? Math.round((currentForm?.maxMarks || 50) * 0.33);
                            const num = indivMarks !== '' ? Number(indivMarks) : null;
                            const resStatus = calculateResultStatus(num, indivPresent, minPass);

                            if (resStatus === 'PASS') {
                              return (
                                <span className="inline-block px-3 py-1 rounded-lg font-mono text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                  PASS
                                </span>
                              );
                            }
                            if (resStatus === 'FAIL') {
                              return (
                                <span className="inline-block px-3 py-1 rounded-lg font-mono text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                                  FAIL
                                </span>
                              );
                            }
                            return (
                              <span className="inline-block px-3 py-1 rounded-lg font-mono text-xs font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20">
                                PENDING
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-300 rounded-xl text-xs flex items-center justify-between">
                      <span>Candidate marked absent. No marks will be awarded.</span>
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-700">
                        ABSENT
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                      Examiner Remarks
                    </label>
                    <input
                      type="text"
                      disabled={isEnrollmentSubjectLocked(selectedIndivStudent)}
                      value={indivRemarks}
                      onChange={(e) => setIndivRemarks(e.target.value)}
                      placeholder="e.g. Completed viva, neat record"
                      className="w-full py-2 px-3 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-800 flex justify-end">
                  <button
                    onClick={handleSaveIndividual}
                    disabled={saving || isEnrollmentSubjectLocked(selectedIndivStudent)}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    <Save className="w-4 h-4" />
                    <span>{saving ? 'Saving...' : 'Save Student Marks'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-20 text-center text-slate-500 space-y-2">
                <Search className="w-8 h-8 mx-auto text-slate-600" />
                <p className="text-sm font-medium">Select a student candidate on the left to enter marks</p>
                <p className="text-xs">Or search by Roll Number / Name.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STUDENT ENROLLMENT & VERIFICATION VIEW */}
      {mode === 'enrollment' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h3 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-blue-400" />
                Student Candidate Selection & Verification
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Only selected and verified students can receive marks in this practical form. Public link holders cannot add or delete candidates.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleToggleLock}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  currentForm?.isStudentListLocked
                    ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                    : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {currentForm?.isStudentListLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>{currentForm?.isStudentListLocked ? 'Student List Locked' : 'Student List Open'}</span>
              </button>

              <button
                onClick={handleSelectAllEligible}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                Select All Eligible
              </button>

              <button
                onClick={handleSaveEnrollments}
                disabled={saving}
                className="px-5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25"
              >
                {saving ? 'Saving...' : `Save Roster (${selectedToEnrol.size})`}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
            <input
              type="text"
              value={enrolSearch}
              onChange={(e) => setEnrolSearch(e.target.value)}
              placeholder="Filter master students by roll number or candidate name..."
              className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Selection Table */}
          <div className="max-h-96 overflow-y-auto border border-slate-800 rounded-xl bg-slate-950">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] sticky top-0">
                <tr>
                  <th className="py-2.5 px-3 w-10 text-center">Enrol</th>
                  <th className="py-2.5 px-3 w-28">Roll No</th>
                  <th className="py-2.5 px-3">Student Name</th>
                  <th className="py-2.5 px-3">Permanent ID</th>
                  <th className="py-2.5 px-3">Course</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {allCollegeStudents
                  .filter(
                    (s) =>
                      s.rollNumber.toLowerCase().includes(enrolSearch.toLowerCase()) ||
                      s.studentName.toLowerCase().includes(enrolSearch.toLowerCase())
                  )
                  .map((s) => {
                    const isChecked = selectedToEnrol.has(s.id);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => handleToggleEnrolSelect(s.id)}
                        className={`cursor-pointer transition-colors ${
                          isChecked ? 'bg-blue-950/20' : 'hover:bg-slate-900/60'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}} // handled by row click
                            className="rounded border-slate-700 text-blue-600 focus:ring-0 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-200">
                          {s.rollNumber}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-200">
                          {s.studentName}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[10px] text-slate-500">
                          {s.id}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {s.course} • {s.semester}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADMIN UNLOCK CONFIRMATION MODAL */}
      {unlockTargetForm && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                  <Unlock className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-100">Unlock Marks Editing</h3>
                  <p className="text-[11px] text-slate-400">Administrator Authorization Required</p>
                </div>
              </div>
              <button
                type="button"
                disabled={unlocking}
                onClick={() => setUnlockTargetForm(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-sm font-semibold text-slate-100 leading-relaxed">
                Are you sure you want to unlock marks editing?
              </p>

              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-1 text-[11px] text-slate-400">
                <div>
                  Form: <strong className="text-slate-200">{unlockTargetForm.title}</strong>
                </div>
                <div>
                  Primary Subject: <strong className="text-blue-400">{unlockTargetForm.subjectCode} — {unlockTargetForm.subjectName}</strong>
                </div>
                {unlockTargetForm.finalSubmittedBy && (
                  <div>
                    Final Submitted By: <strong className="text-slate-200">{unlockTargetForm.finalSubmittedBy}</strong>
                  </div>
                )}
              </div>

              {(() => {
                const unlockSubjs = getFormActiveSubjects(unlockTargetForm);
                const lockedSubjs = unlockSubjs.filter((s) =>
                  isPracticalFormSubjectLocked(unlockTargetForm, s)
                );
                if (unlockSubjs.length <= 1) return null;
                return (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-300">
                      Select Subject to Unlock:
                    </label>
                    <select
                      value={unlockTargetChoice}
                      onChange={(e) => setUnlockTargetChoice(e.target.value)}
                      disabled={unlocking}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
                    >
                      {(lockedSubjs.length > 0 ? lockedSubjs : unlockSubjs).map((s) => {
                        const k = resolveSubjectLockKey(s, unlockTargetForm);
                        const locked = isPracticalFormSubjectLocked(unlockTargetForm, s);
                        return (
                          <option key={k} value={k}>
                            {s.subjectName} {s.subjectCode ? `(${s.subjectCode})` : ''} — {locked ? 'LOCKED' : 'OPEN'}
                          </option>
                        );
                      })}
                      <option value="__ALL__">Entire Form (Unlock All Subjects)</option>
                    </select>
                  </div>
                );
              })()}

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Unlocking will change the selected subject&apos;s status from{' '}
                <strong className="text-rose-300">MARKS LOCKED</strong> to{' '}
                <strong className="text-emerald-300">MARKS UNLOCKED</strong>, leave all other subjects&apos; lock status unchanged, preserve all existing marks records, and log this action in Admin Unlock History.
              </p>

              {unlockError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{unlockError}</span>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={unlocking}
                onClick={() => setUnlockTargetForm(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={unlocking}
                onClick={handleConfirmAdminUnlock}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/25 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{unlocking ? 'UNLOCKING...' : 'UNLOCK'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
