import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  Department,
  DynamicSubjectType,
  MasterSubject,
  NepStudentEnrollment,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getSubjectTypes,
} from '../services/collegeService';
import {
  deleteNepStudentEnrollment,
  getMasterSubjects,
  getNepStudentEnrollments,
  syncNepStudentEnrollmentsBatch,
} from '../services/nepService';
import {
  downloadNepStudentTemplate,
  exportNepStudentsExcel,
} from '../lib/nepStudentExcel';
import { NepStudentExcelImportModal } from './NepStudentExcelImportModal';

interface NepStudentManagerModuleProps {
  departments: Department[];
  onGoToSubjectUpdate?: () => void;
}

export const NepStudentManagerModule: React.FC<NepStudentManagerModuleProps> = ({
  departments,
  onGoToSubjectUpdate,
}) => {
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [subjectTypes, setSubjectTypes] = useState<DynamicSubjectType[]>([]);
  const [enrollments, setEnrollments] = useState<NepStudentEnrollment[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [filterSession, setFilterSession] = useState('ALL');
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [filterDeptId, setFilterDeptId] = useState('ALL');
  const [filterMajorCode, setFilterMajorCode] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'pending' | 'draft' | 'submitted' | 'verified'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Modals
  const [showImportModal, setShowImportModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<NepStudentEnrollment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Manual single student add fields
  const [manualSession, setManualSession] = useState('');
  const [manualSemester, setManualSemester] = useState('');
  const [manualMajorId, setManualMajorId] = useState('');
  const [manualRoll, setManualRoll] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualFather, setManualFather] = useState('');
  const [manualSection, setManualSection] = useState('A');
  const [savingSingle, setSavingSingle] = useState(false);

  const loadAll = async () => {
    try {
      setLoading(true);
      setError(null);
      const [sessRes, semRes, subjRes, typesRes, enrollRes] = await Promise.allSettled([
        getAcademicSessions(),
        getAcademicSemesters(),
        getMasterSubjects(),
        getSubjectTypes(),
        getNepStudentEnrollments(),
      ]);
      const errs: string[] = [];
      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value);
        if (!manualSession && sessRes.value.length > 0) {
          setManualSession((sessRes.value.find((s) => s.isActive) || sessRes.value[0]).sessionName);
        }
      } else {
        errs.push(sessRes.reason?.message || 'Failed to load sessions.');
      }
      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
        if (!manualSemester && semRes.value.length > 0) {
          setManualSemester(semRes.value[0].semesterName);
        }
      } else {
        errs.push(semRes.reason?.message || 'Failed to load semesters.');
      }
      if (subjRes.status === 'fulfilled') {
        setMasterSubjects(subjRes.value);
        const firstMjc = subjRes.value.find(
          (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === 'MJC'
        );
        if (!manualMajorId && firstMjc) setManualMajorId(firstMjc.id);
      } else {
        errs.push(subjRes.reason?.message || 'Failed to load Central Subject Master.');
      }
      if (typesRes.status === 'fulfilled') setSubjectTypes(typesRes.value);
      if (enrollRes.status === 'fulfilled') setEnrollments(enrollRes.value);
      else errs.push(enrollRes.reason?.message || 'Failed to load Subject Update students.');

      if (errs.length > 0) setError(errs.join(' '));
    } catch (err: any) {
      setError(err?.message || 'Failed to load Subject Update Students module.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === 'MJC'
      ),
    [masterSubjects]
  );

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const effectiveSubjectTypes: DynamicSubjectType[] = useMemo(() => {
    if (subjectTypes.length > 0) return subjectTypes;
    return ['MJC', 'MIC', 'MDC', 'AEC', 'SEC', 'VAC'].map((code, idx) => ({
      id: code,
      code,
      name: code,
      isDefault: true,
      isActive: true,
      order: idx,
      createdAt: '',
    }));
  }, [subjectTypes]);

  const scopedEnrollments = useMemo(() => {
    return enrollments.filter((std) => {
      if (filterSession !== 'ALL' && std.session !== filterSession) return false;
      if (filterSemester !== 'ALL' && std.semester !== filterSemester) return false;
      if (filterDeptId !== 'ALL' && std.departmentId !== filterDeptId) return false;
      return true;
    });
  }, [enrollments, filterSession, filterSemester, filterDeptId]);

  const filteredEnrollments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return scopedEnrollments.filter((std) => {
      if (filterMajorCode !== 'ALL' && std.majorSubjectCode.toUpperCase() !== filterMajorCode.toUpperCase()) {
        return false;
      }
      if (filterStatus !== 'ALL' && std.subjectUpdateStatus !== filterStatus) return false;
      if (q) {
        return (
          std.rollNumber.toLowerCase().includes(q) ||
          std.studentName.toLowerCase().includes(q) ||
          (std.fatherName || '').toLowerCase().includes(q) ||
          std.majorSubjectCode.toLowerCase().includes(q) ||
          std.majorSubjectName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedEnrollments, filterMajorCode, filterStatus, searchTerm]);

  const majorCards = useMemo(() => {
    const map = new Map<
      string,
      {
        majorSubjectCode: string;
        majorSubjectName: string;
        departmentId: string;
        departmentName: string;
        total: number;
        confirmed: number;
        draft: number;
        pending: number;
      }
    >();

    scopedEnrollments.forEach((std) => {
      const code = std.majorSubjectCode.toUpperCase();
      if (!map.has(code)) {
        const dept = deptMap.get(std.departmentId);
        map.set(code, {
          majorSubjectCode: code,
          majorSubjectName: std.majorSubjectName || code,
          departmentId: std.departmentId,
          departmentName: dept ? (dept.code ? `${dept.code} — ${dept.name}` : dept.name) : std.departmentName || '',
          total: 0,
          confirmed: 0,
          draft: 0,
          pending: 0,
        });
      }
      const entry = map.get(code)!;
      entry.total++;
      if (std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified') {
        entry.confirmed++;
      } else if (std.subjectUpdateStatus === 'draft') {
        entry.draft++;
      } else {
        entry.pending++;
      }
    });

    return Array.from(map.values()).sort(
      (a, b) => b.total - a.total || a.majorSubjectCode.localeCompare(b.majorSubjectCode)
    );
  }, [scopedEnrollments, deptMap]);

  const statusCounts = useMemo(() => {
    return {
      total: scopedEnrollments.length,
      confirmed: scopedEnrollments.filter(
        (s) => s.subjectUpdateStatus === 'submitted' || s.subjectUpdateStatus === 'verified'
      ).length,
      draft: scopedEnrollments.filter((s) => s.subjectUpdateStatus === 'draft').length,
      pending: scopedEnrollments.filter((s) => s.subjectUpdateStatus === 'pending').length,
    };
  }, [scopedEnrollments]);

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const major = majorSubjects.find((m) => m.id === manualMajorId);
    if (!major) {
      setError('Select a Major (MJC) subject first.');
      return;
    }
    if (!manualRoll.trim() || !manualName.trim()) {
      setError('Roll Number and Student Name are required.');
      return;
    }
    try {
      setSavingSingle(true);
      setError(null);
      await syncNepStudentEnrollmentsBatch([
        {
          rollNumber: manualRoll.trim().toUpperCase(),
          studentName: manualName.trim(),
          fatherName: manualFather.trim() || undefined,
          section: manualSection.trim() || 'A',
          session: manualSession,
          semester: manualSemester,
          departmentId: major.departmentId || '',
          departmentName: major.departmentName || '',
          majorSubjectId: major.id,
          majorSubjectCode: major.subjectCode,
          majorSubjectName: major.subjectName,
        },
      ]);
      setShowAddModal(false);
      setManualRoll('');
      setManualName('');
      setManualFather('');
      setSuccessMsg(`Added ${manualName.trim()} (${manualRoll.trim().toUpperCase()}) into ${major.subjectCode}.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to add student.');
    } finally {
      setSavingSingle(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      setDeletingId(pendingDelete.id);
      setError(null);
      await deleteNepStudentEnrollment(pendingDelete.id);
      setSuccessMsg(`Removed ${pendingDelete.studentName} (${pendingDelete.rollNumber}) from Subject Update roster.`);
      setPendingDelete(null);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete student.');
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  };

  const defaultImportSession =
    filterSession !== 'ALL'
      ? filterSession
      : sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || '';
  const defaultImportSemester =
    filterSemester !== 'ALL' ? filterSemester : semesters[0]?.semesterName || '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400" />
            <h2 className="text-xl font-bold text-slate-100">
              Subject Update Students (NEP Roster)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Practical Student Directory se bilkul <span className="text-slate-200 font-semibold">alag</span> module. Ek Excel sheet upload karke students ko Major (MJC) ke hisaab se automatically alag-alag group karein — MIC/MDC/AEC/SEC/VAC subject types aur combinations bhi khud fetch ho jayenge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              downloadNepStudentTemplate(
                masterSubjects,
                effectiveSubjectTypes,
                defaultImportSession,
                defaultImportSemester
              )
            }
            disabled={majorSubjects.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>Template</span>
          </button>

          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            disabled={majorSubjects.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 disabled:opacity-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Upload Students Excel</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            disabled={majorSubjects.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 disabled:opacity-50 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add Student</span>
          </button>

          {enrollments.length > 0 && (
            <button
              type="button"
              onClick={() =>
                exportNepStudentsExcel(
                  filteredEnrollments,
                  effectiveSubjectTypes,
                  `NEP_Students_${filterMajorCode === 'ALL' ? 'All_Majors' : filterMajorCode}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
          )}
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
            onClick={loadAll}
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

      {/* Overall KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] font-bold uppercase text-slate-400 block">
            Total NEP Students
          </span>
          <span className="text-2xl font-bold font-mono text-slate-100 mt-1 block">
            {statusCounts.total}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] font-bold uppercase text-indigo-400 block">
            Major Subjects Covered
          </span>
          <span className="text-2xl font-bold font-mono text-indigo-300 mt-1 block">
            {majorCards.length}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] font-bold uppercase text-emerald-400 block">
            Confirmed / Draft
          </span>
          <span className="text-2xl font-bold font-mono text-emerald-300 mt-1 block">
            {statusCounts.confirmed}
            <span className="text-sm text-blue-300 font-normal"> / {statusCounts.draft}</span>
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <span className="text-[10px] font-bold uppercase text-amber-400 block">
            Pending Subject Update
          </span>
          <span className="text-2xl font-bold font-mono text-amber-300 mt-1 block">
            {statusCounts.pending}
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <select
          value={filterSession}
          onChange={(e) => {
            setFilterSession(e.target.value);
            setFilterMajorCode('ALL');
          }}
          className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
        >
          <option value="ALL">All Sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.sessionName}>
              {s.sessionName}
            </option>
          ))}
        </select>

        <select
          value={filterSemester}
          onChange={(e) => {
            setFilterSemester(e.target.value);
            setFilterMajorCode('ALL');
          }}
          className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
        >
          <option value="ALL">All Semesters</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.semesterName}>
              {s.semesterName}
            </option>
          ))}
        </select>

        <select
          value={filterDeptId}
          onChange={(e) => {
            setFilterDeptId(e.target.value);
            setFilterMajorCode('ALL');
          }}
          className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
        >
          <option value="ALL">All Departments / Counters</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code ? `${d.code} — ` : ''}
              {d.name}
            </option>
          ))}
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as any)}
          className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
        >
          <option value="ALL">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="draft">Draft</option>
          <option value="submitted">Submitted</option>
          <option value="verified">Verified</option>
        </select>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search roll / name / major..."
            className="w-full pl-8 pr-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
          />
        </div>
      </div>

      {/* Major-wise Grouped Cards */}
      {majorCards.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-300">
              <Layers className="w-4 h-4 text-indigo-400" />
              <span>Major-wise Student Groups (Click to Filter)</span>
            </div>
            {onGoToSubjectUpdate && (
              <button
                type="button"
                onClick={onGoToSubjectUpdate}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                <span>Create Subject Update Link</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {majorCards.map((card) => {
              const active = filterMajorCode === card.majorSubjectCode;
              return (
                <button
                  key={card.majorSubjectCode}
                  type="button"
                  onClick={() =>
                    setFilterMajorCode((prev) =>
                      prev === card.majorSubjectCode ? 'ALL' : card.majorSubjectCode
                    )
                  }
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer space-y-1.5 ${
                    active
                      ? 'bg-indigo-600/20 border-indigo-500 text-white'
                      : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-indigo-300">
                      {card.majorSubjectCode}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-[11px] font-mono font-bold text-slate-100">
                      {card.total}
                    </span>
                  </div>
                  <div className="text-xs font-semibold truncate">{card.majorSubjectName}</div>
                  {card.departmentName && (
                    <div className="flex items-center gap-1 text-[10px] text-slate-400 truncate">
                      <Building2 className="w-3 h-3 shrink-0" />
                      <span className="truncate">{card.departmentName}</span>
                    </div>
                  )}
                  <div className="text-[10px] font-mono flex items-center gap-2 pt-1 text-slate-400">
                    <span className="text-emerald-400">✓ {card.confirmed}</span>
                    <span className="text-blue-400">D {card.draft}</span>
                    <span className="text-amber-400">P {card.pending}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Students Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div className="font-semibold text-slate-300">
            Showing <span className="font-mono text-white">{filteredEnrollments.length}</span> student(s)
            {filterMajorCode !== 'ALL' && (
              <button
                type="button"
                onClick={() => setFilterMajorCode('ALL')}
                className="ml-2 text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer"
              >
                (Clear {filterMajorCode} filter)
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading Subject Update student roster...</span>
          </div>
        ) : filteredEnrollments.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <FileSpreadsheet className="w-10 h-10 text-slate-600 mx-auto" />
            <div className="text-sm font-semibold text-slate-300">
              No Subject Update students found yet
            </div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Upload one Excel sheet with Roll No, Student Name, Major (MJC), and optional MIC/MDC/AEC/SEC/VAC columns — students will automatically split Major-wise.
            </p>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              disabled={majorSubjects.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Upload Students Excel Now</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-slate-950/80 text-slate-400 uppercase text-[11px] border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">Roll Number</th>
                  <th className="px-4 py-3">Student Name</th>
                  <th className="px-4 py-3">Father Name</th>
                  <th className="px-4 py-3">Session / Sem</th>
                  <th className="px-4 py-3">Major (MJC)</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Assigned Papers</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-200">
                {filteredEnrollments.map((std) => {
                  const papers = Object.entries(std.selectedSubjects || {})
                    .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
                    .map(([t, arr]) => `${t}: ${arr.map((x) => x.subjectCode).join(', ')}`)
                    .join(' | ');
                  const dept = deptMap.get(std.departmentId);
                  return (
                    <tr key={std.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-100">
                        {std.rollNumber}
                      </td>
                      <td className="px-4 py-2.5 font-medium">{std.studentName}</td>
                      <td className="px-4 py-2.5 text-slate-400">{std.fatherName || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-300 font-mono text-[11px]">
                        {std.session} • {std.semester}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono font-bold text-indigo-300">
                          {std.majorSubjectCode}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-400 max-w-[180px] truncate">
                        {dept?.code || std.departmentName || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-cyan-300 font-mono text-[11px] max-w-[260px] truncate">
                        {papers || '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : std.subjectUpdateStatus === 'draft'
                                ? 'bg-blue-500/15 text-blue-300'
                                : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {std.subjectUpdateStatus}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setPendingDelete(std)}
                          className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                          title="Delete student from Subject Update roster"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Smart Excel Import Modal */}
      <NepStudentExcelImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        sessions={sessions}
        semesters={semesters}
        masterSubjects={masterSubjects}
        subjectTypes={effectiveSubjectTypes}
        defaultSession={defaultImportSession}
        defaultSemester={defaultImportSemester}
        onImported={async ({ upsertedCount, createdCount, updatedCount, rulesSyncedCount, majorCount }) => {
          setSuccessMsg(
            `Imported ${upsertedCount} student(s) across ${majorCount} Major subject(s) (${createdCount} new, ${updatedCount} updated)${
              rulesSyncedCount > 0 ? ` and auto-synced ${rulesSyncedCount} Major-wise rule(s).` : '.'
            }`
          );
          await loadAll();
        }}
      />

      {/* Manual Single Add Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <button
              type="button"
              onClick={() => setShowAddModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <h3 className="text-lg font-bold text-slate-100">Add Subject Update Student</h3>
            <form onSubmit={handleManualAdd} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Session *
                  </label>
                  <select
                    required
                    value={manualSession}
                    onChange={(e) => setManualSession(e.target.value)}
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
                    value={manualSemester}
                    onChange={(e) => setManualSemester(e.target.value)}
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
                  value={manualMajorId}
                  onChange={(e) => setManualMajorId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  {majorSubjects.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.subjectCode} — {m.subjectName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Roll Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={manualRoll}
                    onChange={(e) => setManualRoll(e.target.value)}
                    placeholder="e.g. 26001"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Section
                  </label>
                  <input
                    type="text"
                    value={manualSection}
                    onChange={(e) => setManualSection(e.target.value)}
                    placeholder="A"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Student Name *
                </label>
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Father Name (Optional)
                </label>
                <input
                  type="text"
                  value={manualFather}
                  onChange={(e) => setManualFather(e.target.value)}
                  placeholder="Father's Name"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSingle}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  {savingSingle ? 'Saving...' : 'Save Student'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-100">Remove Student?</h3>
            <p className="text-xs text-slate-300">
              Remove <strong>{pendingDelete.studentName}</strong> ({pendingDelete.rollNumber} •{' '}
              {pendingDelete.majorSubjectCode}) from the Subject Update roster?
              <span className="block text-slate-400 mt-1">
                This will not affect Practical Exam student records.
              </span>
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {deletingId ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
