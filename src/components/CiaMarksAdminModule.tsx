import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Plus,
  Copy,
  Check,
  ExternalLink,
  Unlock,
  Ban,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Save,
  Send,
  FileSpreadsheet,
  Upload,
  Lock,
  X,
  RefreshCw,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  AssignedMajorSummary,
  CiaForm,
  Department,
  MajorIncharge,
  MasterSubject,
} from '../types';
import { getAcademicSemesters, getAcademicSessions } from '../services/collegeService';
import { getMajorIncharges, getMasterSubjects } from '../services/nepService';
import {
  CiaPortalPayload,
  ParsedCiaImportRow,
  exportCiaMarksExcel,
  getCiaFormDetailsAdmin,
  getCiaForms,
  parseCiaImportExcelFile,
  saveCiaForm,
  saveCiaMarksAdmin,
  unlockCiaFormAdmin,
} from '../services/ciaService';
import {
  MultiMajorPicker,
  formatAssignedMajorCodes,
  getFormAssignedMajors,
} from './MultiMajorPicker';

interface CiaMarksAdminModuleProps {
  departments: Department[];
  collegeName: string;
  onOpenPublicPreview: (token: string) => void;
}

interface MarkCellDraft {
  marks: string;
  isPresent: boolean;
  remarks: string;
}

export const CiaMarksAdminModule: React.FC<CiaMarksAdminModuleProps> = ({
  departments,
  collegeName,
  onOpenPublicPreview,
}) => {
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [incharges, setIncharges] = useState<MajorIncharge[]>([]);
  const [forms, setForms] = useState<CiaForm[]>([]);
  const [selectedFormId, setSelectedFormId] = useState('');
  const [portalPayload, setPortalPayload] = useState<CiaPortalPayload | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedFormId, setCopiedFormId] = useState<string | null>(null);

  // Marks sheet input state keyed by `${rollNumber}__${subjectCode}`
  const [cellMap, setCellMap] = useState<Record<string, MarkCellDraft>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [majorFilter, setMajorFilter] = useState<string>('ALL');
  const [gatingFilter, setGatingFilter] = useState<'ALL' | 'UNLOCKED' | 'LOCKED' | 'MISMATCH'>('ALL');
  const [savingMarks, setSavingMarks] = useState(false);

  // Create Form Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSession, setNewSession] = useState('');
  const [newSemester, setNewSemester] = useState('');
  const [newDepartmentId, setNewDepartmentId] = useState('');
  const [showAllDeptsInCreate, setShowAllDeptsInCreate] = useState(false);
  const [newMajorIds, setNewMajorIds] = useState<string[]>([]);
  const [newTargetSubjectCode, setNewTargetSubjectCode] = useState('');
  const [newMaxMarks, setNewMaxMarks] = useState(30);
  const [newMinPassing, setNewMinPassing] = useState(12);
  const [newAllowDecimals, setNewAllowDecimals] = useState(false);
  const [newInchargeId, setNewInchargeId] = useState('');
  const [newExpiresAt, setNewExpiresAt] = useState('');
  const [creatingForm, setCreatingForm] = useState(false);
  const [lastCreatedCiaLink, setLastCreatedCiaLink] = useState<{
    title: string;
    url: string;
    token: string;
  } | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);

  // Unlock reason modal
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');

  // Excel import preview
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedCiaImportRow[] | null>(null);

  const loadBase = async () => {
    try {
      setLoading(true);
      setError(null);
      const [sessRes, semRes, subjRes, incRes, formRes] = await Promise.allSettled([
        getAcademicSessions(),
        getAcademicSemesters(),
        getMasterSubjects(),
        getMajorIncharges(),
        getCiaForms(),
      ]);
      const errors: string[] = [];
      if (sessRes.status === 'fulfilled') {
        setSessions(sessRes.value);
        if (!newSession && sessRes.value.length > 0) {
          setNewSession((sessRes.value.find((s) => s.isActive) || sessRes.value[0]).sessionName);
        }
      } else {
        errors.push(sessRes.reason?.message || 'Failed to load sessions.');
      }
      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
        if (!newSemester && semRes.value.length > 0) {
          setNewSemester(semRes.value[0].semesterName);
        }
      } else {
        errors.push(semRes.reason?.message || 'Failed to load semesters.');
      }
      if (subjRes.status === 'fulfilled') setMasterSubjects(subjRes.value);
      else errors.push(subjRes.reason?.message || 'Failed to load Central Subject Master.');
      if (incRes.status === 'fulfilled') setIncharges(incRes.value);
      else errors.push(incRes.reason?.message || 'Failed to load Major Incharges.');
      if (formRes.status === 'fulfilled') {
        setForms(formRes.value);
        if (formRes.value.length > 0 && !formRes.value.some((f) => f.id === selectedFormId)) {
          setSelectedFormId(formRes.value[0].id);
        }
      } else {
        errors.push(formRes.reason?.message || 'Failed to load CIA forms.');
      }
      if (errors.length > 0) setError(errors.join(' '));
    } catch (err: any) {
      setError(err.message || 'Failed to load CIA Marks module.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBase();
  }, []);

  const loadFormDetails = async (formId: string) => {
    if (!formId) {
      setPortalPayload(null);
      return;
    }
    try {
      setLoadingSheet(true);
      const payload = await getCiaFormDetailsAdmin(formId);
      setPortalPayload(payload);

      const initial: Record<string, MarkCellDraft> = {};
      (payload.marks || []).forEach((m) => {
        const key = `${m.rollNumber.toUpperCase()}__${m.subjectCode.toUpperCase()}`;
        initial[key] = {
          marks: m.isPresent && m.marksObtained !== null ? String(m.marksObtained) : '',
          isPresent: m.isPresent,
          remarks: m.remarks || '',
        };
      });
      setCellMap(initial);
    } catch (err: any) {
      setError(err.message || 'Failed to load CIA marks sheet.');
    } finally {
      setLoadingSheet(false);
    }
  };

  useEffect(() => {
    setMajorFilter('ALL');
    if (selectedFormId) {
      loadFormDetails(selectedFormId);
    }
  }, [selectedFormId]);

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC' && s.isActive !== false
      ),
    [masterSubjects]
  );

  const mjcCountByDept = useMemo(() => {
    const counts = new Map<string, number>();
    majorSubjects.forEach((m) => {
      if (!m.departmentId) return;
      counts.set(m.departmentId, (counts.get(m.departmentId) || 0) + 1);
    });
    return counts;
  }, [majorSubjects]);

  const pickerMajorSubjects = useMemo(() => {
    if (!newDepartmentId || showAllDeptsInCreate) return majorSubjects;
    return majorSubjects.filter((m) => m.departmentId === newDepartmentId);
  }, [majorSubjects, newDepartmentId, showAllDeptsInCreate]);

  const applyDepartmentSelection = (deptId: string) => {
    setNewDepartmentId(deptId);
    setShowAllDeptsInCreate(false);
    if (deptId) {
      const deptMajors = majorSubjects.filter((m) => m.departmentId === deptId);
      setNewMajorIds(deptMajors.map((m) => m.id));
    }
  };

  const selectedForm = portalPayload?.form || forms.find((f) => f.id === selectedFormId) || null;
  const selectedFormMajors = useMemo(
    () => (selectedForm ? getFormAssignedMajors(selectedForm) : []),
    [selectedForm]
  );

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenMajors = majorSubjects.filter((m) => newMajorIds.includes(m.id));
    if (chosenMajors.length === 0) {
      setError('Select at least one Major Subject (MJC) for the CIA form.');
      return;
    }
    const primaryMajor = chosenMajors[0];
    const selectedDept = departments.find((d) => d.id === newDepartmentId);
    const deptDisplayName = selectedDept
      ? selectedDept.code
        ? `${selectedDept.code} — ${selectedDept.name}`
        : selectedDept.name
      : '';
    const assignedMajors: AssignedMajorSummary[] = chosenMajors.map((m) => ({
      majorSubjectId: m.id,
      majorSubjectCode: m.subjectCode,
      majorSubjectName: m.subjectName,
      departmentId: m.departmentId || undefined,
      departmentName: m.departmentName || undefined,
    }));
    const defaultTitle = selectedDept
      ? `CIA Marks — ${deptDisplayName} • ${newSemester}`
      : chosenMajors.length === 1
        ? `CIA Marks — ${primaryMajor.subjectName} (${primaryMajor.subjectCode}) • ${newSemester}`
        : `CIA Marks — ${chosenMajors.map((m) => m.subjectCode).join(', ')} • ${newSemester}`;
    const targetSubj = masterSubjects.find(
      (s) => s.subjectCode.toUpperCase() === newTargetSubjectCode.toUpperCase()
    );
    const inc = incharges.find((i) => i.id === newInchargeId);

    try {
      setCreatingForm(true);
      setError(null);
      const created = await saveCiaForm({
        title: newTitle.trim() || defaultTitle,
        session: newSession,
        semester: newSemester,
        departmentId: selectedDept?.id || primaryMajor.departmentId || '',
        departmentName: selectedDept?.name || primaryMajor.departmentName || '',
        majorSubjectId: primaryMajor.id,
        majorSubjectCode: primaryMajor.subjectCode,
        majorSubjectName: primaryMajor.subjectName,
        assignedMajors,
        targetSubjectCode: targetSubj?.subjectCode || undefined,
        targetSubjectName: targetSubj?.subjectName || undefined,
        subjectType: targetSubj?.subjectType || undefined,
        maxMarks: Number(newMaxMarks),
        minPassingMarks: Number(newMinPassing),
        allowDecimals: newAllowDecimals,
        inchargeId: inc?.id,
        inchargeName: inc?.inchargeName || 'Admin Managed',
        isActive: true,
        tokenExpiresAt: newExpiresAt
          ? new Date(`${newExpiresAt}T23:59:59`).toISOString()
          : undefined,
      });
      const shareUrl = `${window.location.origin}/?mode=cia&token=${encodeURIComponent(
        created.accessToken
      )}`;
      setShowCreateModal(false);
      setNewTitle('');
      setNewInchargeId('');
      setLastCreatedCiaLink({
        title: created.title,
        url: shareUrl,
        token: created.accessToken,
      });
      setCopiedBanner(false);
      setSuccessMsg(`Created CIA Form "${created.title}".`);
      await loadBase();
      setSelectedFormId(created.id);
    } catch (err: any) {
      setError(err.message || 'Failed to create CIA Form.');
    } finally {
      setCreatingForm(false);
    }
  };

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
  };

  const collectGatedEntries = () => {
    if (!portalPayload || !selectedForm) return [];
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

    for (const std of portalPayload.students) {
      const gate = portalPayload.gatingByStudent[std.id];
      if (!gate?.isSubjectUpdateSubmitted) continue;

      for (const subj of gate.confirmedSubjects) {
        if (
          selectedForm.targetSubjectCode &&
          subj.subjectCode.toUpperCase() !== selectedForm.targetSubjectCode.toUpperCase()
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
    return entries;
  };

  const handleSaveMarks = async (finalSubmit: boolean) => {
    if (!selectedForm) return;
    const entries = collectGatedEntries();
    if (entries.length === 0) {
      setError('Enter marks or mark absent on at least one Subject-Update-confirmed entry.');
      return;
    }

    try {
      setSavingMarks(true);
      setError(null);
      const res = await saveCiaMarksAdmin(selectedForm.id, entries, finalSubmit);
      const rejText =
        res.rejectedCount > 0
          ? ` ${res.rejectedCount} entry rejected (${res.rejectedReasons[0]}).`
          : '';
      setSuccessMsg(
        `${finalSubmit ? 'Final submitted & locked' : 'Saved draft for'} ${res.savedCount} CIA mark record(s).${rejText}`
      );
      await loadFormDetails(selectedForm.id);
    } catch (err: any) {
      setError(err.message || 'Failed to save CIA marks.');
    } finally {
      setSavingMarks(false);
    }
  };

  const handleConfirmUnlock = async () => {
    if (!selectedForm) return;
    try {
      await unlockCiaFormAdmin(
        selectedForm.id,
        unlockReason.trim() || 'Admin unlocked CIA form for correction'
      );
      setShowUnlockModal(false);
      setUnlockReason('');
      setSuccessMsg(`Unlocked CIA Form "${selectedForm.title}".`);
      await loadFormDetails(selectedForm.id);
    } catch (err: any) {
      setError(err.message || 'Failed to unlock CIA form.');
    }
  };

  const handleToggleRevoke = async () => {
    if (!selectedForm) return;
    const currentlyActive = selectedForm.isActive && !selectedForm.isRevoked;
    try {
      await saveCiaForm({
        ...selectedForm,
        isActive: !currentlyActive,
        isRevoked: currentlyActive,
      });
      setSuccessMsg(
        `${currentlyActive ? 'Deactivated' : 'Reactivated'} CIA portal link.`
      );
      await loadFormDetails(selectedForm.id);
    } catch (err: any) {
      setError(err.message || 'Failed to toggle CIA form status.');
    }
  };

  const handleFileImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !portalPayload || !selectedForm) return;
    e.target.value = '';
    try {
      const parsed = await parseCiaImportExcelFile(
        file,
        selectedForm,
        portalPayload.students,
        portalPayload.gatingByStudent
      );
      setImportPreview(parsed);
    } catch (err: any) {
      setError(err.message || 'Failed to read Excel file.');
    }
  };

  const applyValidImportRows = () => {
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
    setSuccessMsg(
      `Loaded ${validRows.length} validated row(s) into CIA sheet. Click Save Draft or Final Submit to persist.`
    );
  };

  const filteredStudents = useMemo(() => {
    if (!portalPayload) return [];
    const q = searchTerm.trim().toLowerCase();
    return portalPayload.students.filter((std) => {
      if (majorFilter !== 'ALL' && std.majorSubjectCode.toUpperCase() !== majorFilter.toUpperCase()) {
        return false;
      }
      const gate = portalPayload.gatingByStudent[std.id];
      const isUnlocked = Boolean(gate?.isSubjectUpdateSubmitted);
      const hasMismatch = portalPayload.marks.some(
        (m) => m.rollNumber === std.rollNumber && m.subjectMismatchFlag
      );
      if (gatingFilter === 'UNLOCKED' && !isUnlocked) return false;
      if (gatingFilter === 'LOCKED' && isUnlocked) return false;
      if (gatingFilter === 'MISMATCH' && !hasMismatch) return false;
      if (q) {
        return (
          std.rollNumber.toLowerCase().includes(q) ||
          std.studentName.toLowerCase().includes(q) ||
          std.majorSubjectCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [portalPayload, searchTerm, gatingFilter, majorFilter]);

  const markMap = useMemo(() => {
    const map = new Map<string, (typeof portalPayload extends null ? never : NonNullable<typeof portalPayload>['marks'][number])>();
    portalPayload?.marks.forEach((m) => {
      map.set(`${m.rollNumber.toUpperCase()}__${m.subjectCode.toUpperCase()}`, m);
    });
    return map;
  }, [portalPayload]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-emerald-400" />
            <h2 className="text-xl font-bold text-slate-100">
              CIA Marks Entry (Continuous Internal Assessment)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Isolated CIA Marks module separate from Practical Marks. Enforces{' '}
            <span className="text-slate-200 font-semibold">
              strict subject-wise Subject Update gating
            </span>
            : unconfirmed papers display "Please fill Subject Update first." until confirmed.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            const defaultDept =
              departments.find((d) => (mjcCountByDept.get(d.id) || 0) > 0) || departments[0];
            if (defaultDept) {
              setNewDepartmentId(defaultDept.id);
              setShowAllDeptsInCreate(false);
              const deptMajors = majorSubjects.filter((m) => m.departmentId === defaultDept.id);
              setNewMajorIds(
                deptMajors.length > 0
                  ? deptMajors.map((m) => m.id)
                  : majorSubjects[0]
                    ? [majorSubjects[0].id]
                    : []
              );
            } else {
              setNewDepartmentId('');
              setShowAllDeptsInCreate(true);
              setNewMajorIds(majorSubjects[0] ? [majorSubjects[0].id] : []);
            }
            setNewInchargeId('');
            setShowCreateModal(true);
          }}
          disabled={majorSubjects.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New CIA Form</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadBase}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {lastCreatedCiaLink && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/40 shadow-lg space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Shareable CIA Marks Link Ready</span>
              </div>
              <p className="text-xs text-slate-200 font-semibold truncate">
                {lastCreatedCiaLink.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLastCreatedCiaLink(null)}
              className="text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
              aria-label="Dismiss shareable CIA link"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={lastCreatedCiaLink.url}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 px-3 py-2 bg-slate-950 border border-emerald-500/30 rounded-xl text-[11px] font-mono text-emerald-200"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(lastCreatedCiaLink.url);
                  setCopiedBanner(true);
                  setTimeout(() => setCopiedBanner(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                {copiedBanner ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedBanner ? 'Copied!' : 'Copy Link'}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenPublicPreview(lastCreatedCiaLink.token)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Incharge Portal</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Form Selector & Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex-1">
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Active CIA Assessment Form
            </label>
            <select
              value={selectedFormId}
              onChange={(e) => setSelectedFormId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100"
            >
              {forms.length === 0 ? (
                <option value="">No CIA forms created yet</option>
              ) : (
                forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title} — [MJC: {formatAssignedMajorCodes(f)} • FM: {f.maxMarks} • Pass: {f.minPassingMarks} •{' '}
                    {f.targetSubjectCode || 'All Confirmed Subjects'}]
                  </option>
                ))
              )}
            </select>
          </div>

          {selectedForm && (
            <div className="flex flex-wrap items-center gap-2 pt-3 lg:pt-5">
              <button
                type="button"
                onClick={() => {
                  const url = `${window.location.origin}/?mode=cia&token=${encodeURIComponent(selectedForm.accessToken)}`;
                  navigator.clipboard.writeText(url);
                  setCopiedFormId(selectedForm.id);
                  setTimeout(() => setCopiedFormId(null), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              >
                {copiedFormId === selectedForm.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-blue-400" />
                )}
                <span>{copiedFormId === selectedForm.id ? 'Copied CIA Link' : 'Copy CIA Link'}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenPublicPreview(selectedForm.accessToken)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Incharge Portal</span>
              </button>

              {selectedForm.isLocked && (
                <button
                  type="button"
                  onClick={() => setShowUnlockModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Unlock Submitted CIA</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleRevoke}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  selectedForm.isActive && !selectedForm.isRevoked
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>
                  {selectedForm.isActive && !selectedForm.isRevoked ? 'Revoke' : 'Reactivate'}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Marks Sheet + Excel Controls */}
      {selectedForm && portalPayload && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-60">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search roll or student name..."
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                />
              </div>

              {selectedFormMajors.length > 1 && (
                <select
                  value={majorFilter}
                  onChange={(e) => setMajorFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-indigo-500/40 rounded-lg text-xs text-indigo-200 font-semibold"
                >
                  <option value="ALL">All Allotted Majors ({selectedFormMajors.length})</option>
                  {selectedFormMajors.map((m) => (
                    <option key={m.majorSubjectCode} value={m.majorSubjectCode}>
                      {m.majorSubjectCode} — {m.majorSubjectName}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={gatingFilter}
                onChange={(e) => setGatingFilter(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
              >
                <option value="ALL">All Candidates ({portalPayload.students.length})</option>
                <option value="UNLOCKED">Subject Update Confirmed</option>
                <option value="LOCKED">Locked (Pending Subject Update)</option>
                <option value="MISMATCH">Subject Mismatch Alert</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportCiaMarksExcel(
                    selectedForm,
                    portalPayload.students,
                    portalPayload.marks,
                    portalPayload.gatingByStudent,
                    collegeName,
                    true
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-blue-400" />
                <span>Template Excel</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={selectedForm.isLocked}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-indigo-400" />
                <span>Import Excel</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileImportChange}
                className="hidden"
              />

              <button
                type="button"
                onClick={() =>
                  exportCiaMarksExcel(
                    selectedForm,
                    portalPayload.students,
                    portalPayload.marks,
                    portalPayload.gatingByStudent,
                    collegeName,
                    false
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Export Report</span>
              </button>

              {!selectedForm.isLocked && (
                <>
                  <button
                    type="button"
                    disabled={savingMarks}
                    onClick={() => handleSaveMarks(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Draft</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingMarks}
                    onClick={() => handleSaveMarks(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Submit &amp; Lock</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {selectedForm.isLocked && (
            <div className="px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                This CIA form is submitted and locked. Use "Unlock Submitted CIA" above to re-open editing.
              </span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                <tr>
                  <th className="py-3 px-4">Roll No</th>
                  <th className="py-3 px-4">Candidate</th>
                  <th className="py-3 px-4">Subject Paper (Subject-Update Gated)</th>
                  <th className="py-3 px-4 text-center w-24">Attendance</th>
                  <th className="py-3 px-4 text-center w-32">CIA Marks (/{selectedForm.maxMarks})</th>
                  <th className="py-3 px-4 text-center w-24">Result</th>
                  <th className="py-3 px-4">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loadingSheet ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      Loading CIA assessment sheet...
                    </td>
                  </tr>
                ) : filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      No candidates match this Major or filter. Enroll NEP students under Examination Management &rarr; Subject Update.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.flatMap((std) => {
                    const gate = portalPayload.gatingByStudent[std.id];
                    const confirmed = (gate?.confirmedSubjects || []).filter(
                      (s) =>
                        !selectedForm.targetSubjectCode ||
                        s.subjectCode.toUpperCase() ===
                          selectedForm.targetSubjectCode.toUpperCase()
                    );

                    // Strict gating display: Subject Update not yet confirmed for this candidate/paper
                    if (!gate?.isSubjectUpdateSubmitted || confirmed.length === 0) {
                      return [
                        <tr key={`${std.id}_locked`} className="bg-slate-950/30">
                          <td className="py-3 px-4 font-mono font-bold text-slate-300 tabular-nums">
                            {std.rollNumber}
                          </td>
                          <td className="py-3 px-4 text-slate-200 font-semibold">
                            <div>{std.studentName}</div>
                            {selectedFormMajors.length > 1 && (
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
                                  : selectedForm.targetSubjectCode
                                    ? `Subject Update confirmed, but student did not opt for ${selectedForm.targetSubjectCode}.`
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
                      const saved = markMap.get(key);
                      const numVal = cell.marks !== '' ? Number(cell.marks) : null;
                      const isInvalid =
                        cell.isPresent &&
                        numVal !== null &&
                        (Number.isNaN(numVal) || numVal < 0 || numVal > selectedForm.maxMarks);

                      return (
                        <tr key={key} className="hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-mono font-bold text-slate-200 tabular-nums">
                            {std.rollNumber}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-100">
                            <div>{std.studentName}</div>
                            {selectedFormMajors.length > 1 && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[9px] font-mono font-bold text-indigo-300">
                                {std.majorSubjectCode}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 font-mono text-[10px] font-bold">
                                {subj.subjectType}
                              </span>
                              <span className="font-mono font-bold text-slate-200">
                                {subj.subjectCode}
                              </span>
                              <span className="text-slate-400">{subj.subjectName}</span>
                              {saved?.subjectMismatchFlag && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px]"
                                  title={saved.mismatchReason || 'Subject changed after CIA marks'}
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  Mismatch Flag
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <button
                              type="button"
                              disabled={selectedForm.isLocked}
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
                              step={selectedForm.allowDecimals ? '0.5' : '1'}
                              min={0}
                              max={selectedForm.maxMarks}
                              disabled={selectedForm.isLocked || !cell.isPresent}
                              value={cell.isPresent ? cell.marks : ''}
                              placeholder={cell.isPresent ? `0-${selectedForm.maxMarks}` : 'AB'}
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
                            ) : numVal >= selectedForm.minPassingMarks ? (
                              <span className="text-emerald-400">PASS</span>
                            ) : (
                              <span className="text-rose-400">FAIL</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <input
                              type="text"
                              disabled={selectedForm.isLocked}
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
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create CIA Form Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowCreateModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">Create CIA Marks Form</h3>

            <form onSubmit={handleCreateForm} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Title (Optional)
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Auto-generated if left blank"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Session *
                  </label>
                  <select
                    required
                    value={newSession}
                    onChange={(e) => setNewSession(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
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
                    Semester *
                  </label>
                  <select
                    required
                    value={newSemester}
                    onChange={(e) => setNewSemester(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={s.semesterName}>
                        {s.semesterName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-bold uppercase text-slate-300">
                    Department / Counter *
                  </label>
                  {newDepartmentId && (
                    <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllDeptsInCreate}
                        onChange={(e) => setShowAllDeptsInCreate(e.target.checked)}
                      />
                      <span>Show all departments</span>
                    </label>
                  )}
                </div>
                <select
                  value={newDepartmentId}
                  onChange={(e) => applyDepartmentSelection(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  <option value="">All Departments (Mix across Departments)</option>
                  {departments.map((d) => {
                    const count = mjcCountByDept.get(d.id) || 0;
                    return (
                      <option key={d.id} value={d.id}>
                        {d.code ? `${d.code} — ` : ''}
                        {d.name} ({count} MJC)
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Selecting a department automatically selects all its Major (MJC) subjects.
                </p>
              </div>

              <MultiMajorPicker
                majorSubjects={pickerMajorSubjects}
                selectedIds={newMajorIds}
                onChange={setNewMajorIds}
                label="Allotted Major Subjects (MJC) *"
                helperText={
                  newDepartmentId && !showAllDeptsInCreate
                    ? 'Showing MJC subjects for the selected Department. Tick "Show all departments" above to mix subjects.'
                    : 'Select one or multiple Major subjects to include in this CIA form.'
                }
              />

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Target Subject Filter (Optional)
                </label>
                <select
                  value={newTargetSubjectCode}
                  onChange={(e) => setNewTargetSubjectCode(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  <option value="">All Subject-Update-Confirmed Papers for this Major</option>
                  {masterSubjects
                    .filter((s) => s.isActive !== false)
                    .map((s) => (
                      <option key={s.id} value={s.subjectCode}>
                        [{s.subjectType}] {s.subjectName} ({s.subjectCode})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Full Marks *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={newMaxMarks}
                    onChange={(e) => setNewMaxMarks(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Pass Marks *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={newMinPassing}
                    onChange={(e) => setNewMinPassing(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 pb-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAllowDecimals}
                    onChange={(e) => setNewAllowDecimals(e.target.checked)}
                  />
                  <span>Decimals</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Bind Major Incharge (Optional)
                  </label>
                  <select
                    value={newInchargeId}
                    onChange={(e) => {
                      const nextIncId = e.target.value;
                      setNewInchargeId(nextIncId);
                      const chosenInc = incharges.find((i) => i.id === nextIncId);
                      if (chosenInc) {
                        const incMajors = getFormAssignedMajors(chosenInc);
                        const matchedIds = incMajors
                          .map((im) => {
                            const byId = majorSubjects.find((m) => m.id === im.majorSubjectId);
                            if (byId) return byId.id;
                            return majorSubjects.find(
                              (m) => m.subjectCode.toUpperCase() === im.majorSubjectCode.toUpperCase()
                            )?.id || '';
                          })
                          .filter(Boolean);
                        if (matchedIds.length > 0) {
                          const uniqueIds = Array.from(new Set(matchedIds));
                          setNewMajorIds(uniqueIds);
                          if (
                            newDepartmentId &&
                            uniqueIds.some((id) => {
                              const subj = majorSubjects.find((m) => m.id === id);
                              return subj && subj.departmentId !== newDepartmentId;
                            })
                          ) {
                            setShowAllDeptsInCreate(true);
                          }
                        }
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">Any / Admin Managed</option>
                    {incharges.map((inc) => (
                      <option key={inc.id} value={inc.id}>
                        {inc.inchargeName} ({formatAssignedMajorCodes(inc)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Expiry (Optional)
                  </label>
                  <input
                    type="date"
                    value={newExpiresAt}
                    onChange={(e) => setNewExpiresAt(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingForm}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  {creatingForm ? 'Creating...' : 'Create CIA Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unlock Reason Modal */}
      {showUnlockModal && selectedForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-100">Unlock CIA Marks Form</h3>
            <p className="text-xs text-slate-400">
              Enter an audit reason for unlocking <strong>{selectedForm.title}</strong>.
            </p>
            <input
              type="text"
              value={unlockReason}
              onChange={(e) => setUnlockReason(e.target.value)}
              placeholder="e.g. Correction requested by Major Incharge"
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUnlockModal(false)}
                className="px-3 py-1.5 text-xs text-slate-400"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmUnlock}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white"
              >
                Unlock Form
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-base font-bold text-slate-100">
              CIA Excel Import Validation Preview
            </h3>
            <p className="text-xs text-slate-400">
              Valid rows ({importPreview.filter((r) => r.valid).length}) match confirmed Subject Update entries. Locked/unconfirmed rows are automatically skipped.
            </p>
            <div className="max-h-72 overflow-y-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase">
                  <tr>
                    <th className="py-2 px-3">Roll</th>
                    <th className="py-2 px-3">Subject</th>
                    <th className="py-2 px-3">Marks</th>
                    <th className="py-2 px-3">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {importPreview.map((r, i) => (
                    <tr key={i}>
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
                onClick={applyValidImportRows}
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
