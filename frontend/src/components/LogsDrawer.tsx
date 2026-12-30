import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Copy,
  FileJson2,
  History,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatDurationMs, formatLogTime } from '../lib/format';
import type { ExecutionOutcome, LogLevel, TaskItem } from '../types/api';
import { StatusBadge } from './StatusBadge';
import { useDialogFocus } from './ui/useDialogFocus';
import { useToast } from './ui/ToastProvider';

const LOG_LEVEL_STYLE: Record<LogLevel, string> = {
  INFO: 'bg-[#173344] text-[#7ed0f2] border-[#265069]',
  WARN: 'bg-[#362811] text-[#f7c873] border-[#59401a]',
  ERROR: 'bg-[#3b1922] text-[#ff9bb0] border-[#662637]',
};

const OUTCOME_STYLE: Record<ExecutionOutcome, string> = {
  COMPLETED: 'border-status-completed-line bg-status-completed-bg text-status-completed-fg',
  FAILED: 'border-status-failed-line bg-status-failed-bg text-status-failed-fg',
  CANCELLED: 'border-status-pending-line bg-status-pending-bg text-status-pending-fg',
  LEASE_EXPIRED: 'border-status-running-line bg-status-running-bg text-status-running-fg',
  REPLAYED: 'border-status-blocked-line bg-status-blocked-bg text-status-blocked-fg',
};

const LEVEL_FILTERS: Array<'ALL' | LogLevel> = ['ALL', 'INFO', 'WARN', 'ERROR'];

interface LogsDrawerProps {
  task: TaskItem | null;
  taskTitlesById: Map<string, string>;
  upstreamTasks?: TaskItem[];
  onClose: () => void;
}

const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|api[-_]?key|authorization|cookie|credential/i;

function redactSensitivePayload(value: unknown, depth = 0): unknown {
  if (depth > 10 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitivePayload(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY_PATTERN.test(key)
      ? '[REDACTED]'
      : redactSensitivePayload(entry, depth + 1);
  }
  return out;
}

export function LogsDrawer({
  task,
  taskTitlesById,
  upstreamTasks = [],
  onClose,
}: LogsDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { notify } = useToast();

  const [copiedId, setCopiedId] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [levelFilter, setLevelFilter] = useState<'ALL' | LogLevel>('ALL');

  useDialogFocus(Boolean(task), drawerRef, onClose);

  useEffect(() => {
    setCopiedId(false);
    setCopiedLogs(false);
    setLevelFilter('ALL');
  }, [task?.id]);

  const filteredLogs = useMemo(() => {
    if (!task) {
      return [];
    }
    if (levelFilter === 'ALL') {
      return task.executionLogs;
    }
    return task.executionLogs.filter((entry) => entry.level === levelFilter);
  }, [task, levelFilter]);

  if (!task) {
    return null;
  }

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(task.id);
      setCopiedId(true);
      notify('Task ID copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      notify('Clipboard access unavailable in this browser context.', 'error');
    }
  };

  const handleCopyLogs = async () => {
    const text = filteredLogs
      .map((entry) => `[${entry.timestamp}] [${entry.level}] ${entry.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      notify('Execution logs copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedLogs(false), 1600);
    } catch {
      notify('Clipboard access unavailable in this browser context.', 'error');
    }
  };

  return (
    <div
      className="animate-tf-fade fixed inset-0 z-50 flex justify-end bg-terminal/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="animate-tf-drawer flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={task.status} />
              <span className="tnum rounded-[4px] border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                P{task.priority}
              </span>
              <span className="tnum rounded-[4px] border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                Attempts {task.attempts}/{task.maxAttempts}
              </span>
              <span className="tnum rounded-[4px] border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                gen #{task.fencingGeneration}
              </span>
            </div>
            <h2 id={titleId} className="text-lg font-semibold leading-snug tracking-tight text-ink">
              {task.title}
            </h2>
            {task.description && (
              <p className="text-sm leading-relaxed text-ink-secondary">{task.description}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close logs drawer"
            onClick={onClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] text-ink-muted transition hover:bg-surface-hover hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="tf-scroll flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-5 py-5 sm:px-6">
          {task.blockedReason && (
            <div className="flex items-start gap-2.5 rounded-[8px] border border-status-blocked-line bg-status-blocked-bg px-4 py-3 text-xs text-status-blocked-fg">
              <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{task.blockedReason}</span>
            </div>
          )}

          {task.failureReason && (
            <div className="flex items-start gap-2.5 rounded-[8px] border border-status-failed-line bg-status-failed-bg px-4 py-3 text-xs text-status-failed-fg">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{task.failureReason}</span>
            </div>
          )}

          <dl className="grid grid-cols-1 gap-3.5 rounded-[8px] border border-line bg-surface-subtle p-4 text-xs sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Task ID
              </dt>
              <dd className="mt-1">
                <button
                  type="button"
                  onClick={() => void handleCopyId()}
                  aria-label="Copy task ID"
                  title="Copy task ID"
                  className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-[4px] font-mono text-xs text-ink transition hover:text-accent"
                >
                  <span className="truncate">{task.id}</span>
                  {copiedId ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-status-completed-fg"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  )}
                </button>
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Handler
              </dt>
              <dd className="mt-1 truncate font-mono text-xs text-ink">
                {task.handlerType ?? 'Planning only'}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Worker / Lease Owner
              </dt>
              <dd className="mt-1 truncate font-mono text-xs text-ink">
                {task.workerId ?? (task.claimedBy ? `user:${task.claimedBy.slice(-6)}` : 'Unclaimed')}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Execution ID
              </dt>
              <dd className="mt-1 truncate font-mono text-xs text-ink">
                {task.executionId ?? '—'}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Started / Completed
              </dt>
              <dd className="tnum mt-1 font-mono text-[11px] text-ink-secondary">
                {task.startedAt ? formatLogTime(task.startedAt) : '—'}
                {' → '}
                {task.completedAt
                  ? formatLogTime(task.completedAt)
                  : task.failedAt
                    ? `${formatLogTime(task.failedAt)} (failed)`
                    : '—'}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Last Heartbeat / Retry
              </dt>
              <dd className="tnum mt-1 font-mono text-[11px] text-ink-secondary">
                {task.lastHeartbeatAt ? formatLogTime(task.lastHeartbeatAt) : '—'}
                {task.nextRunAt ? ` · retry ${formatLogTime(task.nextRunAt)}` : ''}
              </dd>
            </div>

            <div className="min-w-0 sm:col-span-2">
              <dt className="font-mono text-[10px] font-medium tracking-[0.05em] text-ink-muted uppercase">
                Prerequisites
              </dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {task.dependsOn.length === 0 ? (
                  <span className="text-ink-secondary">None (root task)</span>
                ) : (
                  task.dependsOn.map((depId) => (
                    <span
                      key={depId}
                      className="rounded-[5px] border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-secondary"
                    >
                      {taskTitlesById.get(depId) ?? depId.slice(-6)}
                    </span>
                  ))
                )}
              </dd>
            </div>

            {task.leaseExpiresAt && (
              <div className="flex items-center gap-1.5 border-t border-line pt-3 font-medium text-status-running-fg sm:col-span-2">
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Lease expires at {new Date(task.leaseExpiresAt).toLocaleTimeString()}</span>
              </div>
            )}
          </dl>

          {task.handlerType && (
            <section aria-label="Task input and persisted output" className="grid gap-3 sm:grid-cols-2">
              <div className="overflow-hidden rounded-[8px] border border-line bg-surface-subtle">
                <div className="flex items-center gap-1.5 border-b border-line px-3 py-2 text-[11px] font-semibold text-ink">
                  <FileJson2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  Input Payload
                </div>
                <pre className="tf-scroll max-h-48 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-ink-secondary">
                  {JSON.stringify(redactSensitivePayload(task.inputPayload ?? {}), null, 2)}
                </pre>
              </div>
              <div className="overflow-hidden rounded-[8px] border border-line bg-surface-subtle">
                <div className="flex items-center gap-1.5 border-b border-line px-3 py-2 text-[11px] font-semibold text-ink">
                  <FileJson2 className="h-3.5 w-3.5 text-status-completed-fg" aria-hidden="true" />
                  Persisted Output
                </div>
                <pre className="tf-scroll max-h-48 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-ink-secondary">
                  {task.outputResult !== null && task.outputResult !== undefined
                    ? JSON.stringify(task.outputResult, null, 2)
                    : 'No output persisted yet.'}
                </pre>
              </div>
            </section>
          )}

          {upstreamTasks.length > 0 && (
            <section aria-label="Upstream dependency outputs" className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <FileJson2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Upstream Dependency Results</span>
                <span className="tnum rounded-[4px] bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                  {upstreamTasks.length}
                </span>
              </div>
              <div className="space-y-2">
                {upstreamTasks.map((dep) => (
                  <div
                    key={dep.id}
                    className="overflow-hidden rounded-[8px] border border-line bg-surface-subtle"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
                      <span className="font-medium text-ink">
                        {dep.title}{' '}
                        <span className="font-mono text-[10px] text-ink-muted">
                          ({dep.handlerType ?? 'planning only'})
                        </span>
                      </span>
                      <StatusBadge status={dep.status} compact />
                    </div>
                    <pre className="tf-scroll max-h-32 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed text-ink-secondary">
                      {dep.outputResult !== null && dep.outputResult !== undefined
                        ? JSON.stringify(dep.outputResult, null, 2)
                        : 'No output persisted yet.'}
                    </pre>
                  </div>
                ))}
              </div>
            </section>
          )}

          {task.executionHistory.length > 0 && (
            <section aria-label="Execution attempt history">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                <History className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Execution History</span>
                <span className="tnum rounded-[4px] bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                  {task.executionHistory.length}
                </span>
              </div>
              <div className="divide-y divide-line overflow-hidden rounded-[8px] border border-line bg-surface">
                {task.executionHistory
                  .slice()
                  .reverse()
                  .map((entry, idx) => (
                    <div
                      key={`${entry.executionId}-${idx}`}
                      className="flex flex-wrap items-start justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${OUTCOME_STYLE[entry.status]}`}
                          >
                            {entry.status}
                          </span>
                          <span className="tnum font-mono text-[11px] text-ink-secondary">
                            attempt #{entry.attempt} · gen #{entry.fencingGeneration}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-ink-muted">
                          {entry.workerId ?? 'unassigned'} · {formatDurationMs(entry.durationMs)}
                        </div>
                        {entry.errorMessage && (
                          <div className="break-words text-[11px] text-status-failed-fg">
                            {entry.errorMessage}
                          </div>
                        )}
                      </div>
                      <time
                        dateTime={entry.finishedAt}
                        className="tnum shrink-0 font-mono text-[10px] text-ink-muted"
                      >
                        {formatLogTime(entry.finishedAt)}
                      </time>
                    </div>
                  ))}
              </div>
            </section>
          )}

          <section aria-label="Execution log stream">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Execution Logs</span>
                <span className="tnum rounded-[4px] bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                  {filteredLogs.length}/{task.executionLogs.length}
                </span>
              </div>

              {task.executionLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyLogs()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[5px] border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-hover"
                >
                  {copiedLogs ? (
                    <Check className="h-3.5 w-3.5 text-status-completed-fg" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  )}
                  Copy logs
                </button>
              )}
            </div>

            {task.executionLogs.length > 0 && (
              <div
                className="mb-3 flex flex-wrap gap-1.5"
                role="group"
                aria-label="Filter logs by level"
              >
                {LEVEL_FILTERS.map((level) => {
                  const active = levelFilter === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setLevelFilter(level)}
                      className={`min-h-[32px] rounded-[5px] border px-2.5 font-mono text-[11px] font-medium transition ${
                        active
                          ? 'border-ink bg-ink text-white'
                          : 'border-line bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink'
                      }`}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
            )}

            {task.executionLogs.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-line-strong bg-surface-subtle p-6 text-center text-sm text-ink-muted">
                No execution log entries recorded yet.
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-line-strong bg-surface-subtle p-6 text-center text-sm text-ink-muted">
                No {levelFilter} log entries for this task.
              </div>
            ) : (
              <div className="tf-scroll-dark overflow-hidden rounded-[9px] border border-terminal-line bg-terminal">
                <div className="divide-y divide-terminal-line/70 font-mono text-xs leading-relaxed text-[#e4eaef]">
                  {filteredLogs.map((entry, idx) => (
                    <div
                      key={`${entry.timestamp}-${idx}`}
                      className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-start sm:gap-3"
                    >
                      <div className="flex shrink-0 items-center gap-2">
                        <time
                          dateTime={entry.timestamp}
                          title={entry.timestamp}
                          className="tnum whitespace-nowrap text-[11px] text-[#8c9ba8]"
                        >
                          {formatLogTime(entry.timestamp)}
                        </time>
                        <span
                          className={`inline-flex w-12 shrink-0 justify-center rounded-[4px] border px-1 py-0.5 text-[10px] font-semibold ${LOG_LEVEL_STYLE[entry.level]}`}
                        >
                          {entry.level}
                        </span>
                      </div>
                      <span className="min-w-0 flex-1 break-words text-[#e6edf3]">
                        {entry.message}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
