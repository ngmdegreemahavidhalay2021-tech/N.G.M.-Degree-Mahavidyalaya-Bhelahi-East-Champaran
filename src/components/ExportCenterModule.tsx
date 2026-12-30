import React, { useState, useEffect, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  Filter,
  Archive,
  Printer,
  Search,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  AcademicSemester,
  AcademicSession,
  CiaMarkRecord,
  Department,
  Subject,
  PracticalForm,
  FormEnrollment,
  MarksRecord,
  NepStudentEnrollment,
} from '../types';
import {
  getAcademicSemesters,
  getAcademicSessions,
  getFormEnrollments,
  getFormMarks,
} from '../services/collegeService';
import { getNepStudentEnrollments } from '../services/nepService';
import { getCiaMarksReport } from '../services/ciaService';
import { sanitizeSpreadsheetCell } from '../lib/spreadsheetSanitize';
import { formatPracticalPaperLabel } from '../lib/practicalMarksExcel';
import {
  generateExportRecords,
  exportMasterCollegeWorkbook,
  exportZipDepartmentSheets,
} from '../lib/collegeExport';

export type ExportTypeOption = 'practical' | 'cia' | 'subject-update';

interface ExportCenterModuleProps {
  departments: Department[];
  subjects: Subject[];
  forms: PracticalForm[];
  collegeName: string;
}

export const ExportCenterModule: React.FC<ExportCenterModuleProps> = ({
  departments,
  subjects,
  forms,
  collegeName,
}) => {
  // Primary Export Type Selector
  const [exportType, setExportType] = useState<ExportTypeOption>('practical');

  // Shared Filter States
  const [selectedSession, setSelectedSession] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [selectedPracticalSubject, setSelectedPracticalSubject] = useState('ALL');
  const [selectedIncharge, setSelectedIncharge] = useState('ALL');
  const [selectedSubjectType, setSelectedSubjectType] = useState('ALL');
  const [selectedPaperLabel, setSelectedPaperLabel] = useState('ALL');
  const [selectedFormId, setSelectedFormId] = useState('ALL');
  const [marksStatus, setMarksStatus] = useState<'ALL' | 'FINAL_SUBMITTED' | 'ENTERED' | 'PENDING'>('ALL');
  const [subjectUpdateStatus, setSubjectUpdateStatus] = useState<'ALL' | 'submitted' | 'verified' | 'draft' | 'pending'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Master Session/Semester options
  const [masterSessions, setMasterSessions] = useState<AcademicSession[]>([]);
  const [masterSemesters, setMasterSemesters] = useState<AcademicSemester[]>([]);

  // Loaded caches (scoped to reduce Firestore reads)
  const [enrollmentsMap, setEnrollmentsMap] = useState<Record<string, FormEnrollment[]>>({});
  const [marksMap, setMarksMap] = useState<Record<string, MarksRecord[]>>({});
  const [ciaRecords, setCiaRecords] = useState<CiaMarkRecord[]>([]);
  const [nepRecords, setNepRecords] = useState<NepStudentEnrollment[]>([]);
  const loadedPracticalFormIdsRef = useRef<Set<string>>(new Set());
  const ciaCacheRef = useRef<Map<string, CiaMarkRecord[]>>(new Map());
  const nepCacheRef = useRef<Map<string, NepStudentEnrollment[]>>(new Map());

  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const deptNameMap = useMemo(() => {
    const m = new Map<string, string>();
    departments.forEach((d) => m.set(d.id, d.name));
    return m;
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
        setMasterSessions(sessList);
        setMasterSemesters(semList);
      } catch {
        // ignore master load errors
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const sessionOptions = useMemo(() => {
    const set = new Set<string>();
    masterSessions.forEach((s) => s.sessionName && set.add(s.sessionName.trim()));
    forms.forEach((f) => {
      const s = (f.session || f.examYear || '').trim();
      if (s) set.add(s);
    });
    return Array.from(set).sort();
  }, [masterSessions, forms]);

  const semesterOptions = useMemo(() => {
    const set = new Set<string>();
    masterSemesters.forEach((s) => s.semesterName && set.add(s.semesterName.trim()));
    forms.forEach((f) => {
      const s = (f.semester || '').trim();
      if (s) set.add(s);
    });
    return Array.from(set).sort();
  }, [masterSemesters, forms]);

  const matchingPracticalForms = useMemo(() => {
    if (!selectedSession || !selectedSemester) return [];
    return forms.filter(
      (f) =>
        (f.session || f.examYear || '').trim() === selectedSession &&
        (f.semester || '').trim() === selectedSemester
    );
  }, [forms, selectedSession, selectedSemester]);

  useEffect(() => {
    if (!selectedSession || !selectedSemester) return;
    setNotice(null);

    if (exportType === 'practical') {
      const toFetch = matchingPracticalForms.filter((f) => !loadedPracticalFormIdsRef.current.has(f.id));
      if (toFetch.length === 0) return;

      (async () => {
        try {
          setLoading(true);
          const nextEnr: Record<string, FormEnrollment[]> = {};
          const nextMrk: Record<string, MarksRecord[]> = {};
          await Promise.all(
            toFetch.map(async (f) => {
              const [enr, mrk] = await Promise.all([
                getFormEnrollments(f.id),
                getFormMarks(f.id),
              ]);
              nextEnr[f.id] = enr;
              nextMrk[f.id] = mrk;
              loadedPracticalFormIdsRef.current.add(f.id);
            })
          );
          setEnrollmentsMap((prev) => ({ ...prev, ...nextEnr }));
          setMarksMap((prev) => ({ ...prev, ...nextMrk }));
        } catch (err: any) {
          setNotice(err?.message || 'Failed to load practical records.');
        } finally {
          setLoading(false);
        }
      })();
      return;
    }

    const cacheKey = `${selectedSession}::${selectedSemester}`;
    if (exportType === 'cia') {
      if (ciaCacheRef.current.has(cacheKey)) {
        setCiaRecords(ciaCacheRef.current.get(cacheKey) || []);
        return;
      }
      (async () => {
        try {
          setLoading(true);
          const rows = await getCiaMarksReport({
            session: selectedSession,
            semester: selectedSemester,
          });
          ciaCacheRef.current.set(cacheKey, rows);
          setCiaRecords(rows);
        } catch (err: any) {
          setNotice(err?.message || 'Failed to load CIA marks.');
        } finally {
          setLoading(false);
        }
      })();
      return;
    }

    if (exportType === 'subject-update') {
      if (nepCacheRef.current.has(cacheKey)) {
        setNepRecords(nepCacheRef.current.get(cacheKey) || []);
        return;
      }
      (async () => {
        try {
          setLoading(true);
          const rows = await getNepStudentEnrollments({
            session: selectedSession,
            semester: selectedSemester,
          });
          nepCacheRef.current.set(cacheKey, rows);
          setNepRecords(rows);
        } catch (err: any) {
          setNotice(err?.message || 'Failed to load Subject Update records.');
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [exportType, selectedSession, selectedSemester, matchingPracticalForms]);

  // Practical filtered rows
  const allPracticalRecords = useMemo(() => {
    if (!selectedSession || !selectedSemester) return [];
    return generateExportRecords(forms, departments, subjects, enrollmentsMap, marksMap, {
      session: selectedSession,
      semester: selectedSemester,
    });
  }, [forms, departments, subjects, enrollmentsMap, marksMap, selectedSession, selectedSemester]);

  const practicalSubjectOptions = useMemo(
    () => Array.from(new Set(allPracticalRecords.map((r) => r.practicalSubject).filter(Boolean))).sort(),
    [allPracticalRecords]
  );
  const inchargeOptions = useMemo(
    () => Array.from(new Set(allPracticalRecords.map((r) => r.inchargeName).filter(Boolean))).sort(),
    [allPracticalRecords]
  );
  const subjectTypeOptions = useMemo(() => {
    const source = exportType === 'cia' ? ciaRecords.map((r) => r.subjectType) : allPracticalRecords.map((r) => r.subjectType);
    return Array.from(new Set(source.filter(Boolean))).sort();
  }, [exportType, ciaRecords, allPracticalRecords]);

  const paperLabelOptions = useMemo(() => {
    if (exportType !== 'practical') return [];
    const set = new Set<string>();
    matchingPracticalForms.forEach((f) => {
      if (selectedDeptId !== 'ALL' && f.departmentId !== selectedDeptId) return;
      if (selectedSubjectType !== 'ALL' && (f.subjectType || 'MJC') !== selectedSubjectType) return;
      set.add(formatPracticalPaperLabel(f.subjectType || 'MJC', f.paperName));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [exportType, matchingPracticalForms, selectedDeptId, selectedSubjectType]);

  const filteredPracticalRecords = useMemo(() => {
    if (exportType !== 'practical' || !selectedSession || !selectedSemester) return [];
    return generateExportRecords(forms, departments, subjects, enrollmentsMap, marksMap, {
      session: selectedSession,
      semester: selectedSemester,
      departmentId: selectedDeptId,
      practicalSubject: selectedPracticalSubject,
      inchargeName: selectedIncharge,
      subjectType: selectedSubjectType,
      paperLabel: selectedPaperLabel,
      practicalFormId: selectedFormId,
      marksStatus,
      searchQuery,
    });
  }, [
    exportType,
    forms,
    departments,
    subjects,
    enrollmentsMap,
    marksMap,
    selectedSession,
    selectedSemester,
    selectedDeptId,
    selectedPracticalSubject,
    selectedIncharge,
    selectedSubjectType,
    selectedPaperLabel,
    selectedFormId,
    marksStatus,
    searchQuery,
  ]);

  // CIA filtered rows
  const filteredCiaRecords = useMemo(() => {
    if (exportType !== 'cia' || !selectedSession || !selectedSemester) return [];
    const q = searchQuery.trim().toLowerCase();
    return ciaRecords.filter((r) => {
      if (selectedDeptId !== 'ALL' && r.departmentId !== selectedDeptId) return false;
      if (selectedSubjectType !== 'ALL' && r.subjectType !== selectedSubjectType) return false;
      if (marksStatus === 'ENTERED' && r.isPresent !== false && (r.marksObtained === null || r.marksObtained === undefined)) return false;
      if (marksStatus === 'PENDING' && (r.isPresent === false || (r.marksObtained !== null && r.marksObtained !== undefined))) return false;
      if (!q) return true;
      return (
        (r.rollNumber || '').toLowerCase().includes(q) ||
        (r.studentName || '').toLowerCase().includes(q) ||
        (r.subjectName || '').toLowerCase().includes(q)
      );
    });
  }, [exportType, ciaRecords, selectedSession, selectedSemester, selectedDeptId, selectedSubjectType, marksStatus, searchQuery]);

  // Subject Update filtered rows
  const filteredNepRecords = useMemo(() => {
    if (exportType !== 'subject-update' || !selectedSession || !selectedSemester) return [];
    const q = searchQuery.trim().toLowerCase();
    return nepRecords.filter((r) => {
      if (selectedDeptId !== 'ALL' && r.departmentId !== selectedDeptId) return false;
      if (subjectUpdateStatus !== 'ALL' && (r.subjectUpdateStatus || 'pending') !== subjectUpdateStatus) return false;
      if (!q) return true;
      return (
        (r.rollNumber || '').toLowerCase().includes(q) ||
        (r.studentName || '').toLowerCase().includes(q) ||
        (r.majorSubjectName || '').toLowerCase().includes(q)
      );
    });
  }, [exportType, nepRecords, selectedSession, selectedSemester, selectedDeptId, subjectUpdateStatus, searchQuery]);

  const activeCount =
    exportType === 'practical'
      ? filteredPracticalRecords.length
      : exportType === 'cia'
      ? filteredCiaRecords.length
      : filteredNepRecords.length;

  const formatSelectedSubjects = (row: NepStudentEnrollment): string =>
    Object.entries(row.selectedSubjects || {})
      .map(([cat, items]) => {
        const list = (items || []).map((i) => i.subjectName || i.subjectCode).filter(Boolean).join(', ');
        return list ? `${cat}: ${list}` : '';
      })
      .filter(Boolean)
      .join(' | ');

  // Download handlers
  const handleDownloadPracticalExcel = () => {
    if (filteredPracticalRecords.length === 0) {
      setNotice('No practical records match the selected filters.');
      return;
    }
    setDownloading(true);
    setTimeout(() => {
      exportMasterCollegeWorkbook(filteredPracticalRecords, collegeName);
      setDownloading(false);
    }, 50);
  };

  const handleDownloadZipArchive = async () => {
    if (filteredPracticalRecords.length === 0) {
      setNotice('No practical records match the selected filters.');
      return;
    }
    try {
      setDownloading(true);
      await exportZipDepartmentSheets(filteredPracticalRecords, collegeName);
    } catch (err: any) {
      setNotice(err?.message || 'Failed to generate ZIP archive.');
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadCiaExcel = () => {
    if (filteredCiaRecords.length === 0) {
      setNotice('No CIA records match the selected filters.');
      return;
    }
    setDownloading(true);
    try {
      const rows = filteredCiaRecords.map((r, idx) => ({
        'SN.': idx + 1,
        Session: r.session,
        Semester: r.semester,
        Department: sanitizeSpreadsheetCell(deptNameMap.get(r.departmentId) || r.departmentId || ''),
        'Major Code': sanitizeSpreadsheetCell(r.majorSubjectCode || ''),
        'Subject Type': sanitizeSpreadsheetCell(r.subjectType || ''),
        Subject: sanitizeSpreadsheetCell(r.subjectName || r.subjectCode || ''),
        'Roll Number': sanitizeSpreadsheetCell(r.rollNumber || ''),
        'Student Name': sanitizeSpreadsheetCell(r.studentName || ''),
        'Father Name': sanitizeSpreadsheetCell(r.fatherName || ''),
        'Max Marks': r.maxMarks,
        'Min Marks': r.minPassingMarks,
        'Obtained Marks': r.isPresent === false ? 'AB' : r.marksObtained ?? '',
        Status: r.isPresent === false ? 'ABSENT' : r.marksObtained !== null && r.marksObtained !== undefined ? 'PRESENT' : 'PENDING',
        Result: sanitizeSpreadsheetCell(r.resultStatus || ''),
        Remarks: sanitizeSpreadsheetCell(r.remarks || ''),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'CIA Marks');
      const safeSess = selectedSession.replace(/[^a-zA-Z0-9_-]/g, '-');
      const safeSem = selectedSemester.replace(/[^a-zA-Z0-9_-]/g, '-');
      XLSX.writeFile(wb, `CIA_Marks_${safeSess}_${safeSem}.xlsx`);
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadSubjectUpdateExcel = () => {
    if (filteredNepRecords.length === 0) {
      setNotice('No Subject Update records match the selected filters.');
      return;
    }
    setDownloading(true);
    try {
      const rows = filteredNepRecords.map((r, idx) => ({
        'SN.': idx + 1,
        Session: r.session,
        Semester: r.semester,
        Department: sanitizeSpreadsheetCell(r.departmentName || deptNameMap.get(r.departmentId) || ''),
        'Major Subject': sanitizeSpreadsheetCell(r.majorSubjectName || r.majorSubjectCode || ''),
        'Roll Number': sanitizeSpreadsheetCell(r.rollNumber || ''),
        'Student Name': sanitizeSpreadsheetCell(r.studentName || ''),
        'Father Name': sanitizeSpreadsheetCell(r.fatherName || ''),
        Section: sanitizeSpreadsheetCell(r.section || ''),
        Status: sanitizeSpreadsheetCell(r.subjectUpdateStatus || 'pending'),
        'Selected Subjects': sanitizeSpreadsheetCell(formatSelectedSubjects(r)),
        Incharge: sanitizeSpreadsheetCell(r.inchargeName || ''),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Subject Update');
      const safeSess = selectedSession.replace(/[^a-zA-Z0-9_-]/g, '-');
      const safeSem = selectedSemester.replace(/[^a-zA-Z0-9_-]/g, '-');
      XLSX.writeFile(wb, `Subject_Update_${safeSess}_${safeSem}.xlsx`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base sm:text-lg font-bold text-slate-100">Export Data</h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Choose Export Type (Practical Marks, CIA Marks, or Subject Update), then pick Session &amp; Semester.
          </p>
        </div>

        <div className="text-right">
          <span className="text-xs text-slate-400 block">Matched Records</span>
          <strong className="text-lg font-bold text-emerald-400 font-mono tabular-nums">
            {activeCount}
          </strong>
        </div>
      </div>

      {/* Filter Panel */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-xs font-bold uppercase text-slate-400 flex items-center gap-1.5">
            <Filter className="w-4 h-4 text-blue-400" />
            <span>Filters</span>
          </h3>

          {/* Export Type Filter */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 w-fit">
            {([
              { id: 'practical', label: 'Practical Marks' },
              { id: 'cia', label: 'CIA Marks' },
              { id: 'subject-update', label: 'Subject Update' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setExportType(opt.id);
                  setNotice(null);
                  setSelectedSubjectType('ALL');
                  setSelectedPaperLabel('ALL');
                  setSelectedFormId('ALL');
                  if (opt.id !== 'practical' && marksStatus === 'FINAL_SUBMITTED') {
                    setMarksStatus('ALL');
                  }
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  exportType === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          {/* Session */}
          <div>
            <label className="block text-slate-400 mb-1 font-semibold">Academic Session</label>
            <select
              value={selectedSession}
              onChange={(e) => {
                setSelectedSession(e.target.value);
                setSelectedPaperLabel('ALL');
                setSelectedFormId('ALL');
              }}
              className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">-- Choose Session --</option>
              {sessionOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {/* Semester */}
          <div>
            <label className="block text-slate-400 mb-1 font-semibold">Semester</label>
            <select
              value={selectedSemester}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                setSelectedPaperLabel('ALL');
                setSelectedFormId('ALL');
              }}
              className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="">-- Choose Semester --</option>
              {semesterOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {/* Department */}
          <div>
            <label className="block text-slate-400 mb-1 font-semibold">Department</label>
            <select
              value={selectedDeptId}
              onChange={(e) => setSelectedDeptId(e.target.value)}
              className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>

          {/* Type-specific Status */}
          {exportType === 'subject-update' ? (
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Update Status</label>
              <select
                value={subjectUpdateStatus}
                onChange={(e) => setSubjectUpdateStatus(e.target.value as any)}
                className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All Statuses</option>
                <option value="submitted">Submitted</option>
                <option value="verified">Verified</option>
                <option value="draft">Draft</option>
                <option value="pending">Pending</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Marks Status</label>
              <select
                value={marksStatus}
                onChange={(e) => setMarksStatus(e.target.value as any)}
                className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All Statuses</option>
                {exportType === 'practical' && (
                  <option value="FINAL_SUBMITTED">Final Submitted (Locked Only)</option>
                )}
                <option value="ENTERED">Only Entered / Absent</option>
                <option value="PENDING">Only Pending</option>
              </select>
            </div>
          )}

          {/* Extra Practical / CIA Filters */}
          {exportType !== 'subject-update' && (
            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Subject Type</label>
              <select
                value={selectedSubjectType}
                onChange={(e) => {
                  setSelectedSubjectType(e.target.value);
                  setSelectedPaperLabel('ALL');
                }}
                className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All Subject Types</option>
                {subjectTypeOptions.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
          )}

          {exportType === 'practical' && (
            <>
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">
                  Paper Type (MJC 5, MJC 6...)
                </label>
                <select
                  value={selectedPaperLabel}
                  onChange={(e) => {
                    setSelectedPaperLabel(e.target.value);
                    setSelectedFormId('ALL');
                  }}
                  className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All Papers</option>
                  {paperLabelOptions.map((pl) => (
                    <option key={pl} value={pl}>{pl}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Practical Subject</label>
                <select
                  value={selectedPracticalSubject}
                  onChange={(e) => setSelectedPracticalSubject(e.target.value)}
                  className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All Practical Subjects</option>
                  {practicalSubjectOptions.map((subj) => (
                    <option key={subj} value={subj}>{subj}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Incharge / Examiner</label>
                <select
                  value={selectedIncharge}
                  onChange={(e) => setSelectedIncharge(e.target.value)}
                  className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All Incharges</option>
                  {inchargeOptions.map((inc) => (
                    <option key={inc} value={inc}>{inc}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Practical Form</label>
                <select
                  value={selectedFormId}
                  onChange={(e) => setSelectedFormId(e.target.value)}
                  className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All Examination Forms</option>
                  {matchingPracticalForms
                    .filter((f) => {
                      if (selectedDeptId !== 'ALL' && f.departmentId !== selectedDeptId) return false;
                      if (selectedSubjectType !== 'ALL' && (f.subjectType || 'MJC') !== selectedSubjectType) return false;
                      if (
                        selectedPaperLabel !== 'ALL' &&
                        formatPracticalPaperLabel(f.subjectType || 'MJC', f.paperName) !== selectedPaperLabel
                      ) {
                        return false;
                      }
                      return true;
                    })
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {formatPracticalPaperLabel(f.subjectType || 'MJC', f.paperName)}: {f.title}
                      </option>
                    ))}
                </select>
              </div>
            </>
          )}

          {/* Search */}
          <div className="sm:col-span-2 md:col-span-4">
            <label className="block text-slate-400 mb-1 font-semibold">Search (Roll No, Name, or Subject)</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type Roll No, Student Name, or Subject..."
                className="w-full pl-8 pr-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {notice && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{notice}</span>
          </div>
        )}

        {/* Export Actions */}
        <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            {!selectedSession || !selectedSemester
              ? 'Please choose Session and Semester to load records.'
              : `${activeCount} record(s) ready to export.`}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {exportType === 'practical' && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadPracticalExcel}
                  disabled={downloading || filteredPracticalRecords.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Download Practical Excel</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadZipArchive}
                  disabled={downloading || filteredPracticalRecords.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Archive className="w-4 h-4" />
                  <span>Department ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={filteredPracticalRecords.length === 0}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print</span>
                </button>
              </>
            )}

            {exportType === 'cia' && (
              <button
                type="button"
                onClick={handleDownloadCiaExcel}
                disabled={downloading || filteredCiaRecords.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Download CIA Marks Excel</span>
              </button>
            )}

            {exportType === 'subject-update' && (
              <button
                type="button"
                onClick={handleDownloadSubjectUpdateExcel}
                disabled={downloading || filteredNepRecords.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Download Subject Update Excel</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Preview Table */}
      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 flex items-center justify-center gap-2.5 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
          <span>Loading {exportType === 'practical' ? 'Practical Marks' : exportType === 'cia' ? 'CIA Marks' : 'Subject Update'} records...</span>
        </div>
      ) : !selectedSession || !selectedSemester ? (
        <div className="bg-slate-900 border border-dashed border-slate-800 rounded-2xl p-12 text-center text-xs text-slate-400">
          Select Academic Session and Semester above to preview and export records.
        </div>
      ) : (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              {exportType === 'practical'
                ? 'Practical Marks Preview'
                : exportType === 'cia'
                ? 'CIA Marks Preview'
                : 'Subject Update Preview'}
            </h4>
            <span className="text-[11px] font-mono text-slate-400">
              Showing {Math.min(50, activeCount)} of {activeCount}
            </span>
          </div>

          <div className="overflow-x-auto max-h-[460px]">
            {exportType === 'practical' && (
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] sticky top-0 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-center">SN</th>
                    <th className="py-2.5 px-3">Department</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3 text-center">Paper</th>
                    <th className="py-2.5 px-3">Roll Number</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Father's Name</th>
                    <th className="py-2.5 px-3 text-center">Marks</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-center">Submission</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredPracticalRecords.slice(0, 50).map((r, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40">
                      <td className="py-2 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 text-slate-300">{r.departmentName}</td>
                      <td className="py-2 px-3 font-semibold text-blue-400">{r.practicalSubject}</td>
                      <td className="py-2 px-3 text-center font-mono text-slate-300">
                        {formatPracticalPaperLabel(r.subjectType, r.paper)}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">{r.rollNumber}</td>
                      <td className="py-2 px-3 text-slate-100">{r.studentName}</td>
                      <td className="py-2 px-3 text-slate-400">{r.fatherName}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-emerald-400">{r.marksObtained}</td>
                      <td className="py-2 px-3 text-center text-slate-300">{r.marksStatus}</td>
                      <td className="py-2 px-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                            r.isFinalSubmitted
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                              : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                          }`}
                        >
                          {r.isFinalSubmitted ? 'Final Submitted' : 'Open / Draft'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {exportType === 'cia' && (
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] sticky top-0 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-center">SN</th>
                    <th className="py-2.5 px-3">Department</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3 text-center">Type</th>
                    <th className="py-2.5 px-3">Roll Number</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3 text-center">Marks</th>
                    <th className="py-2.5 px-3 text-center">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredCiaRecords.slice(0, 50).map((r, idx) => (
                    <tr key={r.id || idx} className="hover:bg-slate-800/40">
                      <td className="py-2 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 text-slate-300">{deptNameMap.get(r.departmentId) || r.departmentId}</td>
                      <td className="py-2 px-3 font-semibold text-blue-400">{r.subjectName || r.subjectCode}</td>
                      <td className="py-2 px-3 text-center font-mono text-slate-300">{r.subjectType}</td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">{r.rollNumber}</td>
                      <td className="py-2 px-3 text-slate-100">{r.studentName}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-emerald-400">
                        {r.isPresent === false ? 'AB' : r.marksObtained ?? '-'}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-300">{r.resultStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {exportType === 'subject-update' && (
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] sticky top-0 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-center">SN</th>
                    <th className="py-2.5 px-3">Department</th>
                    <th className="py-2.5 px-3">Major</th>
                    <th className="py-2.5 px-3">Roll Number</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Selected Subjects</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredNepRecords.slice(0, 50).map((r, idx) => (
                    <tr key={r.id || idx} className="hover:bg-slate-800/40">
                      <td className="py-2 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 text-slate-300">{r.departmentName}</td>
                      <td className="py-2 px-3 font-semibold text-blue-400">{r.majorSubjectName || r.majorSubjectCode}</td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-100">{r.rollNumber}</td>
                      <td className="py-2 px-3 text-slate-100">{r.studentName}</td>
                      <td className="py-2 px-3 text-slate-300 max-w-md truncate">{formatSelectedSubjects(r) || '—'}</td>
                      <td className="py-2 px-3 text-center text-slate-300">{r.subjectUpdateStatus || 'pending'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
