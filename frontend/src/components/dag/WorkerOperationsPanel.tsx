import {
  Activity,
  AlertTriangle,
  Clock,
  Cpu,
  Radio,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { formatHeartbeatAge, formatLeaseRemaining, formatRetryCountdown } from '../../lib/format';
import type { StreamConnectionState } from '../../lib/events';
import type {
  DagNode,
  DerivedWorkerStatus,
  Role,
  WorkersHealthResponse,
} from '../../types/api';

const WORKER_STATUS_STYLE: Record<DerivedWorkerStatus, string> = {
  ONLINE: 'border-status-completed-line bg-status-completed-bg text-status-completed-fg',
  SHUTTING_DOWN: 'border-status-running-line bg-status-running-bg text-status-running-fg',
  STALE: 'border-status-failed-line bg-status-failed-bg text-status-failed-fg',
  OFFLINE: 'border-status-pending-line bg-status-pending-bg text-status-pending-fg',
};

const STREAM_BADGE: Record<
  StreamConnectionState,
  { label: string; className: string; icon: typeof Radio }
> = {
  live: {
    label: 'Live Change Stream',
    className: 'border-status-completed-line bg-status-completed-bg text-status-completed-fg',
    icon: Radio,
  },
  polling: {
    label: 'Polling Fallback',
    className: 'border-status-running-line bg-status-running-bg text-status-running-fg',
    icon: Activity,
  },
  reconnecting: {
    label: 'Reconnecting...',
    className: 'border-accent-line bg-accent-soft text-accent-strong',
    icon: RefreshCw,
  },
  disconnected: {
    label: 'Disconnected',
    className: 'border-status-failed-line bg-status-failed-bg text-status-failed-fg',
    icon: WifiOff,
  },
};

interface WorkerOperationsPanelProps {
  nodes: DagNode[];
  workersHealth: WorkersHealthResponse | null;
  streamState: StreamConnectionState;
  currentUserRole: Role;
  nowMs: number;
  recoveryBusy: boolean;
  onRunRecovery: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onReplayNode: (node: DagNode) => void;
}

export function WorkerOperationsPanel({
  nodes,
  workersHealth,
  streamState,
  currentUserRole,
  nowMs,
  recoveryBusy,
  onRunRecovery,
  onRefresh,
  onReplayNode,
}: WorkerOperationsPanelProps) {
  const canRecover = currentUserRole === 'ADMIN' || currentUserRole === 'WORKER';
  const canReplay = currentUserRole === 'ADMIN' || currentUserRole === 'MEMBER';

  const runningNodes = nodes.filter((n) => n.status === 'RUNNING');
  const retryNodes = nodes.filter(
    (n) => n.status === 'READY' && n.nextRunAt && new Date(n.nextRunAt).getTime() > nowMs
  );
  const failedOrBlocked = nodes.filter((n) => n.status === 'FAILED' || n.status === 'BLOCKED');

  const streamMeta = STREAM_BADGE[streamState];
  const StreamIcon = streamMeta.icon;
  const qh = workersHealth?.queueHealth;
  const workers = workersHealth?.workers ?? [];

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-12">
      <section
        aria-label="Queue health and active worker leases"
        className="min-w-0 space-y-5 rounded-[12px] border border-line bg-surface p-5 shadow-panel lg:col-span-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-accent-line bg-accent-soft text-accent">
              <Cpu className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                Worker Operations &amp; Queue Health
              </h2>
              <p className="text-xs text-ink-muted">
                Real MongoDB-coordinated worker processes claim registered executable tasks
                atomically.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-[5px] border px-2 py-1 font-mono text-[10px] font-semibold ${streamMeta.className}`}
          >
            <StreamIcon
              className={`h-3 w-3 ${streamState === 'reconnecting' ? 'motion-safe:animate-spin' : ''}`}
              aria-hidden="true"
            />
            {streamMeta.label}
          </span>
        </div>

        {streamState === 'disconnected' && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[7px] border border-status-failed-line bg-status-failed-bg px-3.5 py-2.5 text-xs text-status-failed-fg"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Live update stream is disconnected. Displaying last loaded data and retrying in the
              background.
            </span>
          </div>
        )}

        {qh && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-[7px] border border-line bg-surface-subtle px-3 py-2">
              <div className="font-mono text-[10px] text-status-ready-fg uppercase">Executable</div>
              <div className="tnum mt-0.5 text-lg font-semibold text-ink">{qh.readyExecutable}</div>
            </div>
            <div className="rounded-[7px] border border-line bg-surface-subtle px-3 py-2">
              <div className="font-mono text-[10px] text-ink-muted uppercase">Planning Only</div>
              <div className="tnum mt-0.5 text-lg font-semibold text-ink">
                {qh.readyPlanningOnly}
              </div>
            </div>
            <div className="rounded-[7px] border border-line bg-surface-subtle px-3 py-2">
              <div className="font-mono text-[10px] text-status-running-fg uppercase">
                Retry Backoff
              </div>
              <div className="tnum mt-0.5 text-lg font-semibold text-ink">{qh.retryWaiting}</div>
            </div>
            <div className="rounded-[7px] border border-line bg-surface-subtle px-3 py-2">
              <div className="font-mono text-[10px] text-status-failed-fg uppercase">
                Expired Leases
              </div>
              <div className="tnum mt-0.5 text-lg font-semibold text-ink">{qh.expiredLeases}</div>
            </div>
            <div className="rounded-[7px] border border-line bg-surface-subtle px-3 py-2">
              <div className="font-mono text-[10px] text-status-blocked-fg uppercase">Blocked</div>
              <div className="tnum mt-0.5 text-lg font-semibold text-ink">{qh.blocked}</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canRecover || recoveryBusy}
            onClick={() => void onRunRecovery()}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-ink-muted ${recoveryBusy ? 'motion-safe:animate-spin' : ''}`}
              aria-hidden="true"
            />
            Run Recovery Sweep
          </button>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[6px] border border-line bg-surface-subtle px-3 text-xs font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
          >
            Refresh Telemetry
          </button>
          {!canRecover && (
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Recovery sweep requires ADMIN or WORKER role.
            </span>
          )}
        </div>

        <div className="border-t border-line pt-4">
          <h3 className="mb-2.5 font-mono text-[11px] font-semibold tracking-[0.05em] text-ink-muted uppercase">
            Active Running Executions ({runningNodes.length})
          </h3>
          {runningNodes.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-line-strong bg-surface-subtle px-4 py-4 text-xs text-ink-muted">
              No tasks currently executing. Start standalone worker processes with{' '}
              <code>docker compose up --scale worker=3</code> or <code>npm run worker</code> to
              process READY executable tasks.
            </p>
          ) : (
            <div className="space-y-2.5">
              {runningNodes.map((node) => {
                const leaseLabel = formatLeaseRemaining(node.leaseExpiresAt, nowMs);
                const expired = leaseLabel === 'Expired';
                return (
                  <div
                    key={node.id}
                    className={`rounded-[8px] border p-3.5 text-xs ${
                      expired
                        ? 'border-status-failed-line bg-status-failed-bg/60'
                        : 'border-status-running-line bg-status-running-bg/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-ink">{node.title}</div>
                        <div className="tnum mt-0.5 font-mono text-[11px] text-ink-secondary">
                          {node.workerId ?? 'worker'} · {node.handlerType ?? 'planning'} · attempt{' '}
                          {node.attempts}/{node.maxAttempts} · gen #{node.fencingGeneration}
                        </div>
                      </div>
                      {leaseLabel && (
                        <span
                          className={`tnum inline-flex items-center gap-1 rounded-[4px] border bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            expired
                              ? 'border-status-failed-line text-status-failed-fg'
                              : 'border-status-running-line text-status-running-fg'
                          }`}
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {leaseLabel}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        style={{ width: `${Math.min(100, Math.max(0, node.progress))}%` }}
                        className={`h-full transition-[width] duration-300 ${
                          expired ? 'bg-status-failed-bar' : 'bg-status-running-bar'
                        }`}
                      />
                    </div>
                    {node.progressMessage && (
                      <div className="mt-1.5 font-mono text-[10px] text-ink-secondary">
                        {node.progress}% · {node.progressMessage}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {(retryNodes.length > 0 || failedOrBlocked.length > 0) && (
          <div className="space-y-3 border-t border-line pt-4">
            {retryNodes.length > 0 && (
              <div>
                <h3 className="mb-2 font-mono text-[11px] font-semibold tracking-[0.05em] text-status-running-fg uppercase">
                  Waiting for Retry Backoff ({retryNodes.length})
                </h3>
                <div className="space-y-1.5">
                  {retryNodes.map((node) => (
                    <div
                      key={node.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-status-running-line bg-status-running-bg/50 px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-ink">{node.title}</span>
                      <span className="tnum font-mono text-[11px] text-status-running-fg">
                        {formatRetryCountdown(node.nextRunAt, nowMs)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {failedOrBlocked.length > 0 && (
              <div>
                <h3 className="mb-2 font-mono text-[11px] font-semibold tracking-[0.05em] text-status-failed-fg uppercase">
                  Failed / Blocked Nodes ({failedOrBlocked.length})
                </h3>
                <div className="space-y-1.5">
                  {failedOrBlocked.map((node) => (
                    <div
                      key={node.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-line bg-surface-subtle px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-ink">{node.title}</div>
                        <div className="truncate text-[11px] text-ink-muted">
                          {node.failureReason ?? node.blockedReason ?? node.status}
                        </div>
                      </div>
                      {canReplay && (
                        <button
                          type="button"
                          onClick={() => onReplayNode(node)}
                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[5px] border border-accent-line bg-accent-soft px-2.5 font-mono text-[11px] font-semibold text-accent-strong transition hover:bg-[#d7eaef]"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Replay Branch
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <section
        aria-label="Registered worker processes"
        className="flex min-w-0 flex-col overflow-hidden rounded-[12px] border border-line bg-surface shadow-panel lg:col-span-5"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-surface-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.05em] text-ink uppercase">
              Registered Workers
            </span>
            <span className="tnum rounded-[4px] bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
              {workers.length}
            </span>
          </div>
        </div>

        <div className="tf-scroll flex-1 overflow-y-auto p-4 lg:max-h-[460px]">
          {workers.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-line-strong bg-surface-subtle px-4 py-8 text-center text-xs text-ink-muted">
              No worker processes registered yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {workers.map((worker) => (
                <article
                  key={worker.workerId}
                  className="rounded-[8px] border border-line bg-surface-subtle p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate font-mono font-semibold text-ink">
                      {worker.workerId}
                    </span>
                    <span
                      className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${WORKER_STATUS_STYLE[worker.status]}`}
                    >
                      {worker.status}
                    </span>
                  </div>
                  <div className="tnum mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-ink-secondary">
                    <span>
                      active {worker.activeCount}/{worker.concurrency}
                    </span>
                    <span>done {worker.completedCount}</span>
                    <span>failed {worker.failedCount}</span>
                  </div>
                  <div className="tnum mt-1 flex flex-wrap justify-between gap-2 font-mono text-[10px] text-ink-muted">
                    <span>
                      {worker.hostname} (pid {worker.pid})
                    </span>
                    <span>hb {formatHeartbeatAge(worker.lastHeartbeatAt, nowMs)}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
