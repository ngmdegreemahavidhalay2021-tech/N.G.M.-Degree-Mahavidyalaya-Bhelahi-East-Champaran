import React, { useState, useEffect, useRef } from 'react';
import {
  FileEdit,
  Plus,
  Copy,
  Check,
  Edit2,
  Trash2,
  Layers,
  Lock,
  Unlock,
  RefreshCw,
  Search,
  Filter,
  CheckCircle,
  AlertCircle,
  X,
  FileCheck,
  Calendar,
  Upload,
  Download,
  UserPlus,
  Users,
  FileSpreadsheet,
  AlertTriangle,
  ArrowRight,
  ShieldAlert,
  GraduationCap,
  Award,
  BookOpen,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Sparkles,
  Building,
  Link2,
} from 'lucide-react';
import { LinkManagementModule } from './LinkManagementModule';
import * as XLSX from 'xlsx';
import {
  PracticalForm,
  PracticalFormSubjectAssignment,
  Department,
  Subject,
  FormEnrollment,
  Student,
  AcademicSession,
  AcademicSemester,
  AcademicPaper,
  PracticalSubject,
  PaperStudent,
  DynamicSubjectType,
  SubjectType,
  SUBJECT_TYPES,
} from '../types';
import {
  createPracticalForm,
  updatePracticalForm,
  duplicatePracticalForm,
  deletePracticalForm,
  deleteAllPracticalForms,
  regenerateFormToken,
  getFormEnrollments,
  enrollStudentsInForm,
  enrollPaperStudentsInForm,
  removeStudentFromForm,
  batchImportStudents,
  generatePermanentStudentId,
  createStudent,
  logActivity,
  getAcademicSessions,
  getAcademicSemesters,
  getSubjectTypes,
  getAcademicPapersForBuilder,
  getPaperDistinctSubjects,
  getMatchingAllottedStudents,
  getPracticalSubjects,
  normalizeSemester,
  getFormActiveSubjects,
  addSubjectToPracticalForm,
  removeSubjectFromPracticalForm,
} from '../services/collegeService';
import { archiveAndRemoveSubjectFromForm } from '../services/formArchiveService';

interface FormBuilderModuleProps {
  forms: PracticalForm[];
  departments: Department[];
  subjects: Subject[];
  activeTab?: 'forms' | 'links';
  onTabChange?: (tab: 'forms' | 'links') => void;
  onRefresh: () => void;
  onOpenMarksView: (form: PracticalForm) => void;
  onOpenStudentEnrollment?: (form: PracticalForm) => void;
  onOpenPublicPreview?: (token: string) => void;
}

interface ParsedCandidateRow {
  id: string;
  rollNumber: string;
  studentName: string;
  fatherName: string;
  course: string;
  semester: string;
  section: string;
  hasError: boolean;
  errorMessage?: string;
  isDuplicate?: boolean;
}

export const FormBuilderModule: React.FC<FormBuilderModuleProps> = ({
  forms,
  departments,
  subjects,
  activeTab,
  onTabChange,
  onRefresh,
  onOpenMarksView,
  onOpenPublicPreview,
}) => {
  const [internalTab, setInternalTab] = useState<'forms' | 'links'>(activeTab || 'forms');
  const currentTab = activeTab ?? internalTab;
  const setCurrentTab = (nextTab: 'forms' | 'links') => {
    setInternalTab(nextTab);
    onTabChange?.(nextTab);
  };

  useEffect(() => {
    if (activeTab) {
      setInternalTab(activeTab);
    }
  }, [activeTab]);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sessionFilter, setSessionFilter] = useState('ALL');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingForm, setEditingForm] = useState<PracticalForm | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Authoritative Academic Master Lists from Firestore
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);
  const [academicSemesters, setAcademicSemesters] = useState<AcademicSemester[]>([]);
  const [subjectTypes, setSubjectTypes] = useState<DynamicSubjectType[]>(() =>
    SUBJECT_TYPES.map((code, idx) => ({
      id: `stype_${code.toLowerCase()}`,
      code,
      name: code,
      isDefault: true,
      isActive: true,
      order: idx + 1,
      createdAt: '',
    }))
  );
  const [practicalSubjectsList, setPracticalSubjectsList] = useState<PracticalSubject[]>([]);

  // Step-by-Step Dependent Form Builder Selections (no hardcoded defaults — user chooses explicitly)
  const [selectedSession, setSelectedSession] = useState<string>('');
  const [selectedSemester, setSelectedSemester] = useState<string>('');
  const [selectedSubjectType, setSelectedSubjectType] = useState<SubjectType | ''>('');
  const [availablePapers, setAvailablePapers] = useState<AcademicPaper[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string>('');
  const [loadingPapers, setLoadingPapers] = useState<boolean>(false);

  // Distinct subjects allotted to the selected paper
  const [paperAllottedSubjects, setPaperAllottedSubjects] = useState<
    Array<{ subject: string; studentCount: number }>
  >([]);

  // Selected Practical Subjects (Multi-select) and Department
  const [selectedPracticalSubjects, setSelectedPracticalSubjects] = useState<string[]>([]);
  const [allottedStudentsBySubject, setAllottedStudentsBySubject] = useState<Record<string, PaperStudent[]>>({});
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('');
  const [inchargeName, setInchargeName] = useState<string>('');
  const [examinerName, setExaminerName] = useState<string>('');

  // Automatically fetched allotted students
  const [allottedStudents, setAllottedStudents] = useState<PaperStudent[]>([]);
  const [loadingAllottedStudents, setLoadingAllottedStudents] = useState<boolean>(false);
  const [previewSearch, setPreviewSearch] = useState<string>('');
  const [previewSubjectFilter, setPreviewSubjectFilter] = useState<string>('ALL');
  const [previewPage, setPreviewPage] = useState<number>(1);
  const previewPageSize = 10;

  // Form Configuration Details
  const [title, setTitle] = useState('');
  const [course, setCourse] = useState('');
  const [section, setSection] = useState('Section A');
  const [examName, setExamName] = useState('');
  const [examYear, setExamYear] = useState('');
  const [maxMarks, setMaxMarks] = useState(69);
  const [minPassingMarks, setMinPassingMarks] = useState(60);
  const [examDate, setExamDate] = useState('');
  const [allowDecimals, setAllowDecimals] = useState(false);
  const [instructions, setInstructions] = useState(
    '1. Verify candidate identity and practical admit card.\n2. Record laboratory experiment score, notebook evaluation, and viva marks.\n3. Save marks before leaving the examination session.'
  );
  const [status, setStatus] = useState<'draft' | 'published' | 'closed'>('published');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Candidate Roster Management Modal State
  const [activeRosterForm, setActiveRosterForm] = useState<PracticalForm | null>(null);
  const [currentEnrollments, setCurrentEnrollments] = useState<FormEnrollment[]>([]);
  const [loadingEnrollments, setLoadingEnrollments] = useState(false);
  const [rosterTab, setRosterTab] = useState<'list' | 'upload' | 'manual'>('list');
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterPage, setRosterPage] = useState(1);
  const rosterPageSize = 25;

  // Upload parsed state
  const [parsedRows, setParsedRows] = useState<ParsedCandidateRow[]>([]);
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savingRoster, setSavingRoster] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual Candidate Input state
  const [manualRoll, setManualRoll] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualFather, setManualFather] = useState('');
  const [manualCourse, setManualCourse] = useState('');
  const [manualSem, setManualSem] = useState('');
  const [manualSec, setManualSec] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  // Load Firestore masters on boot
  useEffect(() => {
    loadAcademicMasters();
  }, []);

  const loadAcademicMasters = async () => {
    try {
      const [sessions, semesters, subjTypes, practicalSubjs] = await Promise.all([
        getAcademicSessions(),
        getAcademicSemesters(),
        getSubjectTypes(),
        getPracticalSubjects(),
      ]);

      setAcademicSessions(sessions || []);
      setAcademicSemesters(semesters || []);
      if (subjTypes && subjTypes.length > 0) {
        setSubjectTypes(subjTypes);
      }
      setPracticalSubjectsList(practicalSubjs || []);
    } catch (err) {
      console.warn('Could not load academic masters:', err);
    }
  };

  // STEP 4 DEPENDENCY: When Session, Semester, or Subject Type changes, fetch Papers from Firestore
  useEffect(() => {
    if (selectedSession && selectedSemester && selectedSubjectType) {
      loadPapersForSelection();
    } else {
      setAvailablePapers([]);
      setSelectedPaperId('');
      setPaperAllottedSubjects([]);
      setAllottedStudents([]);
      setAllottedStudentsBySubject({});
    }
  }, [selectedSession, selectedSemester, selectedSubjectType]);

  const loadPapersForSelection = async () => {
    if (!selectedSession || !selectedSemester || !selectedSubjectType) {
      setAvailablePapers([]);
      setSelectedPaperId('');
      return;
    }
    try {
      setLoadingPapers(true);
      const papersList = await getAcademicPapersForBuilder(
        selectedSession,
        selectedSemester,
        selectedSubjectType
      );
      setAvailablePapers(papersList || []);

      if (papersList && papersList.length > 0) {
        const existing = papersList.find((p) => p.id === selectedPaperId);
        setSelectedPaperId(existing ? existing.id : '');
      } else {
        setSelectedPaperId('');
        setPaperAllottedSubjects([]);
        setAllottedStudents([]);
        setAllottedStudentsBySubject({});
      }
    } catch (err) {
      console.warn('Error loading papers for selection:', err);
    } finally {
      setLoadingPapers(false);
    }
  };

  // Helper: find practical subject names belonging to a given department
  const getDepartmentPracticalSubjectNames = (
    deptId: string,
    availablePool?: Array<{ subject: string; studentCount: number }>
  ): string[] => {
    if (!deptId) return [];
    const deptSubjects = subjects.filter((s) => s.departmentId === deptId);
    const deptNames = new Set(deptSubjects.map((s) => s.name.trim().toUpperCase()));
    const deptCodes = new Set(
      deptSubjects.map((s) => String(s.code || '').trim().toUpperCase()).filter(Boolean)
    );
    const pool =
      availablePool && availablePool.length > 0
        ? availablePool.map((p) => p.subject)
        : paperAllottedSubjects.length > 0
        ? paperAllottedSubjects.map((p) => p.subject)
        : practicalSubjectsList.map((ps) => ps.name);

    const matched: string[] = [];
    for (const rawName of pool) {
      const upper = rawName.trim().toUpperCase();
      const matchingSubjDoc = subjects.find(
        (s) =>
          s.name.trim().toUpperCase() === upper ||
          (s.code && s.code.trim().toUpperCase() === upper)
      );
      if (
        deptNames.has(upper) ||
        deptCodes.has(upper) ||
        (matchingSubjDoc && matchingSubjDoc.departmentId === deptId)
      ) {
        matched.push(upper);
      }
    }
    return Array.from(new Set(matched));
  };

  const handleDepartmentChange = (deptId: string) => {
    setSelectedDepartmentId(deptId);
    if (!deptId) {
      if (!editingForm) {
        setSelectedPracticalSubjects([]);
      }
      return;
    }

    const deptObj = departments.find((d) => d.id === deptId);
    if (deptObj?.coordinator && !inchargeName.trim()) {
      setInchargeName(deptObj.coordinator);
    }

    // Automatically check all practical subjects related to the chosen department
    if (!editingForm) {
      const related = getDepartmentPracticalSubjectNames(deptId);
      setSelectedPracticalSubjects(related);
    }
  };

  // STEP 6 DEPENDENCY: When Paper changes, fetch distinct subjects that have allotted students
  useEffect(() => {
    if (selectedPaperId) {
      loadDistinctSubjectsForPaper(selectedPaperId);
    } else {
      setPaperAllottedSubjects([]);
      setAllottedStudents([]);
      setAllottedStudentsBySubject({});
    }
  }, [selectedPaperId]);

  const loadDistinctSubjectsForPaper = async (paperId: string) => {
    try {
      const distinct = await getPaperDistinctSubjects(paperId);
      setPaperAllottedSubjects(distinct || []);

      // If department was already chosen before paper, auto-check its matching subjects for this paper
      if (!editingForm && selectedDepartmentId) {
        const related = getDepartmentPracticalSubjectNames(selectedDepartmentId, distinct || []);
        setSelectedPracticalSubjects(related);
      }
    } catch (err) {
      console.warn('Error loading distinct subjects for paper:', err);
    }
  };

  // STEP 7 & 8 DEPENDENCY: When Practical Subjects change, suggest Title/Course & fetch Allotted Students
  useEffect(() => {
    if (selectedPracticalSubjects.length > 0) {
      suggestMetadataFromSelection(selectedPracticalSubjects);
      fetchAllottedStudentsForCombination();
    } else {
      setAllottedStudents([]);
      setAllottedStudentsBySubject({});
    }
  }, [
    selectedSession,
    selectedSemester,
    selectedSubjectType,
    selectedPaperId,
    JSON.stringify(selectedPracticalSubjects),
  ]);

  const suggestMetadataFromSelection = (subjectsList: string[]) => {
    if (subjectsList.length === 0 || editingForm) return;
    if (!selectedSession || !selectedSemester) return;

    const paperObj = availablePapers.find((p) => p.id === selectedPaperId);
    const paperLabel = paperObj ? paperObj.paperName : 'Practical';
    const subjsDisplay = subjectsList.join(' / ');
    setTitle(`${selectedSession} ${selectedSemester} - ${subjsDisplay} (${paperLabel})`);
    setCourse(subjectsList.length === 1 ? `B.A ${subjectsList[0]}` : `B.A / B.Sc (${subjsDisplay})`);
    setExamName(`${selectedSession} ${selectedSemester} Practical Examination`);
    setExamYear(selectedSession);
  };

  const fetchAllottedStudentsForCombination = async () => {
    if (!selectedSession || !selectedSemester || selectedPracticalSubjects.length === 0) {
      setAllottedStudents([]);
      setAllottedStudentsBySubject({});
      return;
    }

    try {
      setLoadingAllottedStudents(true);
      const paperObj = availablePapers.find((p) => p.id === selectedPaperId);
      const bySubj: Record<string, PaperStudent[]> = {};
      const allList: PaperStudent[] = [];

      for (const subj of selectedPracticalSubjects) {
        const found = await getMatchingAllottedStudents({
          session: selectedSession,
          semester: selectedSemester,
          subjectType: selectedSubjectType || undefined,
          paperId: selectedPaperId || undefined,
          paperName: paperObj?.paperName,
          subject: subj,
        });
        bySubj[subj.toUpperCase()] = found || [];
        allList.push(...(found || []));
      }

      setAllottedStudentsBySubject(bySubj);
      setAllottedStudents(allList);
      setPreviewPage(1);
    } catch (err) {
      console.warn('Error fetching allotted students:', err);
      setAllottedStudents([]);
      setAllottedStudentsBySubject({});
    } finally {
      setLoadingAllottedStudents(false);
    }
  };

  const handleToggleSubject = (subjName: string) => {
    const norm = subjName.trim().toUpperCase();
    const isSelected = selectedPracticalSubjects.some((s) => s.toUpperCase() === norm);

    if (isSelected) {
      if (editingForm) {
        if (selectedPracticalSubjects.length === 1) {
          setError('A Practical Form must have at least one practical subject assigned.');
          return;
        }
        const activeInForm = (editingForm.subjectAssignments || getFormActiveSubjects(editingForm)).some(
          (s) => s.subjectName.toUpperCase() === norm && s.status === 'active'
        );
        if (activeInForm) {
          const ok = window.confirm(
            `Remove practical subject "${norm}" from this form?\n\nIf marks have been entered, they will remain safely preserved in the database archive.`
          );
          if (!ok) return;
        }
      }

      setSelectedPracticalSubjects((prev) => prev.filter((s) => s.toUpperCase() !== norm));
    } else {
      setSelectedPracticalSubjects((prev) => [...prev, norm]);
    }
  };

  const handleOpenCreate = () => {
    // Start completely blank with Choose placeholders — no hardcoded defaults
    setSelectedSession('');
    setSelectedSemester('');
    setSelectedSubjectType('');
    setAvailablePapers([]);
    setSelectedPaperId('');
    setPaperAllottedSubjects([]);
    setAllottedStudents([]);
    setAllottedStudentsBySubject({});
    setSelectedDepartmentId('');
    setSelectedPracticalSubjects([]);
    setTitle('');
    setCourse('');
    setExamName('');
    setExamYear('');
    setInchargeName('');
    setExaminerName('');
    setMaxMarks(69);
    setMinPassingMarks(60);
    setExamDate('');
    setAllowDecimals(false);
    setStatus('published');
    setError(null);
    setEditingForm(null);
    setShowCreateModal(true);
  };

  const handleOpenEdit = (form: PracticalForm) => {
    setEditingForm(form);
    setTitle(form.title);
    setSelectedSession(form.session || form.examYear || '');
    setSelectedSemester(form.semester || '');
    setSelectedSubjectType(form.subjectType || 'MJC');
    setSelectedPaperId(form.paperId || '');
    setSelectedDepartmentId(form.departmentId);

    const activeSubjs = getFormActiveSubjects(form);
    const subjs = activeSubjs.map((s) => s.subjectName);
    setSelectedPracticalSubjects(subjs.length > 0 ? subjs : form.subjectName ? [form.subjectName] : []);

    setInchargeName(form.inchargeName || '');
    setExaminerName(form.examinerName || '');
    setCourse(form.course);
    setSection(form.section || 'A');
    setExamName(form.examName);
    setExamYear(form.examYear);
    setMaxMarks(form.maxMarks);
    setMinPassingMarks(form.minPassingMarks ?? Math.round(form.maxMarks * 0.33));
    setExamDate(form.examDate);
    setAllowDecimals(form.allowDecimals);
    setInstructions(form.instructions || '');
    setStatus(form.status);
    setError(null);
    setShowCreateModal(true);
  };

  const handleMaxMarksChange = (val: number) => {
    setMaxMarks(val);
    if (minPassingMarks > val || minPassingMarks === 0) {
      setMinPassingMarks(Math.round(val * 0.33));
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedSession) {
      setError('Please choose an Academic Session.');
      return;
    }

    if (!selectedSemester) {
      setError('Please choose a Semester.');
      return;
    }

    if (!selectedSubjectType) {
      setError('Please choose a Subject Type (e.g. MJC, MIC, MDC).');
      return;
    }

    if (!selectedDepartmentId) {
      setError('Please choose a Parent Department.');
      return;
    }

    if (!title.trim()) {
      setError('Examination title is required.');
      return;
    }

    if (Number(minPassingMarks) > Number(maxMarks)) {
      setError(`Minimum passing marks (${minPassingMarks}) cannot exceed maximum marks (${maxMarks}).`);
      return;
    }

    if (Number(minPassingMarks) < 0 || Number(maxMarks) <= 0) {
      setError('Marks must be positive numbers.');
      return;
    }

    if (selectedPracticalSubjects.length === 0) {
      setError('Please select at least one practical subject for this Incharge.');
      return;
    }

    const currentPaper = availablePapers.find((p) => p.id === selectedPaperId);
    const departmentObj = departments.find((d) => d.id === selectedDepartmentId);
    const deptNameById = new Map(departments.map((d) => [d.id, d.name]));

    // Build subject assignments array keeping each subject's TRUE department ID/name
    const subjectAssignments: PracticalFormSubjectAssignment[] = selectedPracticalSubjects.map((subj) => {
      const normSubj = subj.trim().toUpperCase();
      const matchingSubjDoc = subjects.find((s) => s.name.trim().toUpperCase() === normSubj);
      const count =
        paperAllottedSubjects.find((p) => p.subject.toUpperCase() === normSubj)?.studentCount ||
        allottedStudentsBySubject[normSubj]?.length ||
        0;
      const trueDeptId = matchingSubjDoc?.departmentId || selectedDepartmentId;
      const trueDeptName = deptNameById.get(trueDeptId) || departmentObj?.name || normSubj;

      return {
        subjectId: matchingSubjDoc?.id || `psubj_${normSubj.toLowerCase()}`,
        subjectName: normSubj,
        subjectCode: matchingSubjDoc?.code || normSubj.slice(0, 4).toUpperCase(),
        departmentId: trueDeptId,
        departmentName: trueDeptName,
        studentCount: count,
        status: 'active' as const,
        addedAt: new Date().toISOString(),
      };
    });

    try {
      setLoading(true);

      if (editingForm) {
        const prevAssignments = editingForm.subjectAssignments || getFormActiveSubjects(editingForm);
        // Archive any previous subjects that were unchecked
        const archived = prevAssignments
          .filter((pa) => !selectedPracticalSubjects.some((s) => s.toUpperCase() === pa.subjectName.toUpperCase()))
          .map((pa) => ({ ...pa, status: 'archived' as const }));

        const combinedAssignments = [...subjectAssignments, ...archived];

        await updatePracticalForm(editingForm.id, {
          title: title.trim(),
          session: selectedSession,
          semester: selectedSemester,
          subjectType: selectedSubjectType as SubjectType,
          paperId: selectedPaperId || editingForm.paperId,
          paperName: currentPaper ? currentPaper.paperName : editingForm.paperName,
          departmentId: selectedDepartmentId,
          departmentName: departmentObj ? departmentObj.name : selectedPracticalSubjects[0],
          subjectId: subjectAssignments[0]?.subjectId || editingForm.subjectId,
          subjectCode: subjectAssignments[0]?.subjectCode || editingForm.subjectCode,
          subjectName: selectedPracticalSubjects[0],
          subjectAssignments: combinedAssignments,
          inchargeName: inchargeName.trim() || departmentObj?.coordinator || '',
          examinerName: examinerName || '',
          course,
          section,
          examName,
          examYear: selectedSession,
          maxMarks: Number(maxMarks),
          minPassingMarks: Number(minPassingMarks),
          instructions,
          examDate: examDate || editingForm.examDate || '',
          allowDecimals,
          status,
        });

        // Archive any previously active subjects that were unchecked (moves enrollments & marks to 10-day Archive)
        const newlyUncheckedSubjects = prevAssignments.filter(
          (pa) =>
            pa.status !== 'archived' &&
            !selectedPracticalSubjects.some((s) => s.toUpperCase() === pa.subjectName.toUpperCase())
        );
        for (const removedSubj of newlyUncheckedSubjects) {
          await archiveAndRemoveSubjectFromForm(
            editingForm.id,
            removedSubj.subjectName,
            inchargeName.trim() || 'Admin'
          );
        }

        // Auto enroll candidates for newly added subjects
        for (const subj of selectedPracticalSubjects) {
          const wasActive = prevAssignments.some(
            (pa) => pa.status === 'active' && pa.subjectName.toUpperCase() === subj.toUpperCase()
          );
          const studentsForSubj = allottedStudentsBySubject[subj.toUpperCase()] || [];
          if (!wasActive && studentsForSubj.length > 0) {
            await enrollPaperStudentsInForm(
              { ...editingForm, subjectName: subj },
              studentsForSubj,
              subj
            );
          }
        }

        setEditingForm(null);
        setShowCreateModal(false);
      } else {
        // Validate matching student allocations
        if (allottedStudents.length === 0) {
          const proceed = window.confirm(
            `Notice: No allotted students currently found for selected subject(s) under ${currentPaper?.paperName || 'selected paper'}. Do you still wish to create this form?`
          );
          if (!proceed) {
            setLoading(false);
            return;
          }
        }

        await createPracticalForm(
          {
            title: title.trim(),
            session: selectedSession,
            semester: selectedSemester,
            subjectType: selectedSubjectType as SubjectType,
            paperId: selectedPaperId,
            paperName: currentPaper ? currentPaper.paperName : 'Practical',
            departmentId: selectedDepartmentId,
            departmentName: departmentObj ? departmentObj.name : selectedPracticalSubjects[0],
            subjectId: subjectAssignments[0]?.subjectId || `subj_${selectedPracticalSubjects[0].toLowerCase()}`,
            subjectCode: subjectAssignments[0]?.subjectCode || selectedPracticalSubjects[0].slice(0, 4).toUpperCase(),
            subjectName: selectedPracticalSubjects[0],
            subjectAssignments,
            inchargeName: inchargeName.trim() || departmentObj?.coordinator || '',
            examinerName: examinerName || '',
            course,
            section,
            examName,
            examYear: selectedSession,
            maxMarks: Number(maxMarks),
            minPassingMarks: Number(minPassingMarks),
            instructions,
            examDate: '',
            allowDecimals,
            status,
            isActive: true,
            isStudentListLocked: true,
          },
          allottedStudents
        );

        setShowCreateModal(false);
      }

      onRefresh();
    } catch (err: any) {
      setError(err.message || 'Failed to save practical form.');
    } finally {
      setLoading(false);
    }
  };

  const handleDuplicate = async (id: string) => {
    try {
      await duplicatePracticalForm(id);
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to duplicate form');
    }
  };

  const handleDelete = (id: string, titleStr: string) => {
    setActionFeedback(null);
    setPendingConfirm({
      title: 'Move Form to 10-Day Archive',
      message: `Delete "${titleStr}"? Its form, enrolled students, and marks will be hidden immediately from Export, Memo, and Marks File, and saved in Settings → Archive for 10 days (can be restored anytime).`,
      confirmLabel: 'Move to Archive',
      danger: true,
      onConfirm: async () => {
        await deletePracticalForm(id);
        setActionFeedback({
          type: 'success',
          text: `Moved "${titleStr}" to Archive (10 days). Restore anytime from Settings → Archive.`,
        });
        onRefresh();
      },
    });
  };

  const handleDeleteAllForms = () => {
    if (forms.length === 0) return;
    setActionFeedback(null);
    setPendingConfirm({
      title: 'Archive All Practical Forms',
      message: `Move ALL (${forms.length}) practical examination forms to Settings → Archive (10-day retention)? Records will be hidden immediately from Export, Memo, and Marks File.`,
      confirmLabel: 'Archive All Forms',
      danger: true,
      onConfirm: async () => {
        await deleteAllPracticalForms();
        setActionFeedback({
          type: 'success',
          text: 'All practical forms moved to Archive (10 days).',
        });
        onRefresh();
      },
    });
  };

  const handleRegenerateToken = (id: string) => {
    setActionFeedback(null);
    setPendingConfirm({
      title: 'Regenerate Shareable Link',
      message: 'The previous public link will immediately stop working and a new link will be generated.',
      confirmLabel: 'Regenerate Link',
      onConfirm: async () => {
        await regenerateFormToken(id);
        setActionFeedback({ type: 'success', text: 'Public link regenerated.' });
        onRefresh();
      },
    });
  };

  const handleToggleStatus = async (
    form: PracticalForm,
    newStatus: 'draft' | 'published' | 'closed'
  ) => {
    try {
      await updatePracticalForm(form.id, { status: newStatus });
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to update status');
    }
  };

  const handleToggleActive = async (form: PracticalForm) => {
    try {
      await updatePracticalForm(form.id, { isActive: !form.isActive });
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to toggle active state');
    }
  };

  const handleToggleLock = async (form: PracticalForm) => {
    const willLock = !form.isStudentListLocked;
    const ok = window.confirm(
      willLock
        ? 'Lock verified candidate list? After locking, examiners can only record marks for enrolled candidates.'
        : 'Unlock candidate list? This allows editing the candidate roster.'
    );
    if (!ok) return;

    try {
      await updatePracticalForm(form.id, { isStudentListLocked: willLock });
      if (activeRosterForm) {
        setActiveRosterForm({ ...activeRosterForm, isStudentListLocked: willLock });
      }
      onRefresh();
    } catch (err: any) {
      alert(err.message || 'Failed to update roster lock state');
    }
  };

  const handleOpenRosterModal = async (form: PracticalForm) => {
    setActiveRosterForm(form);
    setRosterTab('list');
    setLoadingEnrollments(true);
    setRosterPage(1);
    try {
      const enr = await getFormEnrollments(form.id);
      setCurrentEnrollments(enr || []);
    } catch (err: any) {
      alert(`Error loading candidate roster: ${err.message}`);
    } finally {
      setLoadingEnrollments(false);
    }
  };

  const handleCopyLink = (token: string) => {
    const url = `${window.location.origin}/?token=${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2500);
  };

  // Filter forms
  const filteredForms = forms.filter((f) => {
    const matchesSearch =
      f.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.subjectCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.subjectName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (f.paperName && f.paperName.toLowerCase().includes(searchTerm.toLowerCase())) ||
      f.course.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || f.status === statusFilter;
    const matchesSession =
      sessionFilter === 'ALL' ||
      f.session === sessionFilter ||
      f.examYear === sessionFilter;
    return matchesSearch && matchesStatus && matchesSession;
  });

  // Filter preview allotted students
  const filteredAllottedStudents = allottedStudents.filter((s) => {
    const q = previewSearch.toLowerCase();
    return (
      s.studentName.toLowerCase().includes(q) ||
      s.rollNumber.toLowerCase().includes(q) ||
      s.subject.toLowerCase().includes(q)
    );
  });

  const totalPreviewPages = Math.ceil(filteredAllottedStudents.length / previewPageSize) || 1;
  const paginatedPreviewStudents = filteredAllottedStudents.slice(
    (previewPage - 1) * previewPageSize,
    previewPage * previewPageSize
  );

  // Filter roster enrollments
  const filteredRosterEnrollments = currentEnrollments.filter((e) => {
    const q = rosterSearch.toLowerCase();
    return (
      e.studentName.toLowerCase().includes(q) ||
      e.rollNumber.toLowerCase().includes(q)
    );
  });

  const totalRosterPages = Math.ceil(filteredRosterEnrollments.length / rosterPageSize) || 1;
  const paginatedRosterEnrollments = filteredRosterEnrollments.slice(
    (rosterPage - 1) * rosterPageSize,
    rosterPage * rosterPageSize
  );

  return (
    <div className="space-y-6">
      {/* Module Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl">
        <div>
          <div className="flex items-center gap-2">
            <FileEdit className="w-5 h-5 text-blue-400" />
            <h2 className="text-xl font-bold text-slate-100">Dynamic Practical Form Builder</h2>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
              Database Linked
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl leading-relaxed">
            Create practical examination evaluation forms linked directly to Academic Sessions, Semesters, Subject Types (MJC/MIC/MDC), Papers, Departments, and Incharges. Pre-allotted students are fetched automatically.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {currentTab === 'forms' && forms.length > 0 && (
            <button
              onClick={handleDeleteAllForms}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-rose-600/10 hover:bg-rose-600/20 text-rose-300 border border-rose-500/30 transition-all cursor-pointer"
              title="Delete all practical forms"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              <span>Delete All Forms</span>
            </button>
          )}

          <button
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Practical Form</span>
          </button>
        </div>
      </div>

      {/* Internal Module Tabs: Practical Forms vs Verify & Examiner Links */}
      {currentTab === 'links' ? (
        <LinkManagementModule
          forms={forms}
          departments={departments}
          onRefresh={onRefresh}
          onOpenPublicPreview={(token) => {
            if (onOpenPublicPreview) {
              onOpenPublicPreview(token);
            } else {
              window.open(`/?token=${token}`, '_blank', 'noopener,noreferrer');
            }
          }}
        />
      ) : (
        <>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-slate-900/60 p-3.5 rounded-xl border border-slate-800">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search forms by paper, subject, course, title, or code..."
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-4 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Session Filter */}
          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-blue-500"
          >
            <option value="ALL">All Sessions</option>
            {academicSessions.map((s) => (
              <option key={s.id} value={s.sessionName}>
                Session: {s.sessionName}
              </option>
            ))}
          </select>

          <button
            onClick={onRefresh}
            className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-200 transition-colors"
            title="Refresh forms from database"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Practical Forms List / Grid */}
      {filteredForms.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <FileEdit className="w-12 h-12 text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-slate-300">No Practical Examination Forms Found</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {searchTerm || statusFilter !== 'ALL' || sessionFilter !== 'ALL'
              ? 'No examination forms match the active filters. Try clearing search criteria.'
              : 'Click "Create Practical Form" to configure a practical exam and automatically link allotted candidates.'}
          </p>
          <button
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white shadow-md hover:bg-blue-500 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create First Form</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filteredForms.map((form) => {
            const isCopied = copiedToken === form.token;
            const sessionVal = form.session || form.examYear || '—';
            const semesterVal = form.semester || '—';
            const paperVal = form.paperName || '—';
            const inchargeVal = form.inchargeName || 'Not Assigned';
            const candidateCount = form.studentCount || 0;
            const activeSubjects = form.subjectAssignments && form.subjectAssignments.length > 0
              ? form.subjectAssignments.filter((s) => s.status === 'active')
              : null;

            return (
              <div
                key={form.id}
                className="bg-slate-900 border border-slate-800 hover:border-slate-700/90 rounded-2xl p-5 shadow-lg flex flex-col justify-between transition-all"
              >
                <div>
                  {/* Clean metadata line */}
                  <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400 mb-2">
                    <span className="font-mono font-semibold text-blue-400">{paperVal}</span>
                    <span aria-hidden="true">·</span>
                    <span>{sessionVal}</span>
                    <span aria-hidden="true">·</span>
                    <span>{semesterVal}</span>
                    {form.subjectType && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{form.subjectType}</span>
                      </>
                    )}
                  </div>

                  {/* Form Title & Course */}
                  <h3 className="text-base font-bold text-white tracking-tight">{form.title}</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Course: <span className="text-slate-200 font-medium">{form.course}</span>
                  </p>

                  {/* Assigned Practical Subjects Badges */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-400">Allotted Subject(s):</span>
                    {activeSubjects && activeSubjects.length > 0 ? (
                      activeSubjects.map((asgn) => (
                        <span
                          key={asgn.subjectId}
                          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        >
                          <span>{asgn.subjectName}</span>
                          <span className="bg-emerald-950/80 px-1 rounded text-[10px] text-emerald-400">
                            {asgn.studentCount ?? 0}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300 border border-blue-500/30">
                        {form.subjectName} ({candidateCount})
                      </span>
                    )}
                  </div>

                  {/* Complete Examination & Database Relationships Grid */}
                  <div className="mt-4 p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider block">
                        Parent Department / Group
                      </span>
                      <p className="font-semibold text-slate-200 truncate">
                        {form.departmentName || form.subjectName}
                      </p>
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider block">
                        Subject Incharge
                      </span>
                      <p className="font-semibold text-emerald-400 truncate flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>{inchargeVal}</span>
                      </p>
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider block">
                        Marks Criteria
                      </span>
                      <p className="font-mono text-slate-200">
                        Max: <span className="font-bold text-white">{form.maxMarks}</span> | Min Pass:{' '}
                        <span className="font-bold text-amber-400">{form.minPassingMarks}</span>
                      </p>
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider block">
                        Allotted Candidates
                      </span>
                      <p className="font-semibold text-cyan-400 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {candidateCount > 0
                            ? `${candidateCount} Students Allotted`
                            : 'Students Linked (Ready)'}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Evaluation Link URL Box */}
                  <div className="mt-3.5 p-2.5 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 overflow-hidden">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0">
                        Public Link:
                      </span>
                      <code className="text-xs text-blue-300 font-mono truncate">
                        {window.location.origin}/?token={form.token}
                      </code>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleCopyLink(form.token)}
                        className={`p-1.5 rounded-lg text-xs font-semibold transition ${
                          isCopied
                            ? 'bg-emerald-500 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                        title="Copy public evaluation URL"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <a
                        href={`/?token=${form.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition"
                        title="Open evaluation form in new tab"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>

                {/* Card Actions Footer */}
                <div className="mt-5 pt-3.5 border-t border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleOpenRosterModal(form)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600/15 hover:bg-blue-600/25 text-blue-300 border border-blue-500/30 transition cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>View Candidates ({candidateCount})</span>
                    </button>

                    <button
                      onClick={() => onOpenMarksView(form)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-300 border border-emerald-500/30 transition cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Marks Entry</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenEdit(form)}
                      className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-slate-800 rounded-lg transition"
                      title="Edit examination details"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleToggleLock(form)}
                      className="p-1.5 text-slate-400 hover:text-amber-400 hover:bg-slate-800 rounded-lg transition"
                      title={form.isStudentListLocked ? 'Unlock candidate list' : 'Lock candidate list'}
                    >
                      {form.isStudentListLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      onClick={() => handleDelete(form.id, form.title)}
                      className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition"
                      title="Delete examination form"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* CREATE / EDIT PRACTICAL FORM MODAL */}
      {(showCreateModal || editingForm) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 sm:p-8 my-6 max-h-[92vh] flex flex-col justify-between">
            <div className="overflow-y-auto pr-1">
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4 mb-5">
                <div>
                  <div className="flex items-center gap-2">
                    <FileEdit className="w-5 h-5 text-blue-400" />
                    <h3 className="text-lg font-bold text-slate-100">
                      {editingForm ? 'Edit Practical Form' : 'Create Database-Linked Practical Examination Form'}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Select the Academic Session, Semester, Subject Type, Paper, Department, and Subject. Allotted students are automatically retrieved.
                  </p>
                </div>

                <button
                  onClick={() => {
                    setShowCreateModal(false);
                    setEditingForm(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {error && (
                <div className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSaveForm} className="space-y-5">
                {/* 7-STEP DEPENDENT SELECTION MATRIX */}
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Academic & Subject Allocation Matrix</span>
                    </h4>
                    <span className="text-[11px] text-slate-500 font-medium">Institutional Records</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* STEP 1: Academic Session */}
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Step 1: Academic Session *
                      </label>
                      <select
                        required
                        value={selectedSession}
                        onChange={(e) => setSelectedSession(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                      >
                        <option value="">-- Choose Session --</option>
                        {academicSessions.map((sess) => (
                          <option key={sess.id} value={sess.sessionName}>
                            {sess.sessionName}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* STEP 2: Semester */}
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Step 2: Semester *
                      </label>
                      <select
                        required
                        value={selectedSemester}
                        onChange={(e) => setSelectedSemester(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">-- Choose Semester --</option>
                        {academicSemesters.map((sem) => (
                          <option key={sem.id} value={sem.semesterName}>
                            {sem.semesterName}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* STEP 3: Subject Type (MJC / MIC / MDC & Dynamic Types) */}
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Step 3: Subject Type *
                      </label>
                      <select
                        required
                        value={selectedSubjectType}
                        onChange={(e) => setSelectedSubjectType(e.target.value as SubjectType | '')}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-cyan-400"
                      >
                        <option value="">-- Choose Subject Type --</option>
                        {subjectTypes.map((t) => (
                          <option key={t.id} value={t.code}>
                            {t.code} ({t.name})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                    {/* STEP 4: Paper (from Firestore) */}
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Step 4: Paper *
                      </label>
                      <select
                        value={selectedPaperId}
                        onChange={(e) => setSelectedPaperId(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono font-bold text-amber-300"
                      >
                        {loadingPapers ? (
                          <option value="">Loading papers...</option>
                        ) : !selectedSession || !selectedSemester || !selectedSubjectType ? (
                          <option value="">-- Choose Session, Semester &amp; Type first --</option>
                        ) : availablePapers.length === 0 ? (
                          <option value="">No paper configured for this combination</option>
                        ) : (
                          <>
                            <option value="">-- Choose Paper --</option>
                            {availablePapers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.paperName} {p.paperName === 'MJC-5' ? '(MJ5)' : ''}
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                    </div>

                    {/* STEP 5: Department / Subject Group */}
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Step 5: Parent Department *
                      </label>
                      <select
                        required
                        value={selectedDepartmentId}
                        onChange={(e) => handleDepartmentChange(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">-- Choose Department --</option>
                        {departments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {dept.name} ({dept.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* STEP 6: Practical Subject(s) Multi-Select */}
                    <div className="sm:col-span-3 pt-2 border-t border-slate-800">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2">
                        <label className="block text-xs font-semibold uppercase text-slate-300">
                          Step 6: Practical Subject(s) Allotted to this Incharge *
                        </label>
                        <span className="text-[11px] text-blue-400 font-medium">
                          Department choose karte hi related subjects auto-check ho jayenge — extra subject manually add kar sakte hain
                        </span>
                      </div>

                      {/* Selectable Subjects Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 p-3 bg-slate-900 border border-slate-700/80 rounded-xl">
                        {(paperAllottedSubjects.length > 0
                          ? paperAllottedSubjects
                          : practicalSubjectsList.map((ps) => ({ subject: ps.name, studentCount: 0 }))
                        ).map((s) => {
                          const isSelected = selectedPracticalSubjects.some(
                            (sel) => sel.toUpperCase() === s.subject.toUpperCase()
                          );
                          return (
                            <button
                              key={s.subject}
                              type="button"
                              onClick={() => handleToggleSubject(s.subject)}
                              className={`p-2.5 rounded-xl text-left text-xs font-semibold border flex items-center justify-between gap-2 transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-blue-600/25 border-blue-500 text-white shadow-sm ring-1 ring-blue-500/50'
                                  : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                              }`}
                            >
                              <div className="flex items-center gap-2 truncate">
                                <div
                                  className={`w-4 h-4 rounded flex items-center justify-center shrink-0 text-[10px] ${
                                    isSelected
                                      ? 'bg-blue-600 text-white'
                                      : 'border border-slate-600 bg-slate-900'
                                  }`}
                                >
                                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                </div>
                                <span className="truncate font-bold">{s.subject}</span>
                              </div>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono shrink-0 font-bold ${
                                  isSelected
                                    ? 'bg-blue-500/40 text-blue-200 border border-blue-400/40'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {s.studentCount}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Selected Summary Pill Badges */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-400 font-medium">
                          Allotted to this Form ({selectedPracticalSubjects.length}):
                        </span>
                        {selectedPracticalSubjects.map((subj) => {
                          const count = paperAllottedSubjects.find(
                            (p) => p.subject.toUpperCase() === subj.toUpperCase()
                          )?.studentCount || (allottedStudentsBySubject[subj.toUpperCase()]?.length || 0);

                          return (
                            <span
                              key={subj}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 shadow-sm"
                            >
                              <span>{subj}</span>
                              <span className="text-[10px] font-mono text-blue-400">({count})</span>
                              <button
                                type="button"
                                onClick={() => handleToggleSubject(subj)}
                                className="text-blue-300 hover:text-white ml-0.5 p-0.5 rounded hover:bg-blue-500/30 transition-colors"
                                title={`Remove ${subj}`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* STEP 7: Incharge and Examiner Assigned */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-850">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-emerald-400 mb-1.5">
                        Step 7: Subject Incharge Name *
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          required
                          value={inchargeName}
                          onChange={(e) => setInchargeName(e.target.value)}
                          placeholder="Enter subject incharge name"
                          className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-bold"
                        />
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1">
                        All selected subjects above will be evaluated by this Incharge under this single Practical Form.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1.5">
                        Examiner Name (External / Internal)
                      </label>
                      <input
                        type="text"
                        value={examinerName}
                        onChange={(e) => setExaminerName(e.target.value)}
                        placeholder="e.g. Dr. R. K. Singh (Optional)"
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>

                {/* STEP 8: ALLOTTED STUDENTS REAL-TIME RETRIEVAL & PREVIEW */}
                <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-cyan-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                        Step 8: Matching Allotted Student Roster
                      </h4>
                      {loadingAllottedStudents ? (
                        <span className="text-[11px] text-slate-500 flex items-center gap-1">
                          <div className="w-3 h-3 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                          <span>Searching records...</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono">
                          {allottedStudents.length} Students Retrieved
                        </span>
                      )}
                    </div>

                    {/* Subject Filter Tabs */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewSubjectFilter('ALL');
                          setPreviewPage(1);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                          previewSubjectFilter === 'ALL'
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        All ({allottedStudents.length})
                      </button>
                      {selectedPracticalSubjects.map((sub) => {
                        const count = allottedStudentsBySubject[sub.toUpperCase()]?.length || 0;
                        return (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setPreviewSubjectFilter(sub);
                              setPreviewPage(1);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                              previewSubjectFilter.toUpperCase() === sub.toUpperCase()
                                ? 'bg-blue-600 text-white'
                                : 'bg-slate-900 text-slate-400 hover:text-white'
                            }`}
                          >
                            {sub} ({count})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {allottedStudents.length === 0 && !loadingAllottedStudents ? (
                    <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">No Allocated Students Found For Selected Subjects</p>
                        <p className="text-[11px] text-amber-200/80 mt-0.5">
                          There are currently no students matching Session {selectedSession}, {selectedSemester}, Subjects [{selectedPracticalSubjects.join(', ')}]. Please verify your selections.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="relative flex-1 max-w-xs">
                          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                          <input
                            type="text"
                            value={previewSearch}
                            onChange={(e) => {
                              setPreviewSearch(e.target.value);
                              setPreviewPage(1);
                            }}
                            placeholder="Search students in preview..."
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>

                        <div className="text-xs text-slate-400">
                          Showing {(previewPage - 1) * previewPageSize + 1} -{' '}
                          {Math.min(previewPage * previewPageSize, filteredAllottedStudents.length)} of{' '}
                          <span className="font-bold text-white">{filteredAllottedStudents.length}</span> students
                        </div>
                      </div>

                      <div className="max-h-56 overflow-y-auto border border-slate-800 rounded-xl">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-900/90 sticky top-0 border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                            <tr>
                              <th className="py-2 px-3 w-12 text-center">#</th>
                              <th className="py-2 px-3">Student Name</th>
                              <th className="py-2 px-3 w-36 font-mono">Roll Number</th>
                              <th className="py-2 px-3 w-28">Subject</th>
                              <th className="py-2 px-3 w-24 text-right">Allocation</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60 font-sans">
                            {paginatedPreviewStudents.map((std, idx) => (
                              <tr key={std.id} className="hover:bg-slate-800/40">
                                <td className="py-1.5 px-3 text-center font-mono text-slate-500">
                                  {(previewPage - 1) * previewPageSize + idx + 1}
                                </td>
                                <td className="py-1.5 px-3 font-semibold text-slate-200">
                                  {std.studentName}
                                </td>
                                <td className="py-1.5 px-3 font-mono text-cyan-300">
                                  {std.rollNumber}
                                </td>
                                <td className="py-1.5 px-3 text-slate-300">
                                  {std.subject}
                                </td>
                                <td className="py-1.5 px-3 text-right">
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                    Allotted
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Pagination */}
                      {totalPreviewPages > 1 && (
                        <div className="flex items-center justify-end gap-2 pt-1 text-xs">
                          <button
                            type="button"
                            disabled={previewPage === 1}
                            onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                            className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-400 disabled:opacity-40"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-slate-400">
                            Page {previewPage} of {totalPreviewPages}
                          </span>
                          <button
                            type="button"
                            disabled={previewPage === totalPreviewPages}
                            onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                            className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-400 disabled:opacity-40"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* FORM TITLE & EXAMINATION METADATA */}
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                      Practical Form Title *
                    </label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Practical Exam Title"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-semibold"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Course / Degree
                      </label>
                      <input
                        type="text"
                        value={course}
                        onChange={(e) => setCourse(e.target.value)}
                        placeholder="B.A GEOGRAPHY"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Exam Session Name
                      </label>
                      <input
                        type="text"
                        value={examName}
                        onChange={(e) => setExamName(e.target.value)}
                        placeholder="e.g. Practical Examination"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Section
                      </label>
                      <input
                        type="text"
                        value={section}
                        onChange={(e) => setSection(e.target.value)}
                        placeholder="Section A"
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  {/* Marks & Scoring Rules */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Max Marks *
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        required
                        value={maxMarks}
                        onChange={(e) => handleMaxMarksChange(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono focus:outline-none focus:border-blue-500 font-bold"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-amber-300 mb-1">
                        Min Passing Marks *
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={maxMarks}
                        required
                        value={minPassingMarks}
                        onChange={(e) => setMinPassingMarks(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-slate-900 border border-amber-500/40 rounded-lg text-xs text-amber-300 font-mono focus:outline-none focus:border-amber-400 font-bold"
                      />
                      <span className="text-[10px] text-slate-500 mt-0.5 block">Pass threshold</span>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Allow Decimals
                      </label>
                      <select
                        value={allowDecimals ? 'YES' : 'NO'}
                        onChange={(e) => setAllowDecimals(e.target.value === 'YES')}
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      >
                        <option value="NO">No (Integers Only)</option>
                        <option value="YES">Yes (e.g. 42.5)</option>
                      </select>
                    </div>
                  </div>

                  {/* Instructions & Status */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Examiner Instructions
                      </label>
                      <textarea
                        rows={2}
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                        Publish Status
                      </label>
                      <select
                        value={status}
                        onChange={(e) => setStatus(e.target.value as any)}
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 focus:outline-none focus:border-blue-500"
                      >
                        <option value="published">Published (Link Active)</option>
                        <option value="draft">Draft (Restricted)</option>
                        <option value="closed">Closed (Locked)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Modal Buttons */}
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateModal(false);
                      setEditingForm(null);
                    }}
                    className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/30 disabled:opacity-50 transition-all cursor-pointer flex items-center gap-2"
                  >
                    {loading ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle className="w-4 h-4" />
                        <span>
                          {editingForm
                            ? 'Update Form'
                            : `Generate Practical Form (${allottedStudents.length} Students Linked)`}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* CANDIDATE ROSTER & VIEW ALLOTTED CANDIDATES MODAL */}
      {activeRosterForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 sm:p-8 my-6 max-h-[92vh] flex flex-col justify-between">
            <div>
              {/* Header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30">
                      {activeRosterForm.subjectCode}
                    </span>
                    <h3 className="text-lg font-bold text-slate-100">
                      Candidate Roster: {activeRosterForm.title}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Academic Session: <span className="text-white font-mono">{activeRosterForm.session || activeRosterForm.examYear}</span> • Semester:{' '}
                    <span className="text-white font-medium">{activeRosterForm.semester}</span> • Paper:{' '}
                    <span className="text-amber-400 font-bold">{activeRosterForm.paperName || 'MJC-5'}</span> • Incharge:{' '}
                    <span className="text-emerald-400 font-semibold">{activeRosterForm.inchargeName || 'ANIKET PATEL'}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleLock(activeRosterForm)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                      activeRosterForm.isStudentListLocked
                        ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                        : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                    }`}
                  >
                    {activeRosterForm.isStudentListLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{activeRosterForm.isStudentListLocked ? 'Locked (Secure)' : 'Unlocked'}</span>
                  </button>

                  <button
                    onClick={() => setActiveRosterForm(null)}
                    className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Status Banner */}
              <div className="my-4 p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs text-slate-300">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>
                    <strong>Candidate Enrollment:</strong> Enrolled students are securely linked to this practical examination form.
                  </span>
                </div>
                <span className="font-mono font-bold text-amber-400 whitespace-nowrap ml-2">
                  {currentEnrollments.length} Enrolled Candidates
                </span>
              </div>

              {/* Search and Navigation */}
              <div className="flex items-center justify-between gap-3 mb-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={rosterSearch}
                    onChange={(e) => {
                      setRosterSearch(e.target.value);
                      setRosterPage(1);
                    }}
                    placeholder="Search candidate by name or roll number..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-4 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="text-xs text-slate-400">
                  Showing {(rosterPage - 1) * rosterPageSize + 1} -{' '}
                  {Math.min(rosterPage * rosterPageSize, filteredRosterEnrollments.length)} of{' '}
                  <span className="font-bold text-white">{filteredRosterEnrollments.length}</span> candidates
                </div>
              </div>

              {/* Roster Table */}
              <div className="max-h-80 overflow-y-auto border border-slate-800 rounded-xl">
                {loadingEnrollments ? (
                  <div className="p-8 text-center text-slate-500 text-xs">
                    <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                    <span>Loading candidates...</span>
                  </div>
                ) : filteredRosterEnrollments.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-xs">
                    No candidates found matching search.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 sticky top-0 border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-3 w-12 text-center">S.No</th>
                        <th className="py-2.5 px-3">Student Name</th>
                        <th className="py-2.5 px-3 w-36 font-mono">Roll Number</th>
                        <th className="py-2.5 px-3 w-32">Subject</th>
                        <th className="py-2.5 px-3 w-28">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-sans">
                      {paginatedRosterEnrollments.map((enr, idx) => (
                        <tr key={enr.id} className="hover:bg-slate-800/40">
                          <td className="py-2 px-3 text-center font-mono text-slate-500">
                            {(rosterPage - 1) * rosterPageSize + idx + 1}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-100">
                            {enr.studentName}
                          </td>
                          <td className="py-2 px-3 font-mono text-cyan-300">
                            {enr.rollNumber}
                          </td>
                          <td className="py-2 px-3 text-slate-300">
                            {enr.subject || activeRosterForm.subjectName || 'GEOGRAPHY'}
                          </td>
                          <td className="py-2 px-3">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              Verified
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Roster Pagination */}
              {totalRosterPages > 1 && (
                <div className="flex items-center justify-between pt-3 text-xs text-slate-400">
                  <span>
                    Total: <strong className="text-white">{filteredRosterEnrollments.length}</strong> candidates
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={rosterPage === 1}
                      onClick={() => setRosterPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span>
                      Page {rosterPage} of {totalRosterPages}
                    </span>
                    <button
                      type="button"
                      disabled={rosterPage === totalRosterPages}
                      onClick={() => setRosterPage((p) => Math.min(totalRosterPages, p + 1))}
                      className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 disabled:opacity-40"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center justify-between mt-4">
              <button
                type="button"
                onClick={() => onOpenMarksView(activeRosterForm)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition cursor-pointer"
              >
                <Award className="w-3.5 h-3.5" />
                <span>Go to Marks Evaluation</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveRosterForm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300 hover:bg-slate-700 transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Feedback Banner */}
      {actionFeedback && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl flex items-center gap-2.5 ${
            actionFeedback.type === 'error'
              ? 'bg-rose-950 border-rose-500/50 text-rose-200'
              : 'bg-emerald-950 border-emerald-500/50 text-emerald-200'
          }`}
        >
          <span>{actionFeedback.text}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* In-App Confirm Modal (replaces blocked window.confirm) */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-100">{pendingConfirm.title}</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{pendingConfirm.message}</p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  try {
                    setConfirmBusy(true);
                    await pendingConfirm.onConfirm();
                    setPendingConfirm(null);
                  } catch (err: any) {
                    setActionFeedback({
                      type: 'error',
                      text: err?.message || 'Action failed. Please try again.',
                    });
                    setPendingConfirm(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50 ${
                  pendingConfirm.danger
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-blue-600 hover:bg-blue-500'
                }`}
              >
                {confirmBusy ? 'Please wait...' : pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
