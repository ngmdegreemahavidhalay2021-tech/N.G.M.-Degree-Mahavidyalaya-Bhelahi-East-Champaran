/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  GraduationCap,
  ShieldCheck,
  Building2,
  BookOpen,
  FileEdit,
  Users,
  Award,
  Link2,
  FileSpreadsheet,
  BarChart3,
  History,
  Settings,
  Sparkles,
  KeyRound,
  ArrowRight,
  LogOut,
  HelpCircle,
  CheckCircle,
  Menu,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { Sidebar, SidebarModuleKey } from './components/Sidebar';
import { DepartmentModule } from './components/DepartmentModule';
import { SubjectModule } from './components/SubjectModule';
import { FormBuilderModule } from './components/FormBuilderModule';
import { StudentModule } from './components/StudentModule';
import { MarksModule } from './components/MarksModule';
import { LinkManagementModule } from './components/LinkManagementModule';
import { PublicPracticalForm } from './components/PublicPracticalForm';
import { AdminLoginModal } from './components/AdminLoginModal';
import { BootstrapSetupModal } from './components/BootstrapSetupModal';
import { PasswordRecoveryModal } from './components/PasswordRecoveryModal';
import { PortalLoginPage } from './components/PortalLoginPage';
import { AcademicSessionModule } from './components/AcademicSessionModule';
import { SemesterModule } from './components/SemesterModule';
import { ReportsAndDataModule, ReportsDataTab } from './components/ReportsAndDataModule';
import { SettingsModule, SettingsTab } from './components/SettingsModule';
import { MajorSubjectConfigModule } from './components/MajorSubjectConfigModule';
import { SubjectUpdateAdminModule } from './components/SubjectUpdateAdminModule';
import { NepStudentManagerModule } from './components/NepStudentManagerModule';
import { CiaMarksAdminModule } from './components/CiaMarksAdminModule';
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
  CollegeStats,
  AppearanceSettings,
} from './types';
import {
  getDepartments,
  getSubjects,
  getPracticalForms,
  getStudents,
  getCollegeStats,
  invalidateCollegeStatsCache,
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
import { AppearanceMode } from './types';

export default function App() {
  // Navigation & View State
  const [activeModule, setActiveModule] = useState<SidebarModuleKey>('overview');
  const [formBuilderTab, setFormBuilderTab] = useState<'forms' | 'links'>('forms');
  const [reportsDataTab, setReportsDataTab] = useState<ReportsDataTab>('analytics');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settingsAccountTab, setSettingsAccountTab] = useState<'profile' | 'password'>('profile');
  const [selectedFormForMarks, setSelectedFormForMarks] = useState<string | undefined>();
  const [publicFormToken, setPublicFormToken] = useState<string | null>(null);
  const [publicPortalMode, setPublicPortalMode] = useState<'practical' | 'subject-update' | 'cia'>('practical');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // College Data Models
  const [departments, setDepartments] = useState<Department[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [forms, setForms] = useState<PracticalForm[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [stats, setStats] = useState<CollegeStats>({
    totalDepartments: 0,
    totalSubjects: 0,
    totalPracticalForms: 0,
    totalStudents: 0,
    totalMarksSubmitted: 0,
    pendingMarksEntries: 0,
    activeFormLinks: 0,
    closedForms: 0,
  });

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

  const activePortalScope =
    publicFormToken ? 'staff' : detectPortalScopeFromUrl();
  const { mode: scopedThemeMode, setMode: setScopedThemeMode } = usePortalTheme(activePortalScope);

  // Modals
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showBootstrapModal, setShowBootstrapModal] = useState(false);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);

  // Apply Appearance Theme & Typography to Document (Strictly Scoped per Portal)
  const applyAppearance = (settings: AppearanceSettings, targetScope: 'admin' | 'staff' = activePortalScope) => {
    // 1. Dark / Light / System Default strictly scoped to active portal
    if (targetScope === 'admin') {
      applyPortalThemeToDom('admin', getPortalThemeMode('admin'));
    } else {
      applyPortalThemeToDom('staff', getPortalThemeMode('staff'));
    }

    // 2. Font Family
    const FONT_MAP: Record<string, string> = {
      Inter: 'Inter, system-ui, sans-serif',
      Roboto: 'Roboto, sans-serif',
      Poppins: 'Poppins, sans-serif',
      'Open Sans': '"Open Sans", sans-serif',
      Lato: 'Lato, sans-serif',
      Arial: 'Arial, sans-serif',
      'System Default': 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    };
    const targetFont = FONT_MAP[settings.selectedFont] || 'Inter, system-ui, sans-serif';
    document.body.style.fontFamily = targetFont;

    // 3. Theme Attribute
    document.documentElement.setAttribute('data-theme', settings.selectedTheme || 'blue');
  };

  const handleAppearanceChanged = (newSettings: AppearanceSettings) => {
    setPortalThemeMode('admin', newSettings.appearanceMode);
    setAppearanceSettings(newSettings);
    applyAppearance(newSettings, 'admin');
  };

  const handleAdminThemeModeChange = (nextMode: AppearanceMode) => {
    setPortalThemeMode('admin', nextMode);
    setAppearanceSettings((prev) => ({
      ...prev,
      appearanceMode: nextMode,
    }));
  };

  // Keep Admin UI theme mode synchronized with scopedThemeMode when in Admin Portal
  useEffect(() => {
    if (activePortalScope === 'admin') {
      setAppearanceSettings((prev) =>
        prev.appearanceMode === scopedThemeMode ? prev : { ...prev, appearanceMode: scopedThemeMode }
      );
    }
  }, [activePortalScope, scopedThemeMode]);

  // Read URL query params on boot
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

  const lastStatsLoadedAtRef = React.useRef<number>(0);

  // Lightweight live sync for practicalForms metadata only (small collection; avoids heavy full-collection listeners)
  useEffect(() => {
    if (!admin || publicFormToken) return;

    const onSubError = (err: any) => {
      console.warn('Firestore real-time listener notice:', err?.message || err);
    };

    let prevFormsSnapshot: PracticalForm[] | null = null;
    const countFormMetrics = (list: PracticalForm[]) => {
      let activeLinks = 0;
      let closedForms = 0;
      let totalEnrolled = 0;
      list.forEach((f) => {
        if (f.status === 'closed') closedForms++;
        else if (f.isActive !== false && f.status !== 'draft') activeLinks++;
        totalEnrolled += Number(f.studentCount || 0);
      });
      return { total: list.length, activeLinks, closedForms, totalEnrolled };
    };

    const unsubForms = subscribeToPracticalForms((liveForms) => {
      setForms(liveForms);
      const prevSnapshot = prevFormsSnapshot;
      prevFormsSnapshot = liveForms;
      // Initial snapshot mirrors loadCollegeDatabase(); only apply deltas on subsequent live changes
      if (!prevSnapshot) return;

      const prevM = countFormMetrics(prevSnapshot);
      const nextM = countFormMetrics(liveForms);
      setStats((prev) => ({
        ...prev,
        totalPracticalForms: liveForms.length,
        activeFormLinks: Math.max(0, prev.activeFormLinks + (nextM.activeLinks - prevM.activeLinks)),
        closedForms: Math.max(0, prev.closedForms + (nextM.closedForms - prevM.closedForms)),
        pendingMarksEntries:
          liveForms.length === 0
            ? 0
            : Math.max(0, prev.pendingMarksEntries + (nextM.totalEnrolled - prevM.totalEnrolled)),
      }));
    }, onSubError);

    return () => {
      unsubForms();
    };
  }, [admin, publicFormToken]);

  // Refresh overview statistics gracefully when returning to Dashboard Overview after > 45s
  useEffect(() => {
    if (!admin || publicFormToken) return;
    if (activeModule !== 'overview') return;
    const now = Date.now();
    if (lastStatsLoadedAtRef.current > 0 && now - lastStatsLoadedAtRef.current > 45000) {
      loadCollegeDatabase({ statsOnly: true, forceStatsRefresh: true });
    }
  }, [activeModule, admin, publicFormToken]);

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
          // On Staff Portal routes, preserve independent Staff theme preference and never apply Admin theme mode
          applyPortalThemeToDom('staff', getPortalThemeMode('staff'));
        }
      }

      // Check saved session (via memory/localStorage token or HttpOnly cookie)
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
    } catch (err) {
      console.error('Initialization error:', err);
    } finally {
      setLoading(false);
    }
  };

  const loadCollegeDatabase = async (options?: {
    statsOnly?: boolean;
    forceStatsRefresh?: boolean;
  }) => {
    try {
      if (options?.statsOnly) {
        invalidateCollegeStatsCache();
        const stt = await getCollegeStats({
          departments,
          subjects,
          practicalForms: forms,
          students,
          forceRefresh: true,
        }).catch((err) => {
          console.warn('Stats fetch warning:', err);
          return null;
        });
        if (stt) {
          lastStatsLoadedAtRef.current = Date.now();
          setStats(stt);
        }
        return;
      }

      const [d, s, f, st] = await Promise.all([
        getDepartments().catch((err) => {
          console.warn('Departments fetch warning:', err);
          return [];
        }),
        getSubjects().catch((err) => {
          console.warn('Subjects fetch warning:', err);
          return [];
        }),
        getPracticalForms().catch((err) => {
          console.warn('Practical forms fetch warning:', err);
          return [];
        }),
        getStudents().catch((err) => {
          console.warn('Students fetch warning:', err);
          return [];
        }),
      ]);

      const nextDepts = d || [];
      const nextSubjs = s || [];
      const nextForms = f || [];
      const nextStudents = st || [];

      setDepartments(nextDepts);
      setSubjects(nextSubjs);
      setForms(nextForms);
      setStudents(nextStudents);

      if (options?.forceStatsRefresh) {
        invalidateCollegeStatsCache();
      }
      const stt = await getCollegeStats({
        departments: nextDepts,
        subjects: nextSubjs,
        practicalForms: nextForms,
        students: nextStudents,
        forceRefresh: options?.forceStatsRefresh ?? true,
      }).catch((err) => {
        console.warn('Stats fetch warning:', err);
        return null;
      });
      if (stt) {
        lastStatsLoadedAtRef.current = Date.now();
        setStats(stt);
      }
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

  // Auth Handlers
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

  // Loading screen with institutional seal
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-slate-200">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-400 p-0.5 shadow-2xl shadow-blue-500/30 mb-5 animate-pulse">
          <div className="w-full h-full bg-slate-950 rounded-[14px] flex items-center justify-center">
            <GraduationCap className="w-7 h-7 text-blue-400" />
          </div>
        </div>
        <h2 className="text-base font-bold text-white tracking-tight">{collegeName}</h2>
        <p className="text-xs text-blue-400 font-medium mt-1">Practical Examination Marks Administration ERP</p>
        <div className="mt-6 flex items-center gap-2.5 text-xs text-slate-400">
          <div className="w-4 h-4 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          <span>Loading Examination Portal...</span>
        </div>
      </div>
    );
  }

  // Public Teacher / Examiner / Major Incharge Routes
  if (publicFormToken) {
    const exitPublic = () => {
      setPublicFormToken(null);
      setPublicPortalMode('practical');
      window.history.replaceState({}, '', '/');
    };
    if (publicPortalMode === 'subject-update') {
      return (
        <PublicSubjectUpdateForm
          token={publicFormToken}
          collegeName={collegeName}
          onExit={exitPublic}
        />
      );
    }
    if (publicPortalMode === 'cia') {
      return (
        <PublicCiaMarksForm
          token={publicFormToken}
          collegeName={collegeName}
          onExit={exitPublic}
        />
      );
    }
    return (
      <PublicPracticalForm
        token={publicFormToken}
        collegeName={collegeName}
        onExit={exitPublic}
      />
    );
  }

  // UN-AUTHENTICATED PORTAL ACCESS GATE
  // Portal link must open login first; never allow unauthenticated users to view the Dashboard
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
            onSuccess={() => {
              setShowRecoveryModal(false);
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex antialiased">
      {/* Simplified Collapsible Sidebar */}
      <Sidebar
        activeModule={activeModule}
        onSelectModule={(key) => {
          if (key === 'builder') {
            setFormBuilderTab('forms');
          } else if (key === 'settings') {
            setSettingsTab('general');
          } else if (key === 'appearance-settings') {
            setSettingsTab('customization');
          } else if (key === 'incharges') {
            setSettingsTab('incharges');
          } else if (key === 'logs') {
            setSettingsTab('logs');
          } else if (key === 'profile') {
            setSettingsAccountTab('profile');
            setSettingsTab('account');
          } else if (key === 'change-password') {
            setSettingsAccountTab('password');
            setSettingsTab('account');
          }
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
        {/* Top Navbar */}
        <header className="sticky top-0 z-20 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 sm:px-6 py-3.5 flex items-center justify-between">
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
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
              Practical Examination Marks ERP
            </span>
          </div>

          <div className="flex items-center gap-3">
            {admin ? (
              <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
                <span className="text-xs text-slate-300 font-semibold font-mono hidden md:inline">
                  {admin.username}
                </span>
                <button
                  onClick={handleLogout}
                  className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg transition-colors"
                  title="Logout"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowLoginModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/30 transition-all"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Admin Login</span>
              </button>
            )}
          </div>
        </header>

        {/* Content Body */}
        <main className="flex-1 p-6 space-y-6 max-w-7xl w-full mx-auto">

          {/* MODULE 1: DASHBOARD OVERVIEW */}
          {activeModule === 'overview' && (
            <div className="space-y-6">
              {/* College Hero Card */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                <div>
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20 mb-2">
                    <GraduationCap className="w-3.5 h-3.5" />
                    <span>College Examination Management ERP</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-100">
                    {collegeName}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl leading-relaxed">
                    Centralized platform for unlimited departments, subjects, practical examination form builders, verified student rosters, and teacher evaluation links.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={() => {
                      setFormBuilderTab('forms');
                      setActiveModule('builder');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25 transition-all"
                  >
                    <FileEdit className="w-4 h-4" />
                    <span>Build Practical Form</span>
                  </button>

                  {departments.length === 0 && (
                    <button
                      onClick={handleSeedDemoData}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-all"
                    >
                      <Sparkles className="w-4 h-4 text-emerald-400" />
                      <span>Seed Sample Architecture</span>
                    </button>
                  )}
                </div>
              </div>

              {/* 8 Statistics Cards (from Section 3) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div
                  onClick={() => setActiveModule('departments')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-blue-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    Total Departments
                  </span>
                  <p className="text-2xl font-bold text-slate-100 mt-1">{departments.length}</p>
                  <span className="text-[11px] text-blue-400 mt-0.5 block">View faculty depts</span>
                </div>

                <div
                  onClick={() => setActiveModule('subjects')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-blue-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    Total Subjects
                  </span>
                  <p className="text-2xl font-bold text-slate-100 mt-1">{subjects.length}</p>
                  <span className="text-[11px] text-blue-400 mt-0.5 block">Curriculum subjects</span>
                </div>

                <div
                  onClick={() => setActiveModule('builder')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-blue-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    Total Practical Forms & Papers
                  </span>
                  <p className="text-2xl font-bold text-slate-100 mt-1">{stats.totalPracticalForms}</p>
                  <span className="text-[11px] text-blue-400 mt-0.5 block">Examination forms & papers</span>
                </div>

                <div
                  onClick={() => setActiveModule('students')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-blue-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    Total Students
                  </span>
                  <p className="text-2xl font-bold text-slate-100 mt-1">{stats.totalStudents}</p>
                  <span className="text-[11px] text-blue-400 mt-0.5 block">Permanent student IDs</span>
                </div>

                <div
                  onClick={() => setActiveModule('marks')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-emerald-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider block">
                    Marks Submitted
                  </span>
                  <p className="text-2xl font-bold text-emerald-300 mt-1">{stats.totalMarksSubmitted}</p>
                  <span className="text-[11px] text-slate-500 mt-0.5 block">Evaluated candidates</span>
                </div>

                <div
                  onClick={() => setActiveModule('marks')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-amber-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-amber-400 uppercase tracking-wider block">
                    Pending Marks Entries
                  </span>
                  <p className="text-2xl font-bold text-amber-300 mt-1">{stats.pendingMarksEntries}</p>
                  <span className="text-[11px] text-slate-500 mt-0.5 block">Awaiting evaluation</span>
                </div>

                <div
                  onClick={() => {
                    setFormBuilderTab('links');
                    setActiveModule('builder');
                  }}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-cyan-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-cyan-400 uppercase tracking-wider block">
                    Active Form Links
                  </span>
                  <p className="text-2xl font-bold text-cyan-300 mt-1">{stats.activeFormLinks}</p>
                  <span className="text-[11px] text-slate-500 mt-0.5 block">Public tokens live</span>
                </div>

                <div
                  onClick={() => setActiveModule('builder')}
                  className="p-4 bg-slate-900 border border-slate-800 hover:border-rose-500/40 rounded-2xl shadow-sm cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-rose-400 uppercase tracking-wider block">
                    Closed Forms
                  </span>
                  <p className="text-2xl font-bold text-rose-300 mt-1">{stats.closedForms}</p>
                  <span className="text-[11px] text-slate-500 mt-0.5 block">Locked archives</span>
                </div>
              </div>

              {/* Quick Actions Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div
                  onClick={() => {
                    setFormBuilderTab('forms');
                    setActiveModule('builder');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-blue-500/50 rounded-2xl shadow-md cursor-pointer transition-all space-y-2 group"
                >
                  <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-400 w-fit">
                    <FileEdit className="w-5 h-5" />
                  </div>
                  <h3 className="font-bold text-slate-100 text-sm group-hover:text-blue-300 transition-colors">
                    Build New Practical Examination
                  </h3>
                  <p className="text-xs text-slate-400">
                    Create Google Forms-style practical evaluation forms with isolated access tokens.
                  </p>
                </div>

                <div
                  onClick={() => {
                    setReportsDataTab('export');
                    setActiveModule('reports-data');
                  }}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-2xl shadow-md cursor-pointer transition-all space-y-2 group"
                >
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 w-fit">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <h3 className="font-bold text-slate-100 text-sm group-hover:text-emerald-300 transition-colors">
                    Advanced College Export Center
                  </h3>
                  <p className="text-xs text-slate-400">
                    Export entire college marks, multi-sheet workbooks, or department ZIP archives.
                  </p>
                </div>

                <div
                  onClick={() => setActiveModule('links')}
                  className="p-5 bg-slate-900 border border-slate-800 hover:border-cyan-500/50 rounded-2xl shadow-md cursor-pointer transition-all space-y-2 group"
                >
                  <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 w-fit">
                    <Link2 className="w-5 h-5" />
                  </div>
                  <h3 className="font-bold text-slate-100 text-sm group-hover:text-cyan-300 transition-colors">
                    Form Link Management
                  </h3>
                  <p className="text-xs text-slate-400">
                    Shareable public subject URLs for external examiners (no login needed).
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ACADEMIC SESSIONS MANAGEMENT */}
          {activeModule === 'academic-sessions' && <AcademicSessionModule />}

          {/* ACADEMIC SEMESTER MANAGEMENT */}
          {activeModule === 'semesters' && <SemesterModule />}

          {/* MODULE 2: DEPARTMENT MANAGEMENT */}
          {activeModule === 'departments' && (
            <DepartmentModule
              departments={departments}
              subjects={subjects}
              forms={forms}
              students={students}
              onRefresh={loadCollegeDatabase}
            />
          )}

          {/* MODULE 3: SUBJECT MANAGEMENT */}
          {activeModule === 'subjects' && (
            <SubjectModule
              subjects={subjects}
              departments={departments}
              forms={forms}
              onRefresh={loadCollegeDatabase}
              onCreateFormForSubject={(subj) => {
                setActiveModule('builder');
              }}
            />
          )}

          {/* MAJOR-WISE NEP SUBJECT CONFIGURATION */}
          {activeModule === 'major-config' && (
            <MajorSubjectConfigModule departments={departments} />
          )}

          {/* SEPARATE SUBJECT UPDATE (NEP) STUDENT ROSTER & EXCEL UPLOAD */}
          {activeModule === 'nep-students' && (
            <NepStudentManagerModule
              departments={departments}
              onGoToSubjectUpdate={() => setActiveModule('subject-update')}
            />
          )}

          {/* SEPARATE MAJOR-WISE SUBJECT UPDATE MANAGEMENT */}
          {activeModule === 'subject-update' && (
            <SubjectUpdateAdminModule
              departments={departments}
              directoryStudents={students}
              onOpenPublicPreview={(token) => {
                setPublicPortalMode('subject-update');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* SEPARATE CIA MARKS ENTRY MANAGEMENT */}
          {activeModule === 'cia-marks' && (
            <CiaMarksAdminModule
              departments={departments}
              collegeName={collegeName}
              onOpenPublicPreview={(token) => {
                setPublicPortalMode('cia');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* MODULE 4: PRACTICAL FORM BUILDER */}
          {activeModule === 'builder' && (
            <FormBuilderModule
              forms={forms}
              departments={departments}
              subjects={subjects}
              activeTab={formBuilderTab}
              onTabChange={setFormBuilderTab}
              onRefresh={loadCollegeDatabase}
              onOpenMarksView={(form) => {
                setSelectedFormForMarks(form.id);
                setActiveModule('marks');
              }}
              onOpenStudentEnrollment={(form) => {
                setSelectedFormForMarks(form.id);
                setActiveModule('marks');
              }}
              onOpenPublicPreview={(token) => setPublicFormToken(token)}
            />
          )}

          {/* MODULE 5: STUDENT MANAGEMENT */}
          {activeModule === 'students' && (
            <StudentModule
              students={students}
              departments={departments}
              onRefresh={loadCollegeDatabase}
            />
          )}

          {/* MODULE 6: MARKS MANAGEMENT */}
          {activeModule === 'marks' && (
            <MarksModule
              forms={forms}
              departments={departments}
              selectedFormId={selectedFormForMarks}
              admin={admin}
              onRefresh={() => loadCollegeDatabase({ statsOnly: true, forceStatsRefresh: true })}
              onOpenPublicPreview={(token) => setPublicFormToken(token)}
              onOpenExaminerLinks={() => {
                setFormBuilderTab('links');
                setActiveModule('builder');
              }}
            />
          )}

          {/* MODULE 7: UNIFIED LINKS GENERATOR & SHARE HUB */}
          {activeModule === 'links' && (
            <LinkManagementModule
              forms={forms}
              departments={departments}
              subjects={subjects}
              onRefresh={loadCollegeDatabase}
              onOpenPublicPreview={(token) => {
                setPublicPortalMode('practical');
                setPublicFormToken(token);
              }}
              onOpenSubjectUpdatePreview={(token) => {
                setPublicPortalMode('subject-update');
                setPublicFormToken(token);
              }}
              onOpenCiaPreview={(token) => {
                setPublicPortalMode('cia');
                setPublicFormToken(token);
              }}
            />
          )}

          {/* UNIFIED REPORTS & DATA MODULE (Analytics, Reports, Export, Memo, Marks, Files) */}
          {activeModule === 'reports-data' && (
            <ReportsAndDataModule
              activeTab={reportsDataTab}
              onTabChange={setReportsDataTab}
              departments={departments}
              subjects={subjects}
              forms={forms}
              students={students}
              stats={stats}
              collegeName={collegeName}
              admin={admin}
              onOpenMarksManagement={() => setActiveModule('marks')}
              onOpenSettingsDatabase={() => {
                setSettingsTab('database');
                setActiveModule('settings');
              }}
              onDataChanged={loadCollegeDatabase}
            />
          )}

          {/* UNIFIED SETTINGS HUB (General, Customization, Profile & Password, Major Incharges, Activity Logs, Database) */}
          {(activeModule === 'settings' ||
            activeModule === 'appearance-settings' ||
            activeModule === 'incharges' ||
            activeModule === 'logs' ||
            activeModule === 'profile' ||
            activeModule === 'change-password') && (
            <SettingsModule
              activeTab={settingsTab}
              onTabChange={(tab) => {
                setSettingsTab(tab);
                if (activeModule !== 'settings') {
                  setActiveModule('settings');
                }
              }}
              accountInitialTab={settingsAccountTab}
              admin={admin}
              bootstrapStatus={bootstrapStatus}
              appearanceSettings={appearanceSettings}
              collegeName={collegeName}
              departments={departments}
              onAdminThemeModeChange={handleAdminThemeModeChange}
              onAppearanceChanged={handleAppearanceChanged}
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
              onDataChanged={loadCollegeDatabase}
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
