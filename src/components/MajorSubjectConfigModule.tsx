import React, { useEffect, useMemo, useState } from 'react';
import {
  Sliders,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Search,
  X,
  BookOpen,
  Layers,
  Check,
  Filter,
  RefreshCw,
  FileSpreadsheet,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  AllowedSubjectSummary,
  Department,
  DynamicSubjectType,
  MasterSubject,
  NepEligibilityRule,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getSubjectTypes,
} from '../services/collegeService';
import {
  deleteNepEligibilityRule,
  getMasterSubjects,
  getNepEligibilityRules,
  saveNepEligibilityRule,
} from '../services/nepService';
import { SubjectCombinationImportModal } from './SubjectCombinationImportModal';

interface MajorSubjectConfigModuleProps {
  departments: Department[];
}

export const MajorSubjectConfigModule: React.FC<MajorSubjectConfigModuleProps> = ({
  departments,
}) => {
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [subjectTypes, setSubjectTypes] = useState<DynamicSubjectType[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [rules, setRules] = useState<NepEligibilityRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedMaster, setHasLoadedMaster] = useState(false);
  const [masterLoadError, setMasterLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // List filters
  const [filterSession, setFilterSession] = useState('ALL');
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [filterMajorCode, setFilterMajorCode] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal / Form state
  const [showModal, setShowModal] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [formSession, setFormSession] = useState('');
  const [formSemester, setFormSemester] = useState('');
  const [formDepartmentId, setFormDepartmentId] = useState('');
  const [formMajorSubjectId, setFormMajorSubjectId] = useState('');
  const [formSubjectType, setFormSubjectType] = useState('MIC');
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<Set<string>>(new Set());
  const [minSelect, setMinSelect] = useState(1);
  const [maxSelect, setMaxSelect] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState('');
  const [modalSubjectSearch, setModalSubjectSearch] = useState('');
  const [showAllTypesInPicker, setShowAllTypesInPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingDeleteRule, setPendingDeleteRule] = useState<NepEligibilityRule | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      setMasterLoadError(null);

      const [sessRes, semRes, typeRes, subjRes, ruleRes] = await Promise.allSettled([
        getAcademicSessions(),
        getAcademicSemesters(),
        getSubjectTypes(),
        getMasterSubjects(),
        getNepEligibilityRules(),
      ]);

      const errors: string[] = [];

      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value);
        if (!formSession && sessRes.value.length > 0) {
          const activeSess = sessRes.value.find((s) => s.isActive) || sessRes.value[0];
          setFormSession(activeSess.sessionName);
        }
      } else {
        errors.push(sessRes.reason?.message || 'Failed to load academic sessions.');
      }

      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
        if (!formSemester && semRes.value.length > 0) {
          setFormSemester(semRes.value[0].semesterName);
        }
      } else {
        errors.push(semRes.reason?.message || 'Failed to load semesters.');
      }

      if (typeRes.status === 'fulfilled') {
        setSubjectTypes(typeRes.value);
      } else {
        errors.push(typeRes.reason?.message || 'Failed to load subject types.');
      }

      if (subjRes.status === 'fulfilled') {
        setMasterSubjects(subjRes.value);
        setHasLoadedMaster(true);
      } else {
        const msg = subjRes.reason?.message || 'Failed to load Central Subject Master.';
        setMasterLoadError(msg);
        errors.push(msg);
      }

      if (ruleRes.status === 'fulfilled') {
        setRules(ruleRes.value);
      } else {
        errors.push(ruleRes.reason?.message || 'Failed to load eligibility rules.');
      }

      if (errors.length > 0) {
        setError(errors.join(' '));
      }
    } catch (err: any) {
      const msg = err.message || 'Failed to load Major-wise NEP subject configuration.';
      setMasterLoadError(msg);
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Active Major (MJC) subjects from Central Subject Master
  const majorMasterSubjects = useMemo(() => {
    return masterSubjects.filter(
      (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC' && s.isActive !== false
    );
  }, [masterSubjects]);

  // Target subject types (excluding MJC itself — Major subject defines the candidate's MJC)
  const targetSubjectTypes = useMemo(() => {
    return subjectTypes.filter(
      (t) => String(t.code || '').trim().toUpperCase() !== 'MJC' && t.isActive !== false
    );
  }, [subjectTypes]);

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const openCreateModal = () => {
    setEditingRuleId(null);
    const defaultSess =
      filterSession !== 'ALL'
        ? filterSession
        : sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || '';
    const defaultSem =
      filterSemester !== 'ALL' ? filterSemester : semesters[0]?.semesterName || '';
    const defaultMajor =
      (filterMajorCode !== 'ALL' &&
        majorMasterSubjects.find((m) => m.subjectCode === filterMajorCode)) ||
      majorMasterSubjects[0];

    setFormSession(defaultSess);
    setFormSemester(defaultSem);
    setFormMajorSubjectId(defaultMajor?.id || '');
    setFormDepartmentId(defaultMajor?.departmentId || departments[0]?.id || '');
    setFormSubjectType(
      filterType !== 'ALL' && filterType !== 'MJC'
        ? filterType
        : targetSubjectTypes[0]?.code || 'MIC'
    );
    setSelectedSubjectIds(new Set());
    setMinSelect(1);
    setMaxSelect(1);
    setIsActive(true);
    setNotes('');
    setModalSubjectSearch('');
    setShowAllTypesInPicker(false);
    setModalError(null);
    setShowModal(true);
  };

  const openEditModal = (rule: NepEligibilityRule) => {
    setEditingRuleId(rule.id);
    setFormSession(rule.session);
    setFormSemester(rule.semester);
    setFormDepartmentId(rule.departmentId);
    setFormMajorSubjectId(rule.majorSubjectId);
    setFormSubjectType(rule.subjectType);
    setSelectedSubjectIds(new Set(rule.allowedSubjects.map((s) => s.subjectId)));
    setMinSelect(rule.minSelect);
    setMaxSelect(rule.maxSelect);
    setIsActive(rule.isActive);
    setNotes(rule.notes || '');
    setModalSubjectSearch('');
    setShowAllTypesInPicker(false);
    setModalError(null);
    setShowModal(true);
  };

  const handleMajorSubjectChange = (majorId: string) => {
    setFormMajorSubjectId(majorId);
    const found = majorMasterSubjects.find((m) => m.id === majorId);
    if (found?.departmentId) {
      setFormDepartmentId(found.departmentId);
    }
  };

  const pickerCandidates = useMemo(() => {
    const q = modalSubjectSearch.trim().toLowerCase();
    return masterSubjects.filter((subj) => {
      if (subj.isActive === false) return false;
      if (subj.id === formMajorSubjectId) return false;
      if (
        !showAllTypesInPicker &&
        String(subj.subjectType || '').trim().toUpperCase() !==
          String(formSubjectType || '').trim().toUpperCase()
      ) {
        return false;
      }
      if (q) {
        return (
          String(subj.subjectCode || '').toLowerCase().includes(q) ||
          String(subj.subjectName || '').toLowerCase().includes(q) ||
          String(subj.departmentName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [masterSubjects, formMajorSubjectId, formSubjectType, showAllTypesInPicker, modalSubjectSearch]);

  const toggleAllowedSubject = (id: string) => {
    setSelectedSubjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const majorSubj = majorMasterSubjects.find((m) => m.id === formMajorSubjectId);
    if (!majorSubj) {
      setModalError('Please select a Major Subject (MJC) from the Central Subject Master.');
      return;
    }
    if (!formSession || !formSemester || !formSubjectType) {
      setModalError('Session, Semester, and Target Subject Type are required.');
      return;
    }
    if (selectedSubjectIds.size === 0) {
      setModalError('Select at least one allowed subject for this Major Subject rule.');
      return;
    }
    if (minSelect < 0 || maxSelect < 1 || minSelect > maxSelect) {
      setModalError('Ensure 0 <= Min Selection <= Max Selection (and Max >= 1).');
      return;
    }

    const allowedSubjects: AllowedSubjectSummary[] = [];
    selectedSubjectIds.forEach((sid) => {
      const subj = masterSubjects.find((m) => m.id === sid);
      if (subj) {
        allowedSubjects.push({
          subjectId: subj.id,
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          subjectType: subj.subjectType,
        });
      }
    });

    const dept = deptMap.get(formDepartmentId || majorSubj.departmentId);

    try {
      setSaving(true);
      await saveNepEligibilityRule({
        id: editingRuleId || undefined,
        session: formSession,
        semester: formSemester,
        departmentId: formDepartmentId || majorSubj.departmentId || '',
        departmentName: dept?.name || majorSubj.departmentName || '',
        majorSubjectId: majorSubj.id,
        majorSubjectCode: majorSubj.subjectCode,
        majorSubjectName: majorSubj.subjectName,
        subjectType: formSubjectType,
        allowedSubjects,
        minSelect: Number(minSelect),
        maxSelect: Number(maxSelect),
        isActive,
        notes: notes.trim() || undefined,
      });
      setShowModal(false);
      setSuccessMsg(
        `Saved ${formSubjectType} eligibility rule for ${majorSubj.subjectName} (${majorSubj.subjectCode}) — ${formSession} • ${formSemester}.`
      );
      await loadData();
    } catch (err: any) {
      setModalError(err.message || 'Failed to save eligibility rule.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = (rule: NepEligibilityRule) => {
    setError(null);
    setSuccessMsg(null);
    setPendingDeleteRule(rule);
  };

  const confirmDeleteRule = async () => {
    if (!pendingDeleteRule) return;
    const rule = pendingDeleteRule;
    try {
      setDeletingRuleId(rule.id);
      await deleteNepEligibilityRule(rule.id);
      setPendingDeleteRule(null);
      setSuccessMsg(`Removed ${rule.subjectType} rule for ${rule.majorSubjectName} (${rule.majorSubjectCode}).`);
      await loadData();
    } catch (err: any) {
      setPendingDeleteRule(null);
      setError(err.message || 'Failed to delete rule.');
    } finally {
      setDeletingRuleId(null);
    }
  };

  const filteredRules = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rules.filter((r) => {
      if (filterSession !== 'ALL' && r.session !== filterSession) return false;
      if (filterSemester !== 'ALL' && r.semester !== filterSemester) return false;
      if (filterMajorCode !== 'ALL' && r.majorSubjectCode !== filterMajorCode) return false;
      if (filterType !== 'ALL' && r.subjectType !== filterType) return false;
      if (q) {
        const allowedMatch = r.allowedSubjects.some(
          (a) =>
            a.subjectCode.toLowerCase().includes(q) ||
            a.subjectName.toLowerCase().includes(q)
        );
        return (
          r.majorSubjectName.toLowerCase().includes(q) ||
          r.majorSubjectCode.toLowerCase().includes(q) ||
          (r.departmentName || '').toLowerCase().includes(q) ||
          allowedMatch
        );
      }
      return true;
    });
  }, [rules, filterSession, filterSemester, filterMajorCode, filterType, searchTerm]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-indigo-400" />
            <h2 className="text-xl font-bold text-slate-100">
              Major-wise NEP Subject Configuration
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Define exact permitted Minor (MIC), Multidisciplinary (MDC), AEC, SEC, VAC, or custom subject combinations strictly keyed by{' '}
            <span className="text-slate-200 font-semibold">
              Academic Session + Semester + Major Subject (MJC)
            </span>
            . Distinct Majors inside the same Department keep independent eligibility rules.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all cursor-pointer disabled:opacity-50"
            title="Refresh subjects and rules"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            disabled={majorMasterSubjects.length === 0 || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 disabled:opacity-50 transition-all cursor-pointer"
            title="Upload Excel sheet of Major-wise subject combinations"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Import Excel</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={majorMasterSubjects.length === 0 || loading}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 disabled:opacity-50 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Major Rule</span>
          </button>
        </div>
      </div>

      {majorMasterSubjects.length === 0 && !loading && hasLoadedMaster && !masterLoadError && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">No Major (MJC) subjects found in Central Subject Master</p>
            <p className="text-amber-200/80 mt-0.5">
              Go to <span className="font-semibold">Academic Management &rarr; Subject Management</span> and create your active MJC Major subjects (plus MIC/MDC/AEC/SEC/VAC subjects) first before defining Major-wise rules.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadData}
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
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-400 hover:text-emerald-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Major or allowed subject..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <select
          value={filterSession}
          onChange={(e) => setFilterSession(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
        >
          <option value="ALL">All Academic Sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.sessionName}>
              {s.sessionName}
            </option>
          ))}
        </select>

        <select
          value={filterSemester}
          onChange={(e) => setFilterSemester(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
        >
          <option value="ALL">All Semesters</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.semesterName}>
              {s.semesterName}
            </option>
          ))}
        </select>

        <select
          value={filterMajorCode}
          onChange={(e) => setFilterMajorCode(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
        >
          <option value="ALL">All Major Subjects (MJC)</option>
          {majorMasterSubjects.map((m) => (
            <option key={m.id} value={m.subjectCode}>
              {m.subjectName} ({m.subjectCode})
            </option>
          ))}
        </select>

        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
        >
          <option value="ALL">All Target Types</option>
          {targetSubjectTypes.map((t) => (
            <option key={t.id} value={t.code}>
              {t.code} — {t.name}
            </option>
          ))}
        </select>
      </div>

      {/* Rules Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">Session &amp; Semester</th>
                <th className="py-3 px-4">Major Subject (MJC)</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Allowed Permitted Subjects</th>
                <th className="py-3 px-4 text-center">Select Limits</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Loading Major-wise eligibility configuration...
                  </td>
                </tr>
              ) : filteredRules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <Layers className="w-8 h-8 mx-auto text-slate-600 mb-2" />
                    <p className="text-sm font-medium">No Major-wise rules configured yet</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Click "Add Major Rule" to define permitted MIC/MDC/AEC/SEC/VAC papers for a Major subject.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-800/40 transition-colors align-top">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-200">{rule.session}</div>
                      <div className="text-[11px] text-slate-400">{rule.semester}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-indigo-300">
                        {rule.majorSubjectName}{' '}
                        <span className="font-mono text-[11px] text-indigo-400">
                          ({rule.majorSubjectCode})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {rule.departmentName || deptMap.get(rule.departmentId)?.name || 'Department'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-block px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-blue-500/15 text-blue-300 border border-blue-500/30">
                        {rule.subjectType}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {rule.allowedSubjects.map((subj) => (
                          <span
                            key={subj.subjectId}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-slate-200"
                          >
                            <span className="font-mono text-emerald-400 font-bold">
                              {subj.subjectCode}
                            </span>
                            <span>{subj.subjectName}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center font-mono tabular-nums whitespace-nowrap">
                      <span className="text-slate-200 font-bold">
                        {rule.minSelect} – {rule.maxSelect}
                      </span>
                      <span className="block text-[10px] text-slate-500">Min – Max</span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      {rule.isActive ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Active
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-800 text-slate-400 border border-slate-700">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(rule)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-slate-800 transition-colors cursor-pointer"
                          title="Edit Major rule"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title="Delete Major rule"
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

      {/* Create / Edit Rule Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100">
              {editingRuleId ? 'Edit Major-wise Subject Rule' : 'Create Major-wise Subject Rule'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 mb-4">
              Specify which subjects a student enrolled under the chosen Major (MJC) is eligible to opt for.
            </p>

            {modalError && (
              <div className="p-3 mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveRule} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Academic Session *
                  </label>
                  <select
                    required
                    value={formSession}
                    onChange={(e) => setFormSession(e.target.value)}
                    disabled={!!editingRuleId}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 disabled:opacity-60"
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
                    value={formSemester}
                    onChange={(e) => setFormSemester(e.target.value)}
                    disabled={!!editingRuleId}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 disabled:opacity-60"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.semesterName}>
                        {s.semesterName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Major Subject (MJC) *
                  </label>
                  <select
                    required
                    value={formMajorSubjectId}
                    onChange={(e) => handleMajorSubjectChange(e.target.value)}
                    disabled={!!editingRuleId}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 disabled:opacity-60"
                  >
                    {majorMasterSubjects.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.subjectName} ({m.subjectCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Target Subject Type *
                  </label>
                  <select
                    required
                    value={formSubjectType}
                    onChange={(e) => setFormSubjectType(e.target.value)}
                    disabled={!!editingRuleId}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 disabled:opacity-60"
                  >
                    {targetSubjectTypes.map((t) => (
                      <option key={t.id} value={t.code}>
                        {t.code} — {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={formDepartmentId}
                    onChange={(e) => setFormDepartmentId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">Auto from Major</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Min Selections *
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={minSelect}
                    onChange={(e) => setMinSelect(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Max Selections *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={maxSelect}
                    onChange={(e) => setMaxSelect(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
              </div>

              {/* Allowed Subjects Multi-Select Box */}
              <div className="border border-slate-800 rounded-xl p-3.5 bg-slate-950/60 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-200">
                      Permitted {formSubjectType} Subjects ({selectedSubjectIds.size} selected)
                    </span>
                    <p className="text-[11px] text-slate-400">
                      Only checked subjects will appear for students under this Major in Subject Update.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAllTypesInPicker}
                      onChange={(e) => setShowAllTypesInPicker(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-900 text-indigo-500"
                    />
                    <span>Show all Master subject types</span>
                  </label>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                  <input
                    type="text"
                    value={modalSubjectSearch}
                    onChange={(e) => setModalSubjectSearch(e.target.value)}
                    placeholder={`Search ${formSubjectType} subjects by code or name...`}
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
                  {pickerCandidates.length === 0 ? (
                    <div className="col-span-full py-6 text-center text-xs text-slate-500">
                      No matching {showAllTypesInPicker ? '' : formSubjectType} subjects found in Central Subject Master.
                    </div>
                  ) : (
                    pickerCandidates.map((subj) => {
                      const checked = selectedSubjectIds.has(subj.id);
                      return (
                        <button
                          key={subj.id}
                          type="button"
                          onClick={() => toggleAllowedSubject(subj.id)}
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            checked
                              ? 'bg-indigo-600/20 border-indigo-500/50 text-slate-100'
                              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-[11px] text-indigo-400">
                                {subj.subjectCode}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                                {subj.subjectType}
                              </span>
                            </div>
                            <p className="text-xs font-medium truncate mt-0.5">
                              {subj.subjectName}
                            </p>
                          </div>
                          <div
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-indigo-600 border-indigo-500 text-white'
                                : 'border-slate-600 bg-slate-950'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Science faculty minor basket"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>

                <label className="inline-flex items-center gap-2 pt-4 text-xs font-semibold text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-indigo-500"
                  />
                  <span>Rule Active for Subject Update &amp; Validation</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 disabled:opacity-50"
                >
                  {saving ? 'Saving Rule...' : editingRuleId ? 'Update Rule' : 'Save Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Major-wise NEP Rule */}
      {pendingDeleteRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Delete Major-wise Rule?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  {pendingDeleteRule.subjectType} rule for{' '}
                  <strong>{pendingDeleteRule.majorSubjectName}</strong>{' '}
                  <span className="font-mono text-indigo-400">({pendingDeleteRule.majorSubjectCode})</span>
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {pendingDeleteRule.session} • {pendingDeleteRule.semester}
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  Existing historical student selections and CIA marks will remain intact.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(deletingRuleId)}
                onClick={() => setPendingDeleteRule(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingRuleId)}
                onClick={confirmDeleteRule}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingRuleId ? 'Deleting...' : 'Delete Rule'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportModal && (
        <SubjectCombinationImportModal
          isOpen={showImportModal}
          onClose={() => setShowImportModal(false)}
          sessions={sessions}
          semesters={semesters}
          masterSubjects={masterSubjects}
          subjectTypes={subjectTypes}
          defaultSession={filterSession !== 'ALL' ? filterSession : formSession}
          defaultSemester={filterSemester !== 'ALL' ? filterSemester : formSemester}
          onImported={async ({ savedCount, createdCount, updatedCount }) => {
            setSuccessMsg(
              `Imported ${savedCount} Major-wise combination rule(s) from Excel (${createdCount} new, ${updatedCount} updated).`
            );
            await loadData();
          }}
        />
      )}
    </div>
  );
};
