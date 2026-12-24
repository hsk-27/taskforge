import { Check, Clock, Copy, Terminal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LogLevel, TaskItem } from '../types/api';
import { StatusBadge } from './StatusBadge';

const LOG_LEVEL_STYLE: Record<LogLevel, string> = {
  INFO: 'bg-sky-500/15 text-sky-300',
  WARN: 'bg-amber-500/15 text-amber-300',
  ERROR: 'bg-rose-500/15 text-rose-300',
};

interface LogsDrawerProps {
  task: TaskItem | null;
  taskTitlesById: Map<string, string>;
  onClose: () => void;
}

export function LogsDrawer({ task, taskTitlesById, onClose }: LogsDrawerProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!task) {
      return;
    }
    setCopied(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [task, onClose]);

  if (!task) {
    return null;
  }

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(task.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div className="space-y-1 pr-4">
            <div className="flex items-center gap-2">
              <StatusBadge status={task.status} />
              <span className="text-xs text-slate-500">Priority {task.priority}</span>
              <span className="text-xs text-slate-500">
                Attempts {task.attempts}/{task.maxAttempts}
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900">{task.title}</h2>
            {task.description && <p className="text-sm text-slate-600">{task.description}</p>}
          </div>
          <button
            type="button"
            aria-label="Close logs drawer"
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
            <div className="min-w-0">
              <div className="text-slate-500">Task ID</div>
              <button
                type="button"
                onClick={() => void handleCopyId()}
                aria-label="Copy task ID"
                title="Copy Task ID"
                className="mt-0.5 flex max-w-full min-w-0 items-center gap-1.5 font-mono text-slate-800 hover:text-indigo-600"
              >
                <span className="truncate">{task.id}</span>
                {copied ? (
                  <Check className="h-3 w-3 shrink-0 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3 shrink-0 text-slate-400" />
                )}
              </button>
            </div>
            <div className="min-w-0">
              <div className="text-slate-500">Worker / Lease</div>
              <div className="mt-0.5 truncate font-mono text-slate-800">
                {task.workerId ?? (task.claimedBy ? `user:${task.claimedBy.slice(-6)}` : 'Unclaimed')}
              </div>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <div className="text-slate-500">Prerequisites</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {task.dependsOn.length === 0 ? (
                  <span className="text-slate-600">None (root task)</span>
                ) : (
                  task.dependsOn.map((depId) => (
                    <span
                      key={depId}
                      className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-slate-700"
                    >
                      {taskTitlesById.get(depId) ?? depId.slice(-6)}
                    </span>
                  ))
                )}
              </div>
            </div>
            {task.leaseExpiresAt && (
              <div className="flex items-center gap-1.5 text-amber-700 sm:col-span-2">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                Lease expires at {new Date(task.leaseExpiresAt).toLocaleTimeString()}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-700 uppercase">
              <Terminal className="h-3.5 w-3.5" />
              Embedded Execution Logs ({task.executionLogs.length})
            </div>

            {task.executionLogs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-slate-500">
                No log entries recorded yet.
              </p>
            ) : (
              <div className="space-y-2.5 overflow-hidden rounded-xl bg-slate-950 p-4 font-mono text-xs text-slate-200">
                {task.executionLogs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp}-${idx}`}
                    className="flex flex-wrap items-start gap-x-2.5 gap-y-1 sm:flex-nowrap"
                  >
                    <span className="shrink-0 text-slate-500">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${LOG_LEVEL_STYLE[entry.level]}`}
                    >
                      {entry.level}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-slate-100">
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
