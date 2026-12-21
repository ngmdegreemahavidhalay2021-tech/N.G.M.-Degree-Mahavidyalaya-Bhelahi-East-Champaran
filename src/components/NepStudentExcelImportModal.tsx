import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  DynamicSubjectType,
  MasterSubject,
} from '../types';
import {
  downloadNepStudentTemplate,
  parseNepStudentExcel,
  recomputeNepStudentWorkbookStats,
  type ParsedNepStudentWorkbookResult,
} from '../lib/nepStudentExcel';
import {
  bulkSaveNepEligibilityRules,
  syncNepStudentEnrollmentsBatch,
} from '../services/nepService';

interface NepStudentExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessions: AcademicSession[];
  semesters: AcademicSemester[];
  masterSubjects: MasterSubject[];
  subjectTypes: DynamicSubjectType[];
  defaultSession?: string;
  defaultSemester?: string;
  onImported: (summary: {
    upsertedCount: number;
    createdCount: number;
    updatedCount: number;
    rulesSyncedCount: number;
    majorCount: number;
  }) => void;
}

export const NepStudentExcelImportModal: React.FC<NepStudentExcelImportModalProps> = ({
  isOpen,
  onClose,
  sessions,
  semesters,
  masterSubjects,
  subjectTypes,
  defaultSession,
  defaultSemester,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [session, setSession] = useState(
    defaultSession || sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || ''
  );
  const [semester, setSemester] = useState(
    defaultSemester || semesters[0]?.semesterName || ''
  );
  const [fallbackMajorId, setFallbackMajorId] = useState('');
  const [subjectImportMode, setSubjectImportMode] = useState<'draft' | 'submitted' | 'roster-only'>('draft');
  const [autoSyncRules, setAutoSyncRules] = useState(true);
  const [previewMajorFilter, setPreviewMajorFilter] = useState('ALL');
  const [showErrorsOnly, setShowErrorsOnly] = useState(false);

  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedNepStudentWorkbookResult | null>(null);
  const [headerMapByType, setHeaderMapByType] = useState<Map<string, Set<string>>>(new Map());

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => s.isActive !== false && String(s.subjectType || '').trim().toUpperCase() === 'MJC'
      ),
    [masterSubjects]
  );

  useEffect(() => {
    if (!session && defaultSession) setSession(defaultSession);
    if (!semester && defaultSemester) setSemester(defaultSemester);
  }, [defaultSession, defaultSemester, session, semester]);

  const previewRows = useMemo(() => {
    if (!parsed) return [];
    return parsed.rows
      .filter((r) => {
        if (showErrorsOnly && r.valid && !r.isDuplicateRoll) return false;
        if (previewMajorFilter !== 'ALL' && r.majorSubjectCode !== previewMajorFilter) return false;
        return true;
      })
      .slice(0, 120);
  }, [parsed, previewMajorFilter, showErrorsOnly]);

  const resetModalState = () => {
    setFileName('');
    setParsed(null);
    setHeaderMapByType(new Map());
    setError(null);
    setPreviewMajorFilter('ALL');
    setShowErrorsOnly(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  if (!isOpen) return null;

  const effectiveSession =
    session || defaultSession || sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || '';
  const effectiveSemester =
    semester || defaultSemester || semesters[0]?.semesterName || '';

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    try {
      setParsing(true);
      setError(null);
      setFileName(file.name);
      const { result, headerMapByType: hMap } = await parseNepStudentExcel(
        file,
        masterSubjects,
        subjectTypes,
        {
          defaultSession: effectiveSession,
          defaultSemester: effectiveSemester,
          fallbackMajorId: fallbackMajorId || undefined,
        }
      );
      setHeaderMapByType(hMap);
      setParsed(result);
      setPreviewMajorFilter('ALL');
      setShowErrorsOnly(false);
      if (result.totalRowsRead === 0) {
        setError('Excel file is empty or no student rows were detected.');
      }
      if (result.hasAnyNonMajorSubjects) {
        setSubjectImportMode('draft');
        setAutoSyncRules(true);
      } else {
        setSubjectImportMode('roster-only');
        setAutoSyncRules(false);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to parse Excel file. Check file format.');
      setParsed(null);
    } finally {
      setParsing(false);
    }
  };

  const handleMapUnmatchedMajor = (rawMajorLabel: string, majorId: string) => {
    if (!parsed || !majorId) return;
    const targetMajor = majorSubjects.find((m) => m.id === majorId);
    if (!targetMajor) return;

    const updatedRows = parsed.rows.map((row) => {
      const currentLabel = row.rawMajor || '(Blank Major)';
      if (!row.majorSubjectCode && currentLabel === rawMajorLabel) {
        return {
          ...row,
          majorSubjectId: targetMajor.id,
          majorSubjectCode: targetMajor.subjectCode,
          majorSubjectName: targetMajor.subjectName,
          departmentId: targetMajor.departmentId || '',
          departmentName: targetMajor.departmentName || '',
        };
      }
      return row;
    });

    const recomputed = recomputeNepStudentWorkbookStats(
      updatedRows,
      parsed.sheetNamesProcessed,
      parsed.totalRowsRead,
      headerMapByType
    );
    setParsed(recomputed);
  };

  const handleConfirmImport = async () => {
    if (!parsed) return;
    const validRows = parsed.rows.filter((r) => r.valid);
    if (validRows.length === 0) {
      setError('No valid students found to import. Resolve missing fields or unmatched Major subjects first.');
      return;
    }

    // Deduplicate by session|semester|roll (latest row wins)
    const dedupMap = new Map<string, (typeof validRows)[number]>();
    for (const r of validRows) {
      const key = `${r.session.toLowerCase()}|${r.semester.toLowerCase()}|${r.rollNumber.toUpperCase()}`;
      dedupMap.set(key, r);
    }
    const itemsToSend = Array.from(dedupMap.values()).map((r) => {
      const hasSubj = Object.values(r.selectedSubjects).some((arr) => arr.length > 0);
      return {
        rollNumber: r.rollNumber,
        studentName: r.studentName,
        fatherName: r.fatherName || undefined,
        section: r.section || 'A',
        session: r.session,
        semester: r.semester,
        departmentId: r.departmentId,
        departmentName: r.departmentName,
        majorSubjectId: r.majorSubjectId,
        majorSubjectCode: r.majorSubjectCode,
        majorSubjectName: r.majorSubjectName,
        selectedSubjects:
          subjectImportMode !== 'roster-only' && hasSubj ? r.selectedSubjects : undefined,
        subjectUpdateStatus:
          subjectImportMode === 'submitted' && hasSubj
            ? ('submitted' as const)
            : subjectImportMode === 'draft' && hasSubj
              ? ('draft' as const)
              : undefined,
      };
    });

    try {
      setImporting(true);
      setImportProgress({ done: 0, total: itemsToSend.length });
      setError(null);

      let rulesSyncedCount = 0;
      if (autoSyncRules && parsed.derivedRules.length > 0) {
        const ruleRes = await bulkSaveNepEligibilityRules({
          rules: parsed.derivedRules,
          mergeExisting: true,
        });
        rulesSyncedCount = (ruleRes.createdCount || 0) + (ruleRes.updatedCount || 0);
      }

      const res = await syncNepStudentEnrollmentsBatch(itemsToSend, (done, total) => {
        setImportProgress({ done, total });
      });
      const majorSet = new Set(itemsToSend.map((i) => i.majorSubjectCode));

      onImported({
        upsertedCount: res.upsertedCount,
        createdCount: res.createdCount,
        updatedCount: res.updatedCount,
        rulesSyncedCount,
        majorCount: majorSet.size,
      });
      resetModalState();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to import students.');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="relative w-full max-w-5xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[92vh] overflow-y-auto space-y-5">
        <button
          type="button"
          onClick={() => {
            resetModalState();
            onClose();
          }}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 cursor-pointer"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Title */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-8">
          <div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <h3 className="text-lg font-bold text-slate-100">
                Upload Subject Update Students Excel (Auto Major-wise)
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Ek hi Excel file upload karein (mixed Majors ya separate sheets) — system khud Major (MJC), Subject Types (MIC/MDC/AEC/SEC/VAC), aur papers detect karke Major-wise alag-alag group kar dega.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadNepStudentTemplate(
                masterSubjects,
                subjectTypes,
                effectiveSession,
                effectiveSemester
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Template</span>
          </button>
        </div>

        {/* Step 1: Defaults & Upload */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-950/70 border border-slate-800">
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
              Default Session *
            </label>
            <select
              value={effectiveSession}
              onChange={(e) => setSession(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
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
              Default Semester *
            </label>
            <select
              value={effectiveSemester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
            >
              {semesters.map((s) => (
                <option key={s.id} value={s.semesterName}>
                  {s.semesterName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
              Fallback Major (Optional)
            </label>
            <select
              value={fallbackMajorId}
              onChange={(e) => setFallbackMajorId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
            >
              <option value="">Auto-detect from Excel / Sheet Name</option>
              {majorSubjects.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.subjectCode} — {m.subjectName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* File Drop Zone */}
        <div
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-slate-700 hover:border-emerald-500/60 bg-slate-950/60 rounded-2xl p-6 text-center cursor-pointer transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              e.target.value = '';
              handleFileChange(file);
            }}
          />
          {parsing ? (
            <div className="flex items-center justify-center gap-2 text-emerald-300 text-sm font-semibold">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Scanning Excel &amp; auto-grouping students Major-wise...</span>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Upload className="w-7 h-7 text-emerald-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-200">
                {fileName ? `Selected: ${fileName}` : 'Click to upload Excel (.xlsx, .xls) or CSV file'}
              </div>
              <p className="text-[11px] text-slate-400">
                Auto-detects Roll No, Name, Father Name, Major (MJC), aur optional MIC / MDC / AEC / SEC / VAC columns. Multi-sheet files bhi support hain.
              </p>
            </div>
          )}
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Parsed Auto-Detection Results */}
        {parsed && (
          <div className="space-y-4">
            {/* Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Valid Students
                </span>
                <span className="text-lg font-bold font-mono text-emerald-300">
                  {parsed.validCount}
                  <span className="text-xs text-slate-500 font-normal"> / {parsed.totalRowsRead}</span>
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-bold uppercase text-indigo-400 block">
                  Majors Detected
                </span>
                <span className="text-lg font-bold font-mono text-indigo-300">
                  {parsed.majorGroups.length}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-bold uppercase text-cyan-400 block">
                  Subject Types Found
                </span>
                <span className="text-lg font-bold font-mono text-cyan-300">
                  {parsed.detectedSubjectTypes.length + (parsed.majorGroups.length > 0 ? 1 : 0)}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-bold uppercase text-amber-400 block">
                  Warnings / Unmatched
                </span>
                <span
                  className={`text-lg font-bold font-mono ${
                    parsed.unmatchedMajorCount + parsed.missingCoreCount > 0
                      ? 'text-amber-300'
                      : 'text-slate-400'
                  }`}
                >
                  {parsed.unmatchedMajorCount + parsed.missingCoreCount}
                </span>
              </div>
            </div>

            {/* Auto-Detected Subject Types Banner */}
            {parsed.detectedSubjectTypes.length > 0 && (
              <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-3">
                <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>Auto-Detected Subject Types &amp; Papers from Excel</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {parsed.detectedSubjectTypes.map((t) => (
                    <div
                      key={t.subjectType}
                      className="p-2.5 rounded-lg bg-slate-950/70 border border-cyan-500/20 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-cyan-300">{t.subjectType}</span>
                        <span className="text-[10px] text-slate-300 font-mono">
                          {t.nonEmptyCount} rows • {t.uniqueSubjectsCount} unique
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Columns: {t.sourceHeaders.join(', ')}
                      </div>
                      {t.sampleCodes.length > 0 && (
                        <div className="text-[10px] font-mono text-slate-300 truncate">
                          {t.sampleCodes.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Import mode for detected non-MJC subjects */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-cyan-500/20">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-cyan-200 mb-1">
                      How should detected MIC/MDC/AEC/SEC/VAC subjects be saved?
                    </label>
                    <select
                      value={subjectImportMode}
                      onChange={(e) => setSubjectImportMode(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                    >
                      <option value="draft">Save as Draft (Incharges verify &amp; submit)</option>
                      <option value="submitted">Confirm &amp; Lock as Submitted (Unlock CIA Marks immediately)</option>
                      <option value="roster-only">Roster Only (Keep Pending — ignore non-MJC columns)</option>
                    </select>
                  </div>

                  {parsed.derivedRules.length > 0 && (
                    <label className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={autoSyncRules}
                        onChange={(e) => setAutoSyncRules(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>Auto-create / merge {parsed.derivedRules.length} Major-wise Rule(s)</strong> from combinations found in this Excel (no need to add papers manually).
                      </span>
                    </label>
                  )}
                </div>
              </div>
            )}

            {/* Unmatched Majors Mapper */}
            {parsed.unmatchedMajors.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Unmatched Major Subjects — Map Once to Fix All Matching Rows</span>
                </div>
                <div className="space-y-2">
                  {parsed.unmatchedMajors.map((um) => (
                    <div
                      key={um.rawMajor}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-amber-500/20 text-xs"
                    >
                      <div className="text-slate-200">
                        <span className="font-mono font-bold text-amber-300">{um.rawMajor}</span>
                        <span className="text-slate-400 ml-2">({um.count} students)</span>
                      </div>
                      <select
                        defaultValue=""
                        onChange={(e) => handleMapUnmatchedMajor(um.rawMajor, e.target.value)}
                        className="px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                      >
                        <option value="" disabled>
                          Select matching MJC Subject...
                        </option>
                        {majorSubjects.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.subjectCode} — {m.subjectName}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Major-wise Grouping Preview Cards */}
            {parsed.majorGroups.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-300">
                  <Layers className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Major-wise Auto-Grouped Breakdown</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewMajorFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      previewMajorFilter === 'ALL'
                        ? 'bg-indigo-600/25 border-indigo-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    All Majors ({parsed.validCount})
                  </button>
                  {parsed.majorGroups.map((grp) => (
                    <button
                      key={grp.majorSubjectCode}
                      type="button"
                      onClick={() => setPreviewMajorFilter(grp.majorSubjectCode)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        previewMajorFilter === grp.majorSubjectCode
                          ? 'bg-indigo-600/25 border-indigo-500 text-white'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="font-mono text-indigo-300">{grp.majorSubjectCode}</span>
                      <span className="ml-1.5 text-slate-400">({grp.studentCount})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Preview Table */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">
                  Showing {previewRows.length} row(s) preview
                  {parsed.duplicateRollCount > 0 && (
                    <span className="ml-2 text-amber-300">
                      • {parsed.duplicateRollCount} duplicate roll(s) will keep latest entry
                    </span>
                  )}
                </span>
                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showErrorsOnly}
                    onChange={(e) => setShowErrorsOnly(e.target.checked)}
                  />
                  <span>Show warnings only</span>
                </label>
              </div>
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left text-[11px] whitespace-nowrap">
                  <thead className="bg-slate-900 text-slate-400 uppercase sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Sheet/Row</th>
                      <th className="px-3 py-2">Roll No</th>
                      <th className="px-3 py-2">Student Name</th>
                      <th className="px-3 py-2">Father Name</th>
                      <th className="px-3 py-2">Major (MJC)</th>
                      <th className="px-3 py-2">Detected Subjects</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 text-slate-200">
                    {previewRows.map((r) => {
                      const subSummary = Object.entries(r.selectedSubjects)
                        .map(([t, list]) => `${t}: ${list.map((s) => s.subjectCode).join(',')}`)
                        .join(' | ');
                      return (
                        <tr key={r.rowKey} className={r.valid ? '' : 'bg-amber-500/5'}>
                          <td className="px-3 py-1.5 text-slate-400 font-mono">
                            {r.sheetName} #{r.rowNumber}
                          </td>
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-100">
                            {r.rollNumber || '—'}
                          </td>
                          <td className="px-3 py-1.5">{r.studentName || '—'}</td>
                          <td className="px-3 py-1.5 text-slate-400">{r.fatherName || '—'}</td>
                          <td className="px-3 py-1.5 font-mono text-indigo-300">
                            {r.majorSubjectCode || r.rawMajor || '—'}
                          </td>
                          <td className="px-3 py-1.5 text-cyan-300 font-mono max-w-[260px] truncate">
                            {subSummary || '—'}
                          </td>
                          <td className="px-3 py-1.5">
                            {r.valid ? (
                              r.isDuplicateRoll ? (
                                <span className="text-amber-300 font-semibold">Duplicate (latest)</span>
                              ) : (
                                <span className="text-emerald-400 inline-flex items-center gap-1 font-semibold">
                                  <CheckCircle2 className="w-3 h-3" /> Ready
                                </span>
                              )
                            ) : (
                              <span className="text-rose-300 font-semibold">{r.error}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={() => {
              resetModalState();
              onClose();
            }}
            className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsed || parsed.validCount === 0 || importing}
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer shadow-lg shadow-emerald-600/20"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {importProgress && importProgress.total > 0
                    ? `Saving ${importProgress.done} / ${importProgress.total}...`
                    : 'Importing...'}
                </span>
              </>
            ) : (
              <>
                <FileSpreadsheet className="w-4 h-4" />
                <span>
                  Import {parsed ? parsed.validCount : 0} Student(s) Major-wise
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
