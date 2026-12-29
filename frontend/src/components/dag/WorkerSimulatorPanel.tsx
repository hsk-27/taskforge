import {
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, apiRequest, apiRequestWithStatus, getServerNowMs } from '../../lib/api';
import { formatLeaseProgress, formatLeaseRemaining, formatLogTime } from '../../lib/format';
import type { DagNode, Role, TaskItem } from '../../types/api';
import { useToast } from '../ui/ToastProvider';

interface SimEvent {
  id: string;
  time: string;
  statusCode: number | 'ERR';
  summary: string;
  tone: 'ok' | 'muted' | 'error';
}

const EVENT_BADGE_CLASSES: Record<SimEvent['tone'], string> = {
  ok: 'border-[#255942] bg-[#132920] text-[#7be0b4]',
  error: 'border-[#662637] bg-[#3b1922] text-[#ff9bb0]',
  muted: 'border-[#38434f] bg-[#1f262e] text-[#c2ccd6]',
};

interface WorkerSimulatorPanelProps {
  projectId: string;
  runningNodes: DagNode[];
  currentUserRole: Role;
  onRefresh: () => Promise<void>;
}

export function WorkerSimulatorPanel({
  projectId,
  runningNodes,
  currentUserRole,
  onRefresh,
}: WorkerSimulatorPanelProps) {
  const { notify } = useToast();

  const [workerId, setWorkerId] = useState('worker-alpha');
  const [leaseSecondsText, setLeaseSecondsText] = useState('30');
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<SimEvent[]>([]);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  const [observedTtlByTask, setObservedTtlByTask] = useState<Record<string, number>>({});

  const parsedLease = Number(leaseSecondsText);
  const leaseSeconds =
    leaseSecondsText.trim() !== '' && Number.isFinite(parsedLease)
      ? Math.min(3600, Math.max(1, Math.round(parsedLease)))
      : 30;
  const canRunWorker = currentUserRole === 'ADMIN' || currentUserRole === 'WORKER';

  useEffect(() => {
    if (runningNodes.length === 0) {
      return;
    }
    setNowMs(getServerNowMs());
    const id = window.setInterval(() => setNowMs(getServerNowMs()), 1000);
    return () => window.clearInterval(id);
  }, [runningNodes.length]);

  useEffect(() => {
    const activeIds = new Set(runningNodes.map((n) => n.id));
    const now = getServerNowMs();
    setObservedTtlByTask((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      for (const [id, ttl] of Object.entries(prev)) {
        if (activeIds.has(id)) {
          next[id] = ttl;
        } else {
          changed = true;
        }
      }
      for (const node of runningNodes) {
        if (!node.leaseExpiresAt) {
          continue;
        }
        const remaining = new Date(node.leaseExpiresAt).getTime() - now;
        if (remaining > (next[node.id] ?? 0)) {
          next[node.id] = remaining;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [runningNodes]);

  const pushEvent = (statusCode: number | 'ERR', summary: string, tone: SimEvent['tone']) => {
    setEvents((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: formatLogTime(new Date().toISOString()),
        statusCode,
        summary,
        tone,
      },
      ...prev.slice(0, 29),
    ]);
  };

  const reportError = (err: unknown, fallbackMessage: string) => {
    if (err instanceof ApiError) {
      pushEvent(err.status, `${err.code}: ${err.message}`, 'error');
      notify(err.message, 'error');
      return;
    }
    pushEvent('ERR', fallbackMessage, 'error');
    notify(fallbackMessage, 'error');
  };

  const handleClaim = async () => {
    setBusy(true);
    try {
      const label = workerId.trim() || 'worker-alpha';
      const ttlMs = leaseSeconds * 1000;
      const res = await apiRequestWithStatus<{ task: TaskItem }>(
        `/api/projects/${projectId}/jobs/claim`,
        { method: 'POST', body: { workerId: label, leaseDurationMs: ttlMs } }
      );
      if (res.status === 204 || !res.data) {
        pushEvent(204, `${label}: No claimable READY or expired jobs available`, 'muted');
        notify('No claimable jobs available.', 'info');
      } else {
        setObservedTtlByTask((prev) => ({ ...prev, [res.data!.task.id]: ttlMs }));
        pushEvent(
          200,
          `${label} claimed "${res.data.task.title}" (attempt ${res.data.task.attempts}/${res.data.task.maxAttempts})`,
          'ok'
        );
        notify(`Claimed "${res.data.task.title}".`, 'success');
      }
      await onRefresh();
    } catch (err) {
      reportError(err, 'Unexpected error claiming job');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimRace = async () => {
    setBusy(true);
    try {
      const racers = ['racer-1', 'racer-2', 'racer-3'];
      const ttlMs = leaseSeconds * 1000;
      const results = await Promise.all(
        racers.map(async (label) => {
          try {
            const res = await apiRequestWithStatus<{ task: TaskItem }>(
              `/api/projects/${projectId}/jobs/claim`,
              { method: 'POST', body: { workerId: label, leaseDurationMs: ttlMs } }
            );
            return { label, status: res.status, task: res.data?.task ?? null };
          } catch (err) {
            return {
              label,
              status: err instanceof ApiError ? err.status : ('ERR' as const),
              task: null,
            };
          }
        })
      );

      const claimed = results.filter((r) => r.status === 200 && r.task);
      const empty = results.filter((r) => r.status === 204);
      const errors = results.filter((r) => r.status !== 200 && r.status !== 204);
      if (claimed.length > 0) {
        setObservedTtlByTask((prev) => {
          const next = { ...prev };
          for (const entry of claimed) {
            if (entry.task) {
              next[entry.task.id] = ttlMs;
            }
          }
          return next;
        });
      }

      const summary = results
        .map((r) => (r.task ? `${r.label}→200 ("${r.task.title}")` : `${r.label}→${r.status}`))
        .join(', ');
      if (claimed.length === 0 && errors.length > 0) {
        const firstStatus = errors[0]?.status ?? 'ERR';
        pushEvent(
          firstStatus,
          `3-way race failed (${errors.length} error${errors.length === 1 ? '' : 's'}, ${empty.length} empty): ${summary}`,
          'error'
        );
        notify(
          `Race failed: ${errors.length} request${errors.length === 1 ? '' : 's'} errored (${errors
            .map((e) => e.status)
            .join(', ')}).`,
          'error'
        );
      } else {
        pushEvent(
          claimed.length > 0 ? 200 : 204,
          `3-way race (${claimed.length} claimed, ${empty.length} empty${
            errors.length > 0 ? `, ${errors.length} errors` : ''
          }): ${summary}`,
          claimed.length > 0 ? 'ok' : 'muted'
        );
        notify(
          claimed.length > 0
            ? `Race complete: ${claimed.length} claimed, ${empty.length} returned 204${
                errors.length > 0 ? `, ${errors.length} errored` : ''
              }.`
            : 'Race complete: queue empty (3 × 204).',
          claimed.length > 0 ? 'success' : 'info'
        );
      }
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async (node: DagNode) => {
    setBusy(true);
    try {
      const targetWorker = node.workerId ?? undefined;
      const res = await apiRequest<{ task: TaskItem; unlockedTasks: TaskItem[] }>(
        `/api/tasks/${node.id}/complete`,
        {
          method: 'POST',
          body: {
            workerId: targetWorker,
            message: actionMessage.trim() || `Completed by ${targetWorker ?? 'worker'}`,
          },
        }
      );
      const unlockedMsg =
        res.unlockedTasks.length > 0
          ? ` — unlocked: ${res.unlockedTasks.map((t) => `"${t.title}"`).join(', ')}`
          : '';
      pushEvent(200, `Completed "${node.title}"${unlockedMsg}`, 'ok');
      notify(`Completed "${node.title}".`, 'success');
      setActionMessage('');
      await onRefresh();
    } catch (err) {
      reportError(err, 'Unexpected error completing task');
    } finally {
      setBusy(false);
    }
  };

  const handleFail = async (node: DagNode) => {
    setBusy(true);
    try {
      const targetWorker = node.workerId ?? undefined;
      const res = await apiRequest<{ task: TaskItem; requeued: boolean }>(
        `/api/tasks/${node.id}/fail`,
        {
          method: 'POST',
          body: {
            workerId: targetWorker,
            message: actionMessage.trim() || `Simulated failure on ${targetWorker ?? 'worker'}`,
          },
        }
      );
      pushEvent(
        200,
        res.requeued
          ? `Failed "${node.title}" — re-queued (${res.task.attempts}/${res.task.maxAttempts})`
          : `Failed "${node.title}" — max attempts exhausted; marked FAILED`,
        res.requeued ? 'muted' : 'error'
      );
      notify(
        res.requeued ? `Re-queued "${node.title}" for retry.` : `Marked "${node.title}" FAILED.`,
        res.requeued ? 'info' : 'error'
      );
      setActionMessage('');
      await onRefresh();
    } catch (err) {
      reportError(err, 'Unexpected error failing task');
    } finally {
      setBusy(false);
    }
  };

  const handleImpostorTest = async (node: DagNode) => {
    setBusy(true);
    try {
      await apiRequest(`/api/tasks/${node.id}/complete`, {
        method: 'POST',
        body: { workerId: 'impostor-worker', message: 'Attempt hijack' },
      });
      pushEvent(200, `Unexpectedly completed "${node.title}"`, 'error');
      notify(`Impostor unexpectedly completed "${node.title}".`, 'error');
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `Lease guard blocked impostor → ${err.code}: ${err.message}`, 'ok');
        notify(`Blocked impostor (${err.status} ${err.code}).`, 'success');
      } else {
        pushEvent('ERR', 'Unexpected error testing impostor claim', 'error');
        notify('Unexpected error testing impostor claim.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ failedCount: number; unlockedCount: number }>(
        `/api/projects/${projectId}/jobs/recover`,
        { method: 'POST' }
      );
      const summary = `Recovered ${res.failedCount} exhausted lease(s)${
        res.unlockedCount > 0 ? ` and unlocked ${res.unlockedCount} task(s)` : ''
      }`;
      pushEvent(200, summary, res.failedCount > 0 || res.unlockedCount > 0 ? 'ok' : 'muted');
      notify(summary, res.failedCount > 0 || res.unlockedCount > 0 ? 'success' : 'info');
      await onRefresh();
    } catch (err) {
      reportError(err, 'Unexpected error recovering leases');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-12">
      <section
        aria-label="Worker queue simulator controls"
        className="min-w-0 rounded-[12px] border border-line bg-surface p-5 shadow-panel lg:col-span-7"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-accent-line bg-accent-soft text-accent">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-ink">Worker Queue Simulator</h2>
            <p className="text-xs text-ink-muted">
              Exercise atomic MongoDB job claiming, lease expiration, and ownership guards.
            </p>
          </div>
        </div>

        {!canRunWorker && (
          <div className="mt-4 flex items-start gap-2 rounded-[7px] border border-status-running-line bg-status-running-bg px-3.5 py-2.5 text-xs text-status-running-fg">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Your project role is <strong>{currentUserRole}</strong>. Claiming and completing jobs
              requires <strong>ADMIN</strong> or <strong>WORKER</strong>.
            </span>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-7">
            <label htmlFor="tf-worker-id" className="mb-1.5 block text-xs font-semibold text-ink">
              Worker ID
            </label>
            <input
              id="tf-worker-id"
              type="text"
              value={workerId}
              onChange={(e) => setWorkerId(e.target.value)}
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none sm:min-h-[38px]"
            />
          </div>
          <div className="sm:col-span-5">
            <label htmlFor="tf-lease-ttl" className="mb-1.5 block text-xs font-semibold text-ink">
              Lease TTL (seconds)
            </label>
            <input
              id="tf-lease-ttl"
              type="number"
              min={1}
              max={3600}
              step={1}
              value={leaseSecondsText}
              onChange={(e) => setLeaseSecondsText(e.target.value)}
              onBlur={() => setLeaseSecondsText(String(leaseSeconds))}
              className="tnum min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none sm:min-h-[38px]"
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            disabled={!canRunWorker || busy}
            onClick={() => void handleClaim()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] bg-ink px-3 text-xs font-semibold text-white transition hover:bg-[#272c33] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Claim Next Job
          </button>
          <button
            type="button"
            disabled={!canRunWorker || busy}
            onClick={() => void handleClaimRace()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-accent-line bg-accent-soft px-3 text-xs font-semibold text-accent-strong transition hover:bg-[#d7eaef] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            3× Concurrent Race
          </button>
          <button
            type="button"
            disabled={!canRunWorker || busy}
            onClick={() => void handleRecover()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            Recover Leases
          </button>
        </div>

        <div className="mt-6 border-t border-line pt-5">
          <h3 className="mb-3 font-mono text-[11px] font-semibold tracking-[0.05em] text-ink-muted uppercase">
            Active Running Leases ({runningNodes.length})
          </h3>

          {runningNodes.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-line-strong bg-surface-subtle px-4 py-5 text-center text-xs text-ink-muted">
              No active leases right now. Claim a READY task above to inspect its lease timer and
              test completion, failure, or impostor rejection.
            </div>
          ) : (
            <div className="space-y-3">
              <label htmlFor="tf-action-msg" className="sr-only">
                Optional execution log message for complete or fail actions
              </label>
              <input
                id="tf-action-msg"
                type="text"
                value={actionMessage}
                onChange={(e) => setActionMessage(e.target.value)}
                placeholder="Optional log message for complete / fail actions..."
                className="min-h-[40px] w-full rounded-[6px] border border-line-strong bg-surface-subtle px-3 text-xs text-ink placeholder:text-ink-muted/70 focus:border-accent focus:bg-surface focus:outline-none"
              />
              {runningNodes.map((node) => {
                const leaseLabel = formatLeaseRemaining(node.leaseExpiresAt, nowMs);
                const expired = leaseLabel === 'Expired';
                const denomMs = observedTtlByTask[node.id] ?? leaseSeconds * 1000;
                const pct = formatLeaseProgress(node.leaseExpiresAt, denomMs, nowMs);
                const cardClass = expired
                  ? 'border-status-failed-line bg-status-failed-bg/60'
                  : 'border-status-running-line bg-status-running-bg/60';
                const timerClass = expired
                  ? 'border-status-failed-line bg-surface text-status-failed-fg'
                  : 'border-status-running-line bg-surface text-status-running-fg';

                return (
                  <div key={node.id} className={`rounded-[8px] border p-3.5 text-xs ${cardClass}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-ink">{node.title}</div>
                        <div className="tnum mt-0.5 font-mono text-[11px] text-ink-secondary">
                          {node.workerId ?? 'no-worker-id'} · attempt {node.attempts}/
                          {node.maxAttempts}
                        </div>
                      </div>
                      {leaseLabel && (
                        <span
                          className={`tnum inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-semibold ${timerClass}`}
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {leaseLabel}
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface/80">
                      <div
                        style={{ width: `${pct}%` }}
                        className={`h-full transition-[width] duration-500 ${
                          expired ? 'bg-status-failed-bar' : 'bg-status-running-bar'
                        }`}
                      />
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!canRunWorker || busy}
                        onClick={() => void handleComplete(node)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-status-completed-fg px-3 text-xs font-semibold text-white transition hover:bg-[#084d34] disabled:opacity-50 sm:min-h-[34px]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Complete
                      </button>
                      <button
                        type="button"
                        disabled={!canRunWorker || busy}
                        onClick={() => void handleFail(node)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-status-failed-fg px-3 text-xs font-semibold text-white transition hover:bg-[#82152a] disabled:opacity-50 sm:min-h-[34px]"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Fail
                      </button>
                      <button
                        type="button"
                        disabled={!canRunWorker || busy}
                        onClick={() => void handleImpostorTest(node)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surface-hover disabled:opacity-50 sm:min-h-[34px]"
                      >
                        Test Impostor
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section
        aria-label="Simulator HTTP response stream"
        className="flex min-w-0 flex-col overflow-hidden rounded-[12px] border border-terminal-line bg-terminal text-[#e4eaef] lg:col-span-5"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-terminal-line bg-terminal-raised px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-[#5cc4d8]" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.05em] text-[#cdd6df] uppercase">
              HTTP Response Stream
            </span>
            {events.length > 0 && (
              <span className="tnum rounded-[4px] bg-[#242c35] px-1.5 py-0.5 font-mono text-[10px] text-[#a9b5c0]">
                {events.length}
              </span>
            )}
          </div>
          {events.length > 0 && (
            <button
              type="button"
              onClick={() => setEvents([])}
              className="min-h-[30px] rounded-[4px] px-2 font-mono text-[11px] text-[#a9b5c0] transition hover:bg-[#283039] hover:text-white"
            >
              Clear
            </button>
          )}
        </div>

        <div
          aria-live="polite"
          className="tf-scroll-dark flex-1 overflow-x-hidden overflow-y-auto p-4 font-mono text-xs leading-relaxed lg:max-h-[420px]"
        >
          {events.length === 0 ? (
            <p className="text-[11px] text-[#8c9ba8]">
              Trigger a job claim, 3× concurrent race, or recovery sweep to inspect live HTTP status
              codes and atomic outcomes.
            </p>
          ) : (
            <div className="space-y-2.5">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1 border-b border-terminal-line/60 pb-2.5 last:border-b-0 last:pb-0 sm:flex-row sm:items-start sm:gap-2.5"
                >
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tnum whitespace-nowrap text-[10px] text-[#8c9ba8]">
                      {ev.time}
                    </span>
                    <span
                      className={`inline-flex shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold ${EVENT_BADGE_CLASSES[ev.tone]}`}
                    >
                      {ev.statusCode}
                    </span>
                  </div>
                  <span className="min-w-0 flex-1 break-words text-[11px] text-[#e6edf3]">
                    {ev.summary}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
