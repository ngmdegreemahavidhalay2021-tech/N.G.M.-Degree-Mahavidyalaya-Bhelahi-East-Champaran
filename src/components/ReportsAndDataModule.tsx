import React, { useState } from 'react';
import {
  BarChart3,
  FileText,
  FileSpreadsheet,
  ClipboardList,
  FileDown,
  FolderOpen,
  Building2,
  BookOpen,
  FileEdit,
  Users,
  CheckCircle2,
  Clock,
  Link2,
  Lock,
  ArrowRight,
  TrendingUp,
  Database,
  Download,
} from 'lucide-react';
import {
  AdminProfile,
  CollegeStats,
  Department,
  PracticalForm,
  Student,
  Subject,
} from '../types';
import { ReportsModule } from './ReportsModule';
import { ExportCenterModule } from './ExportCenterModule';
import { MemoSheetModule } from './MemoSheetModule';
import { PracticalMarksGeneratorModule } from './PracticalMarksGeneratorModule';
import { NepCiaReportsPanel } from './NepCiaReportsPanel';
import { downloadSessionBackupSnapshot } from '../services/databaseManagementService';

export type ReportsDataTab = 'analytics' | 'reports' | 'export' | 'memo' | 'marks' | 'files';

interface ReportsAndDataModuleProps {
  activeTab: ReportsDataTab;
  onTabChange: (tab: ReportsDataTab) => void;
  departments: Department[];
  subjects: Subject[];
  forms: PracticalForm[];
  students: Student[];
  stats: CollegeStats;
  collegeName: string;
  admin: AdminProfile | null;
  onOpenMarksManagement: () => void;
  onOpenSettingsDatabase: () => void;
  onDataChanged: () => Promise<void> | void;
}

const TABS: Array<{
  id: ReportsDataTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'analytics', label: 'Analytics', icon: TrendingUp },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'export', label: 'Export', icon: FileSpreadsheet },
  { id: 'memo', label: 'Memo', icon: ClipboardList },
  { id: 'marks', label: 'Marks', icon: FileDown },
  { id: 'files', label: 'Files', icon: FolderOpen },
];

export const ReportsAndDataModule: React.FC<ReportsAndDataModuleProps> = ({
  activeTab,
  onTabChange,
  departments,
  subjects,
  forms,
  students,
  stats,
  collegeName,
  admin,
  onOpenMarksManagement,
  onOpenSettingsDatabase,
}) => {
  const [reportsSubView, setReportsSubView] = useState<'practical' | 'subject-update' | 'cia'>('practical');
  const [backupSessionName, setBackupSessionName] = useState('2025-29');
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);

  const totalEvaluatedOrPending = stats.totalMarksSubmitted + stats.pendingMarksEntries;
  const completionPct =
    totalEvaluatedOrPending > 0
      ? Math.round((stats.totalMarksSubmitted / totalEvaluatedOrPending) * 100)
      : 0;

  const publishedFormsCount = forms.filter((f) => f.status === 'published').length;
  const draftFormsCount = forms.filter((f) => f.status === 'draft').length;
  const closedFormsCount = forms.filter((f) => f.status === 'closed').length;
  const lockedFormsCount = forms.filter((f) => f.isMarksLocked || f.isGlobalMarksLocked).length;

  const handleQuickBackupDownload = async () => {
    try {
      setDownloadingBackup(true);
      setBackupFeedback(null);
      const res = await downloadSessionBackupSnapshot(backupSessionName);
      setBackupFeedback(`Downloaded "${res.filename}" (${res.totalRecords} records).`);
    } catch (err: any) {
      setBackupFeedback(err.message || 'Failed to generate session snapshot backup.');
    } finally {
      setDownloadingBackup(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Unified Header & Section Tabs */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-blue-400" />
              <h1 className="text-lg sm:text-xl font-bold text-slate-100">Reports &amp; Data</h1>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Unified hub for Practical, NEP Subject Update, and CIA Marks analytics, reports, Excel/ZIP exports, memo sheets, marks file generation, and export snapshots.
            </p>
          </div>
        </div>

        <div
          className="flex flex-wrap gap-1.5 bg-slate-950/70 p-1.5 rounded-xl border border-slate-800"
          role="tablist"
          aria-label="Reports and Data sections"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {/* Primary Metric Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Departments
                </span>
                <Building2 className="w-4 h-4 text-blue-400" />
              </div>
              <p className="text-2xl font-bold text-slate-100 mt-1.5">{departments.length}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{subjects.length} curriculum subjects</p>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Total Students
                </span>
                <Users className="w-4 h-4 text-indigo-400" />
              </div>
              <p className="text-2xl font-bold text-slate-100 mt-1.5">{stats.totalStudents}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Permanent student records</p>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">
                  Practical Marks Submitted
                </span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-emerald-300 mt-1.5">{stats.totalMarksSubmitted}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{completionPct}% practical completion</p>
            </div>

            <div className="p-4 bg-slate-900 border border-slate-800 rounded-2xl">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider">
                  Practical Pending
                </span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-2xl font-bold text-amber-300 mt-1.5">{stats.pendingMarksEntries}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{stats.activeFormLinks} active form links</p>
            </div>
          </div>

          {/* Isolated NEP Subject Update & CIA Snapshot */}
          <NepCiaReportsPanel
            mode="analytics"
            departments={departments}
            collegeName={collegeName}
          />

          {/* Evaluation Progress & Practical Forms Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-100">Practical Evaluation Progress</h2>
                <span className="text-xs font-mono font-bold text-blue-400">{completionPct}%</span>
              </div>
              <div className="w-full h-3 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, completionPct))}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Total Forms</span>
                  <span className="text-base font-bold text-slate-100">{stats.totalPracticalForms}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] font-bold uppercase text-emerald-400 block">Submitted</span>
                  <span className="text-base font-bold text-emerald-300">{stats.totalMarksSubmitted}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] font-bold uppercase text-amber-400 block">Remaining</span>
                  <span className="text-base font-bold text-amber-300">{stats.pendingMarksEntries}</span>
                </div>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-100">Practical Forms Status Snapshot</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-1.5 text-emerald-400 text-[10px] font-bold uppercase">
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Published</span>
                  </div>
                  <p className="text-lg font-bold text-slate-100 mt-1">{publishedFormsCount}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-1.5 text-amber-400 text-[10px] font-bold uppercase">
                    <FileEdit className="w-3.5 h-3.5" />
                    <span>Draft</span>
                  </div>
                  <p className="text-lg font-bold text-slate-100 mt-1">{draftFormsCount}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-1.5 text-rose-400 text-[10px] font-bold uppercase">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Closed</span>
                  </div>
                  <p className="text-lg font-bold text-slate-100 mt-1">{closedFormsCount}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <div className="flex items-center gap-1.5 text-cyan-400 text-[10px] font-bold uppercase">
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Locked</span>
                  </div>
                  <p className="text-lg font-bold text-slate-100 mt-1">{lockedFormsCount}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onTabChange('reports')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 transition-colors cursor-pointer"
                >
                  <span>Detailed Paper &amp; Pending Reports</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('export')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer"
                >
                  <span>Open Export Center</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Department Distribution Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-100">Department Overview</h2>
              <span className="text-[11px] text-slate-400">{departments.length} departments</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase font-semibold text-[10px]">
                  <tr>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4 text-center">Code</th>
                    <th className="py-3 px-4 text-center">Subjects</th>
                    <th className="py-3 px-4 text-center">Practical Forms</th>
                    <th className="py-3 px-4 text-center">Assigned Candidates</th>
                    <th className="py-3 px-4 text-center">Directory Students</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {departments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No departments available.
                      </td>
                    </tr>
                  ) : (
                    departments.map((dept) => {
                      const deptSubjCount = subjects.filter((s) => s.departmentId === dept.id).length;
                      const deptForms = forms.filter((f) => f.departmentId === dept.id);
                      const deptFormCandidates = deptForms.reduce(
                        (acc, f) => acc + Number(f.studentCount || 0),
                        0
                      );
                      const deptDirStudents = students.filter((s) => s.departmentId === dept.id).length;
                      return (
                        <tr key={dept.id} className="hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-semibold text-slate-200">{dept.name}</td>
                          <td className="py-2.5 px-4 text-center font-mono font-bold text-blue-400">
                            {dept.code}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono">{deptSubjCount}</td>
                          <td className="py-2.5 px-4 text-center font-mono">{deptForms.length}</td>
                          <td className="py-2.5 px-4 text-center font-mono text-emerald-400">
                            {deptFormCandidates}
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono text-slate-300">
                            {deptDirStudents}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: REPORTS (Strictly separated Practical vs Subject Update vs CIA Marks) */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 bg-slate-900 border border-slate-800 p-2 rounded-xl">
            <button
              type="button"
              onClick={() => setReportsSubView('practical')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                reportsSubView === 'practical'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Practical Examination Reports
            </button>
            <button
              type="button"
              onClick={() => setReportsSubView('subject-update')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                reportsSubView === 'subject-update'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              NEP Subject Update Report
            </button>
            <button
              type="button"
              onClick={() => setReportsSubView('cia')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                reportsSubView === 'cia'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              CIA Marks Report
            </button>
          </div>

          {reportsSubView === 'practical' && (
            <ReportsModule
              departments={departments}
              subjects={subjects}
              forms={forms}
              students={students}
              collegeName={collegeName}
            />
          )}
          {reportsSubView === 'subject-update' && (
            <NepCiaReportsPanel
              mode="subject-update-report"
              departments={departments}
              collegeName={collegeName}
            />
          )}
          {reportsSubView === 'cia' && (
            <NepCiaReportsPanel
              mode="cia-report"
              departments={departments}
              collegeName={collegeName}
            />
          )}
        </div>
      )}

      {/* TAB 3: EXPORT */}
      {activeTab === 'export' && (
        <div className="space-y-5">
          <NepCiaReportsPanel
            mode="export-shortcuts"
            departments={departments}
            collegeName={collegeName}
          />
          <ExportCenterModule
            departments={departments}
            subjects={subjects}
            forms={forms}
            collegeName={collegeName}
          />
        </div>
      )}

      {/* TAB 4: MEMO */}
      {activeTab === 'memo' && <MemoSheetModule collegeName={collegeName} />}

      {/* TAB 5: MARKS (Practical Marks File Generator) */}
      {activeTab === 'marks' && (
        <PracticalMarksGeneratorModule
          admin={admin}
          onOpenMarksManagement={onOpenMarksManagement}
        />
      )}

      {/* TAB 6: FILES (Backup Snapshots & Export Files — without duplicating Settings Database Management) */}
      {activeTab === 'files' && (
        <div className="space-y-5">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-100">
                  Session Backup Snapshots &amp; Archive Files
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Export complete JSON archive snapshots by academic session, or open Database Management in Settings for storage administration.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenSettingsDatabase}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer shrink-0"
              >
                <Database className="w-3.5 h-3.5 text-blue-400" />
                <span>Open Database Management in Settings</span>
              </button>
            </div>

            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <label className="text-xs font-semibold text-slate-300">Session:</label>
                <input
                  type="text"
                  value={backupSessionName}
                  onChange={(e) => setBackupSessionName(e.target.value)}
                  placeholder="2025-29"
                  className="px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                />
              </div>
              <button
                type="button"
                disabled={downloadingBackup || !backupSessionName.trim()}
                onClick={handleQuickBackupDownload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {downloadingBackup ? 'Generating JSON Backup...' : 'Download Session Snapshot (.json)'}
                </span>
              </button>
            </div>

            {backupFeedback && (
              <p className="text-xs text-emerald-400 font-medium">{backupFeedback}</p>
            )}
          </div>

          <NepCiaReportsPanel
            mode="export-shortcuts"
            departments={departments}
            collegeName={collegeName}
          />
        </div>
      )}
    </div>
  );
};
