import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  Award,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Clock,
  BookOpen,
  Users,
  Sliders,
  RefreshCw,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type {
  CiaMarkRecord,
  Department,
  NepAndCiaPortalSummary,
  NepStudentEnrollment,
} from '../types';
import {
  fetchNepAndCiaSummary,
  getNepStudentEnrollments,
} from '../services/nepService';
import { getCiaMarksReport } from '../services/ciaService';
import { sanitizeSpreadsheetCell } from '../lib/spreadsheetSanitize';

interface NepCiaReportsPanelProps {
  mode: 'analytics' | 'subject-update-report' | 'cia-report' | 'export-shortcuts';
  departments: Department[];
  collegeName: string;
}

export const NepCiaReportsPanel: React.FC<NepCiaReportsPanelProps> = ({
  mode,
  departments,
  collegeName,
}) => {
  const [summary, setSummary] = useState<NepAndCiaPortalSummary | null>(null);
  const [enrollments, setEnrollments] = useState<NepStudentEnrollment[]>([]);
  const [ciaMarks, setCiaMarks] = useState<CiaMarkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [filterSession, setFilterSession] = useState('ALL');
  const [filterSemester, setFilterSemester] = useState('ALL');
  const [filterDeptId, setFilterDeptId] = useState('ALL');
  const [filterMajorCode, setFilterMajorCode] = useState('ALL');
  const [filterSubjectType, setFilterSubjectType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      if (mode === 'analytics') {
        const s = await fetchNepAndCiaSummary();
        setSummary(s);
      } else {
        const [s, enr, cia] = await Promise.all([
          fetchNepAndCiaSummary(),
          getNepStudentEnrollments(),
          getCiaMarksReport(),
        ]);
        setSummary(s);
        setEnrollments(enr);
        setCiaMarks(cia);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load NEP & CIA reporting data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [mode]);

  const sessionOptions = useMemo(() => {
    const set = new Set<string>();
    enrollments.forEach((e) => set.add(e.session));
    ciaMarks.forEach((m) => set.add(m.session));
    return Array.from(set);
  }, [enrollments, ciaMarks]);

  const semesterOptions = useMemo(() => {
    const set = new Set<string>();
    enrollments.forEach((e) => set.add(e.semester));
    ciaMarks.forEach((m) => set.add(m.semester));
    return Array.from(set);
  }, [enrollments, ciaMarks]);

  const majorOptions = useMemo(() => {
    const map = new Map<string, string>();
    enrollments.forEach((e) => map.set(e.majorSubjectCode, e.majorSubjectName));
    ciaMarks.forEach((m) => {
      if (!map.has(m.majorSubjectCode)) map.set(m.majorSubjectCode, m.majorSubjectCode);
    });
    return Array.from(map.entries());
  }, [enrollments, ciaMarks]);

  const filteredEnrollments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrollments.filter((e) => {
      if (filterSession !== 'ALL' && e.session !== filterSession) return false;
      if (filterSemester !== 'ALL' && e.semester !== filterSemester) return false;
      if (filterDeptId !== 'ALL' && e.departmentId !== filterDeptId) return false;
      if (filterMajorCode !== 'ALL' && e.majorSubjectCode !== filterMajorCode) return false;
      if (filterStatus !== 'ALL' && e.subjectUpdateStatus !== filterStatus) return false;
      if (q) {
        return (
          e.rollNumber.toLowerCase().includes(q) ||
          e.studentName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [enrollments, filterSession, filterSemester, filterDeptId, filterMajorCode, filterStatus, searchTerm]);

  const filteredCiaMarks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return ciaMarks.filter((m) => {
      if (filterSession !== 'ALL' && m.session !== filterSession) return false;
      if (filterSemester !== 'ALL' && m.semester !== filterSemester) return false;
      if (filterDeptId !== 'ALL' && m.departmentId !== filterDeptId) return false;
      if (filterMajorCode !== 'ALL' && m.majorSubjectCode !== filterMajorCode) return false;
      if (filterSubjectType !== 'ALL' && m.subjectType !== filterSubjectType) return false;
      if (filterStatus !== 'ALL') {
        if (filterStatus === 'MISMATCH' && !m.subjectMismatchFlag) return false;
        if (
          filterStatus !== 'MISMATCH' &&
          m.resultStatus.toUpperCase() !== filterStatus.toUpperCase()
        ) {
          return false;
        }
      }
      if (q) {
        return (
          m.rollNumber.toLowerCase().includes(q) ||
          m.studentName.toLowerCase().includes(q) ||
          m.subjectCode.toLowerCase().includes(q) ||
          m.subjectName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [
    ciaMarks,
    filterSession,
    filterSemester,
    filterDeptId,
    filterMajorCode,
    filterSubjectType,
    filterStatus,
    searchTerm,
  ]);

  const exportSubjectUpdateExcel = () => {
    const rows = filteredEnrollments.map((std, i) => {
      const allocSummary = Object.entries(std.selectedSubjects || {})
        .flatMap(([type, list]) =>
          list.map((s) => `${type}: ${s.subjectName} (${s.subjectCode})`)
        )
        .join('; ');
      return {
        'SN.': i + 1,
        Session: sanitizeSpreadsheetCell(std.session),
        Semester: sanitizeSpreadsheetCell(std.semester),
        Department: sanitizeSpreadsheetCell(std.departmentName),
        'Major (MJC)': sanitizeSpreadsheetCell(`${std.majorSubjectName} (${std.majorSubjectCode})`),
        'Roll Number': sanitizeSpreadsheetCell(std.rollNumber),
        'Student Name': sanitizeSpreadsheetCell(std.studentName),
        'Subject Update Status': std.subjectUpdateStatus.toUpperCase(),
        'Confirmed Subjects': sanitizeSpreadsheetCell(allocSummary || 'None'),
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Subject_Update_Report');
    XLSX.writeFile(
      wb,
      `${collegeName.replace(/[^a-zA-Z0-9]+/g, '_')}_Subject_Update_Report.xlsx`
    );
  };

  const exportAllCiaExcel = () => {
    const majorNameMap = new Map<string, string>(majorOptions);
    const rows = filteredCiaMarks.map((m, i) => ({
      'SN.': i + 1,
      Session: sanitizeSpreadsheetCell(m.session),
      Semester: sanitizeSpreadsheetCell(m.semester),
      'Major Subject': sanitizeSpreadsheetCell(`${majorNameMap.get(m.majorSubjectCode) || m.majorSubjectCode} (${m.majorSubjectCode})`),
      'Roll Number': sanitizeSpreadsheetCell(m.rollNumber),
      'Student Name': sanitizeSpreadsheetCell(m.studentName),
      'Subject Type': sanitizeSpreadsheetCell(m.subjectType),
      'Subject Code': sanitizeSpreadsheetCell(m.subjectCode),
      'Subject Name': sanitizeSpreadsheetCell(m.subjectName),
      'Full Marks': m.maxMarks,
      Attendance: m.isPresent ? 'PRESENT' : 'ABSENT',
      'CIA Marks': m.isPresent ? m.marksObtained ?? '' : 'AB',
      Result: m.resultStatus,
      'Mismatch Warning': m.subjectMismatchFlag ? 'YES' : 'NO',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CIA_Marks_Report');
    XLSX.writeFile(
      wb,
      `${collegeName.replace(/[^a-zA-Z0-9]+/g, '_')}_CIA_Marks_Report.xlsx`
    );
  };

  if (mode === 'analytics') {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-100">
              NEP Subject Update &amp; CIA Marks Snapshot (Isolated from Practical Totals)
            </h2>
            <p className="text-[11px] text-slate-400">
              Live summary across NEP Subject Master, Major-wise Rules, Subject Update confirmations, and CIA marks records.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            title="Refresh NEP & CIA summary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-indigo-400 block">
                Master Subjects
              </span>
              <span className="text-xl font-bold font-mono text-slate-100">
                {summary.totalMasterSubjects}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-blue-400 block">
                Major Rules
              </span>
              <span className="text-xl font-bold font-mono text-slate-100">
                {summary.totalEligibilityRules}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-cyan-400 block">
                NEP Enrolled
              </span>
              <span className="text-xl font-bold font-mono text-slate-100">
                {summary.totalNepStudents}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                Subject Confirmed
              </span>
              <span className="text-xl font-bold font-mono text-emerald-300">
                {summary.subjectUpdateCompletedCount}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-amber-400 block">
                Subject Pending
              </span>
              <span className="text-xl font-bold font-mono text-amber-300">
                {summary.subjectUpdatePendingCount}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
              <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                CIA Entries
              </span>
              <span className="text-xl font-bold font-mono text-slate-100">
                {summary.totalCiaMarksSubmitted}
              </span>
              {summary.totalCiaMismatches > 0 && (
                <span className="block text-[10px] text-amber-400 mt-0.5">
                  {summary.totalCiaMismatches} mismatch alert(s)
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'export-shortcuts') {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100">
              NEP Subject Update &amp; CIA Marks Excel Exports (Isolated Workbooks)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Download clean Excel registers strictly separated from Practical Examination mark sheets.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={exportSubjectUpdateExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Export Subject Update Register ({filteredEnrollments.length})</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={exportAllCiaExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Export CIA Marks Report ({filteredCiaMarks.length})</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Shared Filters */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search roll, name or code..."
          className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
        />
        <select
          value={filterSession}
          onChange={(e) => setFilterSession(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
        >
          <option value="ALL">All Sessions</option>
          {sessionOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={filterSemester}
          onChange={(e) => setFilterSemester(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
        >
          <option value="ALL">All Semesters</option>
          {semesterOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={filterMajorCode}
          onChange={(e) => setFilterMajorCode(e.target.value)}
          className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
        >
          <option value="ALL">All Majors (MJC)</option>
          {majorOptions.map(([code, name]) => (
            <option key={code} value={code}>
              {name} ({code})
            </option>
          ))}
        </select>
        {mode === 'cia-report' ? (
          <select
            value={filterSubjectType}
            onChange={(e) => setFilterSubjectType(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
          >
            <option value="ALL">All Subject Types</option>
            <option value="MJC">MJC</option>
            <option value="MIC">MIC</option>
            <option value="MDC">MDC</option>
            <option value="AEC">AEC</option>
            <option value="SEC">SEC</option>
            <option value="VAC">VAC</option>
          </select>
        ) : (
          <select
            value={filterDeptId}
            onChange={(e) => setFilterDeptId(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
          >
            <option value="ALL">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex items-center gap-2">
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="flex-1 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
          >
            <option value="ALL">All Statuses</option>
            {mode === 'subject-update-report' ? (
              <>
                <option value="pending">Pending</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="verified">Verified</option>
              </>
            ) : (
              <>
                <option value="PASS">PASS</option>
                <option value="FAIL">FAIL</option>
                <option value="ABSENT">ABSENT</option>
                <option value="PENDING">PENDING</option>
                <option value="MISMATCH">Mismatch Alert</option>
              </>
            )}
          </select>

          <button
            type="button"
            onClick={
              mode === 'subject-update-report' ? exportSubjectUpdateExcel : exportAllCiaExcel
            }
            className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 font-semibold shrink-0 cursor-pointer"
          >
            Excel
          </button>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        <div className="overflow-x-auto">
          {mode === 'subject-update-report' ? (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Session / Sem</th>
                  <th className="py-3 px-4">Major (MJC)</th>
                  <th className="py-3 px-4">Selected Subjects</th>
                  <th className="py-3 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      Loading Subject Update report...
                    </td>
                  </tr>
                ) : filteredEnrollments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No Subject Update records match filters.
                    </td>
                  </tr>
                ) : (
                  filteredEnrollments.map((std) => (
                    <tr key={std.id} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-200">
                        {std.rollNumber}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-100">
                        {std.studentName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-400">
                        {std.session} • {std.semester}
                      </td>
                      <td className="py-2.5 px-4 text-indigo-300 font-semibold">
                        {std.majorSubjectName} ({std.majorSubjectCode})
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">
                        {Object.entries(std.selectedSubjects || {})
                          .flatMap(([type, list]) =>
                            list.map((s) => `${type}:${s.subjectCode}`)
                          )
                          .join(', ') || 'Pending'}
                      </td>
                      <td className="py-2.5 px-4 text-center uppercase text-[10px] font-bold">
                        {std.subjectUpdateStatus}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Major (MJC)</th>
                  <th className="py-3 px-4">Paper</th>
                  <th className="py-3 px-4 text-center">CIA Marks</th>
                  <th className="py-3 px-4 text-center">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      Loading CIA Marks report...
                    </td>
                  </tr>
                ) : filteredCiaMarks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No CIA Marks records match filters.
                    </td>
                  </tr>
                ) : (
                  filteredCiaMarks.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-200">
                        {m.rollNumber}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-100">
                        {m.studentName}
                      </td>
                      <td className="py-2.5 px-4 text-indigo-300">
                        {m.majorSubjectCode} ({m.session})
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-mono text-blue-400 font-bold mr-1">
                          [{m.subjectType}] {m.subjectCode}
                        </span>
                        <span className="text-slate-300">{m.subjectName}</span>
                        {m.subjectMismatchFlag && (
                          <span className="ml-2 text-[10px] text-amber-400 font-semibold">
                            (Mismatch Flag)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono font-bold">
                        {m.isPresent ? `${m.marksObtained ?? '-'} / ${m.maxMarks}` : 'AB'}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono font-bold text-[11px]">
                        {m.resultStatus}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
