import { AlertCircle, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/api';
import type { TaskItem } from '../types/api';
import { StatusBadge } from './StatusBadge';

export interface TaskFormPayload {
  title: string;
  description: string;
  priority: number;
  maxAttempts: number;
  dependsOn?: string[];
}

interface TaskModalProps {
  open: boolean;
  editingTask: TaskItem | null;
  availableTasks: TaskItem[];
  onClose: () => void;
  onSubmit: (payload: TaskFormPayload, taskId?: string) => Promise<void>;
}

function formatApiError(err: ApiError, titlesById: Map<string, string>): string {
  if (
    err.code === 'CYCLIC_DEPENDENCY' &&
    typeof err.details === 'object' &&
    err.details !== null &&
    'cycle' in err.details &&
    Array.isArray((err.details as { cycle?: unknown }).cycle)
  ) {
    const cycleIds = (err.details as { cycle: unknown[] }).cycle.filter(
      (id): id is string => typeof id === 'string'
    );
    if (cycleIds.length > 0) {
      const cycleLabels = cycleIds.map((id) => titlesById.get(id) ?? id.slice(-6));
      return `Cycle detected: ${cycleLabels.join(' → ')} (${err.code})`;
    }
  }
  return `${err.message} (${err.code})`;
}

export function TaskModal({ open, editingTask, availableTasks, onClose, onSubmit }: TaskModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState(5);
  const [maxAttemptsInput, setMaxAttemptsInput] = useState('3');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setPriority(editingTask.priority);
      setMaxAttemptsInput(String(editingTask.maxAttempts));
      setDependsOn(editingTask.dependsOn);
    } else {
      setTitle('');
      setDescription('');
      setPriority(5);
      setMaxAttemptsInput('3');
      setDependsOn([]);
    }
  }, [open, editingTask]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const dependenciesLocked =
    editingTask !== null && (editingTask.status === 'RUNNING' || editingTask.status === 'COMPLETED');

  const candidateDeps = availableTasks.filter((t) => t.id !== editingTask?.id);
  const titlesById = new Map<string, string>(availableTasks.map((t) => [t.id, t.title]));

  const toggleDependency = (depId: string) => {
    setDependsOn((prev) =>
      prev.includes(depId) ? prev.filter((id) => id !== depId) : [...prev, depId]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const parsedAttempts = Number(maxAttemptsInput);
      const payload: TaskFormPayload = {
        title: title.trim(),
        description: description.trim(),
        priority,
        maxAttempts: Number.isFinite(parsedAttempts)
          ? Math.min(10, Math.max(1, Math.round(parsedAttempts)))
          : 3,
      };
      if (!dependenciesLocked) {
        payload.dependsOn = dependsOn;
      }
      await onSubmit(payload, editingTask?.id);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(formatApiError(err, titlesById));
      } else {
        setError('Unable to save task. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            {editingTask ? 'Edit Task' : 'Create New Task'}
          </h2>
          <button
            type="button"
            aria-label="Close task modal"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Title</label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Run integration tests"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional execution details..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Priority (1–10): <span className="font-semibold text-indigo-600">{priority}</span>
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="mt-2 w-full accent-indigo-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Max Attempts</label>
              <input
                type="number"
                min={1}
                max={10}
                value={maxAttemptsInput}
                onChange={(e) => setMaxAttemptsInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">
                Dependencies (<code>dependsOn</code>)
              </label>
              <span className="text-[11px] text-slate-500">{dependsOn.length} selected</span>
            </div>
            {dependenciesLocked ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Dependencies cannot be modified while a task is {editingTask.status}. Title,
                description, priority, and max attempts can still be updated.
              </p>
            ) : candidateDeps.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
                No other tasks exist yet. This task will start as READY.
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {candidateDeps.map((candidate) => (
                  <label
                    key={candidate.id}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm transition hover:bg-slate-50"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={dependsOn.includes(candidate.id)}
                        onChange={() => toggleDependency(candidate.id)}
                        className="shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="truncate font-medium text-slate-800">{candidate.title}</span>
                    </span>
                    <span className="shrink-0">
                      <StatusBadge status={candidate.status} />
                    </span>
                  </label>
                ))}
              </div>
            )}
            <p className="mt-1.5 text-[11px] text-slate-500">
              Backend validates for cycles (DFS) and rejects cyclic graphs with 400 Bad Request.
            </p>
          </div>

          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 bg-white px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
