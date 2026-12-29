import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  AcademicSemester,
  AcademicSession,
  Department,
  FormEnrollment,
  MarksRecord,
  PaperStudent,
  PracticalForm,
} from '../types';
import {
  getAcademicPapers,
  getAcademicSemesters,
  getAcademicSessions,
  getFormEnrollments,
  getFormMarks,
  getPaperStudents,
  getPracticalForms,
} from '../services/collegeService';
import { getNepStudentEnrollments } from '../services/nepService';
import { getCiaMarksReport } from '../services/ciaService';
import { sanitizeSpreadsheetCell } from '../lib/spreadsheetSanitize';

interface SessionExcelBackupPanelProps {
  departments: Department[];
  collegeName: string;
}

interface BackupResultSummary {
  filename: string;
  practicalForms: number;
  practicalMarks: number;
  paperStudents: number;
  subjectUpdateRows: number;
  ciaMarkRows: number;
}

export const SessionExcelBackupPanel: React.FC<SessionExcelBackupPanelProps> = ({
  departments,
  collegeName,
}) => {
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [selectedSession, setSelectedSession] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BackupResultSummary | null>(null);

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

  const handleExportCompleteExcel = async () => {
    if (!selectedSession || !selectedSemester) {
      setError('Please choose both Academic Session and Semester first.');
      return;
    }

    setDownloading(true);
    setError(null);
    setResult(null);

    try {
      const deptMap = new Map<string, string>();
      departments.forEach((d) => deptMap.set(d.id, d.name));

      // 1. Scoped Practical Forms
      const allForms: PracticalForm[] = await getPracticalForms().catch(() => []);
      const scopedForms = allForms.filter((f) => {
        const s = (f.session || f.examYear || '').trim();
        const sem = (f.semester || '').trim();
        return s === selectedSession && sem === selectedSemester;
      });

      // 2. Scoped Practical Enrollments & Marks
      const practicalMarksRows: Array<Record<string, any>> = [];
      let totalCompletedMarks = 0;

      await Promise.all(
        scopedForms.map(async (form) => {
          const [enrs, marks]: [FormEnrollment[], MarksRecord[]] = await Promise.all([
            getFormEnrollments(form.id),
            getFormMarks(form.id),
          ]);
          const marksByStudent = new Map<string, MarksRecord>();
          marks.forEach((m) => {
            if (m.studentId) marksByStudent.set(m.studentId, m);
          });

          enrs.forEach((enr) => {
            if ((enr as any).status === 'removed') return;
            const mk = marksByStudent.get(enr.studentId);
            const isAbsent = mk?.isPresent === false;
            const hasScore = mk?.marksObtained !== null && mk?.marksObtained !== undefined;
            if (isAbsent || hasScore) totalCompletedMarks++;

            const subjName = (enr.subject || form.subjectName || '').trim().toUpperCase();
            const asgnMeta = form.subjectAssignments?.find(
              (a) => a.subjectName?.trim().toUpperCase() === subjName
            );
            const deptName =
              asgnMeta?.departmentName ||
              deptMap.get(asgnMeta?.departmentId || '') ||
              form.departmentName ||
              deptMap.get(form.departmentId) ||
              '';

            practicalMarksRows.push({
              Session: selectedSession,
              Semester: selectedSemester,
              'Subject Type': sanitizeSpreadsheetCell(form.subjectType || ''),
              Paper: sanitizeSpreadsheetCell(form.paperName || ''),
              Department: sanitizeSpreadsheetCell(deptName),
              Subject: sanitizeSpreadsheetCell(subjName),
              'Roll Number': sanitizeSpreadsheetCell(enr.rollNumber || ''),
              'Student Name': sanitizeSpreadsheetCell(enr.studentName || ''),
              'Father Name': sanitizeSpreadsheetCell(enr.fatherName || ''),
              Section: sanitizeSpreadsheetCell(enr.section || form.section || ''),
              Attendance: isAbsent ? 'ABSENT' : hasScore ? 'PRESENT' : 'PENDING',
              'Max Marks': form.maxMarks ?? '',
              'Min Pass': form.minPassingMarks ?? '',
              'Marks Obtained': isAbsent ? 'AB' : hasScore ? mk!.marksObtained : '',
              Incharge: sanitizeSpreadsheetCell(form.inchargeName || ''),
              Remarks: sanitizeSpreadsheetCell(mk?.remarks || ''),
            });
          });
        })
      );

      // 3. Scoped Practical Paper Students (raw uploaded rosters)
      const papers = await getAcademicPapers(selectedSession, selectedSemester).catch(() => []);
      const paperStudentsRows: Array<Record<string, any>> = [];
      await Promise.all(
        papers.map(async (paper) => {
          const list: PaperStudent[] = await getPaperStudents(paper.id).catch(() => []);
          list.forEach((ps) => {
            if (ps.status === 'removed') return;
            paperStudentsRows.push({
              Session: selectedSession,
              Semester: selectedSemester,
              'Subject Type': sanitizeSpreadsheetCell(paper.subjectType || ps.subjectType || ''),
              Paper: sanitizeSpreadsheetCell(paper.paperName || ps.paperName || ''),
              Subject: sanitizeSpreadsheetCell(ps.subject || ''),
              'Roll Number': sanitizeSpreadsheetCell(ps.rollNumber || ''),
              'Student Name': sanitizeSpreadsheetCell(ps.studentName || ''),
              'Father Name': sanitizeSpreadsheetCell(ps.fatherName || ''),
              Section: sanitizeSpreadsheetCell(ps.section || ''),
            });
          });
        })
      );

      // 4. Scoped NEP Subject Update Enrollments (non-fatal if empty/unavailable)
      const nepRows = await getNepStudentEnrollments({
        session: selectedSession,
        semester: selectedSemester,
      }).catch(() => []);

      const subjectUpdateSheetRows = nepRows.map((row) => {
        const allocText = Object.entries(row.selectedSubjects || {})
          .map(([cat, items]) => {
            const list = (items || []).map((i) => i.subjectName || i.subjectCode).filter(Boolean).join(', ');
            return list ? `${cat}: ${list}` : '';
          })
          .filter(Boolean)
          .join(' | ');

        return {
          Session: selectedSession,
          Semester: selectedSemester,
          Department: sanitizeSpreadsheetCell(row.departmentName || ''),
          'Major Subject': sanitizeSpreadsheetCell(row.majorSubjectName || row.majorSubjectCode || ''),
          'Roll Number': sanitizeSpreadsheetCell(row.rollNumber || ''),
          'Student Name': sanitizeSpreadsheetCell(row.studentName || ''),
          'Father Name': sanitizeSpreadsheetCell(row.fatherName || ''),
          Section: sanitizeSpreadsheetCell(row.section || ''),
          Status: sanitizeSpreadsheetCell(row.subjectUpdateStatus || ''),
          'Selected Subjects': sanitizeSpreadsheetCell(allocText),
          Incharge: sanitizeSpreadsheetCell(row.inchargeName || ''),
          'Updated At': sanitizeSpreadsheetCell(row.lastSubjectUpdateAt || row.updatedAt || ''),
        };
      });

      // 5. Scoped CIA Marks (non-fatal if empty/unavailable)
      const ciaMarks = await getCiaMarksReport({
        session: selectedSession,
        semester: selectedSemester,
      }).catch(() => []);

      const ciaSheetRows = ciaMarks.map((m) => ({
        Session: selectedSession,
        Semester: selectedSemester,
        Department: sanitizeSpreadsheetCell(deptMap.get(m.departmentId) || m.departmentId || ''),
        'Major Code': sanitizeSpreadsheetCell(m.majorSubjectCode || ''),
        'Subject Type': sanitizeSpreadsheetCell(m.subjectType || ''),
        Subject: sanitizeSpreadsheetCell(m.subjectName || m.subjectCode || ''),
        'Roll Number': sanitizeSpreadsheetCell(m.rollNumber || ''),
        'Student Name': sanitizeSpreadsheetCell(m.studentName || ''),
        'Father Name': sanitizeSpreadsheetCell(m.fatherName || ''),
        Attendance: m.isPresent === false ? 'ABSENT' : m.marksObtained !== null && m.marksObtained !== undefined ? 'PRESENT' : 'PENDING',
        'Max Marks': m.maxMarks ?? '',
        'Min Pass': m.minPassingMarks ?? '',
        'Marks Obtained': m.isPresent === false ? 'AB' : m.marksObtained ?? '',
        Result: sanitizeSpreadsheetCell(m.resultStatus || ''),
        Remarks: sanitizeSpreadsheetCell(m.remarks || ''),
        'Updated By': sanitizeSpreadsheetCell(m.updatedBy || ''),
      }));

      // 6. Practical Forms metadata sheet
      const practicalFormsSheetRows = scopedForms.map((f) => ({
        Title: sanitizeSpreadsheetCell(f.title || ''),
        Session: selectedSession,
        Semester: selectedSemester,
        'Subject Type': sanitizeSpreadsheetCell(f.subjectType || ''),
        Paper: sanitizeSpreadsheetCell(f.paperName || ''),
        Department: sanitizeSpreadsheetCell(f.departmentName || deptMap.get(f.departmentId) || ''),
        Subjects: sanitizeSpreadsheetCell(
          f.subjectAssignments && f.subjectAssignments.length > 0
            ? f.subjectAssignments
                .filter((a) => a.status !== 'archived')
                .map((a) => a.subjectName)
                .join(', ')
            : f.subjectName || ''
        ),
        Incharge: sanitizeSpreadsheetCell(f.inchargeName || ''),
        'Max Marks': f.maxMarks ?? '',
        'Min Pass': f.minPassingMarks ?? '',
        'Student Count': f.studentCount ?? 0,
        Status: sanitizeSpreadsheetCell(f.status || ''),
      }));

      // 7. Build Workbook
      const wb = XLSX.utils.book_new();
      const exportedOn = new Date().toISOString().slice(0, 10);

      const summaryRows = [
        { Field: 'College', Value: sanitizeSpreadsheetCell(collegeName) },
        { Field: 'Session', Value: selectedSession },
        { Field: 'Semester', Value: selectedSemester },
        { Field: 'Backup Date', Value: exportedOn },
        { Field: 'Practical Forms', Value: scopedForms.length },
        { Field: 'Practical Marks Rows (Enrolled)', Value: practicalMarksRows.length },
        { Field: 'Practical Marks Entered', Value: totalCompletedMarks },
        { Field: 'Paper Students Rows', Value: paperStudentsRows.length },
        { Field: 'Subject Update Student Rows', Value: subjectUpdateSheetRows.length },
        { Field: 'CIA Marks Rows', Value: ciaSheetRows.length },
      ];

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          practicalFormsSheetRows.length > 0
            ? practicalFormsSheetRows
            : [{ Note: 'No practical forms found for this session and semester.' }]
        ),
        'Practical Forms'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          practicalMarksRows.length > 0
            ? practicalMarksRows
            : [{ Note: 'No practical marks/enrollments found for this session and semester.' }]
        ),
        'Practical Marks'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          paperStudentsRows.length > 0
            ? paperStudentsRows
            : [{ Note: 'No paper student rosters found for this session and semester.' }]
        ),
        'Paper Students'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          subjectUpdateSheetRows.length > 0
            ? subjectUpdateSheetRows
            : [{ Note: 'No Subject Update records found for this session and semester.' }]
        ),
        'Subject Update'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          ciaSheetRows.length > 0
            ? ciaSheetRows
            : [{ Note: 'No CIA Marks records found for this session and semester.' }]
        ),
        'CIA Marks'
      );

      const safeSess = selectedSession.replace(/[^a-zA-Z0-9_-]/g, '-');
      const safeSem = selectedSemester.replace(/[^a-zA-Z0-9_-]/g, '-');
      const filename = `NGM_Backup_${safeSess}_${safeSem}_${exportedOn}.xlsx`;
      XLSX.writeFile(wb, filename);

      setResult({
        filename,
        practicalForms: scopedForms.length,
        practicalMarks: practicalMarksRows.length,
        paperStudents: paperStudentsRows.length,
        subjectUpdateRows: subjectUpdateSheetRows.length,
        ciaMarkRows: ciaSheetRows.length,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to export complete Excel backup.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
          <h2 className="text-base font-bold text-slate-100">Complete Session &amp; Semester Excel Backup</h2>
        </div>
        <p className="text-xs text-slate-400 mt-1 max-w-2xl">
          Choose a Session and Semester to download one Excel workbook containing Summary, Practical Forms, Practical Marks, Paper Students, Subject Update selections, and CIA Marks.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Academic Session
          </label>
          <select
            value={selectedSession}
            onChange={(e) => {
              setSelectedSession(e.target.value);
              setError(null);
              setResult(null);
            }}
            className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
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
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Semester
          </label>
          <select
            value={selectedSemester}
            onChange={(e) => {
              setSelectedSemester(e.target.value);
              setError(null);
              setResult(null);
            }}
            className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
          >
            <option value="">-- Choose Semester --</option>
            {semesters.map((s) => (
              <option key={s.id} value={s.semesterName}>
                {s.semesterName}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleExportCompleteExcel}
          disabled={!selectedSession || !selectedSemester || downloading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {downloading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Preparing Excel Backup...</span>
            </>
          ) : (
            <>
              <Download className="w-4 h-4" />
              <span>Download Complete Backup (.xlsx)</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Backup downloaded: {result.filename}</span>
          </div>
          <p className="text-xs text-slate-300">
            Practical Forms: <strong className="font-mono text-white">{result.practicalForms}</strong> · Practical Marks: <strong className="font-mono text-white">{result.practicalMarks}</strong> · Paper Students: <strong className="font-mono text-white">{result.paperStudents}</strong> · Subject Update: <strong className="font-mono text-white">{result.subjectUpdateRows}</strong> · CIA Marks: <strong className="font-mono text-white">{result.ciaMarkRows}</strong>
          </p>
        </div>
      )}
    </div>
  );
};
