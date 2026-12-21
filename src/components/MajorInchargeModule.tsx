import React, { useEffect, useMemo, useState } from 'react';
import {
  UserCheck,
  Plus,
  Edit2,
  KeyRound,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  X,
  RefreshCw,
  Ban,
  Check,
  Search,
} from 'lucide-react';
import type {
  AcademicSemester,
  AcademicSession,
  AssignedMajorSummary,
  Department,
  MajorIncharge,
  MasterSubject,
} from '../types';
import { getAcademicSemesters, getAcademicSessions } from '../services/collegeService';
import {
  getMajorIncharges,
  getMasterSubjects,
  saveMajorIncharge,
} from '../services/nepService';
import {
  MultiMajorPicker,
  formatAssignedMajorCodes,
  getFormAssignedMajors,
} from './MultiMajorPicker';

interface MajorInchargeModuleProps {
  departments: Department[];
}

export const MajorInchargeModule: React.FC<MajorInchargeModuleProps> = ({ departments }) => {
  const [incharges, setIncharges] = useState<MajorIncharge[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [masterSubjects, setMasterSubjects] = useState<MasterSubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<MajorIncharge | null>(null);

  // Form fields
  const [departmentId, setDepartmentId] = useState('');
  const [showAllDeptsInModal, setShowAllDeptsInModal] = useState(false);
  const [selectedMajorIds, setSelectedMajorIds] = useState<string[]>([]);
  const [session, setSession] = useState('');
  const [semester, setSemester] = useState('');
  const [inchargeName, setInchargeName] = useState('');
  const [inchargeEmail, setInchargeEmail] = useState('');
  const [inchargePhone, setInchargePhone] = useState('');
  const [permSubjectUpdate, setPermSubjectUpdate] = useState(true);
  const [permCiaMarks, setPermCiaMarks] = useState(true);
  const [permReports, setPermReports] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [pendingRegenIncharge, setPendingRegenIncharge] = useState<MajorIncharge | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [incRes, sessRes, semRes, subjRes] = await Promise.allSettled([
        getMajorIncharges(),
        getAcademicSessions(),
        getAcademicSemesters(),
        getMasterSubjects(),
      ]);
      const errors: string[] = [];
      if (incRes.status === 'fulfilled') setIncharges(incRes.value);
      else errors.push(incRes.reason?.message || 'Failed to load Major Incharges.');
      if (sessRes.status === 'fulfilled') setSessions(sessRes.value);
      else errors.push(sessRes.reason?.message || 'Failed to load sessions.');
      if (semRes.status === 'fulfilled') setSemesters(semRes.value);
      else errors.push(semRes.reason?.message || 'Failed to load semesters.');
      if (subjRes.status === 'fulfilled') setMasterSubjects(subjRes.value);
      else errors.push(subjRes.reason?.message || 'Failed to load Central Subject Master.');
      if (errors.length > 0) setError(errors.join(' '));
    } catch (err: any) {
      setError(err.message || 'Failed to load Major Incharges.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const majorSubjects = useMemo(
    () =>
      masterSubjects.filter(
        (s) => String(s.subjectType || '').trim().toUpperCase() === 'MJC' && s.isActive !== false
      ),
    [masterSubjects]
  );

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const mjcCountByDept = useMemo(() => {
    const counts = new Map<string, number>();
    majorSubjects.forEach((m) => {
      if (!m.departmentId) return;
      counts.set(m.departmentId, (counts.get(m.departmentId) || 0) + 1);
    });
    return counts;
  }, [majorSubjects]);

  const pickerMajorSubjects = useMemo(() => {
    if (!departmentId || showAllDeptsInModal) return majorSubjects;
    return majorSubjects.filter((m) => m.departmentId === departmentId);
  }, [majorSubjects, departmentId, showAllDeptsInModal]);

  const applyDepartmentSelection = (nextDeptId: string) => {
    setDepartmentId(nextDeptId);
    setShowAllDeptsInModal(false);
    if (nextDeptId) {
      const deptMajors = majorSubjects.filter((m) => m.departmentId === nextDeptId);
      setSelectedMajorIds(deptMajors.map((m) => m.id));
    }
  };

  const openCreateModal = () => {
    setEditing(null);
    const defaultDept =
      departments.find((d) => (mjcCountByDept.get(d.id) || 0) > 0) || departments[0];
    if (defaultDept) {
      setDepartmentId(defaultDept.id);
      setShowAllDeptsInModal(false);
      const deptMajors = majorSubjects.filter((m) => m.departmentId === defaultDept.id);
      setSelectedMajorIds(
        deptMajors.length > 0
          ? deptMajors.map((m) => m.id)
          : majorSubjects[0]
            ? [majorSubjects[0].id]
            : []
      );
    } else {
      setDepartmentId('');
      setShowAllDeptsInModal(true);
      setSelectedMajorIds(majorSubjects[0] ? [majorSubjects[0].id] : []);
    }
    setSession(sessions.find((s) => s.isActive)?.sessionName || sessions[0]?.sessionName || '');
    setSemester(semesters[0]?.semesterName || '');
    setInchargeName('');
    setInchargeEmail('');
    setInchargePhone('');
    setPermSubjectUpdate(true);
    setPermCiaMarks(true);
    setPermReports(false);
    setIsActive(true);
    setExpiresAt('');
    setModalError(null);
    setShowModal(true);
  };

  const openEditModal = (inc: MajorIncharge) => {
    setEditing(inc);
    const existingMajors = getFormAssignedMajors(inc);
    const resolvedIds = existingMajors
      .map((em) => {
        const byId = majorSubjects.find((m) => m.id === em.majorSubjectId);
        if (byId) return byId.id;
        const byCode = majorSubjects.find(
          (m) => m.subjectCode.toUpperCase() === em.majorSubjectCode.toUpperCase()
        );
        return byCode?.id || '';
      })
      .filter(Boolean);
    const finalIds =
      resolvedIds.length > 0
        ? Array.from(new Set(resolvedIds))
        : inc.majorSubjectId
          ? [inc.majorSubjectId]
          : [];
    const targetDeptId = inc.departmentId || '';
    const spansOtherDept =
      Boolean(targetDeptId) &&
      finalIds.some((id) => {
        const subj = majorSubjects.find((m) => m.id === id);
        return subj && subj.departmentId !== targetDeptId;
      });
    setSelectedMajorIds(finalIds);
    setDepartmentId(targetDeptId);
    setShowAllDeptsInModal(spansOtherDept);
    setSession(inc.session);
    setSemester(inc.semester);
    setInchargeName(inc.inchargeName);
    setInchargeEmail(inc.inchargeEmail || '');
    setInchargePhone(inc.inchargePhone || '');
    setPermSubjectUpdate(inc.permissions?.subjectUpdate !== false);
    setPermCiaMarks(inc.permissions?.ciaMarks !== false);
    setPermReports(Boolean(inc.permissions?.viewReports));
    setIsActive(inc.isActive !== false && !inc.isRevoked);
    setExpiresAt(inc.tokenExpiresAt ? inc.tokenExpiresAt.slice(0, 10) : '');
    setModalError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const chosenMajors = majorSubjects.filter((m) => selectedMajorIds.includes(m.id));
    if (chosenMajors.length === 0) {
      setModalError('Select at least one Major Subject (MJC) to allot.');
      return;
    }
    if (!inchargeName.trim()) {
      setModalError('Incharge Name is required.');
      return;
    }

    const primaryMajor = chosenMajors[0];
    const assignedMajors: AssignedMajorSummary[] = chosenMajors.map((m) => ({
      majorSubjectId: m.id,
      majorSubjectCode: m.subjectCode,
      majorSubjectName: m.subjectName,
      departmentId: m.departmentId || undefined,
      departmentName: m.departmentName || undefined,
    }));
    const dept = deptMap.get(departmentId || primaryMajor.departmentId);
    const codeList = chosenMajors.map((m) => m.subjectCode).join(', ');

    try {
      setSaving(true);
      await saveMajorIncharge({
        id: editing?.id,
        departmentId: departmentId || primaryMajor.departmentId || '',
        departmentName: dept?.name || primaryMajor.departmentName || '',
        majorSubjectId: primaryMajor.id,
        majorSubjectCode: primaryMajor.subjectCode,
        majorSubjectName: primaryMajor.subjectName,
        assignedMajors,
        session,
        semester,
        inchargeName: inchargeName.trim(),
        inchargeEmail: inchargeEmail.trim() || undefined,
        inchargePhone: inchargePhone.trim() || undefined,
        permissions: {
          subjectUpdate: permSubjectUpdate,
          ciaMarks: permCiaMarks,
          viewReports: permReports,
        },
        isActive,
        isRevoked: !isActive,
        tokenExpiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : undefined,
      });
      setShowModal(false);
      setSuccessMsg(
        `Saved Major Incharge "${inchargeName.trim()}" scoped to ${chosenMajors.length} Major(s): ${codeList}.`
      );
      await loadData();
    } catch (err: any) {
      setModalError(err.message || 'Failed to save Major Incharge.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRevoke = async (inc: MajorIncharge) => {
    const currentlyActive = inc.isActive && !inc.isRevoked;
    try {
      await saveMajorIncharge({
        ...inc,
        isActive: !currentlyActive,
        isRevoked: currentlyActive,
      });
      setSuccessMsg(
        `${currentlyActive ? 'Revoked' : 'Activated'} access for ${inc.inchargeName} (${formatAssignedMajorCodes(inc)}).`
      );
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to update Incharge status.');
    }
  };

  const handleRegenerateToken = (inc: MajorIncharge) => {
    setError(null);
    setSuccessMsg(null);
    setPendingRegenIncharge(inc);
  };

  const confirmRegenerateToken = async () => {
    if (!pendingRegenIncharge) return;
    const inc = pendingRegenIncharge;
    try {
      setRegeneratingId(inc.id);
      await saveMajorIncharge({
        ...inc,
        regenerateToken: true,
      });
      setPendingRegenIncharge(null);
      setSuccessMsg(`Regenerated access token for ${inc.inchargeName}.`);
      await loadData();
    } catch (err: any) {
      setPendingRegenIncharge(null);
      setError(err.message || 'Failed to regenerate token.');
    } finally {
      setRegeneratingId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return incharges;
    return incharges.filter((i) => {
      const assigned = getFormAssignedMajors(i);
      const matchesMajor = assigned.some(
        (m) =>
          m.majorSubjectCode.toLowerCase().includes(q) ||
          m.majorSubjectName.toLowerCase().includes(q)
      );
      return (
        i.inchargeName.toLowerCase().includes(q) ||
        matchesMajor ||
        i.session.toLowerCase().includes(q)
      );
    });
  }, [incharges, searchTerm]);

  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-bold text-slate-100">
              Major Incharge &amp; Scoped Token Access
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Assign Major-specific faculty Incharges (one or multiple MJC subjects per Incharge). Access tokens are validated server-side and strictly isolated to the assigned{' '}
            <span className="text-slate-200 font-semibold">Major Subjects + Session + Semester</span>.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={majorSubjects.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 disabled:opacity-50 transition-all cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Assign Major Incharge</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="bg-slate-900/70 border border-slate-800 p-3 rounded-xl flex items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Incharge name, Major code or session..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>
        <span className="text-xs text-slate-400 font-mono">{filtered.length} assigned</span>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
              <tr>
                <th className="py-3 px-4">Incharge</th>
                <th className="py-3 px-4">Assigned Major Scope</th>
                <th className="py-3 px-4">Permissions</th>
                <th className="py-3 px-4">Expiry / Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Loading Major Incharge assignments...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    No Major Incharges configured yet.
                  </td>
                </tr>
              ) : (
                filtered.map((inc) => {
                  const isActiveNow = inc.isActive && !inc.isRevoked;
                  return (
                    <tr key={inc.id} className="hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-100">{inc.inchargeName}</div>
                        <div className="text-[11px] text-slate-400">
                          {[inc.inchargeEmail, inc.inchargePhone].filter(Boolean).join(' • ') ||
                            'No contact added'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 mb-1">
                          {getFormAssignedMajors(inc).map((m) => (
                            <span
                              key={m.majorSubjectCode}
                              title={m.majorSubjectName}
                              className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300"
                            >
                              {m.majorSubjectCode}
                            </span>
                          ))}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {inc.session} • {inc.semester} • {inc.departmentName}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1">
                          {inc.permissions?.subjectUpdate && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                              Subject Update
                            </span>
                          )}
                          {inc.permissions?.ciaMarks && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              CIA Marks
                            </span>
                          )}
                          {inc.permissions?.viewReports && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Reports
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {isActiveNow ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            Active
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            Revoked
                          </span>
                        )}
                        {inc.tokenExpiresAt && (
                          <div className="text-[10px] text-slate-400 mt-1 font-mono">
                            Exp: {new Date(inc.tokenExpiresAt).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(inc)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-300 hover:bg-slate-800 cursor-pointer"
                            title="Edit Incharge & permissions"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegenerateToken(inc)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-slate-800 cursor-pointer"
                            title="Regenerate access token"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleRevoke(inc)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                              isActiveNow
                                ? 'bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20'
                                : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                            }`}
                          >
                            {isActiveNow ? 'Revoke' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-lg font-bold text-slate-100 mb-4">
              {editing ? 'Edit Major Incharge' : 'Assign Major Incharge'}
            </h3>

            {modalError && (
              <div className="p-3 mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Incharge Faculty Name *
                </label>
                <input
                  type="text"
                  required
                  value={inchargeName}
                  onChange={(e) => setInchargeName(e.target.value)}
                  placeholder="e.g. Dr. Ramesh Kumar"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={inchargeEmail}
                    onChange={(e) => setInchargeEmail(e.target.value)}
                    placeholder="faculty@college.edu"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Phone (Optional)
                  </label>
                  <input
                    type="text"
                    value={inchargePhone}
                    onChange={(e) => setInchargePhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Session *
                  </label>
                  <select
                    required
                    value={session}
                    onChange={(e) => setSession(e.target.value)}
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
                    value={semester}
                    onChange={(e) => setSemester(e.target.value)}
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
                  {departmentId && (
                    <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-indigo-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllDeptsInModal}
                        onChange={(e) => setShowAllDeptsInModal(e.target.checked)}
                      />
                      <span>Show all departments</span>
                    </label>
                  )}
                </div>
                <select
                  value={departmentId}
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
                selectedIds={selectedMajorIds}
                onChange={(nextIds) => {
                  setSelectedMajorIds(nextIds);
                  if (!departmentId && nextIds.length > 0) {
                    const first = majorSubjects.find((m) => m.id === nextIds[0]);
                    if (first?.departmentId) setDepartmentId(first.departmentId);
                  }
                }}
                label="Allotted Major Subjects (MJC) *"
                helperText={
                  departmentId && !showAllDeptsInModal
                    ? 'Showing MJC subjects for the selected Department. Tick "Show all departments" above to mix subjects.'
                    : 'You can allot one or multiple Major subjects to this Incharge.'
                }
              />

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <span className="text-[11px] font-bold uppercase text-slate-300 block">
                  Module Permissions
                </span>
                <div className="flex flex-wrap gap-4 text-xs text-slate-200">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permSubjectUpdate}
                      onChange={(e) => setPermSubjectUpdate(e.target.checked)}
                    />
                    <span>Subject Update</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permCiaMarks}
                      onChange={(e) => setPermCiaMarks(e.target.checked)}
                    />
                    <span>CIA Marks Entry</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permReports}
                      onChange={(e) => setPermReports(e.target.checked)}
                    />
                    <span>Major Reports</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Expiry Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <label className="inline-flex items-center gap-2 pt-4 text-xs font-semibold text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  <span>Incharge Access Active</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editing ? 'Update Incharge' : 'Save Incharge'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Regenerate Token */}
      {pendingRegenIncharge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-100">Regenerate Access Token?</h3>
                <p className="text-xs text-slate-300 mt-1">
                  Incharge: <strong>{pendingRegenIncharge.inchargeName}</strong>{' '}
                  <span className="font-mono text-indigo-400">
                    ({formatAssignedMajorCodes(pendingRegenIncharge)})
                  </span>
                </p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  The previous access token will immediately stop working.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(regeneratingId)}
                onClick={() => setPendingRegenIncharge(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(regeneratingId)}
                onClick={confirmRegenerateToken}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50"
              >
                {regeneratingId ? 'Regenerating...' : 'Regenerate Token'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
