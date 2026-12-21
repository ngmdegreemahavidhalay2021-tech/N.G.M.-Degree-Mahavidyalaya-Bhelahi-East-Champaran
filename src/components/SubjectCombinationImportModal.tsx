import React, { useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  X,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  Download,
  RefreshCw,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  DynamicSubjectType,
  MasterSubject,
} from '../types';
import {
  ParsedCombinationWorkbookResult,
  downloadNepCombinationTemplate,
  parseNepCombinationExcel,
} from '../lib/nepCombinationExcel';
import { bulkSaveNepEligibilityRules } from '../services/nepService';

interface SubjectCombinationImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: (summary: { savedCount: number; createdCount: number; updatedCount: number }) => Promise<void> | void;
  sessions: AcademicSession[];
  semesters: AcademicSemester[];
  masterSubjects: MasterSubject[];
  subjectTypes?: DynamicSubjectType[];
  defaultSession?: string;
  defaultSemester?: string;
  collegeName?: string;
}

export const SubjectCombinationImportModal: React.FC<SubjectCombinationImportModalProps> = ({
  isOpen,
  onClose,
  onImported,
  sessions,
  semesters,
  masterSubjects,
  subjectTypes = [],
  defaultSession,
  defaultSemester,
  collegeName = 'NGM',
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [session, setSession] = useState(
    () => defaultSession || sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || ''
  );
  const [semester, setSemester] = useState(
    () => defaultSemester || semesters[0]?.semesterName || ''
  );
  const [defaultMinSelect, setDefaultMinSelect] = useState(1);
  const [defaultMaxSelect, setDefaultMaxSelect] = useState(1);
  const [excludeSelfMajor, setExcludeSelfMajor] = useState(true);
  const [mergeExisting, setMergeExisting] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ParsedCombinationWorkbookResult | null>(null);
  const [previewFilter, setPreviewFilter] = useState<'ALL' | 'WARNINGS'>('ALL');
  const [error, setError] = useState<string | null>(null);

  const effectiveSession =
    session || defaultSession || sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || '';
  const effectiveSemester = semester || defaultSemester || semesters[0]?.semesterName || '';

  const targetTypes = useMemo<DynamicSubjectType[]>(() => {
    const filtered = subjectTypes.filter(
      (t) => String(t.code || '').trim().toUpperCase() !== 'MJC' && t.isActive !== false
    );
    if (filtered.length > 0) return filtered;
    const seen = new Set<string>();
    masterSubjects.forEach((m) => {
      const code = String(m.subjectType || '').trim().toUpperCase();
      if (code && code !== 'MJC' && m.isActive !== false) seen.add(code);
    });
    const ordered = ['MIC', 'MDC', 'AEC', 'SEC', 'VAC'];
    const codes = Array.from(seen).sort((a, b) => {
      const ia = ordered.indexOf(a);
      const ib = ordered.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
    return codes.map((code) => ({
      id: code,
      code,
      name: code,
      isActive: true,
      createdAt: '',
    }));
  }, [subjectTypes, masterSubjects]);

  const runParse = async (
    file: File,
    opts?: {
      session?: string;
      semester?: string;
      min?: number;
      max?: number;
      excludeSelf?: boolean;
    }
  ) => {
    try {
      setParsing(true);
      setError(null);
      const result = await parseNepCombinationExcel(file, masterSubjects, targetTypes, {
        defaultSession: opts?.session ?? effectiveSession,
        defaultSemester: opts?.semester ?? effectiveSemester,
        defaultMinSelect: opts?.min ?? defaultMinSelect,
        defaultMaxSelect: opts?.max ?? defaultMaxSelect,
        excludeSameMajorBaseForAll: opts?.excludeSelf ?? excludeSelfMajor,
      });
      if (result.totalRowsRead === 0) {
        setError('The uploaded Excel file has no data rows.');
        setPreview(null);
        return;
      }
      if (result.formatDetected === 'unknown') {
        setError(
          'Could not detect columns. Use columns like "Major (MJC)", "MIC", "MDC", "AEC", "SEC", "VAC" (or row-wise: "Major", "Subject Type", "Allowed Subjects"). Download the template for a ready example.'
        );
        setPreview(result);
        return;
      }
      setPreview(result);
    } catch (err: any) {
      setError(err?.message || 'Failed to read Excel file. Make sure it is a valid .xlsx, .xls, or .csv file.');
      setPreview(null);
    } finally {
      setParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSelectedFile(file);
    await runParse(file);
  };

  const handleReParse = async () => {
    if (!selectedFile) return;
    await runParse(selectedFile);
  };

  const stats = useMemo(() => {
    if (!preview) return { validCount: 0, warningRules: 0, majorsCount: 0 };
    const valid = preview.rules.filter((r) => r.valid);
    const warnings = preview.rules.filter((r) => r.unmatchedTokens.length > 0 || !r.valid);
    const majors = new Set(valid.map((r) => r.majorSubjectCode));
    return {
      validCount: valid.length,
      warningRules: warnings.length,
      majorsCount: majors.size,
    };
  }, [preview]);

  const visibleRules = useMemo(() => {
    if (!preview) return [];
    if (previewFilter === 'WARNINGS') {
      return preview.rules.filter((r) => r.unmatchedTokens.length > 0 || !r.valid);
    }
    return preview.rules;
  }, [preview, previewFilter]);

  const handleImportConfirm = async () => {
    if (!preview) return;
    const validRules = preview.rules.filter((r) => r.valid);
    if (validRules.length === 0) {
      setError('No valid combination rules matched your Subject Master.');
      return;
    }

    try {
      setImporting(true);
      setError(null);
      const res = await bulkSaveNepEligibilityRules({
        mergeExisting,
        rules: validRules.map((r) => ({
          session: r.session,
          semester: r.semester,
          departmentId: r.departmentId,
          departmentName: r.departmentName,
          majorSubjectId: r.majorSubjectId,
          majorSubjectCode: r.majorSubjectCode,
          majorSubjectName: r.majorSubjectName,
          subjectType: r.subjectType,
          allowedSubjects: r.allowedSubjects,
          minSelect: r.minSelect,
          maxSelect: r.maxSelect,
          isActive: true,
          notes: r.usedAllKeyword
            ? 'Imported via Excel (auto-fetched ALL from Subject Master)'
            : 'Imported via Excel combination sheet',
        })),
      });
      await onImported({
        savedCount: res.savedCount,
        createdCount: res.createdCount,
        updatedCount: res.updatedCount,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save combination rules.');
    } finally {
      setImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="relative w-full max-w-5xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <h3 className="text-lg font-bold text-slate-100">
                Import Subject Combinations from Excel
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              Upload your Major-wise combination Excel (.xlsx / .xls / .csv). System automatically matches codes, short names (e.g.{' '}
              <span className="text-slate-200 font-mono">Pol Sc, Home Sc, AIH&amp;C</span>), or{' '}
              <span className="text-emerald-300 font-mono font-semibold">ALL</span> /{' '}
              <span className="text-emerald-300 font-mono font-semibold">ALL EXCEPT HIS</span> directly from your Central Subject Master.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Controls Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-950/60 border border-slate-800 rounded-xl p-3.5">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Default Session
              </label>
              <select
                value={effectiveSession}
                onChange={(e) => setSession(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.sessionName}>
                    {s.sessionName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Default Semester
              </label>
              <select
                value={effectiveSemester}
                onChange={(e) => setSemester(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
              >
                {semesters.map((s) => (
                  <option key={s.id} value={s.semesterName}>
                    {s.semesterName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Default Min / Max Select
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={defaultMinSelect}
                  onChange={(e) => setDefaultMinSelect(Math.max(0, Number(e.target.value)))}
                  className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono text-center"
                  title="Minimum selections required"
                />
                <span className="text-slate-500 text-xs">to</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={defaultMaxSelect}
                  onChange={(e) => setDefaultMaxSelect(Math.max(1, Number(e.target.value)))}
                  className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono text-center"
                  title="Maximum selections allowed"
                />
              </div>
            </div>
            <div className="flex flex-col justify-center gap-1.5 text-[11px] text-slate-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeSelfMajor}
                  onChange={(e) => setExcludeSelfMajor(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-emerald-500"
                />
                <span>Exclude own Major in ALL (MIC/MDC)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeExisting}
                  onChange={(e) => setMergeExisting(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-emerald-500"
                />
                <span>Merge with existing rules</span>
              </label>
            </div>
          </div>

          {/* Template & Upload Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              type="button"
              onClick={() =>
                downloadNepCombinationTemplate(
                  masterSubjects,
                  effectiveSession,
                  effectiveSemester,
                  targetTypes,
                  collegeName
                )
              }
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 cursor-pointer shrink-0"
            >
              <Download className="w-4 h-4 text-blue-400" />
              <span>Download Ready Template (.xlsx)</span>
            </button>

            <button
              type="button"
              disabled={parsing || importing}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border border-dashed border-emerald-500/50 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4 text-emerald-400" />
              <span>
                {parsing
                  ? 'Reading & matching Subject Master...'
                  : selectedFile
                  ? `Uploaded: ${selectedFile.name} (Click to replace)`
                  : 'Choose Excel File (.xlsx, .xls, .csv)'}
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
            />

            {selectedFile && (
              <button
                type="button"
                disabled={parsing || importing}
                onClick={handleReParse}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer shrink-0"
                title="Re-match file with updated settings above"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${parsing ? 'animate-spin' : ''}`} />
                <span>Re-scan</span>
              </button>
            )}
          </div>

          {/* Format Tips */}
          {!preview && (
            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 space-y-2">
              <div className="flex items-center gap-1.5 text-indigo-300 font-bold">
                <Sparkles className="w-4 h-4" />
                <span>Supported Excel Formats (Auto-Detected)</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-slate-400">
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                  <p className="font-bold text-slate-200">Option 1: Wide Matrix (1 row per Major)</p>
                  <p className="font-mono text-[10px] text-emerald-300">
                    Major | MIC | MDC | AEC | SEC | VAC
                  </p>
                  <p>
                    Example: <span className="font-mono text-slate-200">HIS-MJC</span> |{' '}
                    <span className="font-mono text-slate-200">Pol Sc, Socio, Geo</span> |{' '}
                    <span className="font-mono text-slate-200">ALL</span> |{' '}
                    <span className="font-mono text-slate-200">ALL</span> |{' '}
                    <span className="font-mono text-slate-200">ALL</span> |{' '}
                    <span className="font-mono text-slate-200">ALL</span>
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                  <p className="font-bold text-slate-200">Option 2: Row-wise (1 rule per row)</p>
                  <p className="font-mono text-[10px] text-emerald-300">
                    Major | Subject Type | Allowed Subjects | Min | Max
                  </p>
                  <p>
                    Example: <span className="font-mono text-slate-200">History</span> |{' '}
                    <span className="font-mono text-slate-200">MIC</span> |{' '}
                    <span className="font-mono text-slate-200">Political Science, Sociology</span> |{' '}
                    <span className="font-mono text-slate-200">1</span> |{' '}
                    <span className="font-mono text-slate-200">1</span>
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Live Preview */}
          {preview && preview.formatDetected !== 'unknown' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-semibold">
                    Format: {preview.formatDetected === 'wide-matrix' ? 'Wide Matrix' : 'Row-wise'}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                    {stats.validCount} rule(s) ready ({stats.majorsCount} Majors)
                  </span>
                  {(stats.warningRules > 0 || preview.unmatchedMajorRows.length > 0) && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 inline mr-1" />
                      {stats.warningRules + preview.unmatchedMajorRows.length} warning(s)
                    </span>
                  )}
                </div>

                {stats.warningRules > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('ALL')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                        previewFilter === 'ALL'
                          ? 'bg-slate-700 text-white border-slate-600'
                          : 'bg-slate-950 text-slate-400 border-slate-800'
                      }`}
                    >
                      All ({preview.rules.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('WARNINGS')}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                        previewFilter === 'WARNINGS'
                          ? 'bg-amber-600/30 text-amber-200 border-amber-500/40'
                          : 'bg-slate-950 text-slate-400 border-slate-800'
                      }`}
                    >
                      Warnings ({stats.warningRules})
                    </button>
                  </div>
                )}
              </div>

              {preview.unmatchedMajorRows.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-1">
                  <p className="font-bold">Unrecognized Major rows (will be skipped):</p>
                  <div className="flex flex-wrap gap-1.5">
                    {preview.unmatchedMajorRows.map((u, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-slate-950 border border-amber-500/30 font-mono text-[10px]"
                      >
                        Row {u.rowNumber}: {u.rawMajor}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/60">
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px] sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3">Row</th>
                        <th className="py-2.5 px-3">Session / Sem</th>
                        <th className="py-2.5 px-3">Major (MJC)</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Auto-Matched Allowed Subjects</th>
                        <th className="py-2.5 px-3 text-center">Min–Max</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {visibleRules.map((rule) => (
                        <tr key={rule.key} className="hover:bg-slate-900/60 align-top">
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                            {rule.rowNumbers.join(',')}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono text-slate-200">{rule.session}</div>
                            <div className="text-[10px] text-slate-400">{rule.semester}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono font-bold text-indigo-300">
                              {rule.majorSubjectCode}
                            </div>
                            <div className="text-[10px] text-slate-400">{rule.majorSubjectName}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 font-mono text-[10px] font-bold text-blue-300">
                              {rule.subjectType}
                            </span>
                            {rule.usedAllKeyword && (
                              <span className="block mt-1 text-[9px] font-mono text-emerald-400">
                                auto: ALL
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {rule.allowedSubjects.map((s) => (
                                <span
                                  key={s.subjectId}
                                  title={s.subjectName}
                                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[10px] text-emerald-300"
                                >
                                  {s.subjectCode}
                                </span>
                              ))}
                              {rule.unmatchedTokens.map((tok, i) => (
                                <span
                                  key={`${rule.key}_un_${i}`}
                                  title="Could not match in Central Subject Master"
                                  className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 font-mono text-[10px] text-rose-300"
                                >
                                  ? {tok}
                                </span>
                              ))}
                            </div>
                            {rule.error && (
                              <p className="text-[10px] text-rose-400 mt-1">{rule.error}</p>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono text-slate-200 whitespace-nowrap">
                            {rule.minSelect} – {rule.maxSelect}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-400">
            {preview
              ? `Mode: ${mergeExisting ? 'Merge with existing rules' : 'Replace uploaded categories'} • Unlisted Majors/categories stay untouched.`
              : `Subject Master loaded: ${masterSubjects.filter((s) => s.isActive !== false).length} active subjects.`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!preview || stats.validCount === 0 || importing || parsing}
              onClick={handleImportConfirm}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {importing
                  ? 'Importing Rules...'
                  : `Import & Save ${stats.validCount > 0 ? `${stats.validCount} Rule(s)` : 'Combinations'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
