import React, { useState } from 'react';
import {
  FileEdit,
  Users,
  Award,
  BookOpen,
  Building2,
  ClipboardList,
  UserPlus,
  Sliders,
  CheckSquare,
  UserCheck,
} from 'lucide-react';
import {
  AdminProfile,
  Department,
  PracticalForm,
  Student,
  Subject,
} from '../types';
import { FormBuilderModule } from './FormBuilderModule';
import { StudentModule } from './StudentModule';
import { MarksModule } from './MarksModule';
import { DepartmentModule } from './DepartmentModule';
import { SubjectModule } from './SubjectModule';
import { SubjectUpdateAdminModule } from './SubjectUpdateAdminModule';
import { NepStudentManagerModule } from './NepStudentManagerModule';
import { MajorSubjectConfigModule } from './MajorSubjectConfigModule';
import { CiaMarksAdminModule } from './CiaMarksAdminModule';
import { MajorInchargeModule } from './MajorInchargeModule';

export type PracticalWorkspaceTab = 'forms' | 'students' | 'marks' | 'setup';
export type SubjectUpdateWorkspaceTab = 'forms' | 'students' | 'rules';
export type CiaWorkspaceTab = 'forms' | 'students' | 'incharges';

interface PracticalWorkspaceProps {
  activeTab: PracticalWorkspaceTab;
  onTabChange: (tab: PracticalWorkspaceTab) => void;
  forms: PracticalForm[];
  departments: Department[];
  subjects: Subject[];
  students: Student[];
  admin: AdminProfile | null;
  selectedFormId?: string;
  onSelectFormId: (formId: string) => void;
  onRefresh: () => void;
  onRefreshStats?: () => void;
  onOpenPublicPreview: (token: string) => void;
  onOpenLinks: () => void;
}

export const PracticalWorkspace: React.FC<PracticalWorkspaceProps> = ({
  activeTab,
  onTabChange,
  forms,
  departments,
  subjects,
  students,
  admin,
  selectedFormId,
  onSelectFormId,
  onRefresh,
  onRefreshStats,
  onOpenPublicPreview,
  onOpenLinks,
}) => {
  const [setupSubTab, setSetupSubTab] = useState<'departments' | 'subjects'>('departments');

  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div>
          <h1 className="text-lg font-bold text-slate-100">Practical Management</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Create practical forms, upload student rosters, enter marks, and manage departments and subjects in one place.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800">
          {([
            { id: 'forms', label: 'Forms', icon: FileEdit },
            { id: 'students', label: 'Students', icon: Users },
            { id: 'marks', label: 'Marks Entry', icon: Award },
            { id: 'setup', label: 'Departments & Subjects', icon: Building2 },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'forms' && (
        <FormBuilderModule
          forms={forms}
          departments={departments}
          subjects={subjects}
          activeTab="forms"
          onTabChange={() => {}}
          onRefresh={onRefresh}
          onOpenMarksView={(form) => {
            onSelectFormId(form.id);
            onTabChange('marks');
          }}
          onOpenStudentEnrollment={(form) => {
            onSelectFormId(form.id);
            onTabChange('marks');
          }}
          onOpenPublicPreview={onOpenPublicPreview}
        />
      )}

      {activeTab === 'students' && (
        <StudentModule
          students={students}
          departments={departments}
          onRefresh={onRefresh}
        />
      )}

      {activeTab === 'marks' && (
        <MarksModule
          forms={forms}
          departments={departments}
          selectedFormId={selectedFormId}
          admin={admin}
          onRefresh={() => (onRefreshStats ? onRefreshStats() : onRefresh())}
          onOpenPublicPreview={onOpenPublicPreview}
          onOpenExaminerLinks={onOpenLinks}
        />
      )}

      {activeTab === 'setup' && (
        <div className="space-y-4">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setSetupSubTab('departments')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                setupSubTab === 'departments'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Departments</span>
            </button>
            <button
              type="button"
              onClick={() => setSetupSubTab('subjects')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                setupSubTab === 'subjects'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Practical Subjects</span>
            </button>
          </div>

          {setupSubTab === 'departments' ? (
            <DepartmentModule
              departments={departments}
              subjects={subjects}
              forms={forms}
              students={students}
              onRefresh={onRefresh}
            />
          ) : (
            <SubjectModule
              subjects={subjects}
              departments={departments}
              forms={forms}
              onRefresh={onRefresh}
              onCreateFormForSubject={() => onTabChange('forms')}
            />
          )}
        </div>
      )}
    </div>
  );
};

interface SubjectUpdateWorkspaceProps {
  activeTab: SubjectUpdateWorkspaceTab;
  onTabChange: (tab: SubjectUpdateWorkspaceTab) => void;
  departments: Department[];
  directoryStudents: Student[];
  onOpenPublicPreview: (token: string) => void;
}

export const SubjectUpdateWorkspace: React.FC<SubjectUpdateWorkspaceProps> = ({
  activeTab,
  onTabChange,
  departments,
  directoryStudents,
  onOpenPublicPreview,
}) => {
  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div>
          <h1 className="text-lg font-bold text-slate-100">Subject Update</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Create subject update forms, add or upload students, and configure eligible major subject rules.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800">
          {([
            { id: 'forms', label: 'Forms', icon: ClipboardList },
            { id: 'students', label: 'Students', icon: UserPlus },
            { id: 'rules', label: 'Subject Rules', icon: Sliders },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'forms' && (
        <SubjectUpdateAdminModule
          departments={departments}
          directoryStudents={directoryStudents}
          onOpenPublicPreview={onOpenPublicPreview}
        />
      )}

      {activeTab === 'students' && (
        <NepStudentManagerModule
          departments={departments}
          onGoToSubjectUpdate={() => onTabChange('forms')}
        />
      )}

      {activeTab === 'rules' && (
        <MajorSubjectConfigModule departments={departments} />
      )}
    </div>
  );
};

interface CiaMarksWorkspaceProps {
  activeTab: CiaWorkspaceTab;
  onTabChange: (tab: CiaWorkspaceTab) => void;
  departments: Department[];
  collegeName: string;
  onOpenPublicPreview: (token: string) => void;
}

export const CiaMarksWorkspace: React.FC<CiaMarksWorkspaceProps> = ({
  activeTab,
  onTabChange,
  departments,
  collegeName,
  onOpenPublicPreview,
}) => {
  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div>
          <h1 className="text-lg font-bold text-slate-100">CIA Marks</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Create CIA forms, enter marks, upload students, and manage major incharges.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800">
          {([
            { id: 'forms', label: 'Forms & Marks', icon: CheckSquare },
            { id: 'students', label: 'Students', icon: UserPlus },
            { id: 'incharges', label: 'Incharges', icon: UserCheck },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'forms' && (
        <CiaMarksAdminModule
          departments={departments}
          collegeName={collegeName}
          onOpenPublicPreview={onOpenPublicPreview}
        />
      )}

      {activeTab === 'students' && (
        <NepStudentManagerModule
          departments={departments}
          onGoToSubjectUpdate={() => onTabChange('forms')}
        />
      )}

      {activeTab === 'incharges' && (
        <MajorInchargeModule departments={departments} />
      )}
    </div>
  );
};
