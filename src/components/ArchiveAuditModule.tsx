import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  AlertCircle,
  AlertTriangle,
  History,
  FileX2,
  BookX,
} from 'lucide-react';
import { FormArchiveEntry } from '../types';
import {
  ARCHIVE_RETENTION_DAYS,
  getFormArchives,
  permanentlyDeleteFormArchive,
  restoreFormArchive,
} from '../services/formArchiveService';
import { formatPracticalPaperLabel } from '../lib/practicalMarksExcel';

interface ArchiveAuditModuleProps {
  adminName?: string;
  onRestored?: () => void;
}

function getDaysRemaining(expiresAt: string): number {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ArchiveAuditModule: React.FC<ArchiveAuditModuleProps> = ({
  adminName = 'Admin',
  onRestored,
}) => {
  const [entries, setEntries] = useState<FormArchiveEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'archived' | 'restored'>('archived');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FormArchiveEntry | null>(null);

  const loadArchives = useCallback(async () => {
    try {
      setLoading(true);
      const list = await getFormArchives(200);
      setEntries(list);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to load archive records.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadArchives();
  }, [loadArchives]);

  const counts = useMemo(() => {
    const active = entries.filter((e) => e.status === 'archived');
    return {
      activeCount: active.length,
      formsCount: active.filter((e) => e.type === 'FORM_DELETE').length,
      subjectsCount: active.filter((e) => e.type === 'SUBJECT_REMOVE').length,
      restoredCount: entries.filter((e) => e.status === 'restored').length,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (filter === 'all') return entries;
    return entries.filter((e) => e.status === filter);
  }, [entries, filter]);

  const handleRestore = async (entry: FormArchiveEntry) => {
    try {
      setBusyId(entry.id);
      setFeedback(null);
      const res = await restoreFormArchive(entry.id, adminName);
      setFeedback({ type: 'success', text: res.message });
      await loadArchives();
      onRestored?.();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to restore archived item.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!pendingDelete) return;
    try {
      setBusyId(pendingDelete.id);
      setFeedback(null);
      await permanentlyDeleteFormArchive(pendingDelete.id);
      const label =
        pendingDelete.type === 'FORM_DELETE'
          ? `form "${pendingDelete.formTitle}"`
          : `subject "${pendingDelete.removedSubjectName}"`;
      setPendingDelete(null);
      setFeedback({ type: 'success', text: `Permanently removed archived ${label}.` });
      await loadArchives();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to delete archive record.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ArchiveRestore className="w-5 h-5 text-amber-400" />
              <h2 className="text-base font-bold text-slate-100">
                Archive &amp; Simple Audit ({ARCHIVE_RETENTION_DAYS} Days)
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Deleted forms and unchecked subjects are hidden immediately from Export, Memo, and Marks File.
              Restore any item within {ARCHIVE_RETENTION_DAYS} days; expired items auto-delete.
            </p>
          </div>

          <button
            type="button"
            onClick={loadArchives}
            disabled={loading || busyId !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer disabled:opacity-50 w-fit"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">
              In Archive
            </span>
            <strong className="text-lg font-bold font-mono text-amber-400">
              {counts.activeCount}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">
              Deleted Forms
            </span>
            <strong className="text-lg font-bold font-mono text-rose-400">
              {counts.formsCount}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">
              Removed Subjects
            </span>
            <strong className="text-lg font-bold font-mono text-orange-400">
              {counts.subjectsCount}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">
              Restored
            </span>
            <strong className="text-lg font-bold font-mono text-emerald-400">
              {counts.restoredCount}
            </strong>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'archived', label: `Active Archive (${counts.activeCount})` },
            { id: 'restored', label: `Restored (${counts.restoredCount})` },
            { id: 'all', label: `All Audit (${entries.length})` },
          ] as const).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                filter === opt.id
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-center gap-2 p-3 rounded-xl border text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Audit & Restore List */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <History className="w-4 h-4 text-blue-400" />
            <span>Deletion &amp; Restore Audit Log</span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            Retention: {ARCHIVE_RETENTION_DAYS} days
          </span>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
            <span>Loading archived items...</span>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400 space-y-1">
            <p className="font-semibold text-slate-300">No items in this view</p>
            <p>
              {filter === 'archived'
                ? 'Deleted forms and unchecked subjects will appear here for 10 days with one-click Restore.'
                : 'No restored archive records yet.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {filteredEntries.map((entry) => {
              const paperLabel = formatPracticalPaperLabel(entry.subjectType || 'MJC', entry.paperName);
              const daysLeft = entry.status === 'archived' ? getDaysRemaining(entry.expiresAt) : 0;
              const isBusy = busyId === entry.id;

              return (
                <div
                  key={entry.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-800/30 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                          entry.type === 'FORM_DELETE'
                            ? 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                            : 'bg-orange-500/10 text-orange-300 border-orange-500/25'
                        }`}
                      >
                        {entry.type === 'FORM_DELETE' ? (
                          <FileX2 className="w-3 h-3" />
                        ) : (
                          <BookX className="w-3 h-3" />
                        )}
                        {entry.type === 'FORM_DELETE' ? 'Form Deleted' : 'Subject Removed'}
                      </span>

                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-800 text-blue-300 border border-slate-700">
                        {paperLabel}
                      </span>

                      {entry.status === 'archived' ? (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                            daysLeft <= 2
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                              : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {daysLeft} day{daysLeft === 1 ? '' : 's'} left
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                          <CheckCircle2 className="w-3 h-3" />
                          Restored
                        </span>
                      )}
                    </div>

                    <div className="text-sm font-bold text-slate-100 truncate">
                      {entry.type === 'SUBJECT_REMOVE'
                        ? `${entry.removedSubjectName} — ${entry.formTitle}`
                        : entry.formTitle}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      <span>{entry.session} &bull; {entry.semester}</span>
                      <span>Dept: <strong className="text-slate-300">{entry.departmentName || '—'}</strong></span>
                      <span className="font-mono text-slate-300">
                        {entry.enrollmentCount} students &bull; {entry.marksCount} marks
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-500">
                      Deleted by <strong className="text-slate-300">{entry.deletedBy}</strong> on{' '}
                      {formatDateTime(entry.deletedAt)}
                      {entry.status === 'restored' && entry.restoredAt && (
                        <>
                          {' '}&bull; Restored by{' '}
                          <strong className="text-emerald-400">{entry.restoredBy || 'Admin'}</strong> on{' '}
                          {formatDateTime(entry.restoredAt)}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Right-aligned Restore & Delete Now controls */}
                  <div className="flex items-center gap-2 shrink-0">
                    {entry.status === 'archived' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRestore(entry)}
                          disabled={busyId !== null}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/20 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>Restore</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPendingDelete(entry)}
                          disabled={busyId !== null}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border border-slate-700 hover:border-rose-500/40 disabled:opacity-50 transition-colors cursor-pointer"
                          title="Permanently delete from Archive now"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Delete Now</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* In-app Permanent Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/30 shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  Permanently Delete Archived Record?
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  This will permanently remove{' '}
                  <strong className="text-slate-200">
                    {pendingDelete.type === 'SUBJECT_REMOVE'
                      ? `${pendingDelete.removedSubjectName} from ${pendingDelete.formTitle}`
                      : pendingDelete.formTitle}
                  </strong>{' '}
                  ({pendingDelete.enrollmentCount} students, {pendingDelete.marksCount} marks) before the 10-day window ends. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={busyId !== null}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePermanentDelete}
                disabled={busyId !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white cursor-pointer disabled:opacity-50"
              >
                {busyId === pendingDelete.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Delete Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
