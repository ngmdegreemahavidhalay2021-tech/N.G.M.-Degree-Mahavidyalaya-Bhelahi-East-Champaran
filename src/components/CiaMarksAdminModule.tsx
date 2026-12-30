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
  Clock,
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
  const [newMaxMarks, setNewMaxMarks] = useState(29);
  const [newMinPassing, setNewMinPassing] = useState(25);
  const [newAllowDecimals, setNewAllowDecimals] = useState(false);
  const [newInchargeId, setNewInchargeId] = useState('');
  const [newInchargeName, setNewInchargeName] = useState('');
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
      } else {
        errors.push(sessRes.reason?.message || 'Failed to load sessions.');
      }
      if (semRes.status === 'fulfilled') {
        setSemesters(semRes.value);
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

  const resolveDepartmentIncharge = (
    deptId: string,
    deptMajorIds: string[] = [],
    sessionFilter = newSession,
    semesterFilter = newSemester
  ): { inchargeId: string; inchargeName: string; source: 'incharge' | 'department' | null } => {
    if (!deptId) return { inchargeId: '', inchargeName: '', source: null };
    const deptObj = departments.find((d) => d.id === deptId);
    const deptNameLower = (deptObj?.name || '').trim().toLowerCase();
    const majorIdSet = new Set(deptMajorIds);

    const activeIncharges = incharges.filter((i) => i.isActive !== false && !i.isRevoked);
    const matchesDept = (inc: MajorIncharge) => {
      if (inc.departmentId && inc.departmentId === deptId) return true;
      if (deptNameLower && (inc.departmentName || '').trim().toLowerCase() === deptNameLower) {
        return true;
      }
      if (majorIdSet.size > 0) {
        const incMajors = getFormAssignedMajors(inc);
        return incMajors.some((im) => majorIdSet.has(im.majorSubjectId));
      }
      return false;
    };

    const deptCandidates = activeIncharges.filter(matchesDept);
    const bestInc =
      deptCandidates.find(
        (i) =>
          sessionFilter &&
          semesterFilter &&
          i.session === sessionFilter &&
          i.semester === semesterFilter
      ) ||
      deptCandidates.find((i) => sessionFilter && i.session === sessionFilter) ||
      deptCandidates[0];

    if (bestInc && bestInc.inchargeName?.trim()) {
      return {
        inchargeId: bestInc.id,
        inchargeName: bestInc.inchargeName.trim(),
        source: 'incharge',
      };
    }

    const deptCoord = (deptObj?.coordinator || '').trim();
    if (deptCoord) {
      return { inchargeId: '', inchargeName: deptCoord, source: 'department' };
    }

    return { inchargeId: '', inchargeName: '', source: null };
  };

  const applyDepartmentSelection = (deptId: string) => {
    setNewDepartmentId(deptId);
    setShowAllDeptsInCreate(false);
    if (!deptId) {
      setNewInchargeId('');
      setNewInchargeName('');
      return;
    }
    const deptMajors = majorSubjects.filter((m) => m.departmentId === deptId);
    const deptMajorIds = deptMajors.map((m) => m.id);
    setNewMajorIds(deptMajorIds);

    // Auto-fetch incharge from existing MajorIncharge record or Department coordinator
    const resolved = resolveDepartmentIncharge(deptId, deptMajorIds);
    setNewInchargeId(resolved.inchargeId);
    setNewInchargeName(resolved.inchargeName);
  };

  const selectedForm = portalPayload?.form || forms.find((f) => f.id === selectedFormId) || null;
  const selectedFormMajors = useMemo(
    () => (selectedForm ? getFormAssignedMajors(selectedForm) : []),
    [selectedForm]
  );

  const handleCreateForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSession) {
      setError('Please choose a Session for the CIA form.');
      return;
    }
    if (!newSemester) {
      setError('Please choose a Semester for the CIA form.');
      return;
    }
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
    const maxM = Number(newMaxMarks);
    const minM = Number(newMinPassing);
    if (!Number.isFinite(maxM) || maxM < 1) {
      setError('Maximum marks must be at least 1.');
      return;
    }
    if (!Number.isFinite(minM) || minM < 0 || minM > maxM) {
      setError(`Minimum / pass marks must be between 0 and ${maxM}.`);
      return;
    }
    const targetSubj = masterSubjects.find(
      (s) => s.subjectCode.toUpperCase() === newTargetSubjectCode.toUpperCase()
    );
    const inc = incharges.find((i) => i.id === newInchargeId);
    const deptAuto = selectedDept
      ? resolveDepartmentIncharge(
          selectedDept.id,
          chosenMajors.map((m) => m.id),
          newSession,
          newSemester
        )
      : null;
    const resolvedInchargeName =
      newInchargeName.trim() ||
      inc?.inchargeName?.trim() ||
      deptAuto?.inchargeName ||
      selectedDept?.coordinator?.trim() ||
      'Admin Managed';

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
        maxMarks: maxM,
        minPassingMarks: minM,
        allowDecimals: newAllowDecimals,
        inchargeId: inc?.id || deptAuto?.inchargeId || undefined,
        inchargeName: resolvedInchargeName,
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
      setNewMaxMarks(29);
      setNewMinPassing(25);
      setNewInchargeId('');
      setNewInchargeName('');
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
    const invalid = entries.find(
      (e) =>
        e.isPresent &&
        e.marksObtained !== null &&
        (e.marksObtained < 0 || e.marksObtained > selectedForm.maxMarks)
    );
    if (invalid) {
      setError(
        `Invalid marks for Roll ${invalid.rollNumber} (${invalid.subjectCode}). Enter a number between 0 and ${selectedForm.maxMarks}.`
      );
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
            setNewTitle('');
            setNewSession('');
            setNewSemester('');
            setNewDepartmentId('');
            setShowAllDeptsInCreate(false);
            setNewMajorIds([]);
            setNewTargetSubjectCode('');
            setNewMaxMarks(29);
            setNewMinPassing(25);
            setNewInchargeId('');
            setNewInchargeName('');
            setNewExpiresAt('');
            setError(null);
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
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
              <div className="relative w-full sm:w-60">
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

          {/* Min / Max & Gating Info Bar */}
          <div className="px-4 py-2.5 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 text-slate-300">
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 font-mono font-bold">
                Min (Pass): {selectedForm.minPassingMarks}
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-mono font-bold">
                Max: {selectedForm.maxMarks}
              </span>
              {selectedForm.inchargeName && (
                <span className="text-slate-400">
                  Incharge: <strong className="text-slate-200">{selectedForm.inchargeName}</strong>
                </span>
              )}
            </div>
            <span className="text-slate-400">
              Only students with submitted Subject Update can receive marks; others stay blank.
            </span>
          </div>

          {/* Responsive Subject-Update-Style Student Card List */}
          <div className="p-3 sm:p-4">
            {loadingSheet ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Loading CIA assessment sheet...
              </div>
            ) : filteredStudents.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No candidates match this Major or filter. Enroll NEP students under Examination Management &rarr; Subject Update.
              </div>
            ) : (
              <div className="space-y-4">
                {filteredStudents.map((std, studentIdx) => {
                  const gate = portalPayload.gatingByStudent[std.id];
                  const confirmed = (gate?.confirmedSubjects || []).filter(
                    (s) =>
                      !selectedForm.targetSubjectCode ||
                      s.subjectCode.toUpperCase() ===
                        selectedForm.targetSubjectCode.toUpperCase()
                  );

                  // Strict gating display: Subject Update not yet confirmed => blank locked card (NO marks box)
                  if (!gate?.isSubjectUpdateSubmitted || confirmed.length === 0) {
                    return (
                      <div
                        key={`${std.id}_locked`}
                        className="bg-slate-950/50 border border-slate-800/90 rounded-2xl p-4 space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-mono text-slate-500">
                                #{studentIdx + 1}
                              </span>
                              <span className="font-mono font-bold text-sm text-slate-300 tabular-nums">
                                {std.rollNumber}
                              </span>
                              <span className="font-bold text-sm text-slate-200">
                                {std.studentName}
                              </span>
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
                                MJC: {std.majorSubjectCode}
                              </span>
                            </div>
                            {std.fatherName && (
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                Father: {std.fatherName}
                              </p>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold uppercase w-fit shrink-0">
                            <Lock className="w-3 h-3" />
                            Subject Update Pending
                          </span>
                        </div>
                        <div className="px-3 py-2 rounded-xl bg-slate-900/70 border border-dashed border-amber-500/30 text-xs text-amber-200/90 flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>
                            {!gate?.isSubjectUpdateSubmitted
                              ? `${gate?.lockMessage || 'Please fill Subject Update first.'} Marks kept blank.`
                              : selectedForm.targetSubjectCode
                                ? `Subject Update confirmed, but student did not opt for ${selectedForm.targetSubjectCode}. Marks kept blank.`
                                : `${gate?.lockMessage || 'Please fill Subject Update first.'} Marks kept blank.`}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  const enteredCount = confirmed.filter((subj) => {
                    const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
                    const cell = cellMap[key];
                    return cell && (!cell.isPresent || cell.marks.trim() !== '');
                  }).length;

                  return (
                    <div
                      key={std.id}
                      className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3"
                    >
                      {/* Student Card Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono text-slate-500">
                              #{studentIdx + 1}
                            </span>
                            <span className="font-mono font-bold text-sm text-emerald-400 tabular-nums">
                              {std.rollNumber}
                            </span>
                            <span className="font-bold text-sm text-slate-100">
                              {std.studentName}
                            </span>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300">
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
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-bold uppercase border w-fit shrink-0 ${
                            selectedForm.isLocked
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : enteredCount === confirmed.length
                              ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {selectedForm.isLocked ? (
                            <Lock className="w-3 h-3" />
                          ) : enteredCount === confirmed.length ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>
                            {enteredCount}/{confirmed.length}{' '}
                            {selectedForm.isLocked ? 'Locked' : 'Entered'}
                          </span>
                        </span>
                      </div>

                      {/* Confirmed Subject Papers + Side-by-Side / Stacked Marks Box */}
                      <div className="space-y-2.5">
                        {confirmed.map((subj) => {
                          const key = `${std.rollNumber.toUpperCase()}__${subj.subjectCode.toUpperCase()}`;
                          const cell = cellMap[key] || { marks: '', isPresent: true, remarks: '' };
                          const saved = markMap.get(key);
                          const numVal = cell.marks.trim() !== '' ? Number(cell.marks) : null;
                          const isInvalid =
                            cell.isPresent &&
                            numVal !== null &&
                            (Number.isNaN(numVal) || numVal < 0 || numVal > selectedForm.maxMarks);
                          const isBelowMin =
                            cell.isPresent &&
                            !isInvalid &&
                            numVal !== null &&
                            cell.marks.trim() !== '' &&
                            numVal < selectedForm.minPassingMarks;

                          return (
                            <div
                              key={key}
                              className="p-3 rounded-xl bg-slate-900/90 border border-slate-800/80 hover:border-slate-700 transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/25 font-mono text-[10px] font-bold">
                                    {subj.subjectType}
                                  </span>
                                  <span className="font-mono font-bold text-xs text-slate-200">
                                    {subj.subjectCode}
                                  </span>
                                  {saved?.subjectMismatchFlag && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px]"
                                      title={
                                        saved.mismatchReason || 'Subject changed after CIA marks'
                                      }
                                    >
                                      <AlertTriangle className="w-3 h-3" />
                                      Mismatch Flag
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-300 font-medium break-words">
                                  {subj.subjectName}
                                </p>
                              </div>

                              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 shrink-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    disabled={selectedForm.isLocked}
                                    onClick={() =>
                                      handleCellChange(std.rollNumber, subj.subjectCode, {
                                        isPresent: !cell.isPresent,
                                      })
                                    }
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase border cursor-pointer disabled:opacity-60 ${
                                      cell.isPresent
                                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                    }`}
                                  >
                                    {cell.isPresent ? 'Present' : 'Absent'}
                                  </button>

                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      step={selectedForm.allowDecimals ? '0.5' : '1'}
                                      min={0}
                                      max={selectedForm.maxMarks}
                                      disabled={selectedForm.isLocked || !cell.isPresent}
                                      value={cell.isPresent ? cell.marks : ''}
                                      placeholder={
                                        cell.isPresent ? `0-${selectedForm.maxMarks}` : 'AB'
                                      }
                                      onChange={(e) =>
                                        handleCellChange(std.rollNumber, subj.subjectCode, {
                                          marks: e.target.value,
                                        })
                                      }
                                      aria-label={`CIA marks for ${std.rollNumber} ${subj.subjectCode}`}
                                      className={`w-20 sm:w-24 px-2.5 py-1.5 rounded-lg bg-slate-950 border text-center font-mono text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                                        isInvalid
                                          ? 'border-rose-500 text-rose-300'
                                          : isBelowMin
                                          ? 'border-amber-500/60 text-amber-200'
                                          : 'border-slate-700 text-slate-100'
                                      } disabled:opacity-50`}
                                    />
                                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                                      /{selectedForm.maxMarks}
                                    </span>
                                  </div>

                                  <span className="min-w-[42px] text-center font-mono text-[10px] font-bold">
                                    {!cell.isPresent ? (
                                      <span className="text-rose-400">AB</span>
                                    ) : numVal === null || cell.marks.trim() === '' ? (
                                      <span className="text-slate-500">—</span>
                                    ) : isInvalid ? (
                                      <span className="text-rose-400">ERR</span>
                                    ) : numVal >= selectedForm.minPassingMarks ? (
                                      <span className="text-emerald-400">PASS</span>
                                    ) : (
                                      <span className="text-rose-400">FAIL</span>
                                    )}
                                  </span>
                                </div>

                                <input
                                  type="text"
                                  disabled={selectedForm.isLocked}
                                  value={cell.remarks}
                                  onChange={(e) =>
                                    handleCellChange(std.rollNumber, subj.subjectCode, {
                                      remarks: e.target.value,
                                    })
                                  }
                                  placeholder="Remark (opt.)"
                                  className="w-full sm:w-36 md:w-40 px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder:text-slate-500 disabled:opacity-50"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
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
                    <option value="">-- Choose Session --</option>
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
                    <option value="">-- Choose Semester --</option>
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
                  <option value="">-- Choose Department --</option>
                  {departments.map((d) => {
                    const count = mjcCountByDept.get(d.id) || 0;
                    const coord = d.coordinator?.trim();
                    return (
                      <option key={d.id} value={d.id}>
                        {d.code ? `${d.code} — ` : ''}
                        {d.name} ({count} MJC){coord ? ` • ${coord}` : ''}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Selecting a department automatically selects its Major (MJC) subjects and auto-fetches its Incharge.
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

              <div className="space-y-1.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                      Minimum / Pass Marks *
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, Number(newMaxMarks) || 0)}
                      required
                      value={newMinPassing}
                      onChange={(e) => setNewMinPassing(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-slate-950 border border-amber-500/40 rounded-lg text-xs text-amber-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                      Maximum Marks *
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={newMaxMarks}
                      onChange={(e) => setNewMaxMarks(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-slate-950 border border-emerald-500/40 rounded-lg text-xs text-emerald-200 font-mono"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 pb-2 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAllowDecimals}
                      onChange={(e) => setNewAllowDecimals(e.target.checked)}
                    />
                    <span>Allow Decimals</span>
                  </label>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                  <span>Default CIA range: Minimum (Pass) 25 • Maximum 29</span>
                  {(newMinPassing !== 25 || newMaxMarks !== 29) && (
                    <button
                      type="button"
                      onClick={() => {
                        setNewMinPassing(25);
                        setNewMaxMarks(29);
                      }}
                      className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
                    >
                      Reset to 25 / 29
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Bind Major Incharge (Auto-fetched)
                  </label>
                  <select
                    value={newInchargeId}
                    onChange={(e) => {
                      const nextIncId = e.target.value;
                      setNewInchargeId(nextIncId);
                      const chosenInc = incharges.find((i) => i.id === nextIncId);
                      if (chosenInc) {
                        setNewInchargeName(chosenInc.inchargeName || '');
                        const incMajors = getFormAssignedMajors(chosenInc);
                        const matchedIds = incMajors
                          .map((im) => {
                            const byId = majorSubjects.find((m) => m.id === im.majorSubjectId);
                            if (byId) return byId.id;
                            return (
                              majorSubjects.find(
                                (m) =>
                                  m.subjectCode.toUpperCase() ===
                                  im.majorSubjectCode.toUpperCase()
                              )?.id || ''
                            );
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
                      } else if (newDepartmentId) {
                        const deptObj = departments.find((d) => d.id === newDepartmentId);
                        setNewInchargeName(deptObj?.coordinator?.trim() || '');
                      } else {
                        setNewInchargeName('');
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="">Use Department / Custom Name</option>
                    {incharges.map((inc) => (
                      <option key={inc.id} value={inc.id}>
                        {inc.inchargeName} ({formatAssignedMajorCodes(inc)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Incharge / Faculty Name
                  </label>
                  <input
                    type="text"
                    value={newInchargeName}
                    onChange={(e) => setNewInchargeName(e.target.value)}
                    placeholder="Auto-filled from Department"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                  {newDepartmentId && newInchargeName.trim() && (
                    <p className="text-[10px] text-emerald-400 mt-1">
                      Auto-fetched from department record (editable).
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Link Expiry Date (Optional)
                </label>
                <input
                  type="date"
                  value={newExpiresAt}
                  onChange={(e) => setNewExpiresAt(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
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
