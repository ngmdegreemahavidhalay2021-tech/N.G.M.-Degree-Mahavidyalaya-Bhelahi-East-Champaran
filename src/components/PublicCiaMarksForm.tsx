import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Clock,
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
  isAdminPreview?: boolean;
}

interface MarkCellDraft {
  marks: string;
  isPresent: boolean;
  remarks: string;
}

type CiaStatusFilter =
  | 'ALL'
  | 'pending'
  | 'saved'
  | 'unsaved'
  | 'absent'
  | 'locked'
  | 'gated';

type CiaRowStatus = 'locked' | 'saved' | 'unsaved' | 'absent' | 'invalid' | 'pending';

const cellsEqual = (a?: MarkCellDraft, b?: MarkCellDraft) => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.isPresent === b.isPresent &&
    a.marks.trim() === b.marks.trim() &&
    a.remarks.trim() === b.remarks.trim()
  );
};

export const PublicCiaMarksForm: React.FC<PublicCiaMarksFormProps> = ({
  token,
  collegeName,
  onExit,
  isAdminPreview = false,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<CiaPortalPayload | null>(null);
  const [cellMap, setCellMap] = useState<Record<string, MarkCellDraft>>({});
  const [savedSnapshotMap, setSavedSnapshotMap] = useState<Record<string, MarkCellDraft>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [majorFilter, setMajorFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<CiaStatusFilter>('ALL');
  const [saving, setSaving] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showPendingHighlights, setShowPendingHighlights] = useState(false);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});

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
      setSavedSnapshotMap(initial);
      setShowPendingHighlights(false);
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

  const getRowStatus = (
    key: string,
    maxMarks: number,
    isFormLocked: boolean
  ): {
    status: CiaRowStatus;
    cell: MarkCellDraft;
    numVal: number | null;
    isInvalid: boolean;
    isDirty: boolean;
    hasSavedRecord: boolean;
  } => {
    const cell = cellMap[key] || { marks: '', isPresent: true, remarks: '' };
    const saved = savedSnapshotMap[key];
    const hasSavedRecord = Boolean(
      saved && (!saved.isPresent || saved.marks.trim() !== '')
    );
    const numVal = cell.marks.trim() !== '' ? Number(cell.marks) : null;
    const isInvalid =
      cell.isPresent &&
      numVal !== null &&
      (Number.isNaN(numVal) || numVal < 0 || numVal > maxMarks);
    const isDirty = saved
      ? !cellsEqual(cell, saved)
      : !cell.isPresent || cell.marks.trim() !== '' || cell.remarks.trim() !== '';

    let status: CiaRowStatus = 'pending';
    if (isFormLocked) {
      status = 'locked';
    } else if (isInvalid) {
      status = 'invalid';
    } else if (!cell.isPresent) {
      status = isDirty ? 'unsaved' : 'absent';
    } else if (cell.marks.trim() === '') {
      status = 'pending';
    } else if (isDirty || !hasSavedRecord) {
      status = 'unsaved';
    } else {
      status = 'saved';
    }

    return { status, cell, numVal, isInvalid, isDirty, hasSavedRecord };
  };

  const scrollToRow = (key: string) => {
    setHighlightedKey(key);
    setTimeout(() => {
      const el = rowRefs.current[key];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    setTimeout(() => {
      setHighlightedKey((prev) => (prev === key ? null : prev));
    }, 4500);
  };

  const handleSave = async (finalSubmit: boolean) => {
    if (!payload) return;
    const { form, students, gatingByStudent } = payload;

    const confirmedPairs: Array<{
      std: (typeof students)[number];
      subj: NonNullable<(typeof gatingByStudent)[string]>['confirmedSubjects'][number];
      key: string;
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
        confirmedPairs.push({ std, subj, key });
      }
    }

    // Check for invalid numbers first on both draft and final submit
    const invalidPairs = confirmedPairs.filter((p) => {
      const info = getRowStatus(p.key, form.maxMarks, false);
      return info.isInvalid;
    });
    if (invalidPairs.length > 0) {
      const first = invalidPairs[0];
      setActionMsg({
        type: 'err',
        text: `Invalid marks for Roll ${first.std.rollNumber} (${first.subj.subjectCode}). Enter a number between 0 and ${form.maxMarks}.`,
      });
      scrollToRow(first.key);
      return;
    }

    // Strict no-blank validation on Final Submit & Lock
    if (finalSubmit) {
      if (confirmedPairs.length === 0) {
        setActionMsg({
          type: 'err',
          text: 'No confirmed Subject Update papers available to submit yet.',
        });
        return;
      }

      const blankPairs = confirmedPairs.filter((p) => {
        const cell = cellMap[p.key] || { marks: '', isPresent: true, remarks: '' };
        return cell.isPresent && cell.marks.trim() === '';
      });

      if (blankPairs.length > 0) {
        const first = blankPairs[0];
        setShowPendingHighlights(true);
        setStatusFilter('pending');
        setActionMsg({
          type: 'err',
          text: `Cannot Final Submit: ${blankPairs.length} paper(s) are still blank/pending. First: Roll ${first.std.rollNumber} (${first.subj.subjectCode}). Enter marks or mark Absent for every student first.`,
        });
        scrollToRow(first.key);
        return;
      }
    }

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

    for (const p of confirmedPairs) {
      const cell = cellMap[p.key];
      if (!cell) continue;
      const marksVal =
        !cell.isPresent || cell.marks.trim() === '' ? null : Number(cell.marks);
      if (marksVal !== null && Number.isNaN(marksVal)) continue;
      if (!finalSubmit && cell.isPresent && marksVal === null && !savedSnapshotMap[p.key]) {
        continue;
      }

      entries.push({
        nepEnrollmentId: p.std.id,
        rollNumber: p.std.rollNumber,
        subjectId: p.subj.subjectId,
        subjectCode: p.subj.subjectCode,
        subjectName: p.subj.subjectName,
        subjectType: p.subj.subjectType,
        marksObtained: marksVal,
        isPresent: cell.isPresent,
        remarks: cell.remarks.trim() || undefined,
      });
    }

    if (entries.length === 0) {
      setActionMsg({
        type: 'err',
        text: 'Enter CIA marks (or mark Absent) for at least one confirmed student subject.',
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

  const stats = useMemo(() => {
    if (!payload) {
      return {
        totalPapers: 0,
        saved: 0,
        unsaved: 0,
        absent: 0,
        pending: 0,
        locked: 0,
        invalid: 0,
        gatedStudents: 0,
      };
    }
    const { form, students, gatingByStudent } = payload;
    let totalPapers = 0;
    let saved = 0;
    let unsaved = 0;
    let absent = 0;
    let pending = 0;
    let locked = 0;
    let invalid = 0;
    let gatedStudents = 0;

    students.forEach((std) => {
      const gate = gatingByStudent[std.id];
      const confirmed = (gate?.confirmedSubjects || []).filter(
        (s) =>
          !form.targetSubjectCode ||
          s.subjectCode.toUpperCase() === form.targetSubjectCode.toUpperCase()
      );
      if (!gate?.isSubjectUpdateSubmitted || confirmed.length === 0) {
        gatedStudents += 1;
        return;
      }
      confirmed.forEach((subj) => {
        totalPapers += 1;
        const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
        const info = getRowStatus(key, form.maxMarks, Boolean(form.isLocked));
        if (info.status === 'locked') {
          locked += 1;
          if (!info.cell.isPresent) absent += 1;
        } else if (info.status === 'invalid') {
          invalid += 1;
        } else if (info.status === 'absent') {
          absent += 1;
        } else if (info.status === 'saved') {
          saved += 1;
        } else if (info.status === 'unsaved') {
          unsaved += 1;
          if (!info.cell.isPresent) absent += 1;
        } else {
          pending += 1;
        }
      });
    });

    return {
      totalPapers,
      saved,
      unsaved,
      absent,
      pending,
      locked,
      invalid,
      gatedStudents,
    };
  }, [payload, cellMap, savedSnapshotMap]);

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
          <div className="flex items-center justify-center gap-2">
            {!isAdminPreview && (
              <button
                type="button"
                onClick={loadPortal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
              >
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
            >
              {isAdminPreview && <ArrowLeft className="w-3.5 h-3.5" />}
              <span>{isAdminPreview ? 'Back to Admin' : 'Close'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { form, students, gatingByStudent, marks } = payload;

  const renderedCards = filteredStudents
    .map((std, studentIdx) => {
      const gate = gatingByStudent[std.id];
      const allConfirmed = (gate?.confirmedSubjects || []).filter(
        (s) =>
          !form.targetSubjectCode ||
          s.subjectCode.toUpperCase() === form.targetSubjectCode.toUpperCase()
      );

      // Strict gating: no Subject Update => blank / locked card (NO marks input)
      if (!gate?.isSubjectUpdateSubmitted || allConfirmed.length === 0) {
        if (statusFilter !== 'ALL' && statusFilter !== 'gated') return null;
        return (
          <div
            key={`${std.id}_locked`}
            className="bg-slate-900/70 border border-slate-800/90 rounded-2xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono text-slate-500">#{studentIdx + 1}</span>
                  <span className="font-mono font-bold text-sm text-slate-300 tabular-nums">
                    {std.rollNumber}
                  </span>
                  <span className="font-bold text-sm text-slate-200">{std.studentName}</span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
                    MJC: {std.majorSubjectCode}
                  </span>
                </div>
                {std.fatherName && (
                  <p className="text-[11px] text-slate-400 mt-0.5">Father: {std.fatherName}</p>
                )}
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold uppercase w-fit shrink-0">
                <Lock className="w-3 h-3" />
                <span>Subject Update Pending</span>
              </span>
            </div>

            <div className="px-3.5 py-2.5 rounded-xl bg-slate-950/70 border border-dashed border-amber-500/30 text-xs text-amber-200/90 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {!gate?.isSubjectUpdateSubmitted
                  ? `${gate?.lockMessage || 'Please fill Subject Update first.'} Marks will remain blank until Subject Update is submitted.`
                  : form.targetSubjectCode
                    ? `Subject Update confirmed, but student did not opt for ${form.targetSubjectCode}. Marks left blank.`
                    : `${gate?.lockMessage || 'Please fill Subject Update first.'} Marks will remain blank until Subject Update is submitted.`}
              </span>
            </div>
          </div>
        );
      }

      const subjectEntries = allConfirmed.map((subj) => {
        const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
        const info = getRowStatus(key, form.maxMarks, Boolean(form.isLocked));
        return { subj, key, info };
      });

      const visibleSubjects = subjectEntries.filter(({ info }) => {
        const { status, cell } = info;
        if (statusFilter === 'gated') return false;
        if (statusFilter === 'pending' && status !== 'pending' && status !== 'invalid') return false;
        if (statusFilter === 'saved' && status !== 'saved' && status !== 'unsaved') return false;
        if (statusFilter === 'unsaved' && status !== 'unsaved') return false;
        if (statusFilter === 'absent' && cell.isPresent) return false;
        if (statusFilter === 'locked' && status !== 'locked') return false;
        return true;
      });

      if (visibleSubjects.length === 0) return null;

      const doneCount = subjectEntries.filter(
        ({ info }) => info.status !== 'pending' && info.status !== 'invalid'
      ).length;
      const allDone = doneCount === subjectEntries.length;
      const hasCardPendingHighlight =
        showPendingHighlights &&
        !form.isLocked &&
        subjectEntries.some(({ info }) => info.status === 'pending');

      return (
        <div
          key={std.id}
          className={`bg-slate-900 border rounded-2xl p-4 sm:p-5 space-y-3 transition-colors ${
            hasCardPendingHighlight ? 'border-amber-500/50' : 'border-slate-800'
          }`}
        >
          {/* Student Card Header (mirrors Subject Update layout) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono text-slate-500">#{studentIdx + 1}</span>
                <span className="font-mono font-bold text-sm text-emerald-400 tabular-nums">
                  {std.rollNumber}
                </span>
                <span className="font-bold text-sm text-slate-100">{std.studentName}</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
                  MJC: {std.majorSubjectCode}
                </span>
              </div>
              {std.fatherName && (
                <p className="text-[11px] text-slate-400 mt-0.5">Father: {std.fatherName}</p>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase border ${
                  form.isLocked
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : allDone
                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {form.isLocked ? (
                  <Lock className="w-3 h-3" />
                ) : allDone ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <Clock className="w-3 h-3" />
                )}
                <span>
                  {doneCount}/{subjectEntries.length} {form.isLocked ? 'Locked' : 'Entered'}
                </span>
              </span>
            </div>
          </div>

          {/* Confirmed Subjects + Responsive Marks Input (side-by-side on desktop, stacked on mobile) */}
          <div className="space-y-2.5">
            {visibleSubjects.map(({ subj, key, info }) => {
              const { status, cell, numVal, isInvalid } = info;
              const isHighlighted = highlightedKey === key;
              const isBlankWarning = showPendingHighlights && !form.isLocked && status === 'pending';
              const isBelowMin =
                cell.isPresent &&
                !isInvalid &&
                numVal !== null &&
                cell.marks.trim() !== '' &&
                numVal < form.minPassingMarks;

              return (
                <div
                  key={key}
                  ref={(el) => {
                    rowRefs.current[key] = el;
                  }}
                  className={`p-3 rounded-xl border transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-3 ${
                    isHighlighted
                      ? 'bg-rose-500/15 border-rose-500 ring-2 ring-rose-500/30'
                      : isBlankWarning
                      ? 'bg-amber-500/10 border-amber-500/40'
                      : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  {/* Subject Identity */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/25 font-mono text-[10px] font-bold">
                        {subj.subjectType}
                      </span>
                      <span className="font-mono font-bold text-xs text-slate-200">
                        {subj.subjectCode}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 font-medium break-words">
                      {subj.subjectName}
                    </p>
                  </div>

                  {/* Marks Entry Controls — Beside subject on desktop, cleanly below on mobile */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 shrink-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={form.isLocked}
                        onClick={() =>
                          handleCellChange(std.rollNumber, subj.subjectCode, {
                            isPresent: !cell.isPresent,
                          })
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase border cursor-pointer disabled:opacity-60 transition-colors ${
                          cell.isPresent
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
                        }`}
                      >
                        {cell.isPresent ? 'Present' : 'Absent'}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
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
                          aria-label={`CIA marks for ${std.rollNumber} ${subj.subjectCode}`}
                          className={`w-20 sm:w-24 px-2.5 py-1.5 rounded-lg bg-slate-900 border text-center font-mono text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                            isInvalid
                              ? 'border-rose-500 text-rose-300'
                              : isBlankWarning
                              ? 'border-amber-500 text-slate-100'
                              : isBelowMin
                              ? 'border-amber-500/60 text-amber-200'
                              : 'border-slate-700 text-slate-100'
                          } disabled:opacity-50`}
                        />
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          /{form.maxMarks}
                        </span>
                      </div>

                      <span className="min-w-[42px] text-center font-mono text-[10px] font-bold">
                        {!cell.isPresent ? (
                          <span className="text-rose-400">AB</span>
                        ) : numVal === null || cell.marks.trim() === '' ? (
                          <span className="text-slate-500">—</span>
                        ) : isInvalid ? (
                          <span className="text-rose-400">ERR</span>
                        ) : numVal >= form.minPassingMarks ? (
                          <span className="text-emerald-400">PASS</span>
                        ) : (
                          <span className="text-rose-400">FAIL</span>
                        )}
                      </span>

                      {status === 'locked' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <Lock className="w-3 h-3" />
                          Locked
                        </span>
                      )}
                      {status === 'saved' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          <CheckCircle2 className="w-3 h-3" />
                          Saved
                        </span>
                      )}
                      {status === 'unsaved' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                          <Save className="w-3 h-3" />
                          Unsaved
                        </span>
                      )}
                      {status === 'absent' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          Absent
                        </span>
                      )}
                      {status === 'invalid' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          <AlertCircle className="w-3 h-3" />
                          Invalid
                        </span>
                      )}
                      {status === 'pending' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <Clock className="w-3 h-3" />
                          Pending
                        </span>
                      )}
                    </div>

                    <input
                      type="text"
                      disabled={form.isLocked}
                      value={cell.remarks}
                      onChange={(e) =>
                        handleCellChange(std.rollNumber, subj.subjectCode, {
                          remarks: e.target.value,
                        })
                      }
                      placeholder="Remark (opt.)"
                      className="w-full sm:w-36 md:w-40 px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder:text-slate-500 disabled:opacity-50"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    })
    .filter(Boolean);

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
              <strong className="font-mono">{form.session}</strong> • {form.semester} •{' '}
              <span className="text-amber-300 font-semibold">
                Min: <strong className="font-mono">{form.minPassingMarks}</strong>
              </span>{' '}
              •{' '}
              <span className="text-emerald-300 font-semibold">
                Max: <strong className="font-mono">{form.maxMarks}</strong>
              </span>
              {form.inchargeName && form.inchargeName !== 'Admin Managed'
                ? ` • Incharge: ${form.inchargeName}`
                : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 w-fit cursor-pointer"
          >
            {isAdminPreview && <ArrowLeft className="w-3.5 h-3.5" />}
            <span>{isAdminPreview ? 'Back to Admin' : 'Close Portal'}</span>
          </button>
        </div>

        {/* Practical-style Live Status Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-slate-800 border-slate-600'
                : 'bg-slate-900 border-slate-800 hover:border-slate-700'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-slate-400 block">
              Total Papers
            </span>
            <span className="text-lg font-bold font-mono text-slate-100 tabular-nums">
              {stats.totalPapers}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('saved')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              statusFilter === 'saved'
                ? 'bg-blue-500/15 border-blue-500/50'
                : 'bg-slate-900 border-slate-800 hover:border-blue-500/30'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-blue-400 block">Saved</span>
            <span className="text-lg font-bold font-mono text-blue-300 tabular-nums">
              {stats.saved + stats.unsaved}
            </span>
            {stats.unsaved > 0 && (
              <span className="text-[10px] text-indigo-300 ml-1.5 font-semibold">
                ({stats.unsaved} unsaved)
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('pending')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              statusFilter === 'pending'
                ? 'bg-amber-500/15 border-amber-500/50'
                : 'bg-slate-900 border-slate-800 hover:border-amber-500/30'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-amber-400 block">Pending</span>
            <span className="text-lg font-bold font-mono text-amber-300 tabular-nums">
              {stats.pending + stats.invalid}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('absent')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              statusFilter === 'absent'
                ? 'bg-rose-500/15 border-rose-500/50'
                : 'bg-slate-900 border-slate-800 hover:border-rose-500/30'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-rose-400 block">Absent</span>
            <span className="text-lg font-bold font-mono text-rose-300 tabular-nums">
              {stats.absent}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('locked')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer col-span-2 sm:col-span-1 ${
              statusFilter === 'locked'
                ? 'bg-emerald-500/15 border-emerald-500/50'
                : 'bg-slate-900 border-slate-800 hover:border-emerald-500/30'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-emerald-400 block">Locked</span>
            <span className="text-lg font-bold font-mono text-emerald-300 tabular-nums">
              {stats.locked}
            </span>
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

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CiaStatusFilter)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="pending">Pending ({stats.pending + stats.invalid})</option>
              <option value="saved">Saved ({stats.saved + stats.unsaved})</option>
              <option value="unsaved">Unsaved Changes ({stats.unsaved})</option>
              <option value="absent">Absent ({stats.absent})</option>
              <option value="locked">Locked ({stats.locked})</option>
              {stats.gatedStudents > 0 && (
                <option value="gated">Subject Update Pending ({stats.gatedStudents})</option>
              )}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportCiaMarksExcel(form, students, marks, gatingByStudent, collegeName, true)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-blue-400" />
              <span>Template</span>
            </button>

            <button
              type="button"
              disabled={form.isLocked}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50 cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft{stats.unsaved > 0 ? ` (${stats.unsaved})` : ''}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Final Submit &amp; Lock</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Info banner matching Subject Update */}
        <div className="px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          <span>
            Only students with completed <strong>Subject Update</strong> have marks boxes enabled. Students without Subject Update stay blank. Marks range: <strong>Min {form.minPassingMarks} (Pass)</strong> • <strong>Max {form.maxMarks}</strong>.
          </span>
        </div>

        {/* Responsive Student Card List */}
        {renderedCards.length > 0 ? (
          <div className="space-y-4">{renderedCards}</div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
            No candidates match the selected filter.
          </div>
        )}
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
