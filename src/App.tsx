/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  GraduationCap,
  FileEdit,
  ClipboardList,
  CheckSquare,
  Link2,
  FileSpreadsheet,
  BarChart3,
  KeyRound,
  LogOut,
  Menu,
  Sparkles,
  ArrowRight,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { Sidebar, SidebarModuleKey } from './components/Sidebar';
import { LinkManagementModule } from './components/LinkManagementModule';
import { PublicPracticalForm } from './components/PublicPracticalForm';
import { AdminLoginModal } from './components/AdminLoginModal';
import { BootstrapSetupModal } from './components/BootstrapSetupModal';
import { PasswordRecoveryModal } from './components/PasswordRecoveryModal';
import { PortalLoginPage } from './components/PortalLoginPage';
import { ReportsAndDataModule, ExportHubTab } from './components/ReportsAndDataModule';
import { SettingsModule, SettingsTab } from './components/SettingsModule';
import { AnalyticsModule } from './components/AnalyticsModule';
import {
  PracticalWorkspace,
  PracticalWorkspaceTab,
  SubjectUpdateWorkspace,
  SubjectUpdateWorkspaceTab,
  CiaMarksWorkspace,
  CiaWorkspaceTab,
} from './components/SectionWorkspaces';
import { PublicSubjectUpdateForm } from './components/PublicSubjectUpdateForm';
import { PublicCiaMarksForm } from './components/PublicCiaMarksForm';
import {
  clearAdminSessionToken,
  getAdminAuthHeaders,
  getAdminSessionToken,
  setAdminSessionToken,
} from './lib/adminSession';
import {
  Department,
  Subject,
  PracticalForm,
  Student,
  AdminProfile,
  SystemBootstrapStatus,
  AppearanceSettings,
  AppearanceMode,
} from './types';
import {
  getDepartments,
  getSubjects,
  getPracticalForms,
  getStudents,
  seedInitialCollegeData,
  logActivity,
  getAppearanceSettings,
  subscribeToPracticalForms,
} from './services/collegeService';
import { fetchBootstrapStatus } from './services/examService';
import {
  applyPortalThemeToDom,
  detectPortalScopeFromUrl,
  getPortalThemeMode,
  getStoredPortalThemeMode,
  setPortalThemeMode,
  usePortalTheme,
} from './lib/themeManager';

export default function App() {
  // Navigation & View State (flat, unconfusing 8-item sidebar)
  const [activeModule, setActiveModule] = useState<SidebarModuleKey>('overview');
  const [practicalTab, setPracticalTab] = useState<PracticalWorkspaceTab>('forms');
  const [subjectUpdateTab, setSubjectUpdateTab] = useState<SubjectUpdateWorkspaceTab>('forms');
  const [ciaTab, setCiaTab] = useState<CiaWorkspaceTab>('forms');
  const [exportTab, setExportTab] = useState<ExportHubTab>('marks-file');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [selectedFormForMarks, setSelectedFormForMarks] = useState<string | undefined>();
  const [publicFormToken, setPublicFormToken] = useState<string | null>(null);
  const [publicPortalMode, setPublicPortalMode] = useState<'practical' | 'subject-update' | 'cia'>('practical');
  const [isAdminPreview, setIsAdminPreview] = useState(false);
  const [isDirectPublicEntry, setIsDirectPublicEntry] = useState(false);
  const [publicPortalClosed, setPublicPortalClosed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Lightweight College Data Models (avoid heavy full-collection reads on mount)
  const [departments, setDepartments] = useState<Department[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [forms, setForms] = useState<PracticalForm[]>([]);
  const [students, setStudents] = useState<Student[]>([]);

  // Auth & Bootstrap
  const [bootstrapStatus, setBootstrapStatus] = useState<SystemBootstrapStatus | null>(null);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [collegeName, setCollegeName] = useState('NGM Degree Mahavidyalaya');
  const [loading, setLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  // Appearance Customization State (Admin scope)
  const [appearanceSettings, setAppearanceSettings] = useState<AppearanceSettings>(() => ({
    appearanceMode: getPortalThemeMode('admin'),
    selectedFont: 'Inter',
    selectedTheme: 'blue',
  }));

  const activePortalScope = publicFormToken ? 'staff' : detectPortalScopeFromUrl();
  const { mode: scopedThemeMode } = usePortalTheme(activePortalScope);

  // Modals
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showBootstrapModal, setShowBootstrapModal] = useState(false);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);

  // Apply Appearance Theme & Typography to Document (Strictly Scoped per Portal)
  const applyAppearance = (settings: AppearanceSettings, targetScope: 'admin' | 'staff' = activePortalScope) => {
    if (targetScope === 'admin') {
      applyPortalThemeToDom('admin', getPortalThemeMode('admin'));
    } else {
      applyPortalThemeToDom('staff', getPortalThemeMode('staff'));
    }
    const FONT_MAP: Record<string, string> = {
      Inter: 'Inter, system-ui, sans-serif',
      Roboto: 'Roboto, sans-serif',
      Poppins: 'Poppins, sans-serif',
      'Open Sans': '"Open Sans", sans-serif',
      Lato: 'Lato, sans-serif',
      Arial: 'Arial, sans-serif',
      'System Default': 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    };
    document.body.style.fontFamily = FONT_MAP[settings.selectedFont] || 'Inter, system-ui, sans-serif';
    document.documentElement.setAttribute('data-theme', settings.selectedTheme || 'blue');
  };

  const handleAdminThemeModeChange = (nextMode: AppearanceMode) => {
    setPortalThemeMode('admin', nextMode);
    setAppearanceSettings((prev) => ({
      ...prev,
      appearanceMode: nextMode,
    }));
  };

  useEffect(() => {
    if (activePortalScope === 'admin') {
      setAppearanceSettings((prev) =>
        prev.appearanceMode === scopedThemeMode ? prev : { ...prev, appearanceMode: scopedThemeMode }
      );
    }
  }, [activePortalScope, scopedThemeMode]);

  // Read URL query params on boot (Preserves all public incharge/examiner links identically)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token') || params.get('key');
    const modeParam = (params.get('mode') || '').toLowerCase();
    if (token) {
      if (modeParam === 'subject-update') {
        setPublicPortalMode('subject-update');
      } else if (modeParam === 'cia') {
        setPublicPortalMode('cia');
      } else {
        setPublicPortalMode('practical');
      }
      setIsDirectPublicEntry(true);
      setIsAdminPreview(false);
      setPublicPortalClosed(false);
      setPublicFormToken(token);
    }
    initSystem(Boolean(token));
  }, []);

  // Automatically clear stale admin sessions when any /api/admin/* call returns HTTP 401
  useEffect(() => {
    const handleSessionExpired = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      clearAdminSessionToken();
      setAdmin(null);
      setSessionNotice(
        detail?.message || 'Your administrator session expired. Please sign in again to continue.'
      );
    };
    window.addEventListener('ngm-admin-session-expired', handleSessionExpired);
    return () => window.removeEventListener('ngm-admin-session-expired', handleSessionExpired);
  }, []);

  // Lightweight real-time sync strictly for practicalForms metadata only (~20 docs)
  useEffect(() => {
    if (!admin || publicFormToken) return;
    const unsubForms = subscribeToPracticalForms(
      (liveForms) => setForms(liveForms),
      (err) => console.warn('Forms listener notice:', err?.message || err)
    );
    return () => unsubForms();
  }, [admin, publicFormToken]);

  const initSystem = async (isStaffRoute = detectPortalScopeFromUrl() === 'staff') => {
    try {
      setLoading(true);
      const [bStatus, appSettings] = await Promise.all([
        fetchBootstrapStatus(),
        getAppearanceSettings().catch(() => ({
          appearanceMode: getPortalThemeMode('admin'),
          selectedFont: 'Inter' as const,
          selectedTheme: 'blue' as const,
        })),
      ]);

      setBootstrapStatus(bStatus);
      if (bStatus.institutionName) {
        setCollegeName(bStatus.institutionName);
      }

      if (appSettings) {
        if (!isStaffRoute) {
          const localAdminPref = getStoredPortalThemeMode('admin');
          const resolvedAdminMode = localAdminPref ?? appSettings.appearanceMode ?? 'dark';
          if (!localAdminPref) {
            setPortalThemeMode('admin', resolvedAdminMode);
          }
          const syncedSettings: AppearanceSettings = {
            ...appSettings,
            appearanceMode: resolvedAdminMode,
          };
          setAppearanceSettings(syncedSettings);
          applyAppearance(syncedSettings, 'admin');
        } else {
          applyPortalThemeToDom('staff', getPortalThemeMode('staff'));
        }
      }

      // Never restore an admin session or load college DB when booting a public/incharge link
      if (!isStaffRoute) {
        const savedToken = getAdminSessionToken();
        if (savedToken) {
          try {
            const res = await fetch('/api/auth/verify-session', {
              method: 'POST',
              credentials: 'include',
              headers: getAdminAuthHeaders(),
              body: JSON.stringify({ token: savedToken }),
            });
            const data = await res.json();
            if (data.valid && data.admin) {
              setAdminSessionToken(data.token || savedToken);
              setAdmin(data.admin);
              await loadCollegeDatabase();
            } else {
              clearAdminSessionToken();
            }
          } catch {
            // Token verification failed
          }
        }
      }
    } catch (err) {
      console.error('Initialization error:', err);
    } finally {
      setLoading(false);
    }
  };

  // Minimal-read loader: only small metadata collections (~30 docs total instead of ~3,700)
  const loadCollegeDatabase = async () => {
    try {
      const [d, s, f, st] = await Promise.all([
        getDepartments().catch(() => []),
        getSubjects().catch(() => []),
        getPracticalForms().catch(() => []),
        getStudents().catch(() => []),
      ]);
      setDepartments(d || []);
      setSubjects(s || []);
      setForms(f || []);
      setStudents(st || []);
    } catch (err) {
      console.warn('Could not load college database collections:', err);
    }
  };

  const handleSeedDemoData = async () => {
    try {
      setLoading(true);
      await seedInitialCollegeData();
      await loadCollegeDatabase();
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });
    } catch (err) {
      console.error('Seeding error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSuccess = (adminProfile: AdminProfile, sessionToken: string) => {
    setAdminSessionToken(sessionToken);
    setAdmin(adminProfile);
    setSessionNotice(null);
    setShowLoginModal(false);
    setShowBootstrapModal(false);
    loadCollegeDatabase();
  };

  const handleRequireSetup = (tokenStr: string) => {
    setSetupToken(tokenStr);
    setShowLoginModal(false);
    setShowBootstrapModal(true);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Ignore
    }
    clearAdminSessionToken();
    setSessionNotice(null);
    setAdmin(null);
  };

  // Zero-read Dashboard KPIs computed directly from loaded practicalForms
  const dashboardCounts = useMemo(() => {
    const enrolledTotal = forms.reduce((sum, f) => sum + Number(f.studentCount || 0), 0);
    const sessionsSet = new Set(
      forms.map((f) => (f.session || f.examYear || '').trim()).filter(Boolean)
    );
    return {
      departments: departments.length,
      subjects: subjects.length,
      practicalForms: forms.length,
      enrolledCandidates: enrolledTotal,
      activeSessions: sessionsSet.size,
    };
  }, [departments, subjects, forms]);

  // Loading screen
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-slate-200">
        <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center mb-4 animate-pulse">
          <GraduationCap className="w-6 h-6 text-blue-400" />
        </div>
        <h2 className="text-base font-bold text-white tracking-tight">{collegeName}</h2>
        <p className="text-xs text-slate-400 mt-1">Loading Examination Portal...</p>
      </div>
    );
  }

  // Public Teacher / Examiner / Major Incharge Routes (strictly isolated from Admin Panel)
  if (publicFormToken) {
    const canReturnToAdmin = isAdminPreview && Boolean(admin);

    const exitPublic = () => {
      if (canReturnToAdmin) {
        setPublicFormToken(null);
        setIsAdminPreview(false);
        setPublicPortalClosed(false);
        setPublicPortalMode('practical');
        return;
      }
      // Incharge direct link: never navigate to Admin Panel or Admin Login
      setPublicPortalClosed(true);
    };

    if (!canReturnToAdmin && publicPortalClosed) {
      return (
        <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4 shadow-xl">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {collegeName}
              </p>
              <h2 className="text-lg font-bold text-slate-100">Portal Closed</h2>
              <p className="text-xs text-slate-400">
                Aapka portal surakshit roop se band ho gaya hai. Aap is browser tab ko band kar sakte hain.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPublicPortalClosed(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reopen Form</span>
            </button>
          </div>
        </div>
      );
    }

    if (publicPortalMode === 'subject-update') {
      return (
        <PublicSubjectUpdateForm
          token={publicFormToken}
          collegeName={collegeName}
          onExit={exitPublic}
          isAdminPreview={canReturnToAdmin}
        />
      );
    }
    if (publicPortalMode === 'cia') {
      return (
        <PublicCiaMarksForm
          token={publicFormToken}
          collegeName={collegeName}
          onExit={exitPublic}
          isAdminPreview={canReturnToAdmin}
        />
      );
    }
    return (
      <PublicPracticalForm
        token={publicFormToken}
        collegeName={collegeName}
        onExit={canReturnToAdmin ? exitPublic : undefined}
      />
    );
  }

  // Hard fallback guard: direct public link sessions can never reach admin routes
  if (isDirectPublicEntry && !isAdminPreview) {
    return (
      <div className="staff-marks-portal min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-2 shadow-xl">
          <h2 className="text-lg font-bold text-slate-100">Portal Closed</h2>
          <p className="text-xs text-slate-400">
            Please open your assigned examination link again from WhatsApp/message if needed.
          </p>
        </div>
      </div>
    );
  }

  // Unauthenticated Portal Access Gate
  if (!admin) {
    return (
      <>
        <PortalLoginPage
          collegeName={collegeName}
          sessionNotice={sessionNotice}
          onLoginSuccess={handleLoginSuccess}
          onRequireSetup={handleRequireSetup}
          onOpenRecovery={() => setShowRecoveryModal(true)}
        />

        {showBootstrapModal && setupToken && (
          <BootstrapSetupModal
            setupToken={setupToken}
            defaultInstitution={collegeName}
            onSuccess={(newAdmin, newToken) => {
              setAdminSessionToken(newToken);
              setAdmin(newAdmin);
              setShowBootstrapModal(false);
              setSetupToken(null);
              initSystem();
            }}
            onCancel={() => {
              setShowBootstrapModal(false);
              setSetupToken(null);
            }}
          />
        )}

        {showRecoveryModal && (
          <PasswordRecoveryModal
            onClose={() => setShowRecoveryModal(false)}
            onSuccess={() => setShowRecoveryModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex antialiased">
      {/* Simple Flat Sidebar */}
      <Sidebar
        activeModule={activeModule}
        onSelectModule={(key) => {
          if (key === 'practical') setPracticalTab('forms');
          if (key === 'subject-update') setSubjectUpdateTab('forms');
          if (key === 'cia-marks') setCiaTab('forms');
          setActiveModule(key);
        }}
        collegeName={collegeName}
        adminUsername={admin?.username}
        onLogout={handleLogout}
        isOpenMobile={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        {/* Clean Top Navbar */}
        <header className="sticky top-0 z-20 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-bold text-slate-100 text-sm sm:text-base truncate">
              {collegeName}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {admin ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300 font-semibold font-mono hidden sm:inline">
                  {admin.username}
                </span>
                <button
                  onClick={handleLogout}
                  className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                  title="Logout"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowLoginModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white transition-all"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Admin Login</span>
              </button>
            )}
          </div>
        </header>

        {/* Content Body */}
        <main className="flex-1 p-5 sm:p-6 max-w-7xl w-full mx-auto">
          {/* 1. DASHBOARD */}
          {activeModule === 'overview' && (
            <div className="space-y-6">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-100">{collegeName}</h2>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1">
                    Manage Practical, Subject Update, CIA Marks, Links, Exports, and Completion Analytics from one simple panel.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPracticalTab('forms');
                      setActiveModule('practical');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <FileEdit className="w-4 h-4" />
                    <span>Open Practical</span>
                  </button>

                  {departments.length === 0 && (
                    <button
                      type="button"
                      onClick={handleSeedDemoData}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-emerald-400" />
                      <span>Seed Sample Architecture</span>
                    </button>
                  )}
                </div>
              </div>

              {/* 4 Clean Zero-Read Summary Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
                  <span className="text-xs text-slate-400 font-medium block">Departments</span>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                    {dashboardCounts.departments}
                  </p>
                  <span className="text-xs text-slate-500 mt-0.5 block">
                    {dashboardCounts.subjects} subjects
                  </span>
                </div>

                <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
                  <span className="text-xs text-slate-400 font-medium block">Practical Forms</span>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                    {dashboardCounts.practicalForms}
                  </p>
                  <span className="text-xs text-slate-500 mt-0.5 block">
                    {dashboardCounts.activeSessions} session(s)
                  </span>
                </div>

                <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
                  <span className="text-xs text-slate-400 font-medium block">Allotted Entries</span>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                    {dashboardCounts.enrolledCandidates.toLocaleString()}
                  </p>
                  <span className="text-xs text-slate-500 mt-0.5 block">Across practical forms</span>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveModule('analytics')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-blue-500/50 rounded-2xl text-left transition-colors cursor-pointer"
                >
                  <span className="text-xs text-blue-400 font-medium block">Completion Check</span>
                  <p className="text-sm font-bold text-slate-100 mt-2 inline-flex items-center gap-1.5">
                    <span>Open Analytics</span>
                    <ArrowRight className="w-4 h-4 text-blue-400" />
                  </p>
                  <span className="text-xs text-slate-500 mt-0.5 block">
                    Department &amp; subject-wise
                  </span>
                </button>
              </div>

              {/* 6 Primary Workspace Cards matching Sidebar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setPracticalTab('forms');
                    setActiveModule('practical');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-blue-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <FileEdit className="w-5 h-5 text-blue-400" />
                  <h3 className="font-bold text-slate-100 text-sm">Practical</h3>
                  <p className="text-xs text-slate-400">
                    Create practical forms, upload students, enter marks, and manage departments &amp; subjects.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSubjectUpdateTab('forms');
                    setActiveModule('subject-update');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-indigo-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <ClipboardList className="w-5 h-5 text-indigo-400" />
                  <h3 className="font-bold text-slate-100 text-sm">Subject Update</h3>
                  <p className="text-xs text-slate-400">
                    Create subject update forms, add students, and manage eligible subject rules.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCiaTab('forms');
                    setActiveModule('cia-marks');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <CheckSquare className="w-5 h-5 text-emerald-400" />
                  <h3 className="font-bold text-slate-100 text-sm">CIA Marks</h3>
                  <p className="text-xs text-slate-400">
                    Create CIA forms, enter marks, manage students, and assign major incharges.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModule('links')}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-cyan-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <Link2 className="w-5 h-5 text-cyan-400" />
                  <h3 className="font-bold text-slate-100 text-sm">Links</h3>
                  <p className="text-xs text-slate-400">
                    Copy and share WhatsApp-ready subject links for Practical, Subject Update, and CIA Marks.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setExportTab('marks-file');
                    setActiveModule('export');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                  <h3 className="font-bold text-slate-100 text-sm">Export</h3>
                  <p className="text-xs text-slate-400">
                    Generate paper-wise Marks File, Memo Sheets, or full Excel / ZIP exports.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModule('analytics')}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-amber-500/50 rounded-2xl text-left transition-colors space-y-2 cursor-pointer"
                >
                  <BarChart3 className="w-5 h-5 text-amber-400" />
                  <h3 className="font-bold text-slate-100 text-sm">Analytics</h3>
                  <p className="text-xs text-slate-400">
                    Check department-wise and subject-wise completion status for any session and semester.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* 2. PRACTICAL WORKSPACE */}
          {activeModule === 'practical' && (
            <PracticalWorkspace
              activeTab={practicalTab}
              onTabChange={setPracticalTab}
              forms={forms}
              departments={departments}
              subjects={subjects}
              students={students}
              admin={admin}
              selectedFormId={selectedFormForMarks}
              onSelectFormId={setSelectedFormForMarks}
              onRefresh={loadCollegeDatabase}
              onOpenPublicPreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('practical');
                setPublicFormToken(token);
              }}
              onOpenLinks={() => setActiveModule('links')}
            />
          )}

          {/* 3. SUBJECT UPDATE WORKSPACE */}
          {activeModule === 'subject-update' && (
            <SubjectUpdateWorkspace
              activeTab={subjectUpdateTab}
              onTabChange={setSubjectUpdateTab}
              departments={departments}
              directoryStudents={students}
              onOpenPublicPreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('subject-update');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* 4. CIA MARKS WORKSPACE */}
          {activeModule === 'cia-marks' && (
            <CiaMarksWorkspace
              activeTab={ciaTab}
              onTabChange={setCiaTab}
              departments={departments}
              collegeName={collegeName}
              onOpenPublicPreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('cia');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* 5. LINKS HUB (Exact same as before) */}
          {activeModule === 'links' && (
            <LinkManagementModule
              forms={forms}
              departments={departments}
              subjects={subjects}
              onRefresh={loadCollegeDatabase}
              onOpenPublicPreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('practical');
                setPublicFormToken(token);
              }}
              onOpenSubjectUpdatePreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('subject-update');
                setPublicFormToken(token);
              }}
              onOpenCiaPreview={(token) => {
                setIsAdminPreview(true);
                setPublicPortalClosed(false);
                setPublicPortalMode('cia');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* 6. EXPORT HUB (Strictly Marks File, Memo, Export) */}
          {activeModule === 'export' && (
            <ReportsAndDataModule
              activeTab={exportTab}
              onTabChange={setExportTab}
              departments={departments}
              subjects={subjects}
              forms={forms}
              collegeName={collegeName}
              admin={admin}
              onOpenMarksManagement={() => {
                setPracticalTab('marks');
                setActiveModule('practical');
              }}
            />
          )}

          {/* 7. ANALYTICS (Department & Subject-wise Completion) */}
          {activeModule === 'analytics' && (
            <AnalyticsModule departments={departments} forms={forms} />
          )}

          {/* 8. SETTINGS (General, Backup Excel, Incharges, Account) */}
          {activeModule === 'settings' && (
            <SettingsModule
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              admin={admin}
              bootstrapStatus={bootstrapStatus}
              appearanceSettings={appearanceSettings}
              collegeName={collegeName}
              departments={departments}
              onAdminThemeModeChange={handleAdminThemeModeChange}
              onUpdateInstitutionName={(name) => {
                setCollegeName(name);
                logActivity('INSTITUTION_NAME_UPDATED', `Updated college identity to ${name}`);
              }}
              onAdminUpdated={(updated) => {
                setAdmin(updated);
                setBootstrapStatus((prev) =>
                  prev ? { ...prev, adminUsername: updated.username } : prev
                );
              }}
              onArchiveRestored={loadCollegeDatabase}
            />
          )}
        </main>
      </div>

      {/* Global Modals */}
      {showLoginModal && (
        <AdminLoginModal
          bootstrapStatus={bootstrapStatus}
          onLoginSuccess={handleLoginSuccess}
          onRequireSetup={handleRequireSetup}
          onOpenRecovery={() => {
            setShowLoginModal(false);
            setShowRecoveryModal(true);
          }}
          onClose={() => setShowLoginModal(false)}
        />
      )}

      {showBootstrapModal && setupToken && (
        <BootstrapSetupModal
          setupToken={setupToken}
          defaultInstitution={collegeName}
          onSuccess={(newAdmin, newToken) => {
            setAdminSessionToken(newToken);
            setAdmin(newAdmin);
            setShowBootstrapModal(false);
            setSetupToken(null);
            initSystem();
          }}
          onCancel={() => {
            setShowBootstrapModal(false);
            setSetupToken(null);
          }}
        />
      )}

      {showRecoveryModal && (
        <PasswordRecoveryModal
          onClose={() => setShowRecoveryModal(false)}
          onSuccess={() => {
            setShowRecoveryModal(false);
            setShowLoginModal(true);
          }}
        />
      )}
    </div>
  );
}
