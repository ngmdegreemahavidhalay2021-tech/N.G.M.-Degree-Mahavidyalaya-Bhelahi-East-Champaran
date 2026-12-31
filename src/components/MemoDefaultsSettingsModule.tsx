import React, { useEffect, useState } from 'react';
import {
  UserCheck,
  Save,
  Trash2,
  Plus,
  Download,
  Calendar,
  Building2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Edit3,
} from 'lucide-react';
import { MemoProfessorDefault } from '../types/memo';
import {
  deleteMemoProfessorDefault,
  getMemoProfessorDefaults,
  importExistingMemoConfigsToDefaults,
  normalizeSubjectKey,
  saveMemoProfessorDefault,
} from '../services/memoService';
import { getPracticalSubjects } from '../services/collegeService';
import { MEMO_BLANK_DATE_SPACE, formatMemoDate } from '../lib/memoExport';

interface MemoDefaultsSettingsModuleProps {
  collegeName?: string;
}

const DEFAULT_COLLEGE_CENTRE = 'NGM DEGREE COLLEGE, BHELAHI';

export const MemoDefaultsSettingsModule: React.FC<MemoDefaultsSettingsModuleProps> = ({
  collegeName,
}) => {
  const [defaults, setDefaults] = useState<MemoProfessorDefault[]>([]);
  const [knownSubjects, setKnownSubjects] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingSubject, setDeletingSubject] = useState<string | null>(null);
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add / Edit form state
  const [showEditor, setShowEditor] = useState(false);
  const [subjectInput, setSubjectInput] = useState('');
  const [collegeCentre, setCollegeCentre] = useState(DEFAULT_COLLEGE_CENTRE);
  const [professor1Name, setProfessor1Name] = useState('');
  const [professor1College, setProfessor1College] = useState('');
  const [professor2Name, setProfessor2Name] = useState('');
  const [professor2College, setProfessor2College] = useState('');
  const [defaultExamDate, setDefaultExamDate] = useState('');
  const [columnCount, setColumnCount] = useState<4 | 5>(5);

  const loadData = async (forceRefresh = false) => {
    try {
      setLoading(true);
      const [defs, subjList] = await Promise.all([
        getMemoProfessorDefaults(forceRefresh),
        getPracticalSubjects().catch(() => []),
      ]);
      setDefaults(defs);
      const subjSet = new Set<string>();
      subjList.forEach((s) => {
        if (s.isActive === false) return;
        const clean = normalizeSubjectKey(s.name);
        if (clean) subjSet.add(clean);
      });
      defs.forEach((d) => {
        const clean = normalizeSubjectKey(d.subject);
        if (clean) subjSet.add(clean);
      });
      setKnownSubjects(Array.from(subjSet).sort((a, b) => a.localeCompare(b)));
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to load Memo Professor defaults.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(true);
  }, []);

  const openNewEditor = (prefillSubject = '') => {
    setSubjectInput(prefillSubject);
    setCollegeCentre(collegeName?.trim() || DEFAULT_COLLEGE_CENTRE);
    setProfessor1Name('');
    setProfessor1College('');
    setProfessor2Name('');
    setProfessor2College('');
    setDefaultExamDate('');
    setColumnCount(5);
    setMessage(null);
    setShowEditor(true);
  };

  const openEditEditor = (item: MemoProfessorDefault) => {
    setSubjectInput(item.subject);
    setCollegeCentre(item.collegeCentre || DEFAULT_COLLEGE_CENTRE);
    setProfessor1Name(item.professor1Name || '');
    setProfessor1College(item.professor1College || '');
    setProfessor2Name(item.professor2Name || '');
    setProfessor2College(item.professor2College || '');
    setDefaultExamDate(item.defaultExamDate || '');
    setColumnCount(item.columnCount === 4 ? 4 : 5);
    setMessage(null);
    setShowEditor(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSubj = normalizeSubjectKey(subjectInput);
    if (!cleanSubj) {
      setMessage({ type: 'err', text: 'Subject name is required.' });
      return;
    }
    if (
      !professor1Name.trim() ||
      !professor1College.trim() ||
      !professor2Name.trim() ||
      !professor2College.trim()
    ) {
      setMessage({
        type: 'err',
        text: 'Enter Professor 1 & 2 names and colleges.',
      });
      return;
    }
    try {
      setSaving(true);
      setMessage(null);
      await saveMemoProfessorDefault({
        subject: cleanSubj,
        collegeCentre: collegeCentre.trim() || DEFAULT_COLLEGE_CENTRE,
        professor1Name: professor1Name.trim(),
        professor1College: professor1College.trim(),
        professor2Name: professor2Name.trim(),
        professor2College: professor2College.trim(),
        defaultExamDate: defaultExamDate.trim(),
        columnCount,
      });
      setShowEditor(false);
      setMessage({
        type: 'ok',
        text: `Fixed default professors saved for ${cleanSubj}. Every new Session/Semester will use these by default (editable per session).`,
      });
      await loadData(true);
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to save default professors.' });
    } finally {
      setSaving(false);
    }
  };

  const handleImportExisting = async () => {
    try {
      setImporting(true);
      setMessage(null);
      const res = await importExistingMemoConfigsToDefaults();
      if (res.importedCount === 0 && res.skippedCount === 0) {
        setMessage({
          type: 'err',
          text: 'No saved professor entries found in existing Memo configs to import.',
        });
      } else {
        setMessage({
          type: 'ok',
          text: `Imported ${res.importedCount} subject professor default(s) (date kept blank). Skipped ${res.skippedCount} already-fixed subject(s).`,
        });
      }
      await loadData(true);
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to import existing professor names.' });
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteSubject) return;
    try {
      setDeletingSubject(confirmDeleteSubject);
      await deleteMemoProfessorDefault(confirmDeleteSubject);
      setMessage({
        type: 'ok',
        text: `Removed fixed default for ${confirmDeleteSubject}. Existing session overrides remain unchanged.`,
      });
      setConfirmDeleteSubject(null);
      await loadData(true);
    } catch (err: any) {
      setMessage({ type: 'err', text: err?.message || 'Failed to remove default.' });
    } finally {
      setDeletingSubject(null);
    }
  };

  const configuredSet = new Set(defaults.map((d) => normalizeSubjectKey(d.subject)));
  const unconfiguredSubjects = knownSubjects.filter((s) => !configuredSet.has(s));

  return (
    <div className="space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-slate-100">
              Memo Fixed Default Professors &amp; Date
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Yahan jo Professor 1 &amp; 2 fix kar denge wo har naye Session/Semester me directly isi master setting se aayenge (purane session se retrieve nahi honge), aur har session me unhe edit bhi kiya ja sakta hai. Default Date khali chhodne par Memo me hath se date bharne ka space (<span className="font-mono text-slate-300">________</span>) aayega.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleImportExisting}
            disabled={importing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer disabled:opacity-50"
          >
            {importing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5 text-cyan-400" />
            )}
            <span>Import Existing Once</span>
          </button>

          <button
            type="button"
            onClick={() => openNewEditor('')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add / Fix Subject</span>
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            message.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {message.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
          <button type="button" onClick={() => setMessage(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
          <span>Loading fixed Memo defaults...</span>
        </div>
      ) : defaults.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <p className="text-xs text-slate-300">
            Abhi koi fixed default professor save nahi hai.
          </p>
          <p className="text-[11px] text-slate-400">
            Upar <strong>&ldquo;Import Existing Once&rdquo;</strong> dabayein taaki pehle se dale hue sabhi professors ek baar yahan fix ho jayein, ya <strong>&ldquo;Add / Fix Subject&rdquo;</strong> se naya jodein.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {defaults.map((item) => (
            <div
              key={item.id}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-100 truncate">{item.subject}</h3>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5 flex items-center gap-1">
                    <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
                    <span>{item.collegeCentre || DEFAULT_COLLEGE_CENTRE}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditEditor(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteSubject(item.subject)}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                    aria-label={`Remove default for ${item.subject}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400 shrink-0">Prof 1:</span>
                  <span className="text-slate-100 font-medium text-right">
                    {item.professor1Name}
                    {item.professor1College ? ` (${item.professor1College})` : ''}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-400 shrink-0">Prof 2:</span>
                  <span className="text-slate-100 font-medium text-right">
                    {item.professor2Name}
                    {item.professor2College ? ` (${item.professor2College})` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                  <span className="text-slate-400 flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-500" />
                    Default Date:
                  </span>
                  <span className="font-mono text-[11px] text-amber-300">
                    {item.defaultExamDate?.trim()
                      ? formatMemoDate(item.defaultExamDate)
                      : `Blank (${MEMO_BLANK_DATE_SPACE.slice(0, 12)})`}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && unconfiguredSubjects.length > 0 && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Subjects without fixed default yet ({unconfiguredSubjects.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unconfiguredSubjects.map((subj) => (
              <button
                key={subj}
                type="button"
                onClick={() => openNewEditor(subj)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-700 cursor-pointer"
              >
                <Plus className="w-3 h-3 text-emerald-400" />
                <span>{subj}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Default Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto space-y-4">
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-base font-bold text-slate-100">
              Fix Default Memo Professors
            </h3>

            <form onSubmit={handleSave} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Subject Name *
                </label>
                <input
                  type="text"
                  required
                  list="memo-default-subjects"
                  value={subjectInput}
                  onChange={(e) => setSubjectInput(e.target.value)}
                  placeholder="e.g. PHYSICS"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 uppercase"
                />
                <datalist id="memo-default-subjects">
                  {knownSubjects.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Default College + Centre
                </label>
                <input
                  type="text"
                  value={collegeCentre}
                  onChange={(e) => setCollegeCentre(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-950/60 border border-slate-800 rounded-xl">
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Professor 1 Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={professor1Name}
                    onChange={(e) => setProfessor1Name(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Professor 1 College *
                  </label>
                  <input
                    type="text"
                    required
                    value={professor1College}
                    onChange={(e) => setProfessor1College(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-950/60 border border-slate-800 rounded-xl">
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Professor 2 Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={professor2Name}
                    onChange={(e) => setProfessor2Name(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Professor 2 College *
                  </label>
                  <input
                    type="text"
                    required
                    value={professor2College}
                    onChange={(e) => setProfessor2College(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold uppercase text-slate-300">
                      Default Date (Optional)
                    </label>
                    {defaultExamDate && (
                      <button
                        type="button"
                        onClick={() => setDefaultExamDate('')}
                        className="text-[10px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={defaultExamDate}
                    onChange={(e) => setDefaultExamDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Khali chhodne par Memo me hath se date bharne ka space aayega.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Default Roll Columns
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-700">
                    {([4, 5] as const).map((cols) => (
                      <button
                        key={cols}
                        type="button"
                        onClick={() => setColumnCount(cols)}
                        className={`py-1.5 rounded text-xs font-bold cursor-pointer ${
                          columnCount === cols
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {cols} Cols
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-4 py-2 text-xs text-slate-400 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Fixed Default</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDeleteSubject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-100">
              Remove Fixed Default?
            </h3>
            <p className="text-xs text-slate-400">
              Remove fixed default professors for <strong>{confirmDeleteSubject}</strong>? Already saved session memos will remain untouched.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSubject(null)}
                className="px-3.5 py-1.5 text-xs text-slate-400 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingSubject === confirmDeleteSubject}
                onClick={handleConfirmDelete}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingSubject ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
