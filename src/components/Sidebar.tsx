import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  BookOpen,
  Users,
  FileEdit,
  Award,
  BarChart3,
  Settings,
  LogOut,
  GraduationCap,
  ChevronDown,
  ChevronRight,
  Sliders,
  ClipboardList,
  CheckSquare,
  UserPlus,
  Link2,
  X,
} from 'lucide-react';

export type SidebarModuleKey =
  | 'overview'
  | 'academic-sessions'
  | 'semesters'
  | 'students'
  | 'nep-students'
  | 'subjects'
  | 'major-config'
  | 'departments'
  | 'subject-update'
  | 'cia-marks'
  | 'builder'
  | 'links'
  | 'marks'
  | 'reports-data'
  | 'settings'
  | 'appearance-settings'
  | 'incharges'
  | 'logs'
  | 'profile'
  | 'change-password';

interface SidebarProps {
  activeModule: SidebarModuleKey;
  onSelectModule: (key: SidebarModuleKey) => void;
  collegeName: string;
  adminUsername?: string;
  onLogout: () => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

interface MenuGroup {
  id: string;
  title: string;
  items: Array<{
    key: SidebarModuleKey;
    label: string;
    icon: React.FC<{ className?: string }>;
    matchKeys?: SidebarModuleKey[];
  }>;
}

const COLLAPSIBLE_GROUPS: MenuGroup[] = [
  {
    id: 'academic',
    title: 'Academic Management',
    items: [
      {
        key: 'students',
        label: 'Practical Students',
        icon: Users,
        matchKeys: ['students', 'academic-sessions', 'semesters'],
      },
      {
        key: 'nep-students',
        label: 'Subject Update Students',
        icon: UserPlus,
      },
      { key: 'subjects', label: 'Subject Management', icon: BookOpen },
      { key: 'major-config', label: 'Major Subject Config', icon: Sliders },
      { key: 'departments', label: 'Department Management', icon: Building2 },
    ],
  },
  {
    id: 'examination',
    title: 'Examination Management',
    items: [
      { key: 'subject-update', label: 'Subject Update', icon: ClipboardList },
      { key: 'cia-marks', label: 'CIA Marks Entry', icon: CheckSquare },
      {
        key: 'builder',
        label: 'Practical Forms',
        icon: FileEdit,
      },
      { key: 'marks', label: 'Practical Marks', icon: Award },
    ],
  },
];

const SETTINGS_MODULE_KEYS: SidebarModuleKey[] = [
  'settings',
  'appearance-settings',
  'incharges',
  'logs',
  'profile',
  'change-password',
];

function findParentGroupIdForModule(key: SidebarModuleKey): string | null {
  for (const group of COLLAPSIBLE_GROUPS) {
    const matched = group.items.some((item) =>
      item.matchKeys ? item.matchKeys.includes(key) : item.key === key
    );
    if (matched) return group.id;
  }
  return null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeModule,
  onSelectModule,
  collegeName,
  adminUsername = 'Administrator',
  onLogout,
  isOpenMobile = false,
  onCloseMobile,
}) => {
  // Single-accordion rule: only one parent menu may be expanded at a time (or null when all collapsed)
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(() =>
    findParentGroupIdForModule(activeModule)
  );

  // Sync expanded group cleanly whenever route/module changes externally (e.g., Dashboard cards or quick links)
  useEffect(() => {
    const targetGroupId = findParentGroupIdForModule(activeModule);
    setExpandedGroupId(targetGroupId);
  }, [activeModule]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroupId((prev) => (prev === groupId ? null : groupId));
  };

  const handleSelect = (key: SidebarModuleKey) => {
    const targetGroupId = findParentGroupIdForModule(key);
    setExpandedGroupId(targetGroupId);
    onSelectModule(key);
    if (onCloseMobile) onCloseMobile();
  };

  const overviewActive = activeModule === 'overview';
  const linksActive = activeModule === 'links';
  const reportsDataActive = activeModule === 'reports-data';
  const settingsActive = SETTINGS_MODULE_KEYS.includes(activeModule);

  const renderGroup = (group: MenuGroup) => {
    const isExpanded = expandedGroupId === group.id;
    const hasActiveChild = group.items.some((i) =>
      i.matchKeys ? i.matchKeys.includes(activeModule) : i.key === activeModule
    );

    return (
      <div key={group.id} className="space-y-1">
        <button
          type="button"
          onClick={() => toggleGroup(group.id)}
          aria-expanded={isExpanded}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
            hasActiveChild
              ? 'text-blue-400 bg-blue-500/10'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
          }`}
        >
          <span className="truncate">{group.title}</span>
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
          )}
        </button>

        {isExpanded && (
          <div className="space-y-0.5 pl-2.5 border-l border-slate-800/80 ml-2.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = item.matchKeys
                ? item.matchKeys.includes(activeModule)
                : activeModule === item.key;

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelect(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-white' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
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
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 border-r border-slate-800 flex flex-col shrink-0 min-h-screen select-none transform transition-transform duration-200 md:static md:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* College Logo / Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-400 p-0.5 shadow-md shadow-blue-500/20 shrink-0">
              <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
                <GraduationCap className="w-5 h-5 text-blue-400" />
              </div>
            </div>
            <div className="overflow-hidden">
              <h1 className="text-xs font-bold text-slate-100 truncate" title={collegeName}>
                {collegeName}
              </h1>
              <p className="text-[10px] text-blue-400 font-semibold tracking-wide">
                EXAMINATION ERP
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

        {/* Clean Single-Accordion Navigation */}
        <nav className="flex-1 p-3 space-y-2 overflow-y-auto custom-scrollbar">
          {/* 1. Dashboard */}
          <button
            type="button"
            onClick={() => handleSelect('overview')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
              overviewActive
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                : 'text-slate-200 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <LayoutDashboard
              className={`w-4 h-4 shrink-0 ${
                overviewActive ? 'text-white' : 'text-blue-400'
              }`}
            />
            <span className="truncate">Dashboard</span>
          </button>

          {/* 2. Academic Management & 3. Examination Management */}
          {COLLAPSIBLE_GROUPS.map(renderGroup)}

          {/* 3.5. Links Hub (Practical Marks, Subject Update, CIA Marks) */}
          <button
            type="button"
            onClick={() => handleSelect('links')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
              linksActive
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                : 'text-slate-200 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <Link2
              className={`w-4 h-4 shrink-0 ${
                linksActive ? 'text-white' : 'text-cyan-400'
              }`}
            />
            <span className="truncate">Links</span>
          </button>

          {/* 4. Reports & Data (Icon + Name only) */}
          <button
            type="button"
            onClick={() => handleSelect('reports-data')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
              reportsDataActive
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                : 'text-slate-200 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <BarChart3
              className={`w-4 h-4 shrink-0 ${
                reportsDataActive ? 'text-white' : 'text-blue-400'
              }`}
            />
            <span className="truncate">Reports &amp; Data</span>
          </button>

          {/* 5. Unified Settings */}
          <button
            type="button"
            onClick={() => handleSelect('settings')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors text-left cursor-pointer ${
              settingsActive
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                : 'text-slate-200 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <Settings
              className={`w-4 h-4 shrink-0 ${
                settingsActive ? 'text-white' : 'text-slate-400'
              }`}
            />
            <span className="truncate">Settings</span>
          </button>
        </nav>

        {/* User Info & Logout Footer */}
        <div className="p-3 border-t border-slate-800 bg-slate-950/40">
          <div className="flex items-center justify-between p-2 rounded-xl bg-slate-800/40 border border-slate-700/50">
            <button
              type="button"
              onClick={() => handleSelect('profile')}
              className="flex items-center gap-2.5 overflow-hidden text-left hover:opacity-85 transition-opacity cursor-pointer"
              title="Open Profile & Account Settings"
            >
              <div className="w-7 h-7 rounded-lg bg-blue-600/30 border border-blue-500/40 flex items-center justify-center text-xs font-bold text-blue-300 uppercase shrink-0">
                {adminUsername.charAt(0)}
              </div>
              <div className="overflow-hidden">
                <p className="text-xs font-semibold text-slate-200 truncate">{adminUsername}</p>
                <p className="text-[10px] text-slate-400">Administrator</p>
              </div>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
              title="Log out of Admin session"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
