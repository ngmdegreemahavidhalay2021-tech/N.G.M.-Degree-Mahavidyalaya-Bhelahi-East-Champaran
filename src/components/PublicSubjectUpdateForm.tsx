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
  Clock,
  X,
  AlertTriangle,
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
  isAdminPreview?: boolean;
}

type StudentFilterStatus = 'ALL' | 'pending' | 'incomplete' | 'saved' | 'locked';

const getRuleChosenList = (
  stdAllocs: Record<string, NepSubjectSelectionItem[]> | undefined,
  subjectType: string
): NepSubjectSelectionItem[] => {
  if (!stdAllocs) return [];
  const target = subjectType.toUpperCase();
  if (Array.isArray(stdAllocs[subjectType])) return stdAllocs[subjectType];
  const matchedKey = Object.keys(stdAllocs).find((k) => k.toUpperCase() === target);
  return matchedKey && Array.isArray(stdAllocs[matchedKey]) ? stdAllocs[matchedKey] : [];
};

const getRuleKey = (
  stdAllocs: Record<string, NepSubjectSelectionItem[]> | undefined,
  subjectType: string
): string => {
  if (!stdAllocs) return subjectType;
  const target = subjectType.toUpperCase();
  const matchedKey = Object.keys(stdAllocs).find((k) => k.toUpperCase() === target);
  return matchedKey || subjectType;
};

const isStudentLocked = (std: NepStudentEnrollment) =>
  std.subjectUpdateStatus === 'submitted' || std.subjectUpdateStatus === 'verified';

export const PublicSubjectUpdateForm: React.FC<PublicSubjectUpdateFormProps> = ({
  token,
  collegeName,
  onExit,
  isAdminPreview = false,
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
  const [statusFilter, setStatusFilter] = useState<StudentFilterStatus>('ALL');
  const [saving, setSaving] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [highlightedStudentId, setHighlightedStudentId] = useState<string | null>(null);
  const [showMissingHighlights, setShowMissingHighlights] = useState(false);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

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
        const cloned: Record<string, NepSubjectSelectionItem[]> = {};
        Object.entries(s.selectedSubjects || {}).forEach(([k, list]) => {
          cloned[k] = Array.isArray(list) ? list.map((item) => ({ ...item })) : [];
        });
        initialMap[s.id] = cloned;
      });
      setAllocMap(initialMap);
      setDirtyStudentIds(new Set());
      setShowMissingHighlights(false);
    } catch (err: any) {
      setError(err.message || 'This Subject Update link is invalid, expired, or revoked.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortal();
  }, [token]);

  const getEditableRulesForStudent = (std: NepStudentEnrollment) =>
    rules.filter(
      (r) =>
        r.majorSubjectCode.toUpperCase() === std.majorSubjectCode.toUpperCase() &&
        r.subjectType.toUpperCase() !== 'MJC'
    );

  const getStudentValidation = (std: NepStudentEnrollment) => {
    const locked = isStudentLocked(std);
    const stdAllocs = allocMap[std.id] || {};
    const editableRules = getEditableRulesForStudent(std);
    const missingRules = editableRules.filter((rule) => {
      const chosen = getRuleChosenList(stdAllocs, rule.subjectType);
      return rule.minSelect > 0 && chosen.length < rule.minSelect;
    });
    const overLimitRules = editableRules.filter((rule) => {
      const chosen = getRuleChosenList(stdAllocs, rule.subjectType);
      return chosen.length > rule.maxSelect;
    });
    const hasAnySelection = editableRules.some(
      (rule) => getRuleChosenList(stdAllocs, rule.subjectType).length > 0
    );
    const isDirty = dirtyStudentIds.has(std.id);
    const isComplete =
      editableRules.length > 0 && missingRules.length === 0 && overLimitRules.length === 0;

    let displayStatus: 'locked' | 'saved' | 'unsaved' | 'incomplete' | 'pending' = 'pending';
    if (locked) {
      displayStatus = 'locked';
    } else if (isDirty && !isComplete) {
      displayStatus = 'incomplete';
    } else if (isDirty && isComplete) {
      displayStatus = 'unsaved';
    } else if (missingRules.length > 0) {
      displayStatus =
        hasAnySelection || std.subjectUpdateStatus === 'draft' ? 'incomplete' : 'pending';
    } else if (std.subjectUpdateStatus === 'draft' || hasAnySelection) {
      displayStatus = 'saved';
    } else {
      displayStatus = 'pending';
    }

    return {
      locked,
      editableRules,
      missingRules,
      overLimitRules,
      hasAnySelection,
      isDirty,
      isComplete,
      displayStatus,
    };
  };

  const setSingleSlotSubject = (
    studentId: string,
    rule: NepEligibilityRule,
    selectedCode: string
  ) => {
    if (rule.subjectType.toUpperCase() === 'MJC') return;
    setAllocMap((prev) => {
      const stdAllocs = { ...(prev[studentId] || {}) };
      const key = getRuleKey(stdAllocs, rule.subjectType);
      if (!selectedCode) {
        stdAllocs[key] = [];
        return { ...prev, [studentId]: stdAllocs };
      }
      const allowed = rule.allowedSubjects.find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      const existing = getRuleChosenList(stdAllocs, rule.subjectType).find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      const chosen = allowed || existing;
      if (!chosen) return prev;
      stdAllocs[key] = [
        {
          subjectId: chosen.subjectId,
          subjectCode: chosen.subjectCode,
          subjectName: chosen.subjectName,
          subjectType: rule.subjectType,
        },
      ];
      return { ...prev, [studentId]: stdAllocs };
    });
    setDirtyStudentIds((prev) => new Set(prev).add(studentId));
    setActionMsg(null);
  };

  const addMultiSlotSubject = (
    studentId: string,
    rule: NepEligibilityRule,
    selectedCode: string
  ) => {
    if (!selectedCode || rule.subjectType.toUpperCase() === 'MJC') return;
    setAllocMap((prev) => {
      const stdAllocs = { ...(prev[studentId] || {}) };
      const key = getRuleKey(stdAllocs, rule.subjectType);
      const current = getRuleChosenList(stdAllocs, rule.subjectType);
      if (current.length >= rule.maxSelect) return prev;
      if (current.some((c) => c.subjectCode.toUpperCase() === selectedCode.toUpperCase())) {
        return prev;
      }
      const allowed = rule.allowedSubjects.find(
        (s) => s.subjectCode.toUpperCase() === selectedCode.toUpperCase()
      );
      if (!allowed) return prev;
      stdAllocs[key] = [
        ...current,
        {
          subjectId: allowed.subjectId,
          subjectCode: allowed.subjectCode,
          subjectName: allowed.subjectName,
          subjectType: rule.subjectType,
        },
      ];
      return { ...prev, [studentId]: stdAllocs };
    });
    setDirtyStudentIds((prev) => new Set(prev).add(studentId));
    setActionMsg(null);
  };

  const removeMultiSlotSubject = (
    studentId: string,
    rule: NepEligibilityRule,
    subjectCode: string
  ) => {
    if (rule.subjectType.toUpperCase() === 'MJC') return;
    setAllocMap((prev) => {
      const stdAllocs = { ...(prev[studentId] || {}) };
      const key = getRuleKey(stdAllocs, rule.subjectType);
      const current = getRuleChosenList(stdAllocs, rule.subjectType);
      stdAllocs[key] = current.filter(
        (c) => c.subjectCode.toUpperCase() !== subjectCode.toUpperCase()
      );
      return { ...prev, [studentId]: stdAllocs };
    });
    setDirtyStudentIds((prev) => new Set(prev).add(studentId));
    setActionMsg(null);
  };

  const buildSanitizedAllocations = (std: NepStudentEnrollment) => {
    const out: Record<string, NepSubjectSelectionItem[]> = {};
    const current = allocMap[std.id] || {};
    Object.entries(current).forEach(([k, items]) => {
      if (k.toUpperCase() === 'MJC') return;
      if (Array.isArray(items) && items.length > 0) {
        out[k] = items;
      }
    });
    // Always preserve locked MJC from student master record (Excel upload)
    const originalMjc = getRuleChosenList(std.selectedSubjects, 'MJC');
    if (originalMjc.length > 0) {
      out.MJC = originalMjc.map((m) => ({
        ...m,
        subjectType: 'MJC',
      }));
    } else if (std.majorSubjectCode) {
      out.MJC = [
        {
          subjectType: 'MJC',
          subjectId: std.majorSubjectId,
          subjectCode: std.majorSubjectCode,
          subjectName: std.majorSubjectName,
        },
      ];
    }
    return out;
  };

  const scrollToStudent = (studentId: string) => {
    setHighlightedStudentId(studentId);
    setTimeout(() => {
      const el = cardRefs.current[studentId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    setTimeout(() => {
      setHighlightedStudentId((prev) => (prev === studentId ? null : prev));
    }, 4500);
  };

  const handleSave = async (actionMode: 'draft' | 'submit') => {
    const unlockedStudents = students.filter((s) => !isStudentLocked(s));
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

    if (actionMode === 'submit') {
      const missingRuleStudents = targetStudents.filter(
        (s) => getEditableRulesForStudent(s).length === 0
      );
      if (missingRuleStudents.length > 0) {
        setShowMissingHighlights(true);
        setActionMsg({
          type: 'err',
          text: `Cannot submit: ${missingRuleStudents.length} student(s) have no active subject eligibility rules configured by Admin (e.g., Major ${missingRuleStudents[0].majorSubjectCode}).`,
        });
        scrollToStudent(missingRuleStudents[0].id);
        return;
      }

      const incompleteList = targetStudents
        .map((s) => ({ student: s, info: getStudentValidation(s) }))
        .filter((x) => x.info.missingRules.length > 0 || x.info.overLimitRules.length > 0);

      if (incompleteList.length > 0) {
        const first = incompleteList[0];
        const missingNames = first.info.missingRules.map((r) => r.subjectType).join(', ');
        setShowMissingHighlights(true);
        setStatusFilter('incomplete');
        setActionMsg({
          type: 'err',
          text: `Cannot Final Submit: ${incompleteList.length} student(s) still have blank required subject(s). First: Roll ${first.student.rollNumber} (${missingNames || 'invalid count'}). Please choose all required subjects from dropdown first.`,
        });
        scrollToStudent(first.student.id);
        return;
      }
    }

    try {
      setSaving(true);
      setActionMsg(null);
      const res = await savePublicSubjectUpdateByToken(
        token,
        actionMode,
        targetStudents.map((s) => ({
          nepEnrollmentId: s.id,
          allocations: buildSanitizedAllocations(s),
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

  const statusCounts = useMemo(() => {
    let locked = 0;
    let saved = 0;
    let unsaved = 0;
    let incomplete = 0;
    let pending = 0;
    let anyMissing = 0;

    students.forEach((s) => {
      const info = getStudentValidation(s);
      if (info.locked) {
        locked += 1;
      } else {
        if (info.missingRules.length > 0) anyMissing += 1;
        if (info.displayStatus === 'saved') saved += 1;
        else if (info.displayStatus === 'unsaved') unsaved += 1;
        else if (info.displayStatus === 'incomplete') incomplete += 1;
        else pending += 1;
      }
    });

    return {
      total: students.length,
      locked,
      saved,
      unsaved,
      incomplete,
      pending,
      anyMissing,
      remaining: students.length - locked,
    };
  }, [students, rules, allocMap, dirtyStudentIds]);

  const filteredStudents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return students.filter((s) => {
      if (majorFilter !== 'ALL' && s.majorSubjectCode.toUpperCase() !== majorFilter.toUpperCase()) {
        return false;
      }
      if (statusFilter !== 'ALL') {
        const info = getStudentValidation(s);
        if (statusFilter === 'locked' && !info.locked) return false;
        if (statusFilter === 'saved' && (info.locked || (info.displayStatus !== 'saved' && info.displayStatus !== 'unsaved'))) return false;
        if (statusFilter === 'pending' && info.displayStatus !== 'pending') return false;
        if (statusFilter === 'incomplete' && (info.locked || info.missingRules.length === 0)) return false;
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
  }, [students, searchTerm, statusFilter, majorFilter, rules, allocMap, dirtyStudentIds]);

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

  const allLocked = students.length > 0 && statusCounts.remaining === 0;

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
              <span className="text-emerald-400 font-bold">{statusCounts.locked}</span> /{' '}
              {statusCounts.total} Locked
            </div>
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
            >
              {isAdminPreview && <ArrowLeft className="w-3.5 h-3.5" />}
              <span>{isAdminPreview ? 'Back to Admin' : 'Close Portal'}</span>
            </button>
          </div>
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
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Total</span>
            <span className="text-lg font-bold font-mono text-slate-100 tabular-nums">
              {statusCounts.total}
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
              {statusCounts.saved + statusCounts.unsaved}
            </span>
            {statusCounts.unsaved > 0 && (
              <span className="text-[10px] text-indigo-300 ml-1.5 font-semibold">
                ({statusCounts.unsaved} unsaved)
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
              {statusCounts.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('incomplete')}
            className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
              statusFilter === 'incomplete'
                ? 'bg-rose-500/15 border-rose-500/50'
                : 'bg-slate-900 border-slate-800 hover:border-rose-500/30'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-rose-400 block">Incomplete</span>
            <span className="text-lg font-bold font-mono text-rose-300 tabular-nums">
              {statusCounts.anyMissing}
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
              {statusCounts.locked}
            </span>
          </button>
        </div>

        {/* Helpful rule summary banner */}
        <div className="px-4 py-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-xs text-indigo-200 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
          <span>
            <strong>MJC</strong> subject is locked from the uploaded Excel. Previously uploaded subjects appear pre-selected; choose any remaining blank subject(s) from the dropdown below.
          </span>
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
              onChange={(e) => setStatusFilter(e.target.value as StudentFilterStatus)}
              className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
            >
              <option value="ALL">All Candidates ({statusCounts.total})</option>
              <option value="pending">Pending ({statusCounts.pending})</option>
              <option value="incomplete">Incomplete ({statusCounts.anyMissing})</option>
              <option value="saved">Saved / Draft ({statusCounts.saved + statusCounts.unsaved})</option>
              <option value="locked">Locked ({statusCounts.locked})</option>
            </select>
          </div>

          {!allLocked ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('draft')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Draft ({dirtyStudentIds.size})</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('submit')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25 disabled:opacity-50 cursor-pointer"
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

        {/* Candidate List with Locked MJC + Pre-selected Chips + Dropdown Pickers */}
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
              const info = getStudentValidation(std);
              const { locked, editableRules, missingRules, displayStatus } = info;
              const stdAllocs = allocMap[std.id] || {};
              const isHighlighted = highlightedStudentId === std.id;
              const mjcItems = getRuleChosenList(std.selectedSubjects, 'MJC');
              const mjcLabel =
                mjcItems.length > 0
                  ? `${mjcItems[0].subjectName} (${mjcItems[0].subjectCode})`
                  : `${std.majorSubjectName} (${std.majorSubjectCode})`;

              return (
                <div
                  key={std.id}
                  ref={(el) => {
                    cardRefs.current[std.id] = el;
                  }}
                  className={`bg-slate-900 border rounded-2xl p-4 sm:p-5 space-y-3 transition-colors ${
                    isHighlighted
                      ? 'border-rose-500 ring-2 ring-rose-500/30'
                      : showMissingHighlights && !locked && missingRules.length > 0
                      ? 'border-amber-500/50'
                      : 'border-slate-800'
                  }`}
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
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
                          <Lock className="w-2.5 h-2.5" />
                          MJC: {std.majorSubjectCode}
                        </span>
                      </div>
                      {std.fatherName && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Father: {std.fatherName}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {!locked && missingRules.length > 0 && (
                        <span className="text-[10px] font-semibold text-rose-300">
                          Missing: {missingRules.map((r) => r.subjectType).join(', ')}
                        </span>
                      )}
                      {displayStatus === 'locked' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <Lock className="w-3 h-3" />
                          Locked
                        </span>
                      )}
                      {displayStatus === 'saved' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          <CheckCircle2 className="w-3 h-3" />
                          Saved
                        </span>
                      )}
                      {displayStatus === 'unsaved' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                          <Save className="w-3 h-3" />
                          Unsaved
                        </span>
                      )}
                      {displayStatus === 'incomplete' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          <AlertTriangle className="w-3 h-3" />
                          Incomplete
                        </span>
                      )}
                      {displayStatus === 'pending' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <Clock className="w-3 h-3" />
                          Pending
                        </span>
                      )}
                    </div>
                  </div>

                  {editableRules.length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs">
                      No active eligibility rules configured by Admin for Major{' '}
                      <strong>{std.majorSubjectCode}</strong>.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {/* Locked MJC Card */}
                      <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/30 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-indigo-200 flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 text-indigo-300" />
                            MJC (Major)
                          </span>
                          <span className="text-[10px] font-bold uppercase text-indigo-300">
                            Locked
                          </span>
                        </div>
                        <div className="px-2.5 py-2 rounded-lg bg-slate-950/80 border border-indigo-500/25 text-xs text-slate-100 font-semibold">
                          {mjcLabel}
                        </div>
                        <p className="text-[10px] text-indigo-300/80">
                          Fixed from uploaded Excel. Cannot be changed.
                        </p>
                      </div>

                      {/* Editable Non-MJC Subject Categories */}
                      {editableRules.map((rule) => {
                        const chosen = getRuleChosenList(stdAllocs, rule.subjectType);
                        const isValidCount =
                          chosen.length >= rule.minSelect && chosen.length <= rule.maxSelect;
                        const isMissingRequired =
                          rule.minSelect > 0 && chosen.length < rule.minSelect;
                        const remainingSlots = Math.max(0, rule.maxSelect - chosen.length);
                        const availableForDropdown = rule.allowedSubjects.filter(
                          (subj) =>
                            !chosen.some(
                              (c) =>
                                c.subjectCode.toUpperCase() === subj.subjectCode.toUpperCase()
                            )
                        );
                        const currentSingle = chosen[0] || null;
                        const singleOptions =
                          currentSingle &&
                          !rule.allowedSubjects.some(
                            (a) =>
                              a.subjectCode.toUpperCase() ===
                              currentSingle.subjectCode.toUpperCase()
                          )
                            ? [currentSingle, ...rule.allowedSubjects]
                            : rule.allowedSubjects;

                        return (
                          <div
                            key={rule.id}
                            className={`p-3 rounded-xl border space-y-2.5 ${
                              isMissingRequired && !locked
                                ? showMissingHighlights
                                  ? 'bg-rose-950/20 border-rose-500/50'
                                  : 'bg-amber-950/10 border-amber-500/35'
                                : 'bg-slate-950/70 border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-200">
                                {rule.subjectType}{' '}
                                <span className="text-slate-400 font-normal">
                                  ({rule.minSelect === rule.maxSelect
                                    ? `Select ${rule.minSelect}`
                                    : `${rule.minSelect}-${rule.maxSelect}`})
                                </span>
                              </span>
                              <span
                                className={`text-[10px] font-mono font-bold ${
                                  isValidCount ? 'text-emerald-400' : 'text-amber-400'
                                }`}
                              >
                                {chosen.length}/{rule.maxSelect}
                              </span>
                            </div>

                            {rule.maxSelect === 1 ? (
                              <div className="space-y-2">
                                {currentSingle ? (
                                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-blue-600/15 border border-blue-500/40 text-xs text-slate-100">
                                    <span className="truncate">
                                      <span className="font-mono font-bold text-blue-300 mr-1.5">
                                        {currentSingle.subjectCode}
                                      </span>
                                      {currentSingle.subjectName}
                                    </span>
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 shrink-0">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Selected
                                    </span>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>Not selected — choose below</span>
                                  </div>
                                )}

                                {!locked && (
                                  <select
                                    value={currentSingle ? currentSingle.subjectCode : ''}
                                    onChange={(e) =>
                                      setSingleSlotSubject(std.id, rule, e.target.value)
                                    }
                                    className={`w-full px-2.5 py-2 rounded-lg bg-slate-900 border text-xs text-slate-100 ${
                                      isMissingRequired
                                        ? showMissingHighlights
                                          ? 'border-rose-500'
                                          : 'border-amber-500/60'
                                        : 'border-slate-700'
                                    }`}
                                  >
                                    <option value="">
                                      -- Choose {rule.subjectType} Subject --
                                    </option>
                                    {singleOptions.map((subj) => (
                                      <option key={subj.subjectCode} value={subj.subjectCode}>
                                        {subj.subjectCode} — {subj.subjectName}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {chosen.length > 0 && (
                                  <div className="space-y-1.5">
                                    {chosen.map((item) => (
                                      <div
                                        key={item.subjectCode}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-blue-600/15 border border-blue-500/40 text-xs text-slate-100"
                                      >
                                        <span className="truncate">
                                          <span className="font-mono font-bold text-blue-300 mr-1.5">
                                            {item.subjectCode}
                                          </span>
                                          {item.subjectName}
                                        </span>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                                          {!locked && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                removeMultiSlotSubject(
                                                  std.id,
                                                  rule,
                                                  item.subjectCode
                                                )
                                              }
                                              className="text-slate-400 hover:text-rose-300 cursor-pointer"
                                              title={`Remove ${item.subjectCode}`}
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {!locked &&
                                  remainingSlots > 0 &&
                                  Array.from({ length: remainingSlots }).map((_, slotIdx) => {
                                    const slotRequired = chosen.length + slotIdx < rule.minSelect;
                                    return (
                                      <select
                                        key={`slot_${slotIdx}`}
                                        value=""
                                        onChange={(e) =>
                                          addMultiSlotSubject(std.id, rule, e.target.value)
                                        }
                                        className={`w-full px-2.5 py-2 rounded-lg bg-slate-900 border text-xs text-slate-100 ${
                                          slotRequired
                                            ? showMissingHighlights
                                              ? 'border-rose-500'
                                              : 'border-amber-500/60'
                                            : 'border-slate-700'
                                        }`}
                                      >
                                        <option value="">
                                          -- Choose {rule.subjectType} Subject #{chosen.length + slotIdx + 1}{' '}
                                          {slotRequired ? '(Required)' : '(Optional)'} --
                                        </option>
                                        {availableForDropdown.map((subj) => (
                                          <option key={subj.subjectCode} value={subj.subjectCode}>
                                            {subj.subjectCode} — {subj.subjectName}
                                          </option>
                                        ))}
                                      </select>
                                    );
                                  })}

                                {chosen.length === 0 && locked && (
                                  <p className="text-[11px] text-slate-500">None selected</p>
                                )}
                              </div>
                            )}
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
