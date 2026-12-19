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
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  Department,
  MajorIncharge,
  MasterSubject,
  NepEligibilityRule,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
  NepSubjectUpdateForm,
  Student,
} from '../types';
import { getAcademicSemesters, getAcademicSessions } from '../services/collegeService';
import {
  getMajorIncharges,
  getMasterSubjects,
  getNepEligibilityRules,
  getNepStudentEnrollments,
  getSubjectUpdateForms,
  saveSubjectUpdateForm,
  saveSubjectUpdateSelectionsAdmin,
  syncNepStudentEnrollmentsBatch,
  unlockSubjectUpdateFormAdmin,
} from '../services/nepService';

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
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'pending' | 'draft' | 'submitted' | 'verified'>('ALL');
  const [copiedFormId, setCopiedFormId] = useState<string | null>(null);

  // Create Form Modal
  const [showCreateFormModal, setShowCreateFormModal] = useState(false);
  const [newFormTitle, setNewFormTitle] = useState('');
  const [newFormSession, setNewFormSession] = useState('');
  const [newFormSemester, setNewFormSemester] = useState('');
  const [newFormMajorId, setNewFormMajorId] = useState('');
  const [newFormInchargeId, setNewFormInchargeId] = useState('');
  const [newFormExpiresAt, setNewFormExpiresAt] = useState('');
  const [creatingForm, setCreatingForm] = useState(false);

  // Student Subject Selection Editor Drawer/Modal
  const [editingStudent, setEditingStudent] = useState<NepStudentEnrollment | null>(null);
  const [draftAllocations, setDraftAllocations] = useState<Record<string, NepSubjectSelectionItem[]>>({});
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  // Sync / Quick Add Students to NEP Roster Modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [manualRoll, setManualRoll] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualFather, setManualFather] = useState('');
  const [manualSection, setManualSection] = useState('');
  const [syncingStudents, setSyncingStudents] = useState(false);

  // In-app unlock confirmation modal (avoids blocked browser window.confirm in iframes)
  const [pendingUnlockForm, setPendingUnlockForm] = useState<NepSubjectUpdateForm | null>(null);
  const [unlockingFormId, setUnlockingFormId] = useState<string | null>(null);

  const loadBase = async () => {
    try {
      setLoading(true);
      setError(null);
      const [sessRes, semRes, subjRes, ruleRes, incRes, formRes] = await Promise.allSettled([
        getAcademicSessions(),
        getAcademicSemesters(),
        getMasterSubjects(),
        getNepEligibilityRules(),
        getMajorIncharges(),
        getSubjectUpdateForms(),
      ]);
      const errors: string[] = [];
      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value);
        if (!newFormSession && sessRes.value.length > 0) {
          setNewFormSession((sessRes.value.find((s) => s.isActive) || sessRes.value[0]).sessionName);
        }
      } else {
        errors.push(sessRes.reason?.message || 'Failed to load sessions.');
      }
      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
        if (!newFormSemester && semRes.value.length > 0) {
          setNewFormSemester(semRes.value[0].semesterName);
        }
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
        if (formRes.value.length > 0 && !formRes.value.some((f) => f.id === selectedFormId)) {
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

  const loadEnrollmentsForForm = async (form: NepSubjectUpdateForm | null) => {
    if (!form) {
      setEnrollments([]);
      return;
    }
    try {
      setLoadingEnrollments(true);
      const list = await getNepStudentEnrollments({
        session: form.session,
        semester: form.semester,
        majorSubjectCode: form.majorSubjectCode,
      });
      setEnrollments(list);
    } catch (err: any) {
      setError(err.message || 'Failed to load Major-scoped NEP students.');
    } finally {
      setLoadingEnrollments(false);
    }
  };

  useEffect(() => {
    loadEnrollmentsForForm(selectedForm);
  }, [selectedForm?.id, selectedForm?.updatedAt]);

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC' && s.isActive !== false
      ),
    [masterSubjects]
  );

  // Rules matching the currently selected form's (session, semester, majorSubjectCode)
  const formRules = useMemo(() => {
    if (!selectedForm) return [];
    return rules.filter(
      (r) =>
        r.isActive !== false &&
        r.session === selectedForm.session &&
        r.semester === selectedForm.semester &&
        r.majorSubjectCode.toUpperCase() === selectedForm.majorSubjectCode.toUpperCase()
    );
  }, [rules, selectedForm]);

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const major = majorSubjects.find((m) => m.id === newFormMajorId);
    if (!major) {
      setError('Select a Major Subject (MJC) to create a Subject Update form.');
      return;
    }
    const inc = incharges.find((i) => i.id === newFormInchargeId);
    try {
      setCreatingForm(true);
      setError(null);
      const created = await saveSubjectUpdateForm({
        title:
          newFormTitle.trim() ||
          `${major.subjectName} (${major.subjectCode}) Subject Update — ${newFormSemester}`,
        session: newFormSession,
        semester: newFormSemester,
        departmentId: major.departmentId || '',
        departmentName: major.departmentName || '',
        majorSubjectId: major.id,
        majorSubjectCode: major.subjectCode,
        majorSubjectName: major.subjectName,
        inchargeId: inc?.id,
        inchargeName: inc?.inchargeName || 'Admin Managed',
        isActive: true,
        tokenExpiresAt: newFormExpiresAt
          ? new Date(`${newFormExpiresAt}T23:59:59`).toISOString()
          : undefined,
      });
      setShowCreateFormModal(false);
      setNewFormTitle('');
      setSuccessMsg(`Created Subject Update form "${created.title}".`);
      await loadBase();
      setSelectedFormId(created.id);
    } catch (err: any) {
      setError(err.message || 'Failed to create Subject Update form.');
    } finally {
      setCreatingForm(false);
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
      setSuccessMsg(`Unlocked Subject Update entries for ${form.majorSubjectCode}.`);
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

  const toggleStudentSubject = (rule: NepEligibilityRule, subj: { subjectId: string; subjectCode: string; subjectName: string; subjectType?: string }) => {
    setDraftAllocations((prev) => {
      const current = prev[rule.subjectType] || [];
      const exists = current.some(
        (s) => s.subjectCode.toUpperCase() === subj.subjectCode.toUpperCase()
      );
      let nextList: NepSubjectSelectionItem[];
      if (exists) {
        nextList = current.filter(
          (s) => s.subjectCode.toUpperCase() !== subj.subjectCode.toUpperCase()
        );
      } else {
        const item: NepSubjectSelectionItem = {
          subjectId: subj.subjectId,
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          subjectType: subj.subjectType || rule.subjectType,
        };
        if (rule.maxSelect === 1) {
          nextList = [item];
        } else if (current.length < rule.maxSelect) {
          nextList = [...current, item];
        } else {
          return prev;
        }
      }
      return { ...prev, [rule.subjectType]: nextList };
    });
  };

  const handleSaveStudentSelection = async (actionMode: 'draft' | 'submit' | 'verify') => {
    if (!selectedForm || !editingStudent) return;
    try {
      setSavingSelection(true);
      setSelectionError(null);
      const res = await saveSubjectUpdateSelectionsAdmin(selectedForm.id, actionMode, [
        {
          nepEnrollmentId: editingStudent.id,
          allocations: draftAllocations,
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

  const handleManualAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForm) return;
    if (!manualRoll.trim() || !manualName.trim()) return;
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
          departmentId: selectedForm.departmentId,
          departmentName: selectedForm.departmentName,
          majorSubjectId: selectedForm.majorSubjectId,
          majorSubjectCode: selectedForm.majorSubjectCode,
          majorSubjectName: selectedForm.majorSubjectName,
        },
      ]);
      setManualRoll('');
      setManualName('');
      setManualFather('');
      setManualSection('');
      setSuccessMsg(`Synced student into ${selectedForm.majorSubjectCode} (${selectedForm.session}).`);
      await loadEnrollmentsForForm(selectedForm);
    } catch (err: any) {
      setError(err.message || 'Failed to add student.');
    } finally {
      setSyncingStudents(false);
    }
  };

  const handleSyncFromDepartmentDirectory = async () => {
    if (!selectedForm) return;
    const candidates = directoryStudents.filter(
      (s) =>
        (!selectedForm.departmentId || s.departmentId === selectedForm.departmentId) &&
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
          departmentId: selectedForm.departmentId || s.departmentId,
          departmentName: selectedForm.departmentName,
          majorSubjectId: selectedForm.majorSubjectId,
          majorSubjectCode: selectedForm.majorSubjectCode,
          majorSubjectName: selectedForm.majorSubjectName,
          sourceStudentId: s.id,
        }))
      );
      setShowSyncModal(false);
      setSuccessMsg(
        `Synced ${res.upsertedCount} student(s) (${res.createdCount} new, ${res.updatedCount} updated) into ${selectedForm.majorSubjectCode}.`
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
      if (statusFilter !== 'ALL' && std.subjectUpdateStatus !== statusFilter) return false;
      if (q) {
        return (
          std.rollNumber.toLowerCase().includes(q) ||
          std.studentName.toLowerCase().includes(q) ||
          (std.fatherName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [enrollments, searchTerm, statusFilter]);

  const counts = useMemo(() => {
    const submitted = enrollments.filter(
      (s) => s.subjectUpdateStatus === 'submitted' || s.subjectUpdateStatus === 'verified'
    ).length;
    const draft = enrollments.filter((s) => s.subjectUpdateStatus === 'draft').length;
    const pending = enrollments.filter((s) => s.subjectUpdateStatus === 'pending').length;
    return { total: enrollments.length, submitted, draft, pending };
  }, [enrollments]);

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

        <button
          type="button"
          onClick={() => {
            setNewFormMajorId(majorSubjects[0]?.id || '');
            setShowCreateFormModal(true);
          }}
          disabled={majorSubjects.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Subject Update Link</span>
        </button>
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
                    {f.title} — [{f.session} • {f.semester} • MJC: {f.majorSubjectCode}]
                  </option>
                ))
              )}
            </select>
          </div>

          {selectedForm && (
            <div className="flex flex-wrap items-center gap-2 pt-4 lg:pt-5">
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
                <span>{copiedFormId === selectedForm.id ? 'Copied Link' : 'Copy Incharge Link'}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenPublicPreview(selectedForm.accessToken)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Scoped Portal</span>
              </button>

              <button
                type="button"
                onClick={() => handleUnlockForm(selectedForm)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock Form</span>
              </button>

              <button
                type="button"
                onClick={() => handleToggleFormActive(selectedForm)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  selectedForm.isActive && !selectedForm.isRevoked
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>
                  {selectedForm.isActive && !selectedForm.isRevoked ? 'Revoke Link' : 'Reactivate Link'}
                </span>
              </button>
            </div>
          )}
        </div>

        {selectedForm && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80 text-xs">
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                Major Students
              </span>
              <span className="text-lg font-bold font-mono text-slate-100">{counts.total}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                Confirmed / Locked
              </span>
              <span className="text-lg font-bold font-mono text-emerald-300">{counts.submitted}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-blue-400 block">
                Draft Saved
              </span>
              <span className="text-lg font-bold font-mono text-blue-300">{counts.draft}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-amber-400 block">
                Pending
              </span>
              <span className="text-lg font-bold font-mono text-amber-300">{counts.pending}</span>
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

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
              >
                <option value="ALL">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="verified">Verified</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowSyncModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add / Sync NEP Students</span>
            </button>
          </div>

          {formRules.length === 0 && (
            <div className="p-3 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                No active Major-wise eligibility rules exist yet for{' '}
                <strong>
                  {selectedForm.majorSubjectCode} ({selectedForm.session} • {selectedForm.semester})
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
                      No NEP students enrolled yet for {selectedForm.majorSubjectName} ({selectedForm.session} • {selectedForm.semester}). Click "Add / Sync NEP Students".
                    </td>
                  </tr>
                ) : (
                  filteredEnrollments.map((std) => {
                    const extraAllocated = Object.entries(std.selectedSubjects || {}).flatMap(
                      ([type, items]) => items.map((i) => ({ ...i, type }))
                    );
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
                            <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300">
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
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              std.subjectUpdateStatus === 'verified' ||
                              std.subjectUpdateStatus === 'submitted'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : std.subjectUpdateStatus === 'draft'
                                ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {std.subjectUpdateStatus}
                          </span>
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
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6">
            <button
              type="button"
              onClick={() => setShowCreateFormModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">
              Create Major-wise Subject Update Form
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
                    {semesters.map((s) => (
                      <option key={s.id} value={s.semesterName}>
                        {s.semesterName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Major Subject (MJC) *
                </label>
                <select
                  required
                  value={newFormMajorId}
                  onChange={(e) => setNewFormMajorId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  {majorSubjects.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.subjectName} ({m.subjectCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Bind Major Incharge (Optional)
                  </label>
                  <select
                    value={newFormInchargeId}
                    onChange={(e) => setNewFormInchargeId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">Any / Admin Managed</option>
                    {incharges.map((inc) => (
                      <option key={inc.id} value={inc.id}>
                        {inc.inchargeName} ({inc.majorSubjectCode})
                      </option>
                    ))}
                  </select>
                </div>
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
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreateFormModal(false)}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingForm}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  {creatingForm ? 'Creating...' : 'Create Subject Update Form'}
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

            {formRules.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs">
                No eligibility rules configured for {selectedForm.majorSubjectCode} ({selectedForm.session} • {selectedForm.semester}). Add Major-wise rules first.
              </div>
            ) : (
              <div className="space-y-4">
                {formRules.map((rule) => {
                  const chosen = draftAllocations[rule.subjectType] || [];
                  const validCount =
                    chosen.length >= rule.minSelect && chosen.length <= rule.maxSelect;
                  return (
                    <div
                      key={rule.id}
                      className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5"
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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {rule.allowedSubjects.map((subj) => {
                          const isChecked = chosen.some(
                            (c) => c.subjectCode.toUpperCase() === subj.subjectCode.toUpperCase()
                          );
                          return (
                            <button
                              key={subj.subjectId}
                              type="button"
                              onClick={() => toggleStudentSubject(rule, subj)}
                              className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                isChecked
                                  ? 'bg-blue-600/20 border-blue-500/50 text-white'
                                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-[11px] font-bold text-blue-400">
                                  {subj.subjectCode}
                                </div>
                                <div className="text-xs truncate">{subj.subjectName}</div>
                              </div>
                              <div
                                className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                  isChecked
                                    ? 'bg-blue-600 border-blue-500 text-white'
                                    : 'border-slate-600 bg-slate-950'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3" />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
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
                Add / Sync NEP Students ({selectedForm.majorSubjectCode})
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Enroll candidates into {selectedForm.session} • {selectedForm.semester} under Major{' '}
                <span className="text-indigo-300 font-semibold">{selectedForm.majorSubjectName}</span>.
              </p>
            </div>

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
    </div>
  );
};
