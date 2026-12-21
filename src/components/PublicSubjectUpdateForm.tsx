import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  GraduationCap,
  Search,
  Check,
  Save,
  Send,
  Lock,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  Users,
  ShieldAlert,
} from 'lucide-react';
import type {
  NepEligibilityRule,
  NepStudentEnrollment,
  NepSubjectSelectionItem,
  NepSubjectUpdateForm,
} from '../types';
import {
  fetchPublicSubjectUpdateByToken,
  savePublicSubjectUpdateByToken,
} from '../services/nepService';
import {
  formatAssignedMajorCodes,
  getFormAssignedMajors,
} from './MultiMajorPicker';

interface PublicSubjectUpdateFormProps {
  token: string;
  collegeName: string;
  onExit: () => void;
}

export const PublicSubjectUpdateForm: React.FC<PublicSubjectUpdateFormProps> = ({
  token,
  collegeName,
  onExit,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<NepSubjectUpdateForm | null>(null);
  const [students, setStudents] = useState<NepStudentEnrollment[]>([]);
  const [rules, setRules] = useState<NepEligibilityRule[]>([]);

  const [allocMap, setAllocMap] = useState<
    Record<string, Record<string, NepSubjectSelectionItem[]>>
  >({});
  const [dirtyStudentIds, setDirtyStudentIds] = useState<Set<string>>(new Set());

  const [searchTerm, setSearchTerm] = useState('');
  const [majorFilter, setMajorFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'pending' | 'draft' | 'submitted'>('ALL');
  const [saving, setSaving] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadPortal = async () => {
    try {
      setLoading(true);
      setError(null);
      const payload = await fetchPublicSubjectUpdateByToken(token);
      setForm(payload.form);
      setStudents(payload.students || []);
      setRules(payload.rules || []);

      const initialMap: Record<string, Record<string, NepSubjectSelectionItem[]>> = {};
      (payload.students || []).forEach((s) => {
        initialMap[s.id] = s.selectedSubjects || {};
      });
      setAllocMap(initialMap);
      setDirtyStudentIds(new Set());
    } catch (err: any) {
      setError(err.message || 'This Subject Update link is invalid, expired, or revoked.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortal();
  }, [token]);

  const toggleSubject = (
    studentId: string,
    rule: NepEligibilityRule,
    subj: { subjectId: string; subjectCode: string; subjectName: string; subjectType?: string }
  ) => {
    setAllocMap((prev) => {
      const stdAllocs = { ...(prev[studentId] || {}) };
      const current = stdAllocs[rule.subjectType] || [];
      const exists = current.some(
        (s) => s.subjectCode.toUpperCase() === subj.subjectCode.toUpperCase()
      );
      let nextList: NepSubjectSelectionItem[];
      if (exists) {
        nextList = current.filter(
          (s) => s.subjectCode.toUpperCase() !== subj.subjectCode.toUpperCase()
        );
      } else {
        const item: NepSubjectSelectionItem = {
          subjectId: subj.subjectId,
          subjectCode: subj.subjectCode,
          subjectName: subj.subjectName,
          subjectType: subj.subjectType || rule.subjectType,
        };
        if (rule.maxSelect === 1) {
          nextList = [item];
        } else if (current.length < rule.maxSelect) {
          nextList = [...current, item];
        } else {
          return prev;
        }
      }
      stdAllocs[rule.subjectType] = nextList;
      return { ...prev, [studentId]: stdAllocs };
    });
    setDirtyStudentIds((prev) => new Set(prev).add(studentId));
    setActionMsg(null);
  };

  const handleSave = async (actionMode: 'draft' | 'submit') => {
    const unlockedStudents = students.filter(
      (s) => s.subjectUpdateStatus !== 'submitted' && s.subjectUpdateStatus !== 'verified'
    );
    const targetStudents =
      actionMode === 'submit'
        ? unlockedStudents
        : unlockedStudents.filter((s) => dirtyStudentIds.has(s.id));

    if (targetStudents.length === 0) {
      setActionMsg({
        type: 'err',
        text:
          actionMode === 'draft'
            ? 'Make at least one change before saving draft.'
            : 'No unlocked students pending submission.',
      });
      return;
    }

    try {
      setSaving(true);
      setActionMsg(null);
      const res = await savePublicSubjectUpdateByToken(
        token,
        actionMode,
        targetStudents.map((s) => ({
          nepEnrollmentId: s.id,
          allocations: allocMap[s.id] || {},
        }))
      );
      setActionMsg({
        type: 'ok',
        text:
          actionMode === 'submit'
            ? `Confirmed and locked Subject Update for ${res.savedCount} student(s).`
            : `Saved draft for ${res.savedCount} student(s).`,
      });
      await loadPortal();
    } catch (err: any) {
      setActionMsg({
        type: 'err',
        text: err.message || 'Validation failed while saving Subject Update.',
      });
    } finally {
      setSaving(false);
    }
  };

  const formMajors = useMemo(() => (form ? getFormAssignedMajors(form) : []), [form]);

  const filteredStudents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return students.filter((s) => {
      if (majorFilter !== 'ALL' && s.majorSubjectCode.toUpperCase() !== majorFilter.toUpperCase()) {
        return false;
      }
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'submitted') {
          if (s.subjectUpdateStatus !== 'submitted' && s.subjectUpdateStatus !== 'verified') {
            return false;
          }
        } else if (s.subjectUpdateStatus !== statusFilter) {
          return false;
        }
      }
      if (q) {
        return (
          s.rollNumber.toLowerCase().includes(q) ||
          s.studentName.toLowerCase().includes(q) ||
          s.majorSubjectCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, searchTerm, statusFilter, majorFilter]);

  const progress = useMemo(() => {
    const total = students.length;
    const done = students.filter(
      (s) => s.subjectUpdateStatus === 'submitted' || s.subjectUpdateStatus === 'verified'
    ).length;
    return { total, done, remaining: total - done };
  }, [students]);

  if (loading) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-400">
            Validating Major Incharge Subject Update Portal...
          </p>
        </div>
      </div>
    );
  }

  if (error || !form) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="text-lg font-bold">Subject Update Link Unavailable</h2>
          <p className="text-xs text-slate-400">{error}</p>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Portal</span>
          </button>
        </div>
      </div>
    );
  }

  const allLocked = students.length > 0 && progress.remaining === 0;

  return (
    <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header Card */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-400 uppercase tracking-wider">
              <GraduationCap className="w-4 h-4" />
              <span>{collegeName} • Major Incharge Subject Update</span>
            </div>
            <h1 className="text-xl font-bold text-slate-100">{form.title}</h1>
            <p className="text-xs text-slate-400">
              Major Scope:{' '}
              <span className="font-semibold text-indigo-300">
                {formMajors.length > 1
                  ? formatAssignedMajorCodes(form)
                  : `${form.majorSubjectName} (${form.majorSubjectCode})`}
              </span>{' '}
              • Session: <span className="font-mono font-bold text-slate-200">{form.session}</span> • Semester:{' '}
              <span className="font-semibold text-slate-200">{form.semester}</span>
              {form.inchargeName ? ` • Incharge: ${form.inchargeName}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono">
              <span className="text-emerald-400 font-bold">{progress.done}</span> / {progress.total}{' '}
              Confirmed
            </div>
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Exit</span>
            </button>
          </div>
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

        {/* Filter & Action Toolbar */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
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
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Candidates ({students.length})</option>
              <option value="pending">Pending ({students.filter((s) => s.subjectUpdateStatus === 'pending').length})</option>
              <option value="draft">Draft ({students.filter((s) => s.subjectUpdateStatus === 'draft').length})</option>
              <option value="submitted">Confirmed / Locked ({progress.done})</option>
            </select>
          </div>

          {!allLocked ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('draft')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Draft ({dirtyStudentIds.size})</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('submit')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Final Submit &amp; Lock</span>
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>Submitted &amp; Locked (Contact Admin to Unlock)</span>
            </div>
          )}
        </div>

        {/* Candidate List with Rule-Scoped Pickers */}
        {rules.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-amber-300">
            No active Major-wise eligibility rules configured yet by Admin for{' '}
            <strong>{formatAssignedMajorCodes(form)}</strong> ({form.session} • {form.semester}).
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">
            No candidates found matching your filter under {formatAssignedMajorCodes(form)}.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredStudents.map((std, idx) => {
              const locked =
                std.subjectUpdateStatus === 'submitted' ||
                std.subjectUpdateStatus === 'verified';
              const stdAllocs = allocMap[std.id] || {};
              const studentRules = rules.filter(
                (r) => r.majorSubjectCode.toUpperCase() === std.majorSubjectCode.toUpperCase()
              );
              return (
                <div
                  key={std.id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono text-slate-500">#{idx + 1}</span>
                        <span className="font-mono font-bold text-sm text-blue-400 tabular-nums">
                          {std.rollNumber}
                        </span>
                        <span className="font-bold text-sm text-slate-100">
                          {std.studentName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
                          MJC: {std.majorSubjectCode}
                        </span>
                      </div>
                      {std.fatherName && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Father: {std.fatherName}
                        </p>
                      )}
                    </div>

                    <span
                      className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase w-fit ${
                        locked
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : std.subjectUpdateStatus === 'draft'
                          ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {locked ? 'Confirmed & Locked' : std.subjectUpdateStatus}
                    </span>
                  </div>

                  {studentRules.length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs">
                      No active eligibility rules configured by Admin for Major{' '}
                      <strong>{std.majorSubjectCode}</strong>.
                    </div>
                  ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {studentRules.map((rule) => {
                      const chosen = stdAllocs[rule.subjectType] || [];
                      const valid =
                        chosen.length >= rule.minSelect && chosen.length <= rule.maxSelect;
                      return (
                        <div
                          key={rule.id}
                          className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-200">
                              {rule.subjectType} ({rule.minSelect}-{rule.maxSelect})
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold ${
                                valid ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {chosen.length}/{rule.maxSelect}
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            {rule.allowedSubjects.map((subj) => {
                              const isChecked = chosen.some(
                                (c) =>
                                  c.subjectCode.toUpperCase() ===
                                  subj.subjectCode.toUpperCase()
                              );
                              return (
                                <button
                                  key={subj.subjectId}
                                  type="button"
                                  disabled={locked}
                                  onClick={() => toggleSubject(std.id, rule, subj)}
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs transition-colors ${
                                    isChecked
                                      ? 'bg-blue-600/20 border-blue-500/50 text-slate-100'
                                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                                  } disabled:opacity-70`}
                                >
                                  <span className="truncate">
                                    <span className="font-mono font-bold text-blue-400 mr-1">
                                      {subj.subjectCode}
                                    </span>
                                    {subj.subjectName}
                                  </span>
                                  {isChecked && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
