import React, { useState } from 'react';
import {
  Settings,
  Sliders,
  FileSpreadsheet,
  UserCheck,
  User,
  ArchiveRestore,
  ClipboardList,
} from 'lucide-react';
import {
  AdminProfile,
  AppearanceMode,
  AppearanceSettings,
  Department,
  SystemBootstrapStatus,
} from '../types';
import { AdminSettingsModule } from './AdminSettingsModule';
import { ProfileModule } from './ProfileModule';
import { MajorInchargeModule } from './MajorInchargeModule';
import { SessionExcelBackupPanel } from './SessionExcelBackupPanel';
import { ArchiveAuditModule } from './ArchiveAuditModule';
import { MemoDefaultsSettingsModule } from './MemoDefaultsSettingsModule';

export type SettingsTab = 'general' | 'memoDefaults' | 'backup' | 'archive' | 'incharges' | 'account';

interface SettingsModuleProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  admin: AdminProfile | null;
  bootstrapStatus: SystemBootstrapStatus | null;
  appearanceSettings: AppearanceSettings;
  collegeName: string;
  departments: Department[];
  onAdminThemeModeChange: (mode: AppearanceMode) => void;
  onUpdateInstitutionName: (name: string) => void;
  onAdminUpdated: (updated: AdminProfile) => void;
  onArchiveRestored?: () => void;
}

const TABS: Array<{
  id: SettingsTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'general', label: 'General', icon: Sliders },
  { id: 'memoDefaults', label: 'Memo Defaults', icon: ClipboardList },
  { id: 'backup', label: 'Backup (Excel)', icon: FileSpreadsheet },
  { id: 'archive', label: 'Archive (10 Days)', icon: ArchiveRestore },
  { id: 'incharges', label: 'Incharges', icon: UserCheck },
  { id: 'account', label: 'Account', icon: User },
];

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  activeTab,
  onTabChange,
  admin,
  bootstrapStatus,
  appearanceSettings,
  collegeName,
  departments,
  onAdminThemeModeChange,
  onUpdateInstitutionName,
  onAdminUpdated,
  onArchiveRestored,
}) => {
  const [accountKey, setAccountKey] = useState(0);

  const visibleTabs = admin
    ? TABS
    : TABS.filter((t) => t.id === 'general');

  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-400" />
            <h1 className="text-lg font-bold text-slate-100">Settings</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Essential college settings, full Session + Semester Excel backup, incharges, and admin account.
          </p>
        </div>

        <div
          className="flex flex-wrap gap-1.5 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800 w-fit"
          role="tablist"
          aria-label="Settings sections"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  if (tab.id === 'account') {
                    setAccountKey((k) => k + 1);
                  }
                  onTabChange(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white'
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

      {activeTab === 'general' && (
        <AdminSettingsModule
          admin={admin}
          bootstrapStatus={bootstrapStatus}
          adminThemeMode={appearanceSettings.appearanceMode}
          onAdminThemeModeChange={onAdminThemeModeChange}
          onUpdateInstitutionName={onUpdateInstitutionName}
          onAdminUpdated={onAdminUpdated}
        />
      )}

      {activeTab === 'memoDefaults' && admin && (
        <MemoDefaultsSettingsModule collegeName={collegeName} />
      )}

      {activeTab === 'backup' && admin && (
        <SessionExcelBackupPanel
          departments={departments}
          collegeName={collegeName}
        />
      )}

      {activeTab === 'archive' && admin && (
        <ArchiveAuditModule
          adminName={admin.fullName || admin.username || 'Admin'}
          onRestored={onArchiveRestored}
        />
      )}

      {activeTab === 'incharges' && admin && (
        <MajorInchargeModule departments={departments} />
      )}

      {activeTab === 'account' && admin && (
        <ProfileModule
          key={`profile_${accountKey}`}
          admin={admin}
          onProfileUpdated={onAdminUpdated}
          initialTab="profile"
        />
      )}
    </div>
  );
};
