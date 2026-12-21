import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  GraduationCap,
  Search,
  Save,
  Send,
  Lock,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  ShieldAlert,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import {
  CiaPortalPayload,
  ParsedCiaImportRow,
  exportCiaMarksExcel,
  fetchPublicCiaByToken,
  parseCiaImportExcelFile,
  savePublicCiaMarksByToken,
} from '../services/ciaService';
import {
  formatAssignedMajorCodes,
  getFormAssignedMajors,
} from './MultiMajorPicker';

interface PublicCiaMarksFormProps {
  token: string;
  collegeName: string;
  onExit: () => void;
}

interface MarkCellDraft {
  marks: string;
  isPresent: boolean;
  remarks: string;
}

export const PublicCiaMarksForm: React.FC<PublicCiaMarksFormProps> = ({
  token,
  collegeName,
  onExit,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<CiaPortalPayload | null>(null);
  const [cellMap, setCellMap] = useState<Record<string, MarkCellDraft>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [majorFilter, setMajorFilter] = useState<string>('ALL');
  const [saving, setSaving] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedCiaImportRow[] | null>(null);

  const loadPortal = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await fetchPublicCiaByToken(token);
      setPayload(data);
      const initial: Record<string, MarkCellDraft> = {};
      (data.marks || []).forEach((m) => {
        const key = `${m.rollNumber.toUpperCase()}__${m.subjectCode.toUpperCase()}`;
        initial[key] = {
          marks: m.isPresent && m.marksObtained !== null ? String(m.marksObtained) : '',
          isPresent: m.isPresent,
          remarks: m.remarks || '',
        };
      });
      setCellMap(initial);
    } catch (err: any) {
      setError(err.message || 'This CIA Marks link is invalid, expired, or revoked.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortal();
  }, [token]);

  const handleCellChange = (
    rollNumber: string,
    subjectCode: string,
    patch: Partial<MarkCellDraft>
  ) => {
    const key = `${rollNumber.toUpperCase()}__${subjectCode.toUpperCase()}`;
    setCellMap((prev) => {
      const current = prev[key] || { marks: '', isPresent: true, remarks: '' };
      return { ...prev, [key]: { ...current, ...patch } };
    });
    setActionMsg(null);
  };

  const handleSave = async (finalSubmit: boolean) => {
    if (!payload) return;
    const { form, students, gatingByStudent } = payload;

    const entries: Array<{
      nepEnrollmentId: string;
      rollNumber: string;
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      subjectType: string;
      marksObtained: number | null;
      isPresent: boolean;
      remarks?: string;
    }> = [];

    for (const std of students) {
      const gate = gatingByStudent[std.id];
      if (!gate?.isSubjectUpdateSubmitted) continue;
      for (const subj of gate.confirmedSubjects) {
        if (
          form.targetSubjectCode &&
          subj.subjectCode.toUpperCase() !== form.targetSubjectCode.toUpperCase()
        ) {
          continue;
        }
        const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
        const cell = cellMap[key];
        if (!cell) continue;
        const marksVal =
          !cell.isPresent || cell.marks.trim() === '' ? null : Number(cell.marks);
        if (marksVal !== null && Number.isNaN(marksVal)) continue;

        entries.push({
          nepEnrollmentId: std.id,
          rollNumber: std.rollNumber,
          subjectId: subj.subjectId,
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          subjectType: subj.subjectType,
          marksObtained: marksVal,
          isPresent: cell.isPresent,
          remarks: cell.remarks.trim() || undefined,
        });
      }
    }

    if (entries.length === 0) {
      setActionMsg({
        type: 'err',
        text: 'Enter CIA marks for at least one confirmed student subject.',
      });
      return;
    }

    try {
      setSaving(true);
      setActionMsg(null);
      const res = await savePublicCiaMarksByToken(token, entries, finalSubmit);
      setActionMsg({
        type: 'ok',
        text: `${finalSubmit ? 'Final submitted & locked' : 'Saved draft for'} ${res.savedCount} entry(ies).${
          res.rejectedCount > 0 ? ` Rejected ${res.rejectedCount}: ${res.rejectedReasons[0]}` : ''
        }`,
      });
      await loadPortal();
    } catch (err: any) {
      setActionMsg({
        type: 'err',
        text: err.message || 'Failed to save CIA marks.',
      });
    } finally {
      setSaving(false);
    }
  };

  const formMajors = useMemo(
    () => (payload?.form ? getFormAssignedMajors(payload.form) : []),
    [payload?.form]
  );

  const filteredStudents = useMemo(() => {
    if (!payload) return [];
    const q = searchTerm.trim().toLowerCase();
    return payload.students.filter((s) => {
      if (majorFilter !== 'ALL' && s.majorSubjectCode.toUpperCase() !== majorFilter.toUpperCase()) {
        return false;
      }
      if (!q) return true;
      return (
        s.rollNumber.toLowerCase().includes(q) ||
        s.studentName.toLowerCase().includes(q) ||
        s.majorSubjectCode.toLowerCase().includes(q)
      );
    });
  }, [payload, searchTerm, majorFilter]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !payload) return;
    e.target.value = '';
    try {
      const parsed = await parseCiaImportExcelFile(
        file,
        payload.form,
        payload.students,
        payload.gatingByStudent
      );
      setImportPreview(parsed);
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err.message || 'Could not read Excel file.' });
    }
  };

  const applyImportRows = () => {
    if (!importPreview) return;
    const validRows = importPreview.filter((r) => r.valid);
    setCellMap((prev) => {
      const next = { ...prev };
      validRows.forEach((r) => {
        const key = `${r.rollNumber.toUpperCase()}__${r.subjectCode.toUpperCase()}`;
        next[key] = {
          marks: r.isPresent && r.marksObtained !== null ? String(r.marksObtained) : '',
          isPresent: r.isPresent,
          remarks: r.remarks || '',
        };
      });
      return next;
    });
    setImportPreview(null);
    setActionMsg({
      type: 'ok',
      text: `Loaded ${validRows.length} validated row(s). Click Save Draft or Final Submit.`,
    });
  };

  if (loading) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-400">Validating Scoped CIA Marks Portal...</p>
        </div>
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="text-lg font-bold">CIA Marks Portal Unavailable</h2>
          <p className="text-xs text-slate-400">{error}</p>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-200"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
        </div>
      </div>
    );
  }

  const { form, students, gatingByStudent, marks } = payload;

  return (
    <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-400 uppercase tracking-wider">
              <GraduationCap className="w-4 h-4" />
              <span>{collegeName} • Major Incharge CIA Marks Portal</span>
            </div>
            <h1 className="text-xl font-bold text-slate-100">{form.title}</h1>
            <p className="text-xs text-slate-400">
              Major:{' '}
              <strong className="text-indigo-300">
                {formMajors.length > 1
                  ? formatAssignedMajorCodes(form)
                  : `${form.majorSubjectName} (${form.majorSubjectCode})`}
              </strong>{' '}
              • Session:{' '}
              <strong className="font-mono">{form.session}</strong> • {form.semester} • Full Marks:{' '}
              <strong className="font-mono text-emerald-300">{form.maxMarks}</strong> (Pass: {form.minPassingMarks})
            </p>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 w-fit"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Exit</span>
          </button>
        </div>

        {actionMsg && (
          <div
            className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
              actionMsg.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {actionMsg.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionMsg.text}</span>
          </div>
        )}

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search roll number or student..."
                className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
              />
            </div>

            {formMajors.length > 1 && (
              <select
                value={majorFilter}
                onChange={(e) => setMajorFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-950 border border-indigo-500/40 rounded-lg text-xs text-indigo-200 font-semibold"
              >
                <option value="ALL">All Allotted Majors ({formMajors.length})</option>
                {formMajors.map((m) => (
                  <option key={m.majorSubjectCode} value={m.majorSubjectCode}>
                    {m.majorSubjectCode} — {m.majorSubjectName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportCiaMarksExcel(form, students, marks, gatingByStudent, collegeName, true)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-blue-400" />
              <span>Template</span>
            </button>

            <button
              type="button"
              disabled={form.isLocked}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              <span>Import Excel</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleImportFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() =>
                exportCiaMarksExcel(form, students, marks, gatingByStudent, collegeName, false)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>

            {form.isLocked ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                <Lock className="w-3.5 h-3.5" />
                <span>Submitted &amp; Locked</span>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Final Submit &amp; Lock</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Candidate</th>
                  <th className="py-3 px-4">Confirmed Subject Paper</th>
                  <th className="py-3 px-4 text-center w-24">Attendance</th>
                  <th className="py-3 px-4 text-center w-32">Marks (/{form.maxMarks})</th>
                  <th className="py-3 px-4 text-center w-24">Result</th>
                  <th className="py-3 px-4">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredStudents.flatMap((std) => {
                  const gate = gatingByStudent[std.id];
                  const confirmed = (gate?.confirmedSubjects || []).filter(
                    (s) =>
                      !form.targetSubjectCode ||
                      s.subjectCode.toUpperCase() === form.targetSubjectCode.toUpperCase()
                  );

                  if (!gate?.isSubjectUpdateSubmitted || confirmed.length === 0) {
                    return [
                      <tr key={`${std.id}_locked`} className="bg-slate-950/30">
                        <td className="py-3 px-4 font-mono font-bold text-slate-300 tabular-nums">
                          {std.rollNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-200">
                          <div>{std.studentName}</div>
                          {formMajors.length > 1 && (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[9px] font-mono font-bold text-indigo-300">
                              {std.majorSubjectCode}
                            </span>
                          )}
                        </td>
                        <td colSpan={5} className="py-3 px-4">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs font-semibold">
                            <Lock className="w-3.5 h-3.5" />
                            <span>
                              {!gate?.isSubjectUpdateSubmitted
                                ? gate?.lockMessage || 'Please fill Subject Update first.'
                                : form.targetSubjectCode
                                  ? `Subject Update confirmed, but student did not opt for ${form.targetSubjectCode}.`
                                  : gate?.lockMessage || 'Please fill Subject Update first.'}
                            </span>
                          </span>
                        </td>
                      </tr>,
                    ];
                  }

                  return confirmed.map((subj) => {
                    const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
                    const cell = cellMap[key] || { marks: '', isPresent: true, remarks: '' };
                    const numVal = cell.marks !== '' ? Number(cell.marks) : null;
                    const isInvalid =
                      cell.isPresent &&
                      numVal !== null &&
                      (Number.isNaN(numVal) || numVal < 0 || numVal > form.maxMarks);

                    return (
                      <tr key={key} className="hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-200 tabular-nums">
                          {std.rollNumber}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-100">
                          <div>{std.studentName}</div>
                          {formMajors.length > 1 && (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[9px] font-mono font-bold text-indigo-300">
                              {std.majorSubjectCode}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 font-mono text-[10px] font-bold mr-1.5">
                            {subj.subjectType}
                          </span>
                          <span className="font-mono font-bold text-slate-200 mr-1.5">
                            {subj.subjectCode}
                          </span>
                          <span className="text-slate-400">{subj.subjectName}</span>
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <button
                            type="button"
                            disabled={form.isLocked}
                            onClick={() =>
                              handleCellChange(std.rollNumber, subj.subjectCode, {
                                isPresent: !cell.isPresent,
                              })
                            }
                            className={`px-2 py-1 rounded text-[10px] font-bold uppercase border cursor-pointer disabled:opacity-60 ${
                              cell.isPresent
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            }`}
                          >
                            {cell.isPresent ? 'Present' : 'Absent'}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <input
                            type="number"
                            step={form.allowDecimals ? '0.5' : '1'}
                            min={0}
                            max={form.maxMarks}
                            disabled={form.isLocked || !cell.isPresent}
                            value={cell.isPresent ? cell.marks : ''}
                            placeholder={cell.isPresent ? `0-${form.maxMarks}` : 'AB'}
                            onChange={(e) =>
                              handleCellChange(std.rollNumber, subj.subjectCode, {
                                marks: e.target.value,
                              })
                            }
                            className={`w-24 px-2 py-1 rounded-lg bg-slate-950 border text-center font-mono text-xs tabular-nums ${
                              isInvalid
                                ? 'border-rose-500 text-rose-300'
                                : 'border-slate-700 text-slate-100'
                            } disabled:opacity-50`}
                          />
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono text-[11px] font-bold">
                          {!cell.isPresent ? (
                            <span className="text-rose-400">ABSENT</span>
                          ) : numVal === null || cell.marks === '' ? (
                            <span className="text-slate-500">—</span>
                          ) : numVal >= form.minPassingMarks ? (
                            <span className="text-emerald-400">PASS</span>
                          ) : (
                            <span className="text-rose-400">FAIL</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <input
                            type="text"
                            disabled={form.isLocked}
                            value={cell.remarks}
                            onChange={(e) =>
                              handleCellChange(std.rollNumber, subj.subjectCode, {
                                remarks: e.target.value,
                              })
                            }
                            placeholder="Optional remark"
                            className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-slate-200 disabled:opacity-50"
                          />
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-base font-bold text-slate-100">CIA Import Validation Preview</h3>
            <div className="max-h-72 overflow-y-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Roll</th>
                    <th className="py-2 px-3">Subject</th>
                    <th className="py-2 px-3">Marks</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {importPreview.map((r, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-3 font-mono">{r.rollNumber}</td>
                      <td className="py-2 px-3 font-mono">{r.subjectCode}</td>
                      <td className="py-2 px-3 font-mono">
                        {r.isPresent ? r.marksObtained ?? '-' : 'AB'}
                      </td>
                      <td className="py-2 px-3">
                        {r.valid ? (
                          <span className="text-emerald-400">Ready</span>
                        ) : (
                          <span className="text-rose-400">{r.reason}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="px-4 py-2 text-xs text-slate-400"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={applyImportRows}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
              >
                Apply Valid Rows ({importPreview.filter((r) => r.valid).length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
