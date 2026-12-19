import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Plus,
  Edit2,
  Trash2,
  FileEdit,
  Search,
  AlertCircle,
  CheckCircle2,
  X,
  Layers,
  ArrowRightLeft,
  Sparkles,
  Tag,
  RefreshCw,
} from 'lucide-react';
import {
  Subject,
  Department,
  PracticalForm,
  MasterSubject,
  DynamicSubjectType,
  AcademicSemester,
  AcademicSession,
} from '../types';
import {
  createSubject,
  updateSubject,
  deleteSubject,
  transferSubjectDepartment,
  getSubjectTypes,
  createSubjectType,
  getAcademicSemesters,
  getAcademicSessions,
} from '../services/collegeService';
import {
  getMasterSubjects,
  saveMasterSubject,
  deleteMasterSubject,
} from '../services/nepService';

interface SubjectModuleProps {
  subjects: Subject[];
  departments: Department[];
  forms: PracticalForm[];
  onRefresh: () => void | Promise<void>;
  onCreateFormForSubject: (subject: Subject) => void;
}

export const SubjectModule: React.FC<SubjectModuleProps> = ({
  subjects,
  departments,
  forms,
  onRefresh,
  onCreateFormForSubject,
}) => {
  const [activeTab, setActiveTab] = useState<'nep-master' | 'practical-subjects'>('nep-master');

  // ==================== NEP CENTRAL SUBJECT MASTER STATE ====================
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [subjectTypes, setSubjectTypes] = useState<DynamicSubjectType[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [loadingMaster, setLoadingMaster] = useState(true);
  const [masterSearch, setMasterSearch] = useState('');
  const [masterTypeFilter, setMasterTypeFilter] = useState('ALL');
  const [masterDeptFilter, setMasterDeptFilter] = useState('ALL');
  const [masterStatusFilter, setMasterStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [masterNotice, setMasterNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit Master Subject Modal
  const [showMasterModal, setShowMasterModal] = useState(false);
  const [editingMaster, setEditingMaster] = useState<MasterSubject | null>(null);
  const [mCode, setMCode] = useState('');
  const [mName, setMName] = useState('');
  const [mType, setMType] = useState('MJC');
  const [mDeptId, setMDeptId] = useState('');
  const [mSemesters, setMSemesters] = useState<Set<string>>(new Set());
  const [mSessions, setMSessions] = useState<Set<string>>(new Set());
  const [mCredits, setMCredits] = useState<string>('4');
  const [mHasPractical, setMHasPractical] = useState(false);
  const [mHasCia, setMHasCia] = useState(true);
  const [mActive, setMActive] = useState(true);
  const [savingMaster, setSavingMaster] = useState(false);
  const [masterModalErr, setMasterModalErr] = useState<string | null>(null);

  // Add Dynamic Subject Type Modal
  const [showTypeModal, setShowTypeModal] = useState(false);
  const [newTypeCode, setNewTypeCode] = useState('');
  const [newTypeName, setNewTypeName] = useState('');
  const [savingType, setSavingType] = useState(false);
  const [typeModalErr, setTypeModalErr] = useState<string | null>(null);

  // In-app delete confirmation state (avoids blocked browser window.confirm in iframes)
  const [pendingDeleteMaster, setPendingDeleteMaster] = useState<MasterSubject | null>(null);
  const [deletingMasterId, setDeletingMasterId] = useState<string | null>(null);

  const loadMasterData = async () => {
    try {
      setLoadingMaster(true);
      const [msRes, stRes, semRes, sessRes] = await Promise.allSettled([
        getMasterSubjects(),
        getSubjectTypes(true),
        getAcademicSemesters(),
        getAcademicSessions(),
      ]);
      const errors: string[] = [];
      if (msRes.status === 'fulfilled') setMasterSubjects(msRes.value);
      else errors.push(msRes.reason?.message || 'Failed to load NEP Master Subjects.');
      if (stRes.status === 'fulfilled') setSubjectTypes(stRes.value);
      else errors.push(stRes.reason?.message || 'Failed to load Subject Types.');
      if (semRes.status === 'fulfilled') setSemesters(semRes.value);
      else errors.push(semRes.reason?.message || 'Failed to load Semesters.');
      if (sessRes.status === 'fulfilled') setSessions(sessRes.value);
      else errors.push(sessRes.reason?.message || 'Failed to load Academic Sessions.');
      if (errors.length > 0) {
        setMasterNotice({ type: 'err', text: errors.join(' ') });
      }
    } catch (err: any) {
      setMasterNotice({ type: 'err', text: err.message || 'Failed to load Subject Master.' });
    } finally {
      setLoadingMaster(false);
    }
  };

  useEffect(() => {
    loadMasterData();
  }, []);

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const openAddMaster = () => {
    setEditingMaster(null);
    setMCode('');
    setMName('');
    setMType(subjectTypes[0]?.code || 'MJC');
    setMDeptId(departments[0]?.id || '');
    setMSemesters(new Set());
    setMSessions(new Set());
    setMCredits('4');
    setMHasPractical(false);
    setMHasCia(true);
    setMActive(true);
    setMasterModalErr(null);
    setShowMasterModal(true);
  };

  const openEditMaster = (subj: MasterSubject) => {
    setEditingMaster(subj);
    setMCode(subj.subjectCode);
    setMName(subj.subjectName);
    setMType(subj.subjectType);
    setMDeptId(subj.departmentId || '');
    setMSemesters(new Set(subj.applicableSemesters || []));
    setMSessions(new Set(subj.applicableSessions || []));
    setMCredits(subj.credits !== undefined ? String(subj.credits) : '');
    setMHasPractical(Boolean(subj.hasPractical));
    setMHasCia(subj.hasCia !== false);
    setMActive(subj.isActive !== false);
    setMasterModalErr(null);
    setShowMasterModal(true);
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setMasterModalErr(null);
    const cleanCode = mCode.trim().toUpperCase();
    const cleanName = mName.trim();
    if (!cleanCode || !cleanName || !mType) {
      setMasterModalErr('Subject Code, Subject Name, and Subject Type are required.');
      return;
    }

    const dept = deptMap.get(mDeptId);
    try {
      setSavingMaster(true);
      await saveMasterSubject({
        id: editingMaster?.id,
        subjectCode: cleanCode,
        subjectName: cleanName,
        subjectType: mType,
        departmentId: mDeptId || '',
        departmentName: dept?.name || '',
        applicableSemesters: Array.from(mSemesters),
        applicableSessions: Array.from(mSessions),
        credits: mCredits ? Number(mCredits) : undefined,
        hasPractical: mHasPractical,
        hasCia: mHasCia,
        isActive: mActive,
      });
      setShowMasterModal(false);
      setMasterNotice({
        type: 'ok',
        text: `${editingMaster ? 'Updated' : 'Created'} Central Master Subject ${cleanName} (${cleanCode}).`,
      });
      await loadMasterData();
    } catch (err: any) {
      setMasterModalErr(err.message || 'Failed to save master subject.');
    } finally {
      setSavingMaster(false);
    }
  };

  const handleToggleMasterActive = async (subj: MasterSubject) => {
    try {
      await saveMasterSubject({
        ...subj,
        isActive: subj.isActive === false,
      });
      setMasterNotice({
        type: 'ok',
        text: `${subj.subjectCode} is now ${subj.isActive === false ? 'Active' : 'Inactive'}.`,
      });
      await loadMasterData();
    } catch (err: any) {
      setMasterNotice({ type: 'err', text: err.message || 'Failed to toggle status.' });
    }
  };

  const handleDeleteMaster = (subj: MasterSubject) => {
    setMasterNotice(null);
    setPendingDeleteMaster(subj);
  };

  const confirmDeleteMaster = async () => {
    if (!pendingDeleteMaster) return;
    const subj = pendingDeleteMaster;
    try {
      setDeletingMasterId(subj.id);
      await deleteMasterSubject(subj.id);
      setPendingDeleteMaster(null);
      setMasterNotice({ type: 'ok', text: `Deleted ${subj.subjectCode} (${subj.subjectName}) cleanly.` });
      await loadMasterData();
    } catch (err: any) {
      setPendingDeleteMaster(null);
      setMasterNotice({ type: 'err', text: err.message || 'Cannot delete subject.' });
    } finally {
      setDeletingMasterId(null);
    }
  };

  const handleAddSubjectType = async (e: React.FormEvent) => {
    e.preventDefault();
    setTypeModalErr(null);
    try {
      setSavingType(true);
      const created = await createSubjectType({ code: newTypeCode, name: newTypeName });
      setShowTypeModal(false);
      setNewTypeCode('');
      setNewTypeName('');
      setMasterNotice({
        type: 'ok',
        text: `Added Subject Type "${created.code} — ${created.name}".`,
      });
      await loadMasterData();
    } catch (err: any) {
      setTypeModalErr(err.message || 'Failed to add Subject Type.');
    } finally {
      setSavingType(false);
    }
  };

  const filteredMaster = useMemo(() => {
    const q = masterSearch.trim().toLowerCase();
    return masterSubjects.filter((s) => {
      if (
        masterTypeFilter !== 'ALL' &&
        String(s.subjectType || '').trim().toUpperCase() !== masterTypeFilter.trim().toUpperCase()
      ) {
        return false;
      }
      if (masterDeptFilter !== 'ALL' && s.departmentId !== masterDeptFilter) return false;
      if (masterStatusFilter === 'ACTIVE' && s.isActive === false) return false;
      if (masterStatusFilter === 'INACTIVE' && s.isActive !== false) return false;
      if (q) {
        return (
          String(s.subjectCode || '').toLowerCase().includes(q) ||
          String(s.subjectName || '').toLowerCase().includes(q) ||
          String(s.departmentName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [masterSubjects, masterSearch, masterTypeFilter, masterDeptFilter, masterStatusFilter]);

  // ==================== EXISTING PRACTICAL FORM SUBJECTS STATE ====================
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingSubj, setEditingSubj] = useState<Subject | null>(null);
  const [transferringSubjId, setTransferringSubjId] = useState<string | null>(null);
  const [targetDeptId, setTargetDeptId] = useState('');
  const [transferLoading, setTransferLoading] = useState(false);
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [course, setCourse] = useState('B.Sc. Computer Science');
  const [semester, setSemester] = useState('Semester III');
  const [section, setSection] = useState('Section A');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [curriculumNotice, setCurriculumNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingDeleteCurriculum, setPendingDeleteCurriculum] = useState<Subject | null>(null);
  const [deletingCurriculumId, setDeletingCurriculumId] = useState<string | null>(null);

  const handleOpenAdd = () => {
    setDepartmentId(departments[0]?.id || '');
    setCode('');
    setName('');
    setCourse('B.Sc. Computer Science');
    setSemester('Semester III');
    setSection('Section A');
    setError(null);
    setShowAddModal(true);
  };

  const handleOpenEdit = (subj: Subject) => {
    setEditingSubj(subj);
    setDepartmentId(subj.departmentId);
    setCode(subj.code);
    setName(subj.name);
    setCourse(subj.course);
    setSemester(subj.semester);
    setSection(subj.section || 'Section A');
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim() || !departmentId) {
      setError('Please provide parent department, subject code and subject name.');
      return;
    }

    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();

    const dup = subjects.find(
      (s) => s.code.trim().toUpperCase() === cleanCode && s.id !== editingSubj?.id
    );
    if (dup) {
      const existingDept = deptMap.get(dup.departmentId);
      setError(
        `Duplicate Subject Code: Subject "${cleanCode}" already exists as "${dup.name}" under ${existingDept?.name || 'another group'}.`
      );
      return;
    }

    try {
      setLoading(true);
      setError(null);
      if (editingSubj) {
        await updateSubject(editingSubj.id, {
          departmentId,
          code: cleanCode,
          name: cleanName,
          course,
          semester,
          section,
        });
        setEditingSubj(null);
        setCurriculumNotice({ type: 'ok', text: `Updated subject "${cleanName}" (${cleanCode}).` });
      } else {
        await createSubject({
          departmentId,
          code: cleanCode,
          name: cleanName,
          course,
          semester,
          section,
        });
        setShowAddModal(false);
        setCurriculumNotice({ type: 'ok', text: `Added subject "${cleanName}" (${cleanCode}).` });
      }
      await onRefresh();
    } catch (err: any) {
      setError(err.message || 'Failed to save subject');
    } finally {
      setLoading(false);
    }
  };

  const handleTransferSubject = async (subjectId: string, newDeptId: string) => {
    if (!newDeptId) return;
    try {
      setTransferLoading(true);
      await transferSubjectDepartment(subjectId, newDeptId);
      setTransferringSubjId(null);
      setCurriculumNotice({ type: 'ok', text: 'Transferred subject to the selected department.' });
      await onRefresh();
    } catch (err: any) {
      setCurriculumNotice({ type: 'err', text: err.message || 'Failed to transfer subject' });
    } finally {
      setTransferLoading(false);
    }
  };

  const handleDelete = (subj: Subject) => {
    setCurriculumNotice(null);
    setPendingDeleteCurriculum(subj);
  };

  const confirmDeleteCurriculum = async () => {
    if (!pendingDeleteCurriculum) return;
    const subj = pendingDeleteCurriculum;
    try {
      setDeletingCurriculumId(subj.id);
      await deleteSubject(subj.id);
      setPendingDeleteCurriculum(null);
      setCurriculumNotice({
        type: 'ok',
        text: `Deleted subject "${subj.name}" (${subj.code}). Historical exam and marks records remain preserved.`,
      });
      await onRefresh();
    } catch (err: any) {
      setPendingDeleteCurriculum(null);
      setCurriculumNotice({ type: 'err', text: err.message || 'Failed to delete subject.' });
    } finally {
      setDeletingCurriculumId(null);
    }
  };

  const filteredSubjects = subjects.filter((s) => {
    const matchesSearch =
      s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.course.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesDept = deptFilter === 'ALL' || s.departmentId === deptFilter;
    return matchesSearch && matchesDept;
  });

  return (
    <div className="space-y-6">
      {/* Header & Unified Tabs */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-indigo-400" />
              <h2 className="text-xl font-bold text-slate-100">Subject Management</h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Manage the NEP Central Subject Master (MJC, MIC, MDC, AEC, SEC, VAC + custom types) alongside existing Practical Form curriculum courses.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'nep-master' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTypeModalErr(null);
                    setShowTypeModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5 text-blue-400" />
                  <span>+ Add Subject Type</span>
                </button>
                <button
                  type="button"
                  onClick={openAddMaster}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add NEP Subject</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleOpenAdd}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Curriculum Subject</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 bg-slate-950/70 p-1.5 rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('nep-master')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'nep-master'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>NEP Central Subject Master ({masterSubjects.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('practical-subjects')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'practical-subjects'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Practical Form Curriculum Subjects ({subjects.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: NEP CENTRAL SUBJECT MASTER */}
      {activeTab === 'nep-master' && (
        <div className="space-y-4">
          {masterNotice && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                masterNotice.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2">
                {masterNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{masterNotice.text}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {masterNotice.type === 'err' && (
                  <button
                    type="button"
                    onClick={loadMasterData}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                <button type="button" onClick={() => setMasterNotice(null)} className="cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Subject Types Summary Strip */}
          <div className="bg-slate-900/60 border border-slate-800 p-3 rounded-xl flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
              Active Subject Types:
            </span>
            {subjectTypes.map((st) => (
              <span
                key={st.id}
                className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-200 font-mono text-[11px]"
                title={st.name}
              >
                <strong className="text-indigo-400">{st.code}</strong> ({st.name})
              </span>
            ))}
          </div>

          {/* Search & Filters */}
          <div className="bg-slate-900/60 border border-slate-800 p-3 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2 text-slate-500" />
              <input
                type="text"
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                placeholder="Search code or subject title..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
              />
            </div>

            <select
              value={masterTypeFilter}
              onChange={(e) => setMasterTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Subject Types</option>
              {subjectTypes.map((t) => (
                <option key={t.id} value={t.code}>
                  {t.code} — {t.name}
                </option>
              ))}
            </select>

            <select
              value={masterDeptFilter}
              onChange={(e) => setMasterDeptFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>

            <select
              value={masterStatusFilter}
              onChange={(e) => setMasterStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active Only</option>
              <option value="INACTIVE">Inactive Only</option>
            </select>
          </div>

          {/* Master Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Subject Name</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4 text-center">Flags</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {loadingMaster ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Loading Central Subject Master...
                      </td>
                    </tr>
                  ) : filteredMaster.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <BookOpen className="w-8 h-8 mx-auto text-slate-600 mb-2" />
                        <p className="text-sm font-medium">No NEP Master Subjects found</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Click "+ Add NEP Subject" to create canonical MJC, MIC, MDC, AEC, SEC, or VAC papers.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredMaster.map((subj) => (
                      <tr key={subj.id} className="hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-bold text-indigo-400">
                          {subj.subjectCode}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-100">
                          {subj.subjectName}
                          {subj.credits ? (
                            <span className="ml-2 text-[10px] font-mono text-slate-400">
                              ({subj.credits} Cr)
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-blue-500/15 text-blue-300 border border-blue-500/30">
                            {subj.subjectType}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-300">
                          {subj.departmentName || deptMap.get(subj.departmentId)?.name || '—'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex gap-1">
                            {subj.hasCia !== false && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-300">
                                CIA
                              </span>
                            )}
                            {subj.hasPractical && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-300">
                                PRAC
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleMasterActive(subj)}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border cursor-pointer ${
                              subj.isActive !== false
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {subj.isActive !== false ? 'Active' : 'Inactive'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditMaster(subj)}
                              className="p-1.5 text-slate-400 hover:text-indigo-300 rounded-lg hover:bg-slate-800 cursor-pointer"
                              title="Edit NEP Subject"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMaster(subj)}
                              className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-rose-500/10 cursor-pointer"
                              title="Delete NEP Subject (dependency checked)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: EXISTING PRACTICAL FORM CURRICULUM SUBJECTS */}
      {activeTab === 'practical-subjects' && (
        <div className="space-y-4">
          {curriculumNotice && (
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                curriculumNotice.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2">
                {curriculumNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{curriculumNotice.text}</span>
              </div>
              <button type="button" onClick={() => setCurriculumNotice(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by code, title or course..."
                className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <span className="text-xs text-slate-400 whitespace-nowrap">Filter Dept:</span>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                <option value="ALL">All Parent Departments &amp; Groups</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code}) {d.isGroup ? '• Parent Group' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4 w-28">Subject Code</th>
                    <th className="py-3 px-4">Subject Name</th>
                    <th className="py-3 px-4">Parent Dept / Group</th>
                    <th className="py-3 px-4">Course &amp; Semester</th>
                    <th className="py-3 px-4 text-center">Forms Built</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredSubjects.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <BookOpen className="w-8 h-8 mx-auto text-slate-600 mb-2" />
                        <p className="text-sm font-medium">No curriculum subjects found</p>
                      </td>
                    </tr>
                  ) : (
                    filteredSubjects.map((subj) => {
                      const dept = deptMap.get(subj.departmentId);
                      const subjForms = forms.filter((f) => f.subjectId === subj.id);
                      return (
                        <tr key={subj.id} className="hover:bg-slate-800/40 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-indigo-400">
                            {subj.code}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-200">{subj.name}</td>
                          <td className="py-3 px-4 text-slate-300">
                            {dept ? (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded bg-slate-950 text-slate-300 border border-slate-800 font-medium">
                                  {dept.name} ({dept.code})
                                </span>
                                {dept.isGroup && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                    <Layers className="w-2.5 h-2.5" />
                                    Parent Group
                                  </span>
                                )}
                              </div>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-400">
                            {subj.course} • {subj.semester} {subj.section ? `(${subj.section})` : ''}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-bold text-emerald-400">
                            {subjForms.length}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {transferringSubjId === subj.id ? (
                                <div className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded-lg border border-slate-700">
                                  <select
                                    value={targetDeptId}
                                    onChange={(e) => setTargetDeptId(e.target.value)}
                                    className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                                  >
                                    <option value="">Select New Parent...</option>
                                    {departments
                                      .filter((d) => d.id !== subj.departmentId)
                                      .map((d) => (
                                        <option key={d.id} value={d.id}>
                                          {d.name} ({d.code})
                                        </option>
                                      ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!targetDeptId || transferLoading}
                                    onClick={() => handleTransferSubject(subj.id, targetDeptId)}
                                    className="px-2 py-1 rounded bg-indigo-600 text-white font-bold text-xs disabled:opacity-50"
                                  >
                                    {transferLoading ? '...' : 'Transfer'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setTransferringSubjId(null)}
                                    className="px-1 text-slate-400 hover:text-slate-200 text-xs"
                                  >
                                    ×
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTransferringSubjId(subj.id);
                                    setTargetDeptId('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                                >
                                  <ArrowRightLeft className="w-3 h-3 text-indigo-400" />
                                  <span>Transfer</span>
                                </button>
                              )}

                              <button
                                onClick={() => onCreateFormForSubject(subj)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-300 border border-emerald-500/20"
                              >
                                <FileEdit className="w-3 h-3" />
                                <span>Create Form</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(subj)}
                                className="p-1.5 text-slate-400 hover:text-indigo-300 rounded-lg hover:bg-slate-800 cursor-pointer"
                                title="Edit Subject"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={deletingCurriculumId === subj.id}
                                onClick={() => handleDelete(subj)}
                                className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                                title="Delete Subject"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit NEP Master Subject */}
      {showMasterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowMasterModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">
              {editingMaster ? 'Edit NEP Master Subject' : 'Add NEP Central Master Subject'}
            </h3>

            {masterModalErr && (
              <div className="p-3 mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {masterModalErr}
              </div>
            )}

            <form onSubmit={handleSaveMaster} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Subject Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={mCode}
                    onChange={(e) => setMCode(e.target.value)}
                    placeholder="e.g. BOT-MJC-101"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Subject Type *
                  </label>
                  <select
                    required
                    value={mType}
                    onChange={(e) => setMType(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    {subjectTypes.map((t) => (
                      <option key={t.id} value={t.code}>
                        {t.code} — {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Subject Name *
                </label>
                <input
                  type="text"
                  required
                  value={mName}
                  onChange={(e) => setMName(e.target.value)}
                  placeholder="e.g. Botany"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Parent Department
                  </label>
                  <select
                    value={mDeptId}
                    onChange={(e) => setMDeptId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">General / Inter-departmental</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Credits (Optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={mCredits}
                    onChange={(e) => setMCredits(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Applicable Semesters (Leave blank = All)
                  </span>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {semesters.map((s) => (
                      <label key={s.id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mSemesters.has(s.semesterName)}
                          onChange={() =>
                            setMSemesters((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.semesterName)) next.delete(s.semesterName);
                              else next.add(s.semesterName);
                              return next;
                            })
                          }
                        />
                        <span>{s.semesterName}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Applicable Sessions (Leave blank = All)
                  </span>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {sessions.map((s) => (
                      <label key={s.id} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mSessions.has(s.sessionName)}
                          onChange={() =>
                            setMSessions((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.sessionName)) next.delete(s.sessionName);
                              else next.add(s.sessionName);
                              return next;
                            })
                          }
                        />
                        <span>{s.sessionName}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-5 text-xs text-slate-200 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mHasCia}
                    onChange={(e) => setMHasCia(e.target.checked)}
                  />
                  <span>Eligible for CIA Marks</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mHasPractical}
                    onChange={(e) => setMHasPractical(e.target.checked)}
                  />
                  <span>Has Practical Component</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mActive}
                    onChange={(e) => setMActive(e.target.checked)}
                  />
                  <span>Active</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowMasterModal(false)}
                  className="px-4 py-2 text-xs text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMaster}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  {savingMaster ? 'Saving...' : 'Save NEP Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Dynamic Subject Type */}
      {showTypeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <button
              type="button"
              onClick={() => setShowTypeModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-base font-bold text-slate-100">Add Custom Subject Type</h3>
            <p className="text-xs text-slate-400">
              Built-in NEP types (MJC, MIC, MDC, AEC, SEC, VAC) are already included. Add any extra institutional type here.
            </p>
            {typeModalErr && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {typeModalErr}
              </div>
            )}
            <form onSubmit={handleAddSubjectType} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Code (e.g. INT) *
                </label>
                <input
                  type="text"
                  required
                  value={newTypeCode}
                  onChange={(e) => setNewTypeCode(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Display Name (e.g. Internship / Project) *
                </label>
                <input
                  type="text"
                  required
                  value={newTypeName}
                  onChange={(e) => setNewTypeName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTypeModal(false)}
                  className="px-3 py-1.5 text-xs text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingType}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  {savingType ? 'Saving...' : 'Create Subject Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Existing Modal: Add / Edit Practical Curriculum Subject */}
      {(showAddModal || editingSubj) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6">
            <button
              onClick={() => {
                setShowAddModal(false);
                setEditingSubj(null);
              }}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">
              {editingSubj ? 'Edit Curriculum Subject' : 'Add New Curriculum Subject'}
            </h3>

            {error && (
              <div className="p-3 mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                  Assign to Parent Department / Group *
                </label>
                <select
                  required
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code}) {d.isGroup ? '— [Parent Group]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                    Subject Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="e.g. CS301P"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                    Course / Degree *
                  </label>
                  <input
                    type="text"
                    required
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                  Subject Title *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                    Semester
                  </label>
                  <input
                    type="text"
                    value={semester}
                    onChange={(e) => setSemester(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-300 mb-1">
                    Section (Optional)
                  </label>
                  <input
                    type="text"
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingSubj(null);
                  }}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  {loading ? 'Saving...' : editingSubj ? 'Update Subject' : 'Save Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete NEP Master Subject */}
      {pendingDeleteMaster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Delete NEP Master Subject?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  Subject: <strong>{pendingDeleteMaster.subjectName}</strong>{' '}
                  <span className="font-mono text-indigo-400">({pendingDeleteMaster.subjectCode})</span>
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Deletion is automatically blocked if referenced by active eligibility rules, enrollments, CIA marks, or practical forms.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(deletingMasterId)}
                onClick={() => setPendingDeleteMaster(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingMasterId)}
                onClick={confirmDeleteMaster}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingMasterId ? 'Deleting...' : 'Delete Subject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Curriculum Subject */}
      {pendingDeleteCurriculum && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Delete Curriculum Subject?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  Subject: <strong>{pendingDeleteCurriculum.name}</strong>{' '}
                  <span className="font-mono text-indigo-400">({pendingDeleteCurriculum.code})</span>
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Existing practical examinations and historical marks for this subject will remain preserved in records.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(deletingCurriculumId)}
                onClick={() => setPendingDeleteCurriculum(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingCurriculumId)}
                onClick={confirmDeleteCurriculum}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingCurriculumId ? 'Deleting...' : 'Delete Subject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
