import React from 'react';
import {
  FileSpreadsheet,
  ClipboardList,
  FileDown,
} from 'lucide-react';
import {
  AdminProfile,
  Department,
  PracticalForm,
  Subject,
} from '../types';
import { ExportCenterModule } from './ExportCenterModule';
import { MemoSheetModule } from './MemoSheetModule';
import { PracticalMarksGeneratorModule } from './PracticalMarksGeneratorModule';

export type ExportHubTab = 'marks-file' | 'memo' | 'export';

interface ReportsAndDataModuleProps {
  activeTab: ExportHubTab;
  onTabChange: (tab: ExportHubTab) => void;
  departments: Department[];
  subjects: Subject[];
  forms: PracticalForm[];
  collegeName: string;
  admin: AdminProfile | null;
  onOpenMarksManagement: () => void;
}

const TABS: Array<{
  id: ExportHubTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'marks-file', label: 'Marks File', icon: FileDown },
  { id: 'memo', label: 'Memo', icon: ClipboardList },
  { id: 'export', label: 'Export', icon: FileSpreadsheet },
];

export const ReportsAndDataModule: React.FC<ReportsAndDataModuleProps> = ({
  activeTab,
  onTabChange,
  departments,
  subjects,
  forms,
  collegeName,
  admin,
  onOpenMarksManagement,
}) => {
  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            <h1 className="text-lg font-bold text-slate-100">Export</h1>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Generate paper-wise Marks Files, Memo Sheets, or full Excel / ZIP exports.
          </p>
        </div>

        <div
          className="flex flex-wrap gap-1.5 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800 w-fit"
          role="tablist"
          aria-label="Export options"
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

      {activeTab === 'marks-file' && (
        <PracticalMarksGeneratorModule
          admin={admin}
          onOpenMarksManagement={onOpenMarksManagement}
        />
      )}

      {activeTab === 'memo' && <MemoSheetModule collegeName={collegeName} />}

      {activeTab === 'export' && (
        <ExportCenterModule
          departments={departments}
          subjects={subjects}
          forms={forms}
          collegeName={collegeName}
        />
      )}
    </div>
  );
};
