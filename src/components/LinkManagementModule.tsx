import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Link2,
  Copy,
  Check,
  RefreshCw,
  Eye,
  MessageCircle,
  ClipboardList,
  CheckSquare,
  Award,
  Sparkles,
  AlertCircle,
  CheckCircle,
  Globe,
  RotateCcw,
} from 'lucide-react';
import type {
  PracticalForm,
  Department,
  Subject,
  AcademicSession,
  AcademicSemester,
  NepSubjectUpdateForm,
  CiaForm,
  ExaminerAssignment,
} from '../types';
import {
  updatePracticalForm,
  regenerateFormToken,
  getAcademicSessions,
  getAcademicSemesters,
  getSubjects,
  getExaminerAssignments,
  getLockedSubjectsSummary,
} from '../services/collegeService';
import { getSubjectUpdateForms } from '../services/nepService';
import { getCiaForms } from '../services/ciaService';
import {
  type UnifiedLinkType,
  type UnifiedLinkItem,
  formatPaperCodeLabel,
  compareLinkItems,
  buildLinkUrl,
  buildLinksShareText,
  buildWhatsAppShareUrl,
  normalizeBaseUrl,
} from '../lib/linkFormatter';

interface LinkManagementModuleProps {
  forms: PracticalForm[];
  departments: Department[];
  subjects?: Subject[];
  onRefresh: () => void;
  onOpenPublicPreview: (token: string) => void;
  onOpenSubjectUpdatePreview?: (token: string) => void;
  onOpenCiaPreview?: (token: string) => void;
}

const BASE_URL_STORAGE_KEY = 'ngm_links_base_url';
const PRODUCTION_VERCEL_URL = 'https://ngmcollege.vercel.app';

async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for sandboxed iframe environments
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function getCompactSubjectSummary(
  form: { title?: string; subjectName?: string; assignedMajors?: Array<{ majorSubjectCode: string; majorSubjectName: string }> }
): string {
  if (form.assignedMajors && form.assignedMajors.length > 0) {
    if (form.assignedMajors.length <= 3) {
      return form.assignedMajors.map((m) => m.majorSubjectCode || m.majorSubjectName).join(', ');
    }
    return `${form.assignedMajors.length} Majors`;
  }
  return form.subjectName || '';
}

export const LinkManagementModule: React.FC<LinkManagementModuleProps> = ({
  forms,
  departments,
  subjects: subjectsProp,
  onRefresh,
  onOpenPublicPreview,
  onOpenSubjectUpdatePreview,
  onOpenCiaPreview,
}) => {
  const generatedCardRef = useRef<HTMLDivElement | null>(null);
  // Primary selectors
  const [linkType, setLinkType] = useState<UnifiedLinkType>('practical');
  const [selectedSession, setSelectedSession] = useState<string>('ALL');
  const [selectedSemester, setSelectedSemester] = useState<string>('ALL');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('ALL');
  const [departmentHeading, setDepartmentHeading] = useState<string>('');
  const [headingManuallyEdited, setHeadingManuallyEdited] = useState(false);

  // Share options
  const [baseUrl, setBaseUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(BASE_URL_STORAGE_KEY);
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return PRODUCTION_VERCEL_URL;
  });
  const [includeClosed, setIncludeClosed] = useState(false);
  const [includeDetails, setIncludeDetails] = useState(false);
  const [includeHeaderOnlyOnce, setIncludeHeaderOnlyOnce] = useState(true);

  // Remote loaded data
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [loadedSubjects, setLoadedSubjects] = useState<Subject[]>([]);
  const [examinerAssignments, setExaminerAssignments] = useState<ExaminerAssignment[]>([]);
  const [subjectUpdateForms, setSubjectUpdateForms] = useState<NepSubjectUpdateForm[]>([]);
  const [ciaForms, setCiaForms] = useState<CiaForm[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [loadNotices, setLoadNotices] = useState<string[]>([]);

  const effectiveSubjects = useMemo(
    () => (subjectsProp && subjectsProp.length > 0 ? subjectsProp : loadedSubjects),
    [subjectsProp, loadedSubjects]
  );

  // Selection & generated message state
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [hasGenerated, setHasGenerated] = useState(false);
  const [customMessageText, setCustomMessageText] = useState<string>('');
  const [messageDirty, setMessageDirty] = useState(false);

  // UI feedback
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [pendingRegenerate, setPendingRegenerate] = useState<{ id: string; title: string } | null>(
    null
  );
  const [busyFormId, setBusyFormId] = useState<string | null>(null);

  // Persist baseUrl preference
  useEffect(() => {
    try {
      localStorage.setItem(BASE_URL_STORAGE_KEY, baseUrl);
    } catch {
      // ignore
    }
  }, [baseUrl]);

  // Load sessions, semesters, examiner assignments, subject update forms & CIA forms
  const fetchAllLinkSources = useCallback(async () => {
    setLoadingData(true);
    setLoadNotices([]);
    const notices: string[] = [];

    const [sessRes, semRes, subjRes, asgnRes, suRes, ciaRes] = await Promise.allSettled([
      getAcademicSessions(),
      getAcademicSemesters(),
      getSubjects(),
      getExaminerAssignments(),
      getSubjectUpdateForms(),
      getCiaForms(),
    ]);

    if (sessRes.status === 'fulfilled') setSessions(sessRes.value);
    if (semRes.status === 'fulfilled') setSemesters(semRes.value);
    if (subjRes.status === 'fulfilled') setLoadedSubjects(subjRes.value);
    if (asgnRes.status === 'fulfilled') setExaminerAssignments(asgnRes.value);

    if (suRes.status === 'fulfilled') {
      setSubjectUpdateForms(suRes.value);
    } else {
      notices.push('Subject Update forms could not be loaded right now (admin session required).');
    }

    if (ciaRes.status === 'fulfilled') {
      setCiaForms(ciaRes.value);
    } else {
      notices.push('CIA Marks forms could not be loaded right now (admin session required).');
    }

    setLoadNotices(notices);
    setLoadingData(false);
  }, []);

  useEffect(() => {
    fetchAllLinkSources();
  }, [fetchAllLinkSources]);

  // Normalize all link items across all 3 types
  const allItems = useMemo<UnifiedLinkItem[]>(() => {
    const deptNameById = new Map(departments.map((d) => [d.id, d.name]));
    const subjDeptById = new Map<string, string>();
    const subjDeptByName = new Map<string, string>();
    const subjDeptByCode = new Map<string, string>();

    for (const s of effectiveSubjects) {
      if (!s.departmentId) continue;
      subjDeptById.set(s.id, s.departmentId);
      if (s.name) subjDeptByName.set(s.name.trim().toUpperCase(), s.departmentId);
      if (s.code) subjDeptByCode.set(s.code.trim().toUpperCase(), s.departmentId);
    }

    const resolveSubjectDept = (subjId?: string, subjName?: string, subjCode?: string) => {
      if (subjId && subjDeptById.has(subjId)) return subjDeptById.get(subjId)!;
      if (subjName && subjDeptByName.has(subjName.trim().toUpperCase())) {
        return subjDeptByName.get(subjName.trim().toUpperCase())!;
      }
      if (subjCode && subjDeptByCode.has(subjCode.trim().toUpperCase())) {
        return subjDeptByCode.get(subjCode.trim().toUpperCase())!;
      }
      return undefined;
    };

    const list: UnifiedLinkItem[] = [];

    // 1. Practical Marks Forms
    for (const f of forms) {
      if (!f.token) continue;
      const paperLabel = f.paperName
        ? formatPaperCodeLabel(f.paperName)
        : formatPaperCodeLabel(f.subjectCode, f.subjectName);

      const activeAssignments = (f.subjectAssignments || []).filter(
        (sa) => sa.status !== 'archived'
      );
      const activeSubjects = activeAssignments.map((sa) => sa.subjectName);
      const subjSummary =
        activeSubjects.length > 0 ? activeSubjects.join(', ') : f.subjectName || '';

      // Resolve TRUE departments from the assigned subjects (fixes forms whose top-level deptId defaulted to another dept)
      const trueDeptIds = new Set<string>();
      for (const sa of activeAssignments) {
        const dId = resolveSubjectDept(sa.subjectId, sa.subjectName, sa.subjectCode);
        if (dId) trueDeptIds.add(dId);
      }
      if (trueDeptIds.size === 0) {
        const primaryDept = resolveSubjectDept(f.subjectId, f.subjectName, f.subjectCode);
        if (primaryDept) trueDeptIds.add(primaryDept);
      }
      if (trueDeptIds.size === 0 && f.departmentId) {
        trueDeptIds.add(f.departmentId);
      }

      const resolvedDeptIds = Array.from(trueDeptIds);
      const primaryDeptId = resolvedDeptIds[0] || f.departmentId || '';
      const resolvedDeptNames = resolvedDeptIds
        .map((id) => deptNameById.get(id))
        .filter((n): n is string => Boolean(n));
      const deptName =
        resolvedDeptNames.length > 0
          ? resolvedDeptNames.join(' / ')
          : f.departmentName || deptNameById.get(primaryDeptId) || 'General';

      list.push({
        id: `pf_${f.id}`,
        type: 'practical',
        label: paperLabel,
        rawPaperName: f.paperName,
        subjectType: f.subjectType,
        title: f.title,
        session: (f.session || f.examYear || '').trim(),
        semester: (f.semester || '').trim(),
        departmentId: primaryDeptId,
        departmentName: deptName,
        resolvedDepartmentIds: resolvedDeptIds,
        inchargeName: f.inchargeName,
        subjectsSummary: subjSummary,
        studentCount: f.studentCount,
        token: f.token,
        isActive: f.isActive !== false,
        status: f.status || 'published',
        source: 'practicalForm',
      });
    }

    // 1b. Paper-wise Examiner Assignments (if created from StudentModule)
    for (const a of examinerAssignments) {
      if (!a.token) continue;
      const resolvedFromSubj = resolveSubjectDept(undefined, a.subjectName);
      const deptId = resolvedFromSubj || a.parentGroupId || '';
      const deptName =
        deptNameById.get(deptId) || a.parentGroupName || a.subjectName || 'General';
      const label = a.paperName
        ? `${formatPaperCodeLabel(a.paperName)} (${a.subjectName})`
        : formatPaperCodeLabel(a.subjectName);
      list.push({
        id: `ea_${a.id}`,
        type: 'practical',
        label,
        rawPaperName: a.paperName,
        subjectType: a.subjectType,
        title: `${a.paperName} — ${a.subjectName}`,
        session: (a.session || '').trim(),
        semester: (a.semester || '').trim(),
        departmentId: deptId,
        departmentName: deptName,
        resolvedDepartmentIds: deptId ? [deptId] : [],
        inchargeName: a.inchargeName,
        subjectsSummary: a.subjectName,
        studentCount: a.totalStudents,
        token: a.token,
        isActive: true,
        status: a.isLocked ? 'closed' : 'published',
        source: 'examinerAssignment',
      });
    }

    // 2. Subject Update Forms
    for (const f of subjectUpdateForms) {
      if (!f.accessToken) continue;
      const deptIdSet = new Set<string>();
      if (f.departmentId) deptIdSet.add(f.departmentId);
      (f.assignedMajors || []).forEach((m) => {
        if (m.departmentId) deptIdSet.add(m.departmentId);
      });
      const deptName = f.departmentName || deptNameById.get(f.departmentId) || 'General';
      const label =
        f.assignedMajors && f.assignedMajors.length > 1
          ? `${deptName} (${f.assignedMajors.length} Majors)`
          : formatPaperCodeLabel(f.majorSubjectCode || f.majorSubjectName || f.title);

      list.push({
        id: `su_${f.id}`,
        type: 'subject-update',
        label,
        title: f.title,
        session: (f.session || '').trim(),
        semester: (f.semester || '').trim(),
        departmentId: f.departmentId || '',
        departmentName: deptName,
        resolvedDepartmentIds: Array.from(deptIdSet),
        inchargeName: f.inchargeName,
        subjectsSummary: getCompactSubjectSummary(f),
        studentCount: f.totalStudents,
        token: f.accessToken,
        isActive: f.isActive !== false && !f.isRevoked,
        isRevoked: f.isRevoked,
        status: f.status || 'published',
        source: 'subjectUpdateForm',
      });
    }

    // 3. CIA Marks Forms
    for (const f of ciaForms) {
      if (!f.accessToken) continue;
      const deptIdSet = new Set<string>();
      if (f.departmentId) deptIdSet.add(f.departmentId);
      (f.assignedMajors || []).forEach((m) => {
        if (m.departmentId) deptIdSet.add(m.departmentId);
      });
      const deptName = f.departmentName || deptNameById.get(f.departmentId) || 'General';
      const label = f.targetSubjectName
        ? formatPaperCodeLabel(f.targetSubjectCode || f.targetSubjectName)
        : f.assignedMajors && f.assignedMajors.length > 1
        ? `${deptName} CIA (${f.assignedMajors.length} Majors)`
        : formatPaperCodeLabel(f.majorSubjectCode || f.majorSubjectName || f.title);

      list.push({
        id: `cia_${f.id}`,
        type: 'cia',
        label,
        title: f.title,
        session: (f.session || '').trim(),
        semester: (f.semester || '').trim(),
        departmentId: f.departmentId || '',
        departmentName: deptName,
        resolvedDepartmentIds: Array.from(deptIdSet),
        inchargeName: f.inchargeName,
        subjectsSummary: f.targetSubjectName || getCompactSubjectSummary(f),
        studentCount: f.totalStudents,
        token: f.accessToken,
        isActive: f.isActive !== false && !f.isRevoked,
        isRevoked: f.isRevoked,
        status: f.status || 'published',
        source: 'ciaForm',
      });
    }

    return list;
  }, [forms, departments, effectiveSubjects, examinerAssignments, subjectUpdateForms, ciaForms]);

  // Dynamic Session & Semester option lists
  const sessionOptions = useMemo(() => {
    const set = new Set<string>();
    sessions.forEach((s) => s.sessionName && set.add(s.sessionName.trim()));
    allItems.filter((i) => i.type === linkType).forEach((i) => i.session && set.add(i.session));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [sessions, allItems, linkType]);

  const semesterOptions = useMemo(() => {
    const set = new Set<string>();
    semesters.forEach((s) => s.semesterName && set.add(s.semesterName.trim()));
    allItems.filter((i) => i.type === linkType).forEach((i) => i.semester && set.add(i.semester));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [semesters, allItems, linkType]);

  // Smart default session/semester auto-pick when switching Link Type (if current selection has 0 items)
  useEffect(() => {
    const typeItems = allItems.filter((i) => i.type === linkType);
    if (typeItems.length === 0) return;

    if (
      selectedSession !== 'ALL' &&
      !typeItems.some((i) => i.session.toLowerCase() === selectedSession.toLowerCase())
    ) {
      setSelectedSession('ALL');
    }
    if (
      selectedSemester !== 'ALL' &&
      !typeItems.some((i) => i.semester.toLowerCase() === selectedSemester.toLowerCase())
    ) {
      setSelectedSemester('ALL');
    }
  }, [linkType, allItems, selectedSession, selectedSemester]);

  // Auto-populate Department Heading when department changes (unless manually customized)
  useEffect(() => {
    if (headingManuallyEdited) return;
    if (selectedDepartmentId === 'ALL') {
      setDepartmentHeading('');
    } else {
      const dept = departments.find((d) => d.id === selectedDepartmentId);
      setDepartmentHeading(dept ? dept.name.toUpperCase() : '');
    }
  }, [selectedDepartmentId, departments, headingManuallyEdited]);

  // Matching links before closed filter (so we can tell user if closed links exist)
  const matchingBeforeStatusFilter = useMemo(() => {
    return allItems
      .filter((item) => {
        if (item.type !== linkType) return false;
        if (
          selectedSession !== 'ALL' &&
          item.session.toLowerCase() !== selectedSession.toLowerCase()
        ) {
          return false;
        }
        if (
          selectedSemester !== 'ALL' &&
          item.semester.toLowerCase() !== selectedSemester.toLowerCase()
        ) {
          return false;
        }
        if (selectedDepartmentId !== 'ALL') {
          const deptIds =
            item.resolvedDepartmentIds && item.resolvedDepartmentIds.length > 0
              ? item.resolvedDepartmentIds
              : [item.departmentId];
          if (!deptIds.includes(selectedDepartmentId)) {
            return false;
          }
        }
        return true;
      })
      .sort(compareLinkItems);
  }, [allItems, linkType, selectedSession, selectedSemester, selectedDepartmentId]);

  const filteredItems = useMemo(() => {
    return matchingBeforeStatusFilter.filter((item) => {
      if (item.isRevoked) return false;
      if (!includeClosed && (item.status === 'closed' || !item.isActive)) {
        return false;
      }
      return true;
    });
  }, [matchingBeforeStatusFilter, includeClosed]);

  const hiddenClosedCount = matchingBeforeStatusFilter.length - filteredItems.length;

  const selectedItems = useMemo(
    () => filteredItems.filter((item) => !excludedIds.has(item.id)),
    [filteredItems, excludedIds]
  );

  // Determine smart heading for generated message
  const effectiveDepartmentHeading = useMemo(() => {
    if (departmentHeading.trim()) return departmentHeading.trim().toUpperCase();
    if (selectedDepartmentId !== 'ALL') {
      const d = departments.find((dept) => dept.id === selectedDepartmentId);
      if (d) return d.name.toUpperCase();
    }
    const uniqueDepts = Array.from(
      new Set(selectedItems.map((i) => i.departmentName.trim().toUpperCase()).filter(Boolean))
    );
    if (uniqueDepts.length === 1) return uniqueDepts[0];
    return '';
  }, [departmentHeading, selectedDepartmentId, departments, selectedItems]);

  const effectiveSession = useMemo(() => {
    if (selectedSession !== 'ALL') return selectedSession;
    const unique = Array.from(new Set(selectedItems.map((i) => i.session).filter(Boolean)));
    return unique.length === 1 ? unique[0] : 'ALL';
  }, [selectedSession, selectedItems]);

  const effectiveSemester = useMemo(() => {
    if (selectedSemester !== 'ALL') return selectedSemester;
    const unique = Array.from(new Set(selectedItems.map((i) => i.semester).filter(Boolean)));
    return unique.length === 1 ? unique[0] : 'ALL';
  }, [selectedSemester, selectedItems]);

  // Auto-formatted message
  const autoFormattedText = useMemo(() => {
    if (!includeHeaderOnlyOnce && selectedItems.length > 0) {
      // Optional compact plain mode if ever toggled (currently always uses header once)
    }
    return buildLinksShareText({
      type: linkType,
      semester: effectiveSemester,
      session: effectiveSession,
      departmentHeading: effectiveDepartmentHeading,
      baseUrl,
      items: selectedItems,
      includeDetails,
    });
  }, [
    linkType,
    effectiveSemester,
    effectiveSession,
    effectiveDepartmentHeading,
    baseUrl,
    selectedItems,
    includeDetails,
    includeHeaderOnlyOnce,
  ]);

  // Keep customMessageText synced unless user manually edited inside the textarea
  useEffect(() => {
    if (!messageDirty) {
      setCustomMessageText(autoFormattedText);
    }
  }, [autoFormattedText, messageDirty]);

  const activeMessageText = messageDirty ? customMessageText : autoFormattedText;
  const whatsappUrl = activeMessageText ? buildWhatsAppShareUrl(activeMessageText) : '#';

  // Quick counts per link type
  const typeCounts = useMemo(() => {
    const counts = { practical: 0, 'subject-update': 0, cia: 0 };
    for (const i of allItems) {
      if (!i.isRevoked) counts[i.type]++;
    }
    return counts;
  }, [allItems]);

  // Handlers
  const handleGenerateClick = async () => {
    setFeedbackNotice(null);
    setMessageDirty(false);
    setExcludedIds(new Set());
    setHasGenerated(true);
    setTimeout(() => {
      generatedCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
    onRefresh();
    await fetchAllLinkSources();
  };

  const handleCopyAll = async () => {
    if (!activeMessageText) return;
    const ok = await copyTextSafely(activeMessageText);
    if (ok) {
      setCopiedAll(true);
      setFeedbackNotice({
        type: 'success',
        message: `${selectedItems.length} link(s) copied in ready-to-share format!`,
      });
      setTimeout(() => setCopiedAll(false), 2500);
    } else {
      setFeedbackNotice({
        type: 'error',
        message: 'Clipboard blocked by browser — please select the text box and press Ctrl+C.',
      });
    }
  };

  const handleCopySingle = async (item: UnifiedLinkItem) => {
    const url = buildLinkUrl(baseUrl, item.type, item.token);
    const ok = await copyTextSafely(url);
    if (ok) {
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2000);
    } else {
      setFeedbackNotice({
        type: 'error',
        message: 'Could not copy link automatically. Please select and copy manually.',
      });
    }
  };

  const handleToggleItem = (id: string) => {
    setMessageDirty(false);
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleAll = () => {
    setMessageDirty(false);
    if (selectedItems.length === filteredItems.length) {
      setExcludedIds(new Set(filteredItems.map((i) => i.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const handlePreview = (item: UnifiedLinkItem) => {
    if (item.type === 'subject-update' && onOpenSubjectUpdatePreview) {
      onOpenSubjectUpdatePreview(item.token);
      return;
    }
    if (item.type === 'cia' && onOpenCiaPreview) {
      onOpenCiaPreview(item.token);
      return;
    }
    if (item.type === 'practical') {
      onOpenPublicPreview(item.token);
      return;
    }
    // Fallback URL display notice without window.open
    handleCopySingle(item);
    setFeedbackNotice({
      type: 'success',
      message: `Preview link copied: ${buildLinkUrl(baseUrl, item.type, item.token)}`,
    });
  };

  const handleToggleActive = async (formId: string, currentlyActive: boolean) => {
    try {
      setBusyFormId(formId);
      await updatePracticalForm(formId, { isActive: !currentlyActive });
      setFeedbackNotice({
        type: 'success',
        message: `Link ${currentlyActive ? 'disabled' : 'enabled'} successfully.`,
      });
      onRefresh();
    } catch (err: any) {
      setFeedbackNotice({
        type: 'error',
        message: err?.message || 'Failed to update link status.',
      });
    } finally {
      setBusyFormId(null);
    }
  };

  const handleConfirmRegenerate = async () => {
    if (!pendingRegenerate) return;
    try {
      setBusyFormId(pendingRegenerate.id);
      await regenerateFormToken(pendingRegenerate.id);
      setFeedbackNotice({
        type: 'success',
        message: `Token regenerated for "${pendingRegenerate.title}". Old link is now invalid.`,
      });
      setPendingRegenerate(null);
      onRefresh();
    } catch (err: any) {
      setFeedbackNotice({
        type: 'error',
        message: err?.message || 'Failed to regenerate token.',
      });
    } finally {
      setBusyFormId(null);
    }
  };

  const practicalFormById = useMemo(() => new Map(forms.map((f) => [f.id, f])), [forms]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-cyan-400" />
            <h2 className="text-xl font-bold text-slate-100">Links Generator &amp; Share Hub</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Choose Link Type, Session, Semester, and Department — generate all links in one click with a clean Department heading to copy or share directly on WhatsApp.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            onRefresh();
            fetchAllLinkSources();
          }}
          disabled={loadingData}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
          <span>{loadingData ? 'Refreshing...' : 'Refresh Links'}</span>
        </button>
      </div>

      {/* Inline Feedback Banner */}
      {feedbackNotice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedbackNotice.type === 'success'
              ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackNotice.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{feedbackNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackNotice(null)}
            className="text-slate-400 hover:text-slate-200 text-xs font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Partial Load Notices */}
      {loadNotices.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200 space-y-1">
          {loadNotices.map((msg, i) => (
            <div key={i} className="flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {/* Inline Regenerate Confirmation Banner */}
      {pendingRegenerate && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="text-amber-100">
            <strong>Regenerate token for &ldquo;{pendingRegenerate.title}&rdquo;?</strong> Any previously shared link will immediately stop working.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPendingRegenerate(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmRegenerate}
              disabled={busyFormId === pendingRegenerate.id}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold disabled:opacity-50"
            >
              {busyFormId === pendingRegenerate.id ? 'Regenerating...' : 'Confirm Regenerate'}
            </button>
          </div>
        </div>
      )}

      {/* Step 1 & Step 2: Filter & Generator Controls */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl space-y-5">
        {/* Link Type Selector */}
        <div>
          <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
            1. Link Type
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  key: 'practical' as const,
                  label: 'Practical Marks',
                  desc: 'Examiner practical entry links',
                  icon: Award,
                  count: typeCounts.practical,
                },
                {
                  key: 'subject-update' as const,
                  label: 'Subject Update',
                  desc: 'NEP subject selection links',
                  icon: ClipboardList,
                  count: typeCounts['subject-update'],
                },
                {
                  key: 'cia' as const,
                  label: 'CIA Marks',
                  desc: 'Internal CIA entry links',
                  icon: CheckSquare,
                  count: typeCounts.cia,
                },
              ]
            ).map((opt) => {
              const Icon = opt.icon;
              const active = linkType === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setLinkType(opt.key);
                    setMessageDirty(false);
                    setExcludedIds(new Set());
                    setHeadingManuallyEdited(false);
                  }}
                  className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'bg-blue-600/15 border-blue-500 text-white shadow-md shadow-blue-600/10'
                      : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/40'
                  }`}
                >
                  <div
                    className={`p-2 rounded-lg shrink-0 ${
                      active ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{opt.label}</span>
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          active ? 'bg-blue-500/30 text-blue-200' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {opt.count}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Session, Semester, Department */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
              2. Session
            </label>
            <select
              value={selectedSession}
              onChange={(e) => {
                setSelectedSession(e.target.value);
                setMessageDirty(false);
                setExcludedIds(new Set());
              }}
              className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Sessions</option>
              {sessionOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
              3. Semester
            </label>
            <select
              value={selectedSemester}
              onChange={(e) => {
                setSelectedSemester(e.target.value);
                setMessageDirty(false);
                setExcludedIds(new Set());
              }}
              className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Semesters</option>
              {semesterOptions.map((sem) => (
                <option key={sem} value={sem}>
                  {sem}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
              4. Department Filter
            </label>
            <select
              value={selectedDepartmentId}
              onChange={(e) => {
                setSelectedDepartmentId(e.target.value);
                setHeadingManuallyEdited(false);
                setMessageDirty(false);
                setExcludedIds(new Set());
              }}
              className="w-full px-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs font-semibold text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Heading & Website Base URL */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 border-t border-slate-800/80">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Department Heading (In Message)
              </label>
              {headingManuallyEdited && (
                <button
                  type="button"
                  onClick={() => setHeadingManuallyEdited(false)}
                  className="text-[10px] text-blue-400 hover:text-blue-300 font-semibold"
                >
                  Auto-fill
                </button>
              )}
            </div>
            <input
              type="text"
              value={departmentHeading}
              onChange={(e) => {
                setDepartmentHeading(e.target.value);
                setHeadingManuallyEdited(true);
                setMessageDirty(false);
              }}
              placeholder="e.g. HOME SCIENCE/SCIENCE/COMMERCE"
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5 gap-2">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <Globe className="w-3 h-3 text-cyan-400" />
                Website Base URL
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBaseUrl(PRODUCTION_VERCEL_URL);
                    setMessageDirty(false);
                  }}
                  className={`text-[10px] px-2 py-0.5 rounded font-semibold border transition-colors cursor-pointer ${
                    normalizeBaseUrl(baseUrl) === PRODUCTION_VERCEL_URL
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                  }`}
                >
                  ngmcollege.vercel.app
                </button>
                {typeof window !== 'undefined' &&
                  window.location.origin !== PRODUCTION_VERCEL_URL && (
                    <button
                      type="button"
                      onClick={() => {
                        setBaseUrl(window.location.origin);
                        setMessageDirty(false);
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded font-semibold border transition-colors cursor-pointer ${
                        normalizeBaseUrl(baseUrl) === window.location.origin
                          ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      This Site
                    </button>
                  )}
              </div>
            </div>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => {
                setBaseUrl(e.target.value);
                setMessageDirty(false);
              }}
              placeholder="https://ngmcollege.vercel.app"
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Options + Generate Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeClosed}
                onChange={(e) => {
                  setIncludeClosed(e.target.checked);
                  setMessageDirty(false);
                }}
                className="rounded border-slate-600 bg-slate-950 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Include Closed / Disabled Forms
                {hiddenClosedCount > 0 && !includeClosed && (
                  <span className="text-amber-400 ml-1">({hiddenClosedCount} hidden)</span>
                )}
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeDetails}
                onChange={(e) => {
                  setIncludeDetails(e.target.checked);
                  setIncludeHeaderOnlyOnce(true);
                  setMessageDirty(false);
                }}
                className="rounded border-slate-600 bg-slate-950 text-blue-600 focus:ring-blue-500"
              />
              <span>Include Subject &amp; Incharge Name</span>
            </label>
          </div>

          <button
            type="button"
            onClick={handleGenerateClick}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white shadow-lg shadow-blue-600/25 transition-all cursor-pointer shrink-0"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              Generate Links ({selectedItems.length})
            </span>
          </button>
        </div>
      </div>

      {/* Step 3: Generated Ready-to-Share List Card */}
      {(hasGenerated || selectedItems.length > 0) && (
        <div
          ref={generatedCardRef}
          className={`bg-slate-900 border rounded-2xl shadow-xl p-5 space-y-4 transition-all ${
            hasGenerated ? 'border-cyan-500/60 ring-1 ring-cyan-500/20' : 'border-slate-800'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-400" />
                <span>Ready-to-Share Formatted Links</span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-cyan-300 border border-slate-700">
                  {selectedItems.length} of {filteredItems.length} selected
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                You can edit the message directly below before copying or sending on WhatsApp.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {messageDirty && (
                <button
                  type="button"
                  onClick={() => setMessageDirty(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Format</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyAll}
                disabled={!activeMessageText}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/25 disabled:opacity-40 transition-all cursor-pointer"
              >
                {copiedAll ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-300" />
                    <span>Copied All!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy All Links</span>
                  </>
                )}
              </button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-disabled={!activeMessageText}
                onClick={(e) => {
                  if (!activeMessageText) e.preventDefault();
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/25 transition-all ${
                  !activeMessageText ? 'opacity-40 pointer-events-none' : ''
                }`}
              >
                <MessageCircle className="w-4 h-4" />
                <span>Share on WhatsApp</span>
              </a>
            </div>
          </div>

          <textarea
            value={activeMessageText}
            onChange={(e) => {
              setCustomMessageText(e.target.value);
              setMessageDirty(true);
            }}
            rows={Math.min(18, Math.max(6, activeMessageText.split('\n').length + 1))}
            placeholder="No matching links selected yet. Adjust filters above or check 'Include Closed / Disabled Forms'."
            className="w-full p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-slate-100 leading-relaxed focus:outline-none focus:border-cyan-500 resize-y"
          />
        </div>
      )}

      {/* Step 4: Individual Links Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
              Matching Links List ({filteredItems.length})
            </h3>
          </div>
          {filteredItems.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAll}
              className="text-[11px] font-semibold text-blue-400 hover:text-blue-300 cursor-pointer"
            >
              {selectedItems.length === filteredItems.length ? 'Deselect All' : 'Select All'}
            </button>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Link2 className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-300">
              No {linkType === 'practical' ? 'Practical Marks' : linkType === 'subject-update' ? 'Subject Update' : 'CIA Marks'} links match these filters.
            </p>
            <p className="text-xs text-slate-500">
              {hiddenClosedCount > 0
                ? `${hiddenClosedCount} closed/disabled link(s) exist for this filter — enable "Include Closed / Disabled Forms" above to view and share them.`
                : 'Try changing Session, Semester, or Department to "All".'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        filteredItems.length > 0 && selectedItems.length === filteredItems.length
                      }
                      onChange={handleToggleAll}
                      className="rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
                    />
                  </th>
                  <th className="py-3 px-3 w-36">Paper / Label</th>
                  <th className="py-3 px-3">Form &amp; Department</th>
                  <th className="py-3 px-3">Share URL</th>
                  <th className="py-3 px-3 text-center w-28">Status</th>
                  <th className="py-3 px-4 text-right w-40">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredItems.map((item) => {
                  const isChecked = !excludedIds.has(item.id);
                  const url = buildLinkUrl(baseUrl, item.type, item.token);
                  const practicalForm =
                    item.source === 'practicalForm'
                      ? practicalFormById.get(item.id.replace(/^pf_/, ''))
                      : undefined;
                  const lockSummary = practicalForm ? getLockedSubjectsSummary(practicalForm) : null;

                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-800/40 transition-colors ${
                        !isChecked ? 'opacity-50' : ''
                      }`}
                    >
                      <td className="py-3 px-4 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleItem(item.id)}
                          className="rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
                        />
                      </td>
                      <td className="py-3 px-3 font-mono font-bold text-cyan-300">
                        {item.label}
                        {item.session && (
                          <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                            {item.session} • {item.semester}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-200 line-clamp-1" title={item.title}>
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>{item.departmentName}</span>
                          {item.inchargeName && (
                            <span className="text-slate-500">• {item.inchargeName}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 max-w-xs">
                          <code
                            className="px-2 py-1 bg-slate-950 rounded text-[10px] font-mono text-slate-300 border border-slate-800 truncate"
                            title={url}
                          >
                            {url}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopySingle(item)}
                            className="p-1 text-slate-400 hover:text-cyan-300 transition-colors shrink-0 cursor-pointer"
                            title="Copy this link"
                          >
                            {copiedId === item.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-1">
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${
                              item.status === 'published' && item.isActive
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : item.status === 'closed' || !item.isActive
                                ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                            }`}
                          >
                            {!item.isActive ? 'disabled' : item.status}
                          </span>
                          {lockSummary && lockSummary.total > 1 && lockSummary.lockedCount > 0 && (
                            <span className="text-[10px] font-mono text-slate-500">
                              {lockSummary.lockedCount}/{lockSummary.total} locked
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePreview(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-blue-600/10 text-blue-300 border border-blue-500/20 hover:bg-blue-600/20 transition-colors cursor-pointer"
                            title="Preview link"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Preview</span>
                          </button>

                          {practicalForm && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleActive(practicalForm.id, practicalForm.isActive)
                                }
                                disabled={busyFormId === practicalForm.id}
                                className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                                  practicalForm.isActive
                                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20'
                                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'
                                }`}
                                title={practicalForm.isActive ? 'Disable link' : 'Enable link'}
                              >
                                {practicalForm.isActive ? 'ON' : 'OFF'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingRegenerate({
                                    id: practicalForm.id,
                                    title: practicalForm.title,
                                  })
                                }
                                className="p-1.5 text-slate-400 hover:text-amber-300 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                                title="Regenerate token (invalidates old link)"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
