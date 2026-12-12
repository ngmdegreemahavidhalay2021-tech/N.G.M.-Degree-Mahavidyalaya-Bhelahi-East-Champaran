import React, { useState } from 'react';
import {
  Settings,
  Sliders,
  Palette,
  User,
  History,
  Database,
} from 'lucide-react';
import {
  AdminProfile,
  AppearanceMode,
  AppearanceSettings,
  SystemBootstrapStatus,
} from '../types';
import { AdminSettingsModule } from './AdminSettingsModule';
import { SystemSettingsModule } from './SystemSettingsModule';
import { ProfileModule } from './ProfileModule';
import { ActivityLogsModule } from './ActivityLogsModule';
import { DatabaseManagementModule } from './DatabaseManagementModule';

export type SettingsTab =
  | 'general'
  | 'customization'
  | 'account'
  | 'logs'
  | 'database';

interface SettingsModuleProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  accountInitialTab?: 'profile' | 'password';
  admin: AdminProfile | null;
  bootstrapStatus: SystemBootstrapStatus | null;
  appearanceSettings: AppearanceSettings;
  collegeName: string;
  onAdminThemeModeChange: (mode: AppearanceMode) => void;
  onAppearanceChanged: (settings: AppearanceSettings) => void;
  onUpdateInstitutionName: (name: string) => void;
  onAdminUpdated: (updated: AdminProfile) => void;
  onDataChanged: () => Promise<void> | void;
}

const TABS: Array<{
  id: SettingsTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'general', label: 'General Settings', icon: Sliders },
  { id: 'customization', label: 'System Customization', icon: Palette },
  { id: 'account', label: 'Profile & Password', icon: User },
  { id: 'logs', label: 'Activity Logs', icon: History },
  { id: 'database', label: 'Database Management', icon: Database },
];

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  activeTab,
  onTabChange,
  accountInitialTab = 'profile',
  admin,
  bootstrapStatus,
  appearanceSettings,
  collegeName,
  onAdminThemeModeChange,
  onAppearanceChanged,
  onUpdateInstitutionName,
  onAdminUpdated,
  onDataChanged,
}) => {
  const [accountKey, setAccountKey] = useState(0);

  const visibleTabs = admin
    ? TABS
    : TABS.filter((t) => t.id !== 'account' && t.id !== 'database');

  return (
    <div className="space-y-5">
      {/* Unified Settings Header & Navigation Tabs */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-400" />
            <h1 className="text-lg sm:text-xl font-bold text-slate-100">Settings</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Centralized configuration for general institution settings, appearance customization, account security, activity logs, and database storage management.
          </p>
        </div>

        <div
          className="flex flex-wrap gap-1.5 bg-slate-950/70 p-1.5 rounded-xl border border-slate-800"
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

      {/* TAB 1: GENERAL SETTINGS */}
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

      {/* TAB 2: SYSTEM CUSTOMIZATION */}
      {activeTab === 'customization' && (
        <SystemSettingsModule
          currentSettings={appearanceSettings}
          onSettingsChanged={onAppearanceChanged}
          collegeName={collegeName}
        />
      )}

      {/* TAB 3: PROFILE & PASSWORD */}
      {activeTab === 'account' && admin && (
        <ProfileModule
          key={`${accountInitialTab}_${accountKey}`}
          admin={admin}
          onProfileUpdated={onAdminUpdated}
          initialTab={accountInitialTab}
        />
      )}

      {/* TAB 4: ACTIVITY LOGS */}
      {activeTab === 'logs' && <ActivityLogsModule />}

      {/* TAB 5: DATABASE MANAGEMENT */}
      {activeTab === 'database' && admin && (
        <DatabaseManagementModule admin={admin} onDataChanged={onDataChanged} />
      )}
    </div>
  );
};
