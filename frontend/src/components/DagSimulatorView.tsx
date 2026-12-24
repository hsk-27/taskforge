import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  RefreshCw,
  XCircle,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, apiRequest, apiRequestWithStatus, getServerNowMs } from '../lib/api';
import { formatLeaseRemaining } from '../lib/format';
import type { DagNode, DagResponse, Role, TaskItem } from '../types/api';
import { StatusBadge } from './StatusBadge';

interface SimEvent {
  id: string;
  time: string;
  statusCode: number;
  summary: string;
  tone: 'ok' | 'muted' | 'error';
}

interface DagSimulatorViewProps {
  projectId: string;
  dag: DagResponse | null;
  currentUserRole: Role;
  onRefresh: () => Promise<void>;
  onSelectTaskLogs: (taskId: string) => void;
}

export function DagSimulatorView({
  projectId,
  dag,
  currentUserRole,
  onRefresh,
  onSelectTaskLogs,
}: DagSimulatorViewProps) {
  const [workerId, setWorkerId] = useState('worker-alpha');
  const [leaseSeconds, setLeaseSeconds] = useState(30);
  const [actionMessage, setActionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [events, setEvents] = useState<SimEvent[]>([]);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());

  const hasRunning = dag?.nodes.some((n) => n.status === 'RUNNING') ?? false;
  useEffect(() => {
    if (!hasRunning) {
      return;
    }
    setNowMs(getServerNowMs());
    const id = window.setInterval(() => setNowMs(getServerNowMs()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning, dag]);

  const canRunWorker = currentUserRole === 'ADMIN' || currentUserRole === 'WORKER';

  const pushEvent = (statusCode: number, summary: string, tone: SimEvent['tone']) => {
    setEvents((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: new Date().toLocaleTimeString(),
        statusCode,
        summary,
        tone,
      },
      ...prev.slice(0, 19),
    ]);
  };

  if (!dag || dag.nodes.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <Activity className="mx-auto h-8 w-8 text-slate-400" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900">No DAG nodes yet</h3>
        <p className="mt-1 text-sm text-slate-500">
          Add tasks on the Task Board tab to visualize execution layers and simulate atomic claiming.
        </p>
      </div>
    );
  }

  const nodeById = new Map<string, DagNode>(dag.nodes.map((n) => [n.id, n]));
  const runningNodes = dag.nodes.filter((n) => n.status === 'RUNNING');
  const topoIndexById = new Map<string, number>(
    dag.topologicalOrder.map((id, index) => [id, index + 1])
  );

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const upstreamIds = new Set<string>(selectedNode?.dependsOn ?? []);
  const downstreamIds = new Set<string>(
    selectedNode ? dag.edges.filter((e) => e.from === selectedNode.id).map((e) => e.to) : []
  );

  const handleClaim = async () => {
    setBusy(true);
    try {
      const label = workerId.trim() || 'worker-alpha';
      const res = await apiRequestWithStatus<{ task: TaskItem }>(
        `/api/projects/${projectId}/jobs/claim`,
        {
          method: 'POST',
          body: { workerId: label, leaseDurationMs: leaseSeconds * 1000 },
        }
      );
      if (res.status === 204 || !res.data) {
        pushEvent(204, `${label}: No claimable READY or expired jobs available`, 'muted');
      } else {
        pushEvent(
          200,
          `${label} atomically claimed "${res.data.task.title}" (attempt ${res.data.task.attempts}/${res.data.task.maxAttempts})`,
          'ok'
        );
      }
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `${err.code}: ${err.message}`, 'error');
      } else {
        pushEvent(500, 'Unexpected error claiming job', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClaimRace = async () => {
    setBusy(true);
    try {
      const racers = ['racer-1', 'racer-2', 'racer-3'];
      const results = await Promise.all(
        racers.map(async (label) => {
          try {
            const res = await apiRequestWithStatus<{ task: TaskItem }>(
              `/api/projects/${projectId}/jobs/claim`,
              {
                method: 'POST',
                body: { workerId: label, leaseDurationMs: leaseSeconds * 1000 },
              }
            );
            return { label, status: res.status, task: res.data?.task ?? null };
          } catch (err) {
            return {
              label,
              status: err instanceof ApiError ? err.status : 500,
              task: null,
            };
          }
        })
      );

      const claimed = results.filter((r) => r.status === 200);
      const empty = results.filter((r) => r.status === 204);
      const summaryParts = results.map((r) =>
        r.status === 200 && r.task
          ? `${r.label}→200 ("${r.task.title}")`
          : `${r.label}→${r.status}`
      );
      pushEvent(
        claimed.length > 0 ? 200 : 204,
        `3-way concurrent race (${claimed.length} claimed, ${empty.length} empty): ${summaryParts.join(', ')}`,
        claimed.length > 0 ? 'ok' : 'muted'
      );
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
      setActionMessage('');
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `${err.code}: ${err.message}`, 'error');
      } else {
        pushEvent(500, 'Network or unexpected error completing task', 'error');
      }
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
          ? `Failed "${node.title}" — re-queued to READY (${res.task.attempts}/${res.task.maxAttempts})`
          : `Failed "${node.title}" — max attempts exhausted; marked FAILED`,
        res.requeued ? 'muted' : 'error'
      );
      setActionMessage('');
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `${err.code}: ${err.message}`, 'error');
      } else {
        pushEvent(500, 'Network or unexpected error failing task', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTestWrongWorkerComplete = async (node: DagNode) => {
    setBusy(true);
    try {
      await apiRequest(`/api/tasks/${node.id}/complete`, {
        method: 'POST',
        body: { workerId: 'impostor-worker', message: 'Attempt hijack' },
      });
      pushEvent(200, `Unexpectedly completed "${node.title}"`, 'error');
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `Lease check blocked impostor → ${err.code}: ${err.message}`, 'ok');
      } else {
        pushEvent(500, 'Network or unexpected error testing impostor claim', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ failedCount: number; unlockedCount?: number }>(
        `/api/projects/${projectId}/jobs/recover`,
        { method: 'POST' }
      );
      const unlockedNote =
        res.unlockedCount && res.unlockedCount > 0
          ? ` and unlocked ${res.unlockedCount} pending task(s)`
          : '';
      pushEvent(
        200,
        `Recovery sweep transitioned ${res.failedCount} exhausted lease(s) to FAILED${unlockedNote}`,
        res.failedCount > 0 || (res.unlockedCount ?? 0) > 0 ? 'ok' : 'muted'
      );
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiError) {
        pushEvent(err.status, `${err.code}: ${err.message}`, 'error');
      } else {
        pushEvent(500, 'Network or unexpected error recovering leases', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-12">
      {/* Structured DAG Layer Columns */}
      <div className="min-w-0 space-y-4 lg:col-span-8">
        <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                DAG Execution Layers ({dag.layers.length} stages)
              </h3>
              <p className="text-xs text-slate-500">
                Click any node to highlight its upstream prerequisites and downstream dependents.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span>{dag.nodes.length} nodes</span>
              <span>•</span>
              <span>{dag.edges.length} edges</span>
              {selectedNode && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-indigo-500" />
                    Selected
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-sky-400" />
                    Upstream
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    Downstream
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="w-full min-w-0 overflow-x-auto pb-2">
            <div className="flex w-max items-start gap-3">
              {dag.layers.map((layerIds, layerIndex) => (
                <div key={layerIndex} className="flex items-start gap-3">
                  <div className="w-52 space-y-2.5">
                    <div className="flex items-center justify-between rounded-lg bg-slate-100 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-slate-600 uppercase">
                      <span>Stage {layerIndex}</span>
                      <span>{layerIds.length}</span>
                    </div>

                    {layerIds.map((id) => {
                      const node = nodeById.get(id);
                      if (!node) {
                        return null;
                      }
                      const isSelected = selectedNodeId === id;
                      const isUpstream = upstreamIds.has(id);
                      const isDownstream = downstreamIds.has(id);

                      let ringClass = 'border-slate-200 hover:border-slate-300';
                      if (isSelected) {
                        ringClass = 'border-indigo-500 ring-2 ring-indigo-500/20';
                      } else if (isUpstream) {
                        ringClass = 'border-sky-400 bg-sky-50/40';
                      } else if (isDownstream) {
                        ringClass = 'border-emerald-400 bg-emerald-50/40';
                      }

                      return (
                        <div
                          key={id}
                          className={`rounded-xl border bg-white p-3.5 transition ${ringClass}`}
                        >
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedNodeId(isSelected ? null : id)}
                            className="w-full rounded-md text-left focus:ring-2 focus:ring-indigo-500/40 focus:outline-none"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-semibold text-slate-400">
                                #{topoIndexById.get(id)}
                              </span>
                              <StatusBadge status={node.status} />
                            </div>
                            <div className="mt-2 text-sm font-semibold text-slate-900">
                              {node.title}
                            </div>
                            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                              <span>P{node.priority}</span>
                              <span>
                                Attempts {node.attempts}/{node.maxAttempts}
                              </span>
                            </div>
                            {node.dependsOn.length > 0 && (
                              <div className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                                Waits on:{' '}
                                {node.dependsOn
                                  .map((depId) => `#${topoIndexById.get(depId) ?? '?'}`)
                                  .join(', ')}
                              </div>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectTaskLogs(node.id)}
                            className="mt-2 text-[11px] font-medium text-indigo-600 hover:underline"
                          >
                            View logs →
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  {layerIndex < dag.layers.length - 1 && (
                    <ArrowRight className="mt-10 h-4 w-4 shrink-0 text-slate-300" />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              Topological Execution Order
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {dag.topologicalOrder.map((id, idx) => {
                const node = nodeById.get(id);
                return (
                  <span key={id} className="inline-flex items-center gap-1.5">
                    <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700">
                      <span className="mr-1 font-mono text-[10px] text-slate-400">{idx + 1}.</span>
                      {node?.title ?? id.slice(-6)}
                    </span>
                    {idx < dag.topologicalOrder.length - 1 && (
                      <span className="text-slate-300">→</span>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Live Worker Queue Simulator */}
      <div className="min-w-0 space-y-4 lg:col-span-4">
        <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Cpu className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Worker Queue Simulator</h3>
              <p className="text-xs text-slate-500">Test atomic MongoDB job claiming live</p>
            </div>
          </div>

          {!canRunWorker && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Your project role is <strong>{currentUserRole}</strong>. Claiming/completing jobs
              requires <strong>ADMIN</strong> or <strong>WORKER</strong>.
            </div>
          )}

          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Worker ID
                </label>
                <input
                  type="text"
                  value={workerId}
                  onChange={(e) => setWorkerId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Lease TTL (sec)
                </label>
                <input
                  type="number"
                  min={1}
                  max={3600}
                  value={leaseSeconds}
                  onChange={(e) =>
                    setLeaseSeconds(Math.min(3600, Math.max(1, Number(e.target.value) || 1)))
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={!canRunWorker || busy}
                onClick={handleClaim}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                Claim Next Job
              </button>
              <button
                type="button"
                disabled={!canRunWorker || busy}
                onClick={handleClaimRace}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                Fire 3× Concurrent Claims
              </button>
              <button
                type="button"
                disabled={!canRunWorker || busy}
                onClick={handleRecover}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Recover Exhausted Leases
              </button>
            </div>
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              Active Running Leases ({runningNodes.length})
            </div>

            {runningNodes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                No active leases. Claim a READY task above.
              </p>
            ) : (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={actionMessage}
                  onChange={(e) => setActionMessage(e.target.value)}
                  placeholder="Optional log message for complete/fail"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                {runningNodes.map((node) => {
                  const leaseLabel = formatLeaseRemaining(node.leaseExpiresAt, nowMs);
                  const expired = leaseLabel === 'Expired';
                  return (
                    <div
                      key={node.id}
                      className={`rounded-lg border p-3 text-xs ${
                        expired
                          ? 'border-rose-200 bg-rose-50/50'
                          : 'border-amber-200 bg-amber-50/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-900">{node.title}</span>
                        {leaseLabel && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-semibold ${
                              expired ? 'text-rose-700' : 'text-amber-700'
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            {leaseLabel}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-600">
                        {node.workerId ?? 'no-worker-id'} • attempt {node.attempts}/{node.maxAttempts}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={!canRunWorker || busy}
                          onClick={() => handleComplete(node)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Complete
                        </button>
                        <button
                          type="button"
                          disabled={!canRunWorker || busy}
                          onClick={() => handleFail(node)}
                          className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          <XCircle className="h-3 w-3" />
                          Fail
                        </button>
                        <button
                          type="button"
                          disabled={!canRunWorker || busy}
                          onClick={() => handleTestWrongWorkerComplete(node)}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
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
        </div>

        {/* Simulator Event Log */}
        <div className="rounded-xl border border-slate-200 bg-slate-950 p-4 text-xs text-slate-200">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              Simulator Responses
            </span>
            {events.length > 0 && (
              <button
                type="button"
                onClick={() => setEvents([])}
                className="text-[11px] text-slate-400 hover:text-white"
              >
                Clear
              </button>
            )}
          </div>
          {events.length === 0 ? (
            <p className="font-mono text-[11px] text-slate-500">
              Trigger a claim or race to inspect live HTTP outcomes.
            </p>
          ) : (
            <div className="max-h-60 space-y-1.5 overflow-x-hidden overflow-y-auto font-mono text-[11px]">
              {events.map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-start gap-x-2 gap-y-0.5 sm:flex-nowrap">
                  <span className="shrink-0 text-slate-500">{ev.time}</span>
                  <span
                    className={`shrink-0 rounded px-1 font-semibold ${
                      ev.tone === 'ok'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : ev.tone === 'error'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    {ev.statusCode}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-slate-200">{ev.summary}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
