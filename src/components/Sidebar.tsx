import React from 'react';
import {
  LayoutDashboard,
  FileEdit,
  ClipboardList,
  CheckSquare,
  Link2,
  FileSpreadsheet,
  BarChart3,
  Settings,
  LogOut,
  GraduationCap,
  X,
} from 'lucide-react';

export type SidebarModuleKey =
  | 'overview'
  | 'practical'
  | 'subject-update'
  | 'cia-marks'
  | 'links'
  | 'export'
  | 'analytics'
  | 'settings';

interface SidebarProps {
  activeModule: SidebarModuleKey;
  onSelectModule: (key: SidebarModuleKey) => void;
  collegeName: string;
  adminUsername?: string;
  onLogout: () => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

const NAV_ITEMS: Array<{
  key: SidebarModuleKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  accent?: string;
}> = [
  { key: 'overview', label: 'Dashboard', icon: LayoutDashboard, accent: 'text-blue-400' },
  { key: 'practical', label: 'Practical', icon: FileEdit, accent: 'text-blue-400' },
  { key: 'subject-update', label: 'Subject Update', icon: ClipboardList, accent: 'text-indigo-400' },
  { key: 'cia-marks', label: 'CIA Marks', icon: CheckSquare, accent: 'text-emerald-400' },
  { key: 'links', label: 'Links', icon: Link2, accent: 'text-cyan-400' },
  { key: 'export', label: 'Export', icon: FileSpreadsheet, accent: 'text-emerald-400' },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, accent: 'text-amber-400' },
  { key: 'settings', label: 'Settings', icon: Settings, accent: 'text-slate-400' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeModule,
  onSelectModule,
  collegeName,
  adminUsername = 'Administrator',
  onLogout,
  isOpenMobile = false,
  onCloseMobile,
}) => {
  const handleSelect = (key: SidebarModuleKey) => {
    onSelectModule(key);
    if (onCloseMobile) onCloseMobile();
  };

  return (
    <>
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-slate-900 border-r border-slate-800 flex flex-col shrink-0 min-h-screen select-none transform transition-transform duration-200 md:static md:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* College Logo / Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5 text-blue-400" />
            </div>
            <div className="overflow-hidden">
              <h1 className="text-xs font-bold text-slate-100 truncate" title={collegeName}>
                {collegeName}
              </h1>
              <p className="text-[11px] text-slate-400 truncate">
                Admin Panel
              </p>
            </div>
          </div>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden p-1.5 text-slate-400 hover:text-white rounded-lg"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Simple Flat Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleSelect(item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-white' : item.accent || 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User Info & Logout Footer */}
        <div className="p-3 border-t border-slate-800 bg-slate-950/40">
          <div className="flex items-center justify-between p-2 rounded-xl bg-slate-800/40 border border-slate-700/50">
            <button
              type="button"
              onClick={() => handleSelect('settings')}
              className="flex items-center gap-2.5 overflow-hidden text-left hover:opacity-85 transition-opacity cursor-pointer"
              title="Open Settings"
            >
              <div className="w-7 h-7 rounded-lg bg-blue-600/30 border border-blue-500/40 flex items-center justify-center text-xs font-bold text-blue-300 uppercase shrink-0">
                {adminUsername.charAt(0)}
              </div>
              <div className="overflow-hidden">
                <p className="text-xs font-semibold text-slate-200 truncate">{adminUsername}</p>
                <p className="text-[11px] text-slate-400">Admin</p>
              </div>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
