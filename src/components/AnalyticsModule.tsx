import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Building2,
  BookOpen,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  AcademicSemester,
  AcademicSession,
  CiaForm,
  Department,
  FormEnrollment,
  MarksRecord,
  NepSubjectUpdateForm,
  PracticalForm,
} from '../types';
import { isSubjectArchivedInForm } from '../lib/practicalFormLock';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getFormEnrollments,
  getFormMarks,
} from '../services/collegeService';
import { getSubjectUpdateForms } from '../services/nepService';
import { getCiaForms } from '../services/ciaService';

type AnalyticsMode = 'practical' | 'subject-update' | 'cia';
type GroupView = 'department' | 'subject';
type StatusFilter = 'ALL' | 'COMPLETE' | 'IN_PROGRESS' | 'PENDING';

interface AnalyticsRow {
  key: string;
  departmentName: string;
  subjectName: string;
  paperLabel: string;
  inchargeName: string;
  totalStudents: number;
  completedCount: number;
  absentCount: number;
  pendingCount: number;
  completionPct: number;
  status: 'COMPLETE' | 'IN_PROGRESS' | 'PENDING';
}

interface DepartmentSummaryRow {
  key: string;
  departmentName: string;
  itemCount: number;
  totalStudents: number;
  completedCount: number;
  absentCount: number;
  pendingCount: number;
  completionPct: number;
  status: 'COMPLETE' | 'IN_PROGRESS' | 'PENDING';
}

interface AnalyticsModuleProps {
  departments: Department[];
  forms: PracticalForm[];
}

function resolveStatus(total: number, completed: number): 'COMPLETE' | 'IN_PROGRESS' | 'PENDING' {
  if (total > 0 && completed >= total) return 'COMPLETE';
  if (completed > 0) return 'IN_PROGRESS';
  return 'PENDING';
}

function getPct(total: number, completed: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((completed / total) * 100));
}

export const AnalyticsModule: React.FC<AnalyticsModuleProps> = ({ departments, forms }) => {
  const [mode, setMode] = useState<AnalyticsMode>('practical');
  const [groupView, setGroupView] = useState<GroupView>('department');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [selectedSession, setSelectedSession] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [practicalRows, setPracticalRows] = useState<AnalyticsRow[]>([]);
  const [subjectUpdateForms, setSubjectUpdateForms] = useState<NepSubjectUpdateForm[]>([]);
  const [ciaForms, setCiaForms] = useState<CiaForm[]>([]);

  // In-memory cache to keep Firestore reads minimal when switching tabs or filters
  const practicalCacheRef = useRef<Map<string, AnalyticsRow[]>>(new Map());
  const nepLoadedRef = useRef(false);
  const ciaLoadedRef = useRef(false);

  const deptNameMap = useMemo(() => {
    const map = new Map<string, string>();
    departments.forEach((d) => map.set(d.id, d.name));
    return map;
  }, [departments]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [sessList, semList] = await Promise.all([
          getAcademicSessions().catch(() => []),
          getAcademicSemesters().catch(() => []),
        ]);
        if (!active) return;
        setSessions(sessList);
        setSemesters(semList);
      } catch {
        // ignore master load issues
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadPracticalAnalytics = async (session: string, semester: string, force = false) => {
    if (!session || !semester) {
      setPracticalRows([]);
      return;
    }
    const cacheKey = `${session}::${semester}`;
    if (!force && practicalCacheRef.current.has(cacheKey)) {
      setPracticalRows(practicalCacheRef.current.get(cacheKey) || []);
      return;
    }

    const matchingForms = forms.filter((f) => {
      const fSess = (f.session || f.examYear || '').trim();
      const fSem = (f.semester || '').trim();
      return fSess === session && fSem === semester;
    });

    if (matchingForms.length === 0) {
      practicalCacheRef.current.set(cacheKey, []);
      setPracticalRows([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const computedRows: AnalyticsRow[] = [];

      await Promise.all(
        matchingForms.map(async (form) => {
          const [enrs, marks]: [FormEnrollment[], MarksRecord[]] = await Promise.all([
            getFormEnrollments(form.id),
            getFormMarks(form.id),
          ]);

          const activeEnrs = enrs.filter((e) => (e as any).status !== 'removed');
          const marksByStudent = new Map<string, MarksRecord>();
          marks.forEach((m) => {
            if (m.studentId) marksByStudent.set(m.studentId, m);
          });

          // Group enrollments per subject inside this form so multi-subject forms report accurately
          const subjectGroups = new Map<string, FormEnrollment[]>();
          activeEnrs.forEach((e) => {
            const subj = (e.subject || form.subjectName || 'UNASSIGNED').trim().toUpperCase();
            if (isSubjectArchivedInForm(form, subj)) return;
            if (!subjectGroups.has(subj)) subjectGroups.set(subj, []);
            subjectGroups.get(subj)!.push(e);
          });

          const deptFallback = deptNameMap.get(form.departmentId) || form.departmentName || 'General';
          const paperLabel = (form.paperName || form.subjectType || 'Paper').trim();

          subjectGroups.forEach((groupEnrs, subjName) => {
            const assignedMeta = form.subjectAssignments?.find(
              (a) => a.subjectName?.trim().toUpperCase() === subjName
            );
            const resolvedDept =
              assignedMeta?.departmentName ||
              deptNameMap.get(assignedMeta?.departmentId || '') ||
              deptFallback;

            let completed = 0;
            let absent = 0;
            groupEnrs.forEach((e) => {
              const mk = marksByStudent.get(e.studentId);
              if (!mk) return;
              if (mk.isPresent === false) {
                completed++;
                absent++;
              } else if (mk.marksObtained !== null && mk.marksObtained !== undefined) {
                completed++;
              }
            });

            const total = groupEnrs.length;
            const pending = Math.max(0, total - completed);
            computedRows.push({
              key: `${form.id}::${subjName}`,
              departmentName: resolvedDept,
              subjectName: subjName,
              paperLabel,
              inchargeName: form.inchargeName || 'Not Assigned',
              totalStudents: total,
              completedCount: completed,
              absentCount: absent,
              pendingCount: pending,
              completionPct: getPct(total, completed),
              status: resolveStatus(total, completed),
            });
          });
        })
      );

      computedRows.sort((a, b) => {
        const d = a.departmentName.localeCompare(b.departmentName);
        if (d !== 0) return d;
        const p = a.paperLabel.localeCompare(b.paperLabel, undefined, { numeric: true });
        if (p !== 0) return p;
        return a.subjectName.localeCompare(b.subjectName);
      });

      practicalCacheRef.current.set(cacheKey, computedRows);
      setPracticalRows(computedRows);
    } catch (err: any) {
      setError(err?.message || 'Unable to load practical analytics.');
    } finally {
      setLoading(false);
    }
  };

  const loadNepForms = async (force = false) => {
    if (!force && nepLoadedRef.current) return;
    setLoading(true);
    setError(null);
    try {
      const list = await getSubjectUpdateForms();
      setSubjectUpdateForms(list);
      nepLoadedRef.current = true;
    } catch (err: any) {
      setError(err?.message || 'Unable to load Subject Update analytics.');
    } finally {
      setLoading(false);
    }
  };

  const loadCiaFormsList = async (force = false) => {
    if (!force && ciaLoadedRef.current) return;
    setLoading(true);
    setError(null);
    try {
      const list = await getCiaForms();
      setCiaForms(list);
      ciaLoadedRef.current = true;
    } catch (err: any) {
      setError(err?.message || 'Unable to load CIA Marks analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'practical') {
      loadPracticalAnalytics(selectedSession, selectedSemester);
    } else if (mode === 'subject-update') {
      loadNepForms();
    } else if (mode === 'cia') {
      loadCiaFormsList();
    }
  }, [mode, selectedSession, selectedSemester, forms]);

  // Unified normalized rows for active mode
  const activeSubjectRows = useMemo<AnalyticsRow[]>(() => {
    if (mode === 'practical') return practicalRows;

    if (mode === 'subject-update') {
      return subjectUpdateForms
        .filter((f) => (!selectedSession || f.session === selectedSession) && (!selectedSemester || f.semester === selectedSemester))
        .map((f) => {
          const total = Number(f.totalStudents || 0);
          const completed = Number(f.submittedCount || 0) + Number(f.verifiedCount || 0);
          const pending = Math.max(0, total - completed);
          return {
            key: f.id,
            departmentName: f.departmentName || deptNameMap.get(f.departmentId) || 'General',
            subjectName: f.majorSubjectName || f.majorSubjectCode || f.title,
            paperLabel: `${f.session} · ${f.semester}`,
            inchargeName: f.inchargeName || 'Not Assigned',
            totalStudents: total,
            completedCount: Math.min(total, completed),
            absentCount: 0,
            pendingCount: pending,
            completionPct: getPct(total, Math.min(total, completed)),
            status: resolveStatus(total, Math.min(total, completed)),
          };
        });
    }

    return ciaForms
      .filter((f) => (!selectedSession || f.session === selectedSession) && (!selectedSemester || f.semester === selectedSemester))
      .map((f) => {
        const total = Number(f.totalStudents || 0);
        const completed = Number(f.enteredCount || 0) + Number(f.absentCount || 0);
        const pending = Math.max(0, total - completed);
        return {
          key: f.id,
          departmentName: f.departmentName || deptNameMap.get(f.departmentId) || 'General',
          subjectName: f.targetSubjectName || f.majorSubjectName || f.title,
          paperLabel: f.subjectType || 'CIA',
          inchargeName: f.inchargeName || 'Not Assigned',
          totalStudents: total,
          completedCount: Math.min(total, completed),
          absentCount: Number(f.absentCount || 0),
          pendingCount: pending,
          completionPct: getPct(total, Math.min(total, completed)),
          status: resolveStatus(total, Math.min(total, completed)),
        };
      });
  }, [mode, practicalRows, subjectUpdateForms, ciaForms, selectedSession, selectedSemester, deptNameMap]);

  const filteredSubjectRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeSubjectRows.filter((row) => {
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        row.departmentName.toLowerCase().includes(q) ||
        row.subjectName.toLowerCase().includes(q) ||
        row.paperLabel.toLowerCase().includes(q) ||
        row.inchargeName.toLowerCase().includes(q)
      );
    });
  }, [activeSubjectRows, statusFilter, searchQuery]);

  const departmentRows = useMemo<DepartmentSummaryRow[]>(() => {
    const map = new Map<string, DepartmentSummaryRow>();
    activeSubjectRows.forEach((row) => {
      const deptKey = row.departmentName.trim().toUpperCase();
      if (!map.has(deptKey)) {
        map.set(deptKey, {
          key: deptKey,
          departmentName: row.departmentName,
          itemCount: 0,
          totalStudents: 0,
          completedCount: 0,
          absentCount: 0,
          pendingCount: 0,
          completionPct: 0,
          status: 'PENDING',
        });
      }
      const acc = map.get(deptKey)!;
      acc.itemCount += 1;
      acc.totalStudents += row.totalStudents;
      acc.completedCount += row.completedCount;
      acc.absentCount += row.absentCount;
      acc.pendingCount += row.pendingCount;
    });

    const list = Array.from(map.values()).map((d) => ({
      ...d,
      completionPct: getPct(d.totalStudents, d.completedCount),
      status: resolveStatus(d.totalStudents, d.completedCount),
    }));

    const q = searchQuery.trim().toLowerCase();
    return list
      .filter((d) => {
        if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
        if (!q) return true;
        return d.departmentName.toLowerCase().includes(q);
      })
      .sort((a, b) => a.departmentName.localeCompare(b.departmentName));
  }, [activeSubjectRows, statusFilter, searchQuery]);

  const summary = useMemo(() => {
    let total = 0;
    let completed = 0;
    let pending = 0;
    let completeItems = 0;
    activeSubjectRows.forEach((r) => {
      total += r.totalStudents;
      completed += r.completedCount;
      pending += r.pendingCount;
      if (r.status === 'COMPLETE') completeItems++;
    });
    return {
      total,
      completed,
      pending,
      pct: getPct(total, completed),
      totalItems: activeSubjectRows.length,
      completeItems,
    };
  }, [activeSubjectRows]);

  const handleRefresh = () => {
    if (mode === 'practical') {
      loadPracticalAnalytics(selectedSession, selectedSemester, true);
    } else if (mode === 'subject-update') {
      loadNepForms(true);
    } else {
      loadCiaFormsList(true);
    }
  };

  const renderStatusText = (status: 'COMPLETE' | 'IN_PROGRESS' | 'PENDING') => {
    if (status === 'COMPLETE') return <span className="text-emerald-400 font-semibold">Complete</span>;
    if (status === 'IN_PROGRESS') return <span className="text-amber-400 font-semibold">In Progress</span>;
    return <span className="text-slate-400 font-medium">Pending</span>;
  };

  const needsSelection = mode === 'practical' && (!selectedSession || !selectedSemester);

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-blue-400" />
              <h1 className="text-lg font-bold text-slate-100">Entry Completion Analytics</h1>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Track department-wise and subject-wise completion status without extra background reads.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading || needsSelection}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Mode Tabs + Session/Semester Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 w-fit">
            {([
              { id: 'practical', label: 'Practical' },
              { id: 'subject-update', label: 'Subject Update' },
              { id: 'cia', label: 'CIA Marks' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedSession}
              onChange={(e) => setSelectedSession(e.target.value)}
              className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">{mode === 'practical' ? '-- Choose Session --' : 'All Sessions'}</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.sessionName}>
                  {s.sessionName}
                </option>
              ))}
            </select>

            <select
              value={selectedSemester}
              onChange={(e) => setSelectedSemester(e.target.value)}
              className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">{mode === 'practical' ? '-- Choose Semester --' : 'All Semesters'}</option>
              {semesters.map((s) => (
                <option key={s.id} value={s.semesterName}>
                  {s.semesterName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {needsSelection ? (
        <div className="bg-slate-900 border border-dashed border-slate-800 rounded-2xl p-12 text-center space-y-2">
          <BarChart3 className="w-8 h-8 mx-auto text-slate-600" />
          <p className="text-sm font-semibold text-slate-300">
            Choose Session and Semester to load completion analytics
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Only the selected session and semester records are read from Firestore, keeping daily read usage low.
          </p>
        </div>
      ) : loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 flex items-center justify-center gap-2.5 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
          <span>Calculating department and subject completion...</span>
        </div>
      ) : (
        <>
          {/* Compact Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <span className="text-xs text-slate-400 font-medium block">Overall Completion</span>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                {summary.pct}%
              </p>
              <span className="text-xs text-slate-500 mt-0.5 block">
                {summary.completeItems} of {summary.totalItems} complete
              </span>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400 font-medium">Total Enrolled</span>
                <Building2 className="w-4 h-4 text-blue-400" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                {summary.total.toLocaleString()}
              </p>
              <span className="text-xs text-slate-500 mt-0.5 block">
                {departmentRows.length} department(s)
              </span>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-xs text-emerald-400 font-medium">Entry Complete</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-emerald-300 mt-1">
                {summary.completed.toLocaleString()}
              </p>
              <span className="text-xs text-slate-500 mt-0.5 block">Submitted / evaluated</span>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-xs text-amber-400 font-medium">Pending</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-amber-300 mt-1">
                {summary.pending.toLocaleString()}
              </p>
              <span className="text-xs text-slate-500 mt-0.5 block">Remaining entries</span>
            </div>
          </div>

          {/* View Switcher + Filter Toolbar */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setGroupView('department')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      groupView === 'department'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Department-wise</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupView('subject')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                      groupView === 'subject'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Subject-wise</span>
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
                  {([
                    { id: 'ALL', label: 'All' },
                    { id: 'COMPLETE', label: 'Complete' },
                    { id: 'IN_PROGRESS', label: 'In Progress' },
                    { id: 'PENDING', label: 'Pending' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                        statusFilter === f.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative w-full md:w-64">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search department or subject..."
                  className="w-full pl-8 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              {groupView === 'department' ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/70 border-b border-slate-800 text-slate-400 uppercase text-[10px] font-semibold">
                    <tr>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4 text-center">Papers / Forms</th>
                      <th className="py-3 px-4 text-right">Enrolled</th>
                      <th className="py-3 px-4 text-right">Complete</th>
                      <th className="py-3 px-4 text-right">Pending</th>
                      <th className="py-3 px-4 w-44">Progress</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {departmentRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          No matching records found.
                        </td>
                      </tr>
                    ) : (
                      departmentRows.map((row) => (
                        <tr key={row.key} className="hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-semibold text-slate-100">
                            {row.departmentName}
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-slate-300">
                            {row.itemCount}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                            {row.totalStudents}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400">
                            {row.completedCount}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-400">
                            {row.pendingCount}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                                <div
                                  className={`h-full transition-all ${
                                    row.status === 'COMPLETE'
                                      ? 'bg-emerald-500'
                                      : row.status === 'IN_PROGRESS'
                                      ? 'bg-blue-500'
                                      : 'bg-slate-700'
                                  }`}
                                  style={{ width: `${row.completionPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] text-slate-300 w-9 text-right">
                                {row.completionPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4">{renderStatusText(row.status)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950/70 border-b border-slate-800 text-slate-400 uppercase text-[10px] font-semibold">
                    <tr>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Paper</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Incharge</th>
                      <th className="py-3 px-4 text-right">Enrolled</th>
                      <th className="py-3 px-4 text-right">Complete</th>
                      <th className="py-3 px-4 text-right">Pending</th>
                      <th className="py-3 px-4 w-40">Progress</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredSubjectRows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-500">
                          No matching subject entries found.
                        </td>
                      </tr>
                    ) : (
                      filteredSubjectRows.map((row) => (
                        <tr key={row.key} className="hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-semibold text-slate-100">
                            {row.subjectName}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-300">{row.paperLabel}</td>
                          <td className="py-3 px-4 text-slate-300">{row.departmentName}</td>
                          <td className="py-3 px-4 text-slate-400">{row.inchargeName}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                            {row.totalStudents}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400">
                            {row.completedCount}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-400">
                            {row.pendingCount}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                                <div
                                  className={`h-full transition-all ${
                                    row.status === 'COMPLETE'
                                      ? 'bg-emerald-500'
                                      : row.status === 'IN_PROGRESS'
                                      ? 'bg-blue-500'
                                      : 'bg-slate-700'
                                  }`}
                                  style={{ width: `${row.completionPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] text-slate-300 w-9 text-right">
                                {row.completionPct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4">{renderStatusText(row.status)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
