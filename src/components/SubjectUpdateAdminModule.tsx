import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  Plus,
  Link2,
  Copy,
  Check,
  ExternalLink,
  Unlock,
  Ban,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Users,
  Save,
  Send,
  ShieldCheck,
  UserPlus,
  X,
  RefreshCw,
  FileSpreadsheet,
  Lock,
  Clock,
  Pencil,
  Trash2,
  User,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  AssignedMajorSummary,
  Department,
  DynamicSubjectType,
  MajorIncharge,
  MasterSubject,
  NepEligibilityRule,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
  NepSubjectUpdateForm,
  Student,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getSubjectTypes,
} from '../services/collegeService';
import {
  getMajorIncharges,
  getMasterSubjects,
  getNepEligibilityRules,
  getNepStudentEnrollments,
  getSubjectUpdateForms,
  saveSubjectUpdateForm,
  deleteSubjectUpdateForm,
  saveSubjectUpdateSelectionsAdmin,
  syncNepStudentEnrollmentsBatch,
  unlockSubjectUpdateFormAdmin,
} from '../services/nepService';
import {
  MultiMajorPicker,
  formatAssignedMajorCodes,
  getFormAssignedMajors,
} from './MultiMajorPicker';
import { SubjectCombinationImportModal } from './SubjectCombinationImportModal';
import { NepStudentExcelImportModal } from './NepStudentExcelImportModal';

interface SubjectUpdateAdminModuleProps {
  departments: Department[];
  directoryStudents: Student[];
  onOpenPublicPreview: (token: string) => void;
}

export const SubjectUpdateAdminModule: React.FC<SubjectUpdateAdminModuleProps> = ({
  departments,
  directoryStudents,
  onOpenPublicPreview,
}) => {
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [rules, setRules] = useState<NepEligibilityRule[]>([]);
  const [incharges, setIncharges] = useState<MajorIncharge[]>([]);
  const [forms, setForms] = useState<NepSubjectUpdateForm[]>([]);
  const [selectedFormId, setSelectedFormId] = useState<string>('');
  const [enrollments, setEnrollments] = useState<NepStudentEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingEnrollments, setLoadingEnrollments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'pending' | 'incomplete' | 'draft' | 'submitted' | 'verified'>('ALL');
  const [majorFilter, setMajorFilter] = useState<string>('ALL');
  const [copiedFormId, setCopiedFormId] = useState<string | null>(null);

  // Create / Modify Form Modal
  const [showCreateFormModal, setShowCreateFormModal] = useState(false);
  const [editingFormId, setEditingFormId] = useState<string | null>(null);
  const [newFormTitle, setNewFormTitle] = useState('');
  const [newFormSession, setNewFormSession] = useState('');
  const [newFormSemester, setNewFormSemester] = useState('');
  const [newFormDepartmentId, setNewFormDepartmentId] = useState('');
  const [showAllDeptsInCreate, setShowAllDeptsInCreate] = useState(false);
  const [newFormMajorIds, setNewFormMajorIds] = useState<string[]>([]);
  const [newFormInchargeId, setNewFormInchargeId] = useState('');
  const [newFormInchargeName, setNewFormInchargeName] = useState('');
  const [newFormExpiresAt, setNewFormExpiresAt] = useState('');
  const [newFormRegenerateToken, setNewFormRegenerateToken] = useState(false);
  const [creatingForm, setCreatingForm] = useState(false);
  const [lastCreatedFormLink, setLastCreatedFormLink] = useState<{
    title: string;
    url: string;
    token: string;
  } | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);

  // Student Subject Selection Editor Drawer/Modal
  const [editingStudent, setEditingStudent] = useState<NepStudentEnrollment | null>(null);
  const [draftAllocations, setDraftAllocations] = useState<Record<string, NepSubjectSelectionItem[]>>({});
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  // Sync / Quick Add Students to NEP Roster Modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [manualMajorCode, setManualMajorCode] = useState('');
  const [manualRoll, setManualRoll] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualFather, setManualFather] = useState('');
  const [manualSection, setManualSection] = useState('');
  const [syncingStudents, setSyncingStudents] = useState(false);

  // In-app unlock & delete confirmation modals (avoids blocked browser window.confirm in iframes)
  const [pendingUnlockForm, setPendingUnlockForm] = useState<NepSubjectUpdateForm | null>(null);
  const [unlockingFormId, setUnlockingFormId] = useState<string | null>(null);
  const [pendingDeleteForm, setPendingDeleteForm] = useState<NepSubjectUpdateForm | null>(null);
  const [deletingFormId, setDeletingFormId] = useState<string | null>(null);
  const [showComboImportModal, setShowComboImportModal] = useState(false);
  const [showStudentExcelModal, setShowStudentExcelModal] = useState(false);
  const [subjectTypes, setSubjectTypes] = useState<DynamicSubjectType[]>([]);

  const loadBase = async () => {
    try {
      setLoading(true);
      setError(null);
      const [sessRes, semRes, subjRes, ruleRes, incRes, formRes, typesRes] = await Promise.allSettled([
        getAcademicSessions(),
        getAcademicSemesters(),
        getMasterSubjects(),
        getNepEligibilityRules(),
        getMajorIncharges(),
        getSubjectUpdateForms(),
        getSubjectTypes(),
      ]);
      if (typesRes.status === 'fulfilled') setSubjectTypes(typesRes.value);
      const errors: string[] = [];
      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value);
      } else {
        errors.push(sessRes.reason?.message || 'Failed to load sessions.');
      }
      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
      } else {
        errors.push(semRes.reason?.message || 'Failed to load semesters.');
      }
      if (subjRes.status === 'fulfilled') setMasterSubjects(subjRes.value);
      else errors.push(subjRes.reason?.message || 'Failed to load Central Subject Master.');
      if (ruleRes.status === 'fulfilled') setRules(ruleRes.value);
      else errors.push(ruleRes.reason?.message || 'Failed to load eligibility rules.');
      if (incRes.status === 'fulfilled') setIncharges(incRes.value);
      else errors.push(incRes.reason?.message || 'Failed to load Major Incharges.');
      if (formRes.status === 'fulfilled') {
        setForms(formRes.value);
        if (formRes.value.length === 0) {
          setSelectedFormId('');
        } else if (!formRes.value.some((f) => f.id === selectedFormId)) {
          setSelectedFormId(formRes.value[0].id);
        }
      } else {
        errors.push(formRes.reason?.message || 'Failed to load Subject Update forms.');
      }
      if (errors.length > 0) setError(errors.join(' '));
    } catch (err: any) {
      setError(err.message || 'Failed to load Subject Update configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBase();
  }, []);

  const selectedForm = useMemo(
    () => forms.find((f) => f.id === selectedFormId) || null,
    [forms, selectedFormId]
  );

  const selectedFormMajors = useMemo(
    () => (selectedForm ? getFormAssignedMajors(selectedForm) : []),
    [selectedForm]
  );

  const loadEnrollmentsForForm = async (form: NepSubjectUpdateForm | null) => {
    if (!form) {
      setEnrollments([]);
      return;
    }
    try {
      setLoadingEnrollments(true);
      const assignedCodes = getFormAssignedMajors(form).map((m) => m.majorSubjectCode);
      const list = await getNepStudentEnrollments({
        session: form.session,
        semester: form.semester,
        majorSubjectCodes: assignedCodes,
      });
      setEnrollments(list);
    } catch (err: any) {
      setError(err.message || 'Failed to load Major-scoped NEP students.');
    } finally {
      setLoadingEnrollments(false);
    }
  };

  useEffect(() => {
    setMajorFilter('ALL');
    loadEnrollmentsForForm(selectedForm);
  }, [selectedForm?.id, selectedForm?.updatedAt]);

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC' && s.isActive !== false
      ),
    [masterSubjects]
  );

  const mjcCountByDept = useMemo(() => {
    const counts = new Map<string, number>();
    majorSubjects.forEach((m) => {
      if (!m.departmentId) return;
      counts.set(m.departmentId, (counts.get(m.departmentId) || 0) + 1);
    });
    return counts;
  }, [majorSubjects]);

  const pickerMajorSubjects = useMemo(() => {
    if (!newFormDepartmentId || showAllDeptsInCreate) return majorSubjects;
    return majorSubjects.filter((m) => m.departmentId === newFormDepartmentId);
  }, [majorSubjects, newFormDepartmentId, showAllDeptsInCreate]);

  const resolveDepartmentIncharge = (
    deptId: string,
    deptMajorIds: string[] = [],
    sessionFilter = newFormSession,
    semesterFilter = newFormSemester
  ): { inchargeId: string; inchargeName: string; source: 'incharge' | 'department' | null } => {
    if (!deptId) return { inchargeId: '', inchargeName: '', source: null };
    const deptObj = departments.find((d) => d.id === deptId);
    const deptNameLower = (deptObj?.name || '').trim().toLowerCase();
    const majorIdSet = new Set(deptMajorIds);

    const activeIncharges = incharges.filter((i) => i.isActive !== false && !i.isRevoked);
    const matchesDept = (inc: MajorIncharge) => {
      if (inc.departmentId && inc.departmentId === deptId) return true;
      if (deptNameLower && (inc.departmentName || '').trim().toLowerCase() === deptNameLower) {
        return true;
      }
      if (majorIdSet.size > 0) {
        const incMajors = getFormAssignedMajors(inc);
        return incMajors.some((im) => majorIdSet.has(im.majorSubjectId));
      }
      return false;
    };

    const deptCandidates = activeIncharges.filter(matchesDept);
    const bestInc =
      deptCandidates.find(
        (i) =>
          sessionFilter &&
          semesterFilter &&
          i.session === sessionFilter &&
          i.semester === semesterFilter
      ) ||
      deptCandidates.find((i) => sessionFilter && i.session === sessionFilter) ||
      deptCandidates[0];

    if (bestInc && bestInc.inchargeName?.trim()) {
      return {
        inchargeId: bestInc.id,
        inchargeName: bestInc.inchargeName.trim(),
        source: 'incharge',
      };
    }

    const deptCoord = (deptObj?.coordinator || '').trim();
    if (deptCoord) {
      return { inchargeId: '', inchargeName: deptCoord, source: 'department' };
    }

    return { inchargeId: '', inchargeName: '', source: null };
  };

  const applyDepartmentSelection = (deptId: string) => {
    setNewFormDepartmentId(deptId);
    setShowAllDeptsInCreate(false);
    if (!deptId) {
      setNewFormInchargeId('');
      setNewFormInchargeName('');
      return;
    }
    const deptMajors = majorSubjects.filter((m) => m.departmentId === deptId);
    const deptMajorIds = deptMajors.map((m) => m.id);
    setNewFormMajorIds(deptMajorIds);

    // Auto-fetch incharge from existing MajorIncharge record or Department coordinator
    const resolved = resolveDepartmentIncharge(deptId, deptMajorIds);
    setNewFormInchargeId(resolved.inchargeId);
    setNewFormInchargeName(resolved.inchargeName);
  };

  // Rules matching any of the currently selected form's allotted Majors
  const formRules = useMemo(() => {
    if (!selectedForm) return [];
    const allowedCodes = new Set(
      getFormAssignedMajors(selectedForm).map((m) => m.majorSubjectCode.toUpperCase())
    );
    return rules.filter(
      (r) =>
        r.isActive !== false &&
        r.session === selectedForm.session &&
        r.semester === selectedForm.semester &&
        allowedCodes.has(r.majorSubjectCode.toUpperCase())
    );
  }, [rules, selectedForm]);

  // Rules strictly scoped to the student being edited (excluding locked MJC)
  const editingStudentRules = useMemo(() => {
    if (!editingStudent) return [];
    return formRules.filter(
      (r) =>
        r.majorSubjectCode.toUpperCase() === editingStudent.majorSubjectCode.toUpperCase() &&
        r.subjectType.toUpperCase() !== 'MJC'
    );
  }, [formRules, editingStudent]);

  const missingRuleMajors = useMemo(() => {
    if (!selectedForm) return [];
    const covered = new Set(formRules.map((r) => r.majorSubjectCode.toUpperCase()));
    return selectedFormMajors.filter((m) => !covered.has(m.majorSubjectCode.toUpperCase()));
  }, [selectedForm, selectedFormMajors, formRules]);

  const openCreateFormModal = () => {
    setEditingFormId(null);
    setNewFormTitle('');
    setNewFormSession('');
    setNewFormSemester('');
    setNewFormDepartmentId('');
    setShowAllDeptsInCreate(false);
    setNewFormMajorIds([]);
    setNewFormInchargeId('');
    setNewFormInchargeName('');
    setNewFormExpiresAt('');
    setNewFormRegenerateToken(false);
    setError(null);
    setShowCreateFormModal(true);
  };

  const openEditFormModal = (form: NepSubjectUpdateForm) => {
    const formMajors = getFormAssignedMajors(form);
    const matchedMajorIds = formMajors
      .map((fm) => {
        const byId = majorSubjects.find((m) => m.id === fm.majorSubjectId);
        if (byId) return byId.id;
        return (
          majorSubjects.find(
            (m) => m.subjectCode.toUpperCase() === fm.majorSubjectCode.toUpperCase()
          )?.id || ''
        );
      })
      .filter(Boolean);
    const uniqueIds = Array.from(new Set(matchedMajorIds));
    const hasMixedDepts = Boolean(
      form.departmentId &&
        uniqueIds.some((id) => {
          const subj = majorSubjects.find((m) => m.id === id);
          return subj && subj.departmentId !== form.departmentId;
        })
    );

    setEditingFormId(form.id);
    setNewFormTitle(form.title || '');
    setNewFormSession(form.session || '');
    setNewFormSemester(form.semester || '');
    setNewFormDepartmentId(form.departmentId || '');
    setShowAllDeptsInCreate(hasMixedDepts);
    setNewFormMajorIds(uniqueIds);
    const existingCleanIncharge =
      form.inchargeName && form.inchargeName !== 'Admin Managed' ? form.inchargeName.trim() : '';
    const autoResolved =
      !existingCleanIncharge && form.departmentId
        ? resolveDepartmentIncharge(form.departmentId, uniqueIds, form.session, form.semester)
        : null;

    setNewFormInchargeId(form.inchargeId || autoResolved?.inchargeId || '');
    setNewFormInchargeName(existingCleanIncharge || autoResolved?.inchargeName || '');
    setNewFormExpiresAt(form.tokenExpiresAt ? form.tokenExpiresAt.slice(0, 10) : '');
    setNewFormRegenerateToken(false);
    setError(null);
    setShowCreateFormModal(true);
  };

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFormSession) {
      setError('Please choose a Session for this Subject Update form.');
      return;
    }
    if (!newFormSemester) {
      setError('Please choose a Semester for this Subject Update form.');
      return;
    }
    const chosenMajors = majorSubjects.filter((m) => newFormMajorIds.includes(m.id));
    if (chosenMajors.length === 0) {
      setError('Select at least one Major Subject (MJC) for this Subject Update form.');
      return;
    }
    const primaryMajor = chosenMajors[0];
    const selectedDept = departments.find((d) => d.id === newFormDepartmentId);
    const deptDisplayName = selectedDept
      ? selectedDept.code
        ? `${selectedDept.code} — ${selectedDept.name}`
        : selectedDept.name
      : '';
    const assignedMajors: AssignedMajorSummary[] = chosenMajors.map((m) => ({
      majorSubjectId: m.id,
      majorSubjectCode: m.subjectCode,
      majorSubjectName: m.subjectName,
      departmentId: m.departmentId || undefined,
      departmentName: m.departmentName || undefined,
    }));
    const defaultTitle = selectedDept
      ? `${deptDisplayName} Subject Update — ${newFormSemester}`
      : chosenMajors.length === 1
        ? `${primaryMajor.subjectName} (${primaryMajor.subjectCode}) Subject Update — ${newFormSemester}`
        : `${chosenMajors.map((m) => m.subjectCode).join(', ')} Subject Update — ${newFormSemester}`;
    const inc = incharges.find((i) => i.id === newFormInchargeId);
    const deptAuto = selectedDept
      ? resolveDepartmentIncharge(
          selectedDept.id,
          chosenMajors.map((m) => m.id),
          newFormSession,
          newFormSemester
        )
      : null;
    const resolvedInchargeName =
      newFormInchargeName.trim() ||
      inc?.inchargeName ||
      deptAuto?.inchargeName ||
      selectedDept?.coordinator?.trim() ||
      'Admin Managed';
    const resolvedInchargeId = inc?.id || deptAuto?.inchargeId || '';
    const isEditing = Boolean(editingFormId);

    try {
      setCreatingForm(true);
      setError(null);
      const saved = await saveSubjectUpdateForm({
        ...(editingFormId ? { id: editingFormId } : {}),
        title: newFormTitle.trim() || defaultTitle,
        session: newFormSession,
        semester: newFormSemester,
        departmentId: selectedDept?.id || primaryMajor.departmentId || '',
        departmentName: selectedDept?.name || primaryMajor.departmentName || '',
        majorSubjectId: primaryMajor.id,
        majorSubjectCode: primaryMajor.subjectCode,
        majorSubjectName: primaryMajor.subjectName,
        assignedMajors,
        inchargeId: resolvedInchargeId,
        inchargeName: resolvedInchargeName,
        isActive: isEditing
          ? forms.find((f) => f.id === editingFormId)?.isActive ?? true
          : true,
        tokenExpiresAt: newFormExpiresAt
          ? new Date(`${newFormExpiresAt}T23:59:59`).toISOString()
          : '',
        ...(isEditing && newFormRegenerateToken ? { regenerateToken: true } : {}),
      });
      const shareUrl = `${window.location.origin}/?mode=subject-update&token=${encodeURIComponent(
        saved.accessToken
      )}`;
      setShowCreateFormModal(false);
      setEditingFormId(null);
      setNewFormTitle('');
      setNewFormInchargeId('');
      setNewFormInchargeName('');
      setNewFormRegenerateToken(false);
      if (!isEditing || newFormRegenerateToken) {
        setLastCreatedFormLink({
          title: saved.title,
          url: shareUrl,
          token: saved.accessToken,
        });
        setCopiedBanner(false);
      }
      setSuccessMsg(
        isEditing
          ? `Updated Subject Update form "${saved.title}".`
          : `Created Subject Update form "${saved.title}".`
      );
      await loadBase();
      setSelectedFormId(saved.id);
    } catch (err: any) {
      setError(err.message || `Failed to ${isEditing ? 'update' : 'create'} Subject Update form.`);
    } finally {
      setCreatingForm(false);
    }
  };

  const confirmDeleteForm = async () => {
    if (!pendingDeleteForm) return;
    const form = pendingDeleteForm;
    try {
      setDeletingFormId(form.id);
      setError(null);
      await deleteSubjectUpdateForm(form.id);
      setPendingDeleteForm(null);
      if (lastCreatedFormLink?.token === form.accessToken) {
        setLastCreatedFormLink(null);
      }
      setSuccessMsg(
        `Deleted Subject Update form "${form.title}". Student records and saved marks are preserved.`
      );
      await loadBase();
    } catch (err: any) {
      setPendingDeleteForm(null);
      setError(err.message || 'Failed to delete Subject Update form.');
    } finally {
      setDeletingFormId(null);
    }
  };

  const handleCopyLink = (form: NepSubjectUpdateForm) => {
    const url = `${window.location.origin}/?mode=subject-update&token=${encodeURIComponent(form.accessToken)}`;
    navigator.clipboard.writeText(url);
    setCopiedFormId(form.id);
    setTimeout(() => setCopiedFormId(null), 2000);
  };

  const handleToggleFormActive = async (form: NepSubjectUpdateForm) => {
    const currentlyActive = form.isActive && !form.isRevoked;
    try {
      await saveSubjectUpdateForm({
        ...form,
        isActive: !currentlyActive,
        isRevoked: currentlyActive,
      });
      setSuccessMsg(`${currentlyActive ? 'Deactivated' : 'Activated'} link for ${form.title}.`);
      await loadBase();
    } catch (err: any) {
      setError(err.message || 'Failed to update form link status.');
    }
  };

  const handleUnlockForm = (form: NepSubjectUpdateForm) => {
    setError(null);
    setSuccessMsg(null);
    setPendingUnlockForm(form);
  };

  const confirmUnlockForm = async () => {
    if (!pendingUnlockForm) return;
    const form = pendingUnlockForm;
    try {
      setUnlockingFormId(form.id);
      await unlockSubjectUpdateFormAdmin(form.id);
      setPendingUnlockForm(null);
      setSuccessMsg(`Unlocked Subject Update entries for ${formatAssignedMajorCodes(form)}.`);
      await loadBase();
      await loadEnrollmentsForForm(form);
    } catch (err: any) {
      setPendingUnlockForm(null);
      setError(err.message || 'Failed to unlock Subject Update form.');
    } finally {
      setUnlockingFormId(null);
    }
  };

  const openStudentEditor = (student: NepStudentEnrollment) => {
    setEditingStudent(student);
    const cloned: Record<string, NepSubjectSelectionItem[]> = {};
    Object.entries(student.selectedSubjects || {}).forEach(([type, list]) => {
      cloned[type] = [...list];
    });
    setDraftAllocations(cloned);
    setSelectionError(null);
  };

  const getAdminRuleKey = (
    allocs: Record<string, NepSubjectSelectionItem[]> | undefined,
    subjectType: string
  ) => {
    if (!allocs) return subjectType;
    const target = subjectType.toUpperCase();
    return Object.keys(allocs).find((k) => k.toUpperCase() === target) || subjectType;
  };

  const getAdminRuleChosen = (
    allocs: Record<string, NepSubjectSelectionItem[]> | undefined,
    subjectType: string
  ): NepSubjectSelectionItem[] => {
    if (!allocs) return [];
    const key = getAdminRuleKey(allocs, subjectType);
    return Array.isArray(allocs[key]) ? allocs[key] : [];
  };

  const setSingleStudentSubject = (rule: NepEligibilityRule, selectedCode: string) => {
    if (rule.subjectType.toUpperCase() === 'MJC') return;
    setDraftAllocations((prev) => {
      const next = { ...prev };
      const key = getAdminRuleKey(next, rule.subjectType);
      if (!selectedCode) {
        next[key] = [];
        return next;
      }
      const allowed = rule.allowedSubjects.find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      const existing = getAdminRuleChosen(next, rule.subjectType).find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      const chosen = allowed || existing;
      if (!chosen) return prev;
      next[key] = [
        {
          subjectId: chosen.subjectId,
          subjectCode: chosen.subjectCode,
          subjectName: chosen.subjectName,
          subjectType: rule.subjectType,
        },
      ];
      return next;
    });
    setSelectionError(null);
  };

  const addMultiStudentSubject = (rule: NepEligibilityRule, selectedCode: string) => {
    if (!selectedCode || rule.subjectType.toUpperCase() === 'MJC') return;
    setDraftAllocations((prev) => {
      const next = { ...prev };
      const key = getAdminRuleKey(next, rule.subjectType);
      const current = getAdminRuleChosen(next, rule.subjectType);
      if (current.length >= rule.maxSelect) return prev;
      if (current.some((c) => c.subjectCode.toUpperCase() === selectedCode.toUpperCase())) {
        return prev;
      }
      const allowed = rule.allowedSubjects.find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      if (!allowed) return prev;
      next[key] = [
        ...current,
        {
          subjectId: allowed.subjectId,
          subjectCode: allowed.subjectCode,
          subjectName: allowed.subjectName,
          subjectType: rule.subjectType,
        },
      ];
      return next;
    });
    setSelectionError(null);
  };

  const removeMultiStudentSubject = (rule: NepEligibilityRule, subjectCode: string) => {
    if (rule.subjectType.toUpperCase() === 'MJC') return;
    setDraftAllocations((prev) => {
      const next = { ...prev };
      const key = getAdminRuleKey(next, rule.subjectType);
      const current = getAdminRuleChosen(next, rule.subjectType);
      next[key] = current.filter(
        (c) => c.subjectCode.toUpperCase() !== subjectCode.toUpperCase()
      );
      return next;
    });
    setSelectionError(null);
  };

  const getMissingRulesForEnrollment = (std: NepStudentEnrollment) => {
    const stdRules = formRules.filter(
      (r) =>
        r.majorSubjectCode.toUpperCase() === std.majorSubjectCode.toUpperCase() &&
        r.subjectType.toUpperCase() !== 'MJC'
    );
    return stdRules.filter((rule) => {
      const chosen = getAdminRuleChosen(std.selectedSubjects, rule.subjectType);
      return rule.minSelect > 0 && chosen.length < rule.minSelect;
    });
  };

  const handleSaveStudentSelection = async (actionMode: 'draft' | 'submit' | 'verify') => {
    if (!selectedForm || !editingStudent) return;

    if (actionMode === 'submit' || actionMode === 'verify') {
      const missing = editingStudentRules.filter((rule) => {
        const chosen = getAdminRuleChosen(draftAllocations, rule.subjectType);
        return rule.minSelect > 0 && chosen.length < rule.minSelect;
      });
      if (missing.length > 0) {
        setSelectionError(
          `Please choose required subject(s) before locking: ${missing.map((m) => m.subjectType).join(', ')}.`
        );
        return;
      }
    }

    const sanitizedAllocations: Record<string, NepSubjectSelectionItem[]> = {};
    Object.entries(draftAllocations).forEach(([k, list]) => {
      if (k.toUpperCase() === 'MJC') return;
      if (Array.isArray(list) && list.length > 0) {
        sanitizedAllocations[k] = list;
      }
    });
    const originalMjc = getAdminRuleChosen(editingStudent.selectedSubjects, 'MJC');
    if (originalMjc.length > 0) {
      sanitizedAllocations.MJC = originalMjc.map((m) => ({ ...m, subjectType: 'MJC' }));
    } else if (editingStudent.majorSubjectCode) {
      sanitizedAllocations.MJC = [
        {
          subjectType: 'MJC',
          subjectId: editingStudent.majorSubjectId,
          subjectCode: editingStudent.majorSubjectCode,
          subjectName: editingStudent.majorSubjectName,
        },
      ];
    }

    try {
      setSavingSelection(true);
      setSelectionError(null);
      const res = await saveSubjectUpdateSelectionsAdmin(selectedForm.id, actionMode, [
        {
          nepEnrollmentId: editingStudent.id,
          allocations: sanitizedAllocations,
        },
      ]);
      setEditingStudent(null);
      const warnText =
        res.mismatchFlaggedCount > 0
          ? ` (${res.mismatchFlaggedCount} existing CIA mark record(s) flagged with subject mismatch alert; no CIA marks deleted.)`
          : '';
      setSuccessMsg(
        `Saved Subject Update (${actionMode.toUpperCase()}) for ${editingStudent.studentName} (${editingStudent.rollNumber}).${warnText}`
      );
      await loadBase();
      await loadEnrollmentsForForm(selectedForm);
    } catch (err: any) {
      setSelectionError(err.message || 'Validation failed while saving Subject Update.');
    } finally {
      setSavingSelection(false);
    }
  };

  const getTargetMajorForSync = () => {
    if (!selectedForm) return null;
    if (manualMajorCode) {
      const matched = selectedFormMajors.find(
        (m) => m.majorSubjectCode.toUpperCase() === manualMajorCode.toUpperCase()
      );
      if (matched) return matched;
    }
    return selectedFormMajors[0] || {
      majorSubjectId: selectedForm.majorSubjectId,
      majorSubjectCode: selectedForm.majorSubjectCode,
      majorSubjectName: selectedForm.majorSubjectName,
      departmentId: selectedForm.departmentId,
      departmentName: selectedForm.departmentName,
    };
  };

  const handleManualAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForm) return;
    if (!manualRoll.trim() || !manualName.trim()) return;
    const targetMajor = getTargetMajorForSync();
    if (!targetMajor) return;
    try {
      setSyncingStudents(true);
      await syncNepStudentEnrollmentsBatch([
        {
          rollNumber: manualRoll.trim().toUpperCase(),
          studentName: manualName.trim(),
          fatherName: manualFather.trim() || undefined,
          section: manualSection.trim() || undefined,
          session: selectedForm.session,
          semester: selectedForm.semester,
          departmentId: targetMajor.departmentId || selectedForm.departmentId,
          departmentName: targetMajor.departmentName || selectedForm.departmentName,
          majorSubjectId: targetMajor.majorSubjectId,
          majorSubjectCode: targetMajor.majorSubjectCode,
          majorSubjectName: targetMajor.majorSubjectName,
        },
      ]);
      setManualRoll('');
      setManualName('');
      setManualFather('');
      setManualSection('');
      setSuccessMsg(`Synced student into ${targetMajor.majorSubjectCode} (${selectedForm.session}).`);
      await loadEnrollmentsForForm(selectedForm);
    } catch (err: any) {
      setError(err.message || 'Failed to add student.');
    } finally {
      setSyncingStudents(false);
    }
  };

  const handleSyncFromDepartmentDirectory = async () => {
    if (!selectedForm) return;
    const targetMajor = getTargetMajorForSync();
    if (!targetMajor) return;
    const targetDeptId = targetMajor.departmentId || selectedForm.departmentId;
    const candidates = directoryStudents.filter(
      (s) =>
        (!targetDeptId || s.departmentId === targetDeptId) &&
        (!s.semester ||
          s.semester.toLowerCase() === selectedForm.semester.toLowerCase() ||
          selectedForm.semester.toLowerCase().includes(s.semester.toLowerCase()))
    );
    if (candidates.length === 0) {
      setError('No matching students found in Directory for this Department & Semester.');
      return;
    }
    try {
      setSyncingStudents(true);
      const res = await syncNepStudentEnrollmentsBatch(
        candidates.map((s) => ({
          rollNumber: s.rollNumber,
          studentName: s.studentName,
          fatherName: s.fatherName,
          section: s.section,
          session: selectedForm.session,
          semester: selectedForm.semester,
          departmentId: targetDeptId || s.departmentId,
          departmentName: targetMajor.departmentName || selectedForm.departmentName,
          majorSubjectId: targetMajor.majorSubjectId,
          majorSubjectCode: targetMajor.majorSubjectCode,
          majorSubjectName: targetMajor.majorSubjectName,
          sourceStudentId: s.id,
        }))
      );
      setShowSyncModal(false);
      setSuccessMsg(
        `Synced ${res.upsertedCount} student(s) (${res.createdCount} new, ${res.updatedCount} updated) into ${targetMajor.majorSubjectCode}.`
      );
      await loadEnrollmentsForForm(selectedForm);
    } catch (err: any) {
      setError(err.message || 'Failed to sync students.');
    } finally {
      setSyncingStudents(false);
    }
  };

  const filteredEnrollments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrollments.filter((std) => {
      if (majorFilter !== 'ALL' && std.majorSubjectCode.toUpperCase() !== majorFilter.toUpperCase()) {
        return false;
      }
      if (statusFilter === 'incomplete') {
        if (std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified') {
          return false;
        }
        if (getMissingRulesForEnrollment(std).length === 0) return false;
      } else if (statusFilter !== 'ALL' && std.subjectUpdateStatus !== statusFilter) {
        return false;
      }
      if (q) {
        return (
          std.rollNumber.toLowerCase().includes(q) ||
          std.studentName.toLowerCase().includes(q) ||
          (std.fatherName || '').toLowerCase().includes(q) ||
          std.majorSubjectCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [enrollments, searchTerm, statusFilter, majorFilter, formRules]);

  const counts = useMemo(() => {
    const submitted = enrollments.filter(
      (s) => s.subjectUpdateStatus === 'submitted' || s.subjectUpdateStatus === 'verified'
    ).length;
    const draft = enrollments.filter((s) => s.subjectUpdateStatus === 'draft').length;
    const pending = enrollments.filter((s) => s.subjectUpdateStatus === 'pending').length;
    const incomplete = enrollments.filter(
      (s) =>
        s.subjectUpdateStatus !== 'submitted' &&
        s.subjectUpdateStatus !== 'verified' &&
        getMissingRulesForEnrollment(s).length > 0
    ).length;
    return { total: enrollments.length, submitted, draft, pending, incomplete };
  }, [enrollments, formRules]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-400" />
            <h2 className="text-xl font-bold text-slate-100">
              Major-wise Subject Update Management
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Separate NEP Subject Update system. Configure Major-wise Incharge links and confirm each student's Minor (MIC), MDC, AEC, SEC, and VAC papers. Subject Update gates CIA Marks subject-by-subject.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowStudentExcelModal(true)}
            disabled={majorSubjects.length === 0 || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 disabled:opacity-50 cursor-pointer"
            title="Upload Student Excel to auto-split Major-wise and fetch subject types"
          >
            <UserPlus className="w-4 h-4" />
            <span>Upload Students Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setShowComboImportModal(true)}
            disabled={majorSubjects.length === 0 || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 disabled:opacity-50 cursor-pointer"
            title="Upload Excel sheet to auto-fetch Major-wise subject combinations"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Import Combinations Excel</span>
          </button>
          <button
            type="button"
            onClick={openCreateFormModal}
            disabled={majorSubjects.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Subject Update Link</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadBase}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {lastCreatedFormLink && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/40 shadow-lg space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Shareable Subject Update Link Ready</span>
              </div>
              <p className="text-xs text-slate-200 font-semibold truncate">
                {lastCreatedFormLink.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLastCreatedFormLink(null)}
              className="text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
              aria-label="Dismiss shareable link"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={lastCreatedFormLink.url}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 px-3 py-2 bg-slate-950 border border-emerald-500/30 rounded-xl text-[11px] font-mono text-emerald-200"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(lastCreatedFormLink.url);
                  setCopiedBanner(true);
                  setTimeout(() => setCopiedBanner(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                {copiedBanner ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedBanner ? 'Copied!' : 'Copy Link'}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenPublicPreview(lastCreatedFormLink.token)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Portal</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forms Selector & Active Link Actions */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex-1">
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Active Major Subject Update Form
            </label>
            <select
              value={selectedFormId}
              onChange={(e) => setSelectedFormId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100"
            >
              {forms.length === 0 ? (
                <option value="">No Subject Update forms created yet</option>
              ) : (
                forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title} — [{f.session} • {f.semester} • MJC: {formatAssignedMajorCodes(f)}]
                    {f.inchargeName ? ` — ${f.inchargeName}` : ''}
                  </option>
                ))
              )}
            </select>
            {selectedForm && (
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <User className="w-3 h-3 text-blue-400" />
                  <span>
                    Incharge:{' '}
                    <strong className="text-slate-200">
                      {selectedForm.inchargeName || 'Admin Managed'}
                    </strong>
                  </span>
                </span>
                {selectedForm.tokenExpiresAt && (
                  <span>
                    Expires:{' '}
                    <strong className="text-slate-300 font-mono">
                      {selectedForm.tokenExpiresAt.slice(0, 10)}
                    </strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {selectedForm && (
            <div className="flex flex-wrap items-center gap-2 pt-4 lg:pt-5">
              <button
                type="button"
                onClick={() => openEditFormModal(selectedForm)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit Form</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyLink(selectedForm)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              >
                {copiedFormId === selectedForm.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-blue-400" />
                )}
                <span>{copiedFormId === selectedForm.id ? 'Copied Link' : 'Copy Link'}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenPublicPreview(selectedForm.accessToken)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Portal</span>
              </button>

              <button
                type="button"
                onClick={() => handleUnlockForm(selectedForm)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock</span>
              </button>

              <button
                type="button"
                onClick={() => handleToggleFormActive(selectedForm)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  selectedForm.isActive && !selectedForm.isRevoked
                    ? 'bg-slate-800 text-amber-300 border-amber-500/30 hover:bg-slate-700'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>
                  {selectedForm.isActive && !selectedForm.isRevoked ? 'Revoke' : 'Reactivate'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMsg(null);
                  setPendingDeleteForm(selectedForm);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Form</span>
              </button>
            </div>
          )}
        </div>

        {selectedForm && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-800/80 text-xs">
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                Total Students
              </span>
              <span className="text-lg font-bold font-mono text-slate-100">{counts.total}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                Locked / Confirmed
              </span>
              <span className="text-lg font-bold font-mono text-emerald-300">{counts.submitted}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-blue-400 block">
                Saved (Draft)
              </span>
              <span className="text-lg font-bold font-mono text-blue-300">{counts.draft}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-amber-400 block">
                Pending
              </span>
              <span className="text-lg font-bold font-mono text-amber-300">{counts.pending}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 col-span-2 sm:col-span-1">
              <span className="text-[10px] font-bold uppercase text-rose-400 block">
                Incomplete
              </span>
              <span className="text-lg font-bold font-mono text-rose-300">{counts.incomplete}</span>
            </div>
          </div>
        )}
      </div>

      {/* Students Table & Sync Controls */}
      {selectedForm && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search roll number or student..."
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                />
              </div>

              {selectedFormMajors.length > 1 && (
                <select
                  value={majorFilter}
                  onChange={(e) => setMajorFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-indigo-500/40 rounded-lg text-xs text-indigo-200 font-semibold"
                >
                  <option value="ALL">All Allotted Majors ({selectedFormMajors.length})</option>
                  {selectedFormMajors.map((m) => (
                    <option key={m.majorSubjectCode} value={m.majorSubjectCode}>
                      {m.majorSubjectCode} — {m.majorSubjectName}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
              >
                <option value="ALL">All Statuses</option>
                <option value="pending">Pending ({counts.pending})</option>
                <option value="incomplete">Incomplete ({counts.incomplete})</option>
                <option value="draft">Saved / Draft ({counts.draft})</option>
                <option value="submitted">Submitted</option>
                <option value="verified">Verified</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setManualMajorCode(selectedFormMajors[0]?.majorSubjectCode || selectedForm.majorSubjectCode);
                setShowSyncModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add / Sync NEP Students</span>
            </button>
          </div>

          {missingRuleMajors.length > 0 && (
            <div className="p-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Missing active Major-wise eligibility rules for:{' '}
                <strong>
                  {missingRuleMajors.map((m) => m.majorSubjectCode).join(', ')} ({selectedForm.session} • {selectedForm.semester})
                </strong>
                . Configure them under Academic Management &rarr; Major-wise Subject Config.
              </span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                <tr>
                  <th className="py-3 px-4">Roll Number</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Confirmed / Draft Subjects</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loadingEnrollments ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      Loading Major-scoped NEP students...
                    </td>
                  </tr>
                ) : filteredEnrollments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      No NEP students enrolled yet for {formatAssignedMajorCodes(selectedForm)} ({selectedForm.session} • {selectedForm.semester}). Click "Add / Sync NEP Students".
                    </td>
                  </tr>
                ) : (
                  filteredEnrollments.map((std) => {
                    const extraAllocated = Object.entries(std.selectedSubjects || {})
                      .filter(([type]) => type.toUpperCase() !== 'MJC')
                      .flatMap(([type, items]) => items.map((i) => ({ ...i, type })));
                    const isLockedRow =
                      std.subjectUpdateStatus === 'verified' ||
                      std.subjectUpdateStatus === 'submitted';
                    const missingRowRules = isLockedRow ? [] : getMissingRulesForEnrollment(std);
                    return (
                      <tr key={std.id} className="hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-bold text-slate-200 tabular-nums">
                          {std.rollNumber}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-100">{std.studentName}</div>
                          {std.fatherName && (
                            <div className="text-[11px] text-slate-400">{std.fatherName}</div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300">
                              <Lock className="w-2.5 h-2.5" />
                              MJC: {std.majorSubjectCode}
                            </span>
                            {extraAllocated.map((item) => (
                              <span
                                key={`${item.type}_${item.subjectCode}`}
                                className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-200"
                              >
                                <span className="font-mono text-blue-400 font-bold">
                                  {item.type}:
                                </span>{' '}
                                {item.subjectName} ({item.subjectCode})
                              </span>
                            ))}
                            {!isLockedRow && missingRowRules.length > 0 && (
                              <span className="px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/25 text-[10px] font-semibold text-rose-300">
                                Missing: {missingRowRules.map((r) => r.subjectType).join(', ')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          {isLockedRow ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              <Lock className="w-3 h-3" />
                              {std.subjectUpdateStatus === 'verified' ? 'Verified' : 'Locked'}
                            </span>
                          ) : missingRowRules.length > 0 &&
                            (extraAllocated.length > 0 || std.subjectUpdateStatus === 'draft') ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/15 text-rose-300 border border-rose-500/30">
                              <AlertTriangle className="w-3 h-3" />
                              Incomplete
                            </span>
                          ) : std.subjectUpdateStatus === 'draft' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-500/15 text-blue-300 border border-blue-500/30">
                              <CheckCircle2 className="w-3 h-3" />
                              Saved
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <Clock className="w-3 h-3" />
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => openStudentEditor(std)}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 cursor-pointer"
                          >
                            Edit Subjects
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Form Modal */}
      {showCreateFormModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowCreateFormModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">
              {editingFormId
                ? 'Modify Subject Update Form'
                : 'Create Major-wise Subject Update Form'}
            </h3>

            <form onSubmit={handleCreateForm} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Form Title (Optional)
                </label>
                <input
                  type="text"
                  value={newFormTitle}
                  onChange={(e) => setNewFormTitle(e.target.value)}
                  placeholder="Auto-generated if left blank"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Session *
                  </label>
                  <select
                    required
                    value={newFormSession}
                    onChange={(e) => setNewFormSession(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">-- Choose Session --</option>
                    {sessions.map((s) => (
                      <option key={s.id} value={s.sessionName}>
                        {s.sessionName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Semester *
                  </label>
                  <select
                    required
                    value={newFormSemester}
                    onChange={(e) => setNewFormSemester(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">-- Choose Semester --</option>
                    {semesters.map((s) => (
                      <option key={s.id} value={s.semesterName}>
                        {s.semesterName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-bold uppercase text-slate-300">
                    Department / Counter *
                  </label>
                  {newFormDepartmentId && (
                    <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-blue-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllDeptsInCreate}
                        onChange={(e) => setShowAllDeptsInCreate(e.target.checked)}
                      />
                      <span>Show all departments</span>
                    </label>
                  )}
                </div>
                <select
                  value={newFormDepartmentId}
                  onChange={(e) => applyDepartmentSelection(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  <option value="">-- Choose Department --</option>
                  {departments.map((d) => {
                    const count = mjcCountByDept.get(d.id) || 0;
                    const coord = (d.coordinator || '').trim();
                    return (
                      <option key={d.id} value={d.id}>
                        {d.code ? `${d.code} — ` : ''}
                        {d.name} ({count} MJC){coord ? ` • ${coord}` : ''}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Selecting a department automatically selects its Major (MJC) subjects and fetches the Incharge / Coordinator name from your saved Department record.
                </p>
              </div>

              <MultiMajorPicker
                majorSubjects={pickerMajorSubjects}
                selectedIds={newFormMajorIds}
                onChange={setNewFormMajorIds}
                label="Allotted Major Subjects (MJC) *"
                helperText={
                  newFormDepartmentId && !showAllDeptsInCreate
                    ? 'Showing MJC subjects for the selected Department. Tick "Show all departments" above to mix subjects.'
                    : 'Select one or multiple Major subjects for this Subject Update form link.'
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Select Major Incharge (Optional)
                  </label>
                  <select
                    value={newFormInchargeId}
                    onChange={(e) => {
                      const nextIncId = e.target.value;
                      setNewFormInchargeId(nextIncId);
                      const chosenInc = incharges.find((i) => i.id === nextIncId);
                      if (chosenInc) {
                        setNewFormInchargeName(chosenInc.inchargeName);
                        const incMajors = getFormAssignedMajors(chosenInc);
                        const matchedIds = incMajors
                          .map((im) => {
                            const byId = majorSubjects.find((m) => m.id === im.majorSubjectId);
                            if (byId) return byId.id;
                            return (
                              majorSubjects.find(
                                (m) =>
                                  m.subjectCode.toUpperCase() === im.majorSubjectCode.toUpperCase()
                              )?.id || ''
                            );
                          })
                          .filter(Boolean);
                        if (matchedIds.length > 0 && !editingFormId) {
                          const uniqueIds = Array.from(new Set(matchedIds));
                          setNewFormMajorIds(uniqueIds);
                          if (
                            newFormDepartmentId &&
                            uniqueIds.some((id) => {
                              const subj = majorSubjects.find((m) => m.id === id);
                              return subj && subj.departmentId !== newFormDepartmentId;
                            })
                          ) {
                            setShowAllDeptsInCreate(true);
                          }
                        }
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">-- Choose Incharge / Custom Name --</option>
                    {incharges.map((inc) => (
                      <option key={inc.id} value={inc.id}>
                        {inc.inchargeName} ({formatAssignedMajorCodes(inc)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Incharge / Faculty Name
                  </label>
                  <input
                    type="text"
                    value={newFormInchargeName}
                    onChange={(e) => setNewFormInchargeName(e.target.value)}
                    placeholder="Auto-fetched from Department"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                  {newFormDepartmentId && newFormInchargeName.trim() && (
                    <p className="text-[10px] text-emerald-400 mt-1">
                      Auto-filled from department / incharge record (editable if needed).
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Link Expiry (Optional)
                  </label>
                  <input
                    type="date"
                    value={newFormExpiresAt}
                    onChange={(e) => setNewFormExpiresAt(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>

                {editingFormId && (
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-amber-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newFormRegenerateToken}
                      onChange={(e) => setNewFormRegenerateToken(e.target.checked)}
                    />
                    <span>Regenerate new shareable link</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateFormModal(false);
                    setEditingFormId(null);
                  }}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingForm}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {creatingForm
                    ? editingFormId
                      ? 'Saving...'
                      : 'Creating...'
                    : editingFormId
                    ? 'Save Changes'
                    : 'Create Subject Update Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Student Subject Update Editor Modal */}
      {editingStudent && selectedForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto space-y-4">
            <button
              type="button"
              onClick={() => setEditingStudent(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <h3 className="text-lg font-bold text-slate-100">
                Subject Update: {editingStudent.studentName}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Roll: <span className="font-mono font-bold text-slate-200">{editingStudent.rollNumber}</span> • Major:{' '}
                <span className="text-indigo-300 font-semibold">
                  {editingStudent.majorSubjectName} ({editingStudent.majorSubjectCode})
                </span>{' '}
                • {editingStudent.session} • {editingStudent.semester}
              </p>
            </div>

            {selectionError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{selectionError}</span>
              </div>
            )}

            {editingStudentRules.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
                No eligibility rules configured for {editingStudent.majorSubjectCode} ({editingStudent.session} • {editingStudent.semester}). Add Major-wise rules first.
              </div>
            ) : (
              <div className="space-y-4">
                {/* Locked MJC Card */}
                <div className="p-4 rounded-xl bg-indigo-950/30 border border-indigo-500/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-200 uppercase flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-indigo-300" />
                      MJC Basket (Locked)
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                      Fixed from Excel
                    </span>
                  </div>
                  <div className="px-3 py-2 rounded-lg bg-slate-950/80 border border-indigo-500/25 text-xs font-semibold text-slate-100">
                    {editingStudent.majorSubjectName} ({editingStudent.majorSubjectCode})
                  </div>
                </div>

                {editingStudentRules.map((rule) => {
                  const chosen = getAdminRuleChosen(draftAllocations, rule.subjectType);
                  const validCount =
                    chosen.length >= rule.minSelect && chosen.length <= rule.maxSelect;
                  const isMissing = rule.minSelect > 0 && chosen.length < rule.minSelect;
                  const remainingSlots = Math.max(0, rule.maxSelect - chosen.length);
                  const availableForDropdown = rule.allowedSubjects.filter(
                    (subj) =>
                      !chosen.some(
                        (c) => c.subjectCode.toUpperCase() === subj.subjectCode.toUpperCase()
                      )
                  );
                  const currentSingle = chosen[0] || null;
                  const singleOptions =
                    currentSingle &&
                    !rule.allowedSubjects.some(
                      (a) => a.subjectCode.toUpperCase() === currentSingle.subjectCode.toUpperCase()
                    )
                      ? [currentSingle, ...rule.allowedSubjects]
                      : rule.allowedSubjects;

                  return (
                    <div
                      key={rule.id}
                      className={`p-4 rounded-xl border space-y-2.5 ${
                        isMissing
                          ? 'bg-amber-950/10 border-amber-500/35'
                          : 'bg-slate-950/70 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-bold text-blue-300 uppercase">
                            {rule.subjectType} Basket
                          </span>
                          <span className="text-[11px] text-slate-400 ml-2">
                            Select {rule.minSelect} to {rule.maxSelect} subject(s)
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded ${
                            validCount
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {chosen.length} / {rule.maxSelect}
                        </span>
                      </div>

                      {rule.maxSelect === 1 ? (
                        <div className="space-y-2">
                          {currentSingle ? (
                            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-600/15 border border-blue-500/40 text-xs text-slate-100">
                              <span>
                                <span className="font-mono font-bold text-blue-300 mr-1.5">
                                  {currentSingle.subjectCode}
                                </span>
                                {currentSingle.subjectName}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Selected
                              </span>
                            </div>
                          ) : (
                            <p className="text-[11px] font-semibold text-amber-300">
                              Not selected — choose from dropdown below
                            </p>
                          )}

                          <select
                            value={currentSingle ? currentSingle.subjectCode : ''}
                            onChange={(e) => setSingleStudentSubject(rule, e.target.value)}
                            className={`w-full px-3 py-2 rounded-lg bg-slate-900 border text-xs text-slate-100 ${
                              isMissing ? 'border-amber-500/60' : 'border-slate-700'
                            }`}
                          >
                            <option value="">-- Choose {rule.subjectType} Subject --</option>
                            {singleOptions.map((subj) => (
                              <option key={subj.subjectCode} value={subj.subjectCode}>
                                {subj.subjectCode} — {subj.subjectName}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {chosen.length > 0 && (
                            <div className="space-y-1.5">
                              {chosen.map((item) => (
                                <div
                                  key={item.subjectCode}
                                  className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-blue-600/15 border border-blue-500/40 text-xs text-slate-100"
                                >
                                  <span>
                                    <span className="font-mono font-bold text-blue-300 mr-1.5">
                                      {item.subjectCode}
                                    </span>
                                    {item.subjectName}
                                  </span>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        removeMultiStudentSubject(rule, item.subjectCode)
                                      }
                                      className="text-slate-400 hover:text-rose-300 cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {remainingSlots > 0 &&
                            Array.from({ length: remainingSlots }).map((_, slotIdx) => {
                              const slotRequired = chosen.length + slotIdx < rule.minSelect;
                              return (
                                <select
                                  key={`admin_slot_${slotIdx}`}
                                  value=""
                                  onChange={(e) => addMultiStudentSubject(rule, e.target.value)}
                                  className={`w-full px-3 py-2 rounded-lg bg-slate-900 border text-xs text-slate-100 ${
                                    slotRequired ? 'border-amber-500/60' : 'border-slate-700'
                                  }`}
                                >
                                  <option value="">
                                    -- Choose {rule.subjectType} Subject #{chosen.length + slotIdx + 1}{' '}
                                    {slotRequired ? '(Required)' : '(Optional)'} --
                                  </option>
                                  {availableForDropdown.map((subj) => (
                                    <option key={subj.subjectCode} value={subj.subjectCode}>
                                      {subj.subjectCode} — {subj.subjectName}
                                    </option>
                                  ))}
                                </select>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingSelection}
                onClick={() => handleSaveStudentSelection('draft')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Draft</span>
              </button>
              <button
                type="button"
                disabled={savingSelection}
                onClick={() => handleSaveStudentSelection('submit')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Confirm &amp; Lock</span>
              </button>
              <button
                type="button"
                disabled={savingSelection}
                onClick={() => handleSaveStudentSelection('verify')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Verify</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Sync NEP Students Modal */}
      {showSyncModal && selectedForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5">
            <button
              type="button"
              onClick={() => setShowSyncModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <h3 className="text-lg font-bold text-slate-100">
                Add / Sync NEP Students ({formatAssignedMajorCodes(selectedForm)})
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Enroll candidates into {selectedForm.session} • {selectedForm.semester}.
              </p>
            </div>

            {selectedFormMajors.length > 1 && (
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Target Major Subject (MJC) *
                </label>
                <select
                  value={manualMajorCode}
                  onChange={(e) => setManualMajorCode(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-indigo-500/40 rounded-lg text-xs text-indigo-100 font-semibold"
                >
                  {selectedFormMajors.map((m) => (
                    <option key={m.majorSubjectCode} value={m.majorSubjectCode}>
                      {m.majorSubjectName} ({m.majorSubjectCode})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Import Matching Directory Students
                </p>
                <p className="text-[11px] text-slate-400">
                  Syncs Directory records matching this Department &amp; Semester into canonical NEP profiles.
                </p>
              </div>
              <button
                type="button"
                disabled={syncingStudents}
                onClick={handleSyncFromDepartmentDirectory}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5 inline mr-1" />
                Sync Now
              </button>
            </div>

            <form onSubmit={handleManualAddStudent} className="space-y-3 border-t border-slate-800 pt-4">
              <p className="text-xs font-bold uppercase text-slate-300">Add Candidate Manually</p>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={manualRoll}
                  onChange={(e) => setManualRoll(e.target.value)}
                  placeholder="Roll Number *"
                  className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono uppercase"
                />
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Student Name *"
                  className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={manualFather}
                  onChange={(e) => setManualFather(e.target.value)}
                  placeholder="Father's Name (Optional)"
                  className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={manualSection}
                  onChange={(e) => setManualSection(e.target.value)}
                  placeholder="Section (Optional)"
                  className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={syncingStudents}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  {syncingStudents ? 'Adding...' : 'Add Candidate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Unlock Subject Update Form */}
      {pendingUnlockForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
                <Unlock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Unlock Subject Update Form?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  Form: <strong>{pendingUnlockForm.title}</strong>
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Students marked Submitted/Verified will move back to Draft so changes can be saved.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(unlockingFormId)}
                onClick={() => setPendingUnlockForm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(unlockingFormId)}
                onClick={confirmUnlockForm}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50"
              >
                {unlockingFormId ? 'Unlocking...' : 'Unlock Form'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Subject Update Form */}
      {pendingDeleteForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Delete Subject Update Form?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  Form: <strong>{pendingDeleteForm.title}</strong>
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Sirf yeh Subject Update form link delete hoga. Student enrollments, saved subjects, aur CIA marks bilkul safe rahenge.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(deletingFormId)}
                onClick={() => setPendingDeleteForm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingFormId)}
                onClick={confirmDeleteForm}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingFormId ? 'Deleting...' : 'Delete Form'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showComboImportModal && (
        <SubjectCombinationImportModal
          isOpen={showComboImportModal}
          onClose={() => setShowComboImportModal(false)}
          sessions={sessions}
          semesters={semesters}
          masterSubjects={masterSubjects}
          defaultSession={selectedForm?.session || newFormSession}
          defaultSemester={selectedForm?.semester || newFormSemester}
          onImported={async ({ savedCount, createdCount, updatedCount }) => {
            setSuccessMsg(
              `Imported ${savedCount} Major-wise combination rule(s) from Excel (${createdCount} new, ${updatedCount} updated). Subject Update pickers are now ready!`
            );
            await loadBase();
          }}
        />
      )}

      {showStudentExcelModal && (
        <NepStudentExcelImportModal
          isOpen={showStudentExcelModal}
          onClose={() => setShowStudentExcelModal(false)}
          sessions={sessions}
          semesters={semesters}
          masterSubjects={masterSubjects}
          subjectTypes={
            subjectTypes.length > 0
              ? subjectTypes
              : ['MJC', 'MIC', 'MDC', 'AEC', 'SEC', 'VAC'].map((code, idx) => ({
                  id: code,
                  code,
                  name: code,
                  isDefault: true,
                  isActive: true,
                  order: idx,
                  createdAt: '',
                }))
          }
          defaultSession={selectedForm?.session || newFormSession}
          defaultSemester={selectedForm?.semester || newFormSemester}
          onImported={async ({ upsertedCount, createdCount, updatedCount, rulesSyncedCount, majorCount }) => {
            setSuccessMsg(
              `Imported ${upsertedCount} student(s) across ${majorCount} Major(s) (${createdCount} new, ${updatedCount} updated)${
                rulesSyncedCount > 0 ? ` and auto-synced ${rulesSyncedCount} Major-wise rule(s).` : '.'
              }`
            );
            await loadBase();
            if (selectedForm) await loadEnrollmentsForForm(selectedForm);
          }}
        />
      )}
    </div>
  );
};
