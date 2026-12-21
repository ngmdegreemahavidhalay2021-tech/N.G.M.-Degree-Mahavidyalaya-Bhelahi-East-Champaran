import React, { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import type { AssignedMajorSummary, MasterSubject } from '../types';

export function getFormAssignedMajors(item: {
  majorSubjectId?: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  departmentId?: string;
  departmentName?: string;
  assignedMajors?: AssignedMajorSummary[];
}): AssignedMajorSummary[] {
  if (Array.isArray(item.assignedMajors) && item.assignedMajors.length > 0) {
    return item.assignedMajors;
  }
  if (!item.majorSubjectCode) return [];
  return [
    {
      majorSubjectId: item.majorSubjectId || '',
      majorSubjectCode: item.majorSubjectCode,
      majorSubjectName: item.majorSubjectName || item.majorSubjectCode,
      departmentId: item.departmentId,
      departmentName: item.departmentName,
    },
  ];
}

export function formatAssignedMajorCodes(item: {
  majorSubjectId?: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  assignedMajors?: AssignedMajorSummary[];
}): string {
  const majors = getFormAssignedMajors(item);
  if (majors.length === 0) return item.majorSubjectCode || '';
  return majors.map((m) => m.majorSubjectCode).join(', ');
}

interface MultiMajorPickerProps {
  majorSubjects: MasterSubject[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  label?: string;
  helperText?: string;
}

export const MultiMajorPicker: React.FC<MultiMajorPickerProps> = ({
  majorSubjects,
  selectedIds,
  onChange,
  label = 'Major Subjects (MJC) *',
  helperText = 'Select one or more Major subjects to allot.',
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return majorSubjects;
    return majorSubjects.filter(
      (m) =>
        m.subjectName.toLowerCase().includes(q) ||
        m.subjectCode.toLowerCase().includes(q) ||
        (m.departmentName || '').toLowerCase().includes(q)
    );
  }, [majorSubjects, query]);

  const toggleId = (id: string) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const handleSelectAll = () => {
    const merged = new Set(selectedIds);
    filtered.forEach((m) => merged.add(m.id));
    onChange(Array.from(merged));
  };

  const handleClear = () => {
    onChange([]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[11px] font-bold uppercase text-slate-300">
          {label}
          <span className="ml-2 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono text-[10px] normal-case">
            {selectedIds.length} selected
          </span>
        </label>
        <div className="flex items-center gap-2 text-[10px] font-semibold">
          <button
            type="button"
            onClick={handleSelectAll}
            className="text-blue-400 hover:text-blue-300 cursor-pointer"
          >
            Select All
          </button>
          <span className="text-slate-600">|</span>
          <button
            type="button"
            onClick={handleClear}
            className="text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-700 space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter MJC subjects by name or code..."
            className="w-full pl-8 pr-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
          {filtered.length === 0 ? (
            <div className="col-span-full py-4 text-center text-xs text-slate-500">
              No matching Major (MJC) subjects found.
            </div>
          ) : (
            filtered.map((m) => {
              const checked = selectedIds.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleId(m.id)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                    checked
                      ? 'bg-indigo-600/20 border-indigo-500/50 text-white'
                      : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] font-bold text-indigo-300 truncate">
                      {m.subjectCode}
                    </div>
                    <div className="text-[11px] truncate">{m.subjectName}</div>
                  </div>
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                      checked
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'border-slate-600 bg-slate-950'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-1.5 border-t border-slate-800/80">
            {selectedIds.map((id) => {
              const m = majorSubjects.find((s) => s.id === id);
              if (!m) return null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono font-bold text-indigo-300"
                >
                  {m.subjectCode}
                </span>
              );
            })}
          </div>
        )}
      </div>
      {helperText && <p className="text-[10px] text-slate-400">{helperText}</p>}
    </div>
  );
};
