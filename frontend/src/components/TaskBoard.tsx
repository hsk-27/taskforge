import {
  ChevronDown,
  Clock,
  Edit3,
  ListTodo,
  RotateCcw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { StatusCounts, TaskItem, TaskStatus } from '../types/api';
import { formatLeaseRemaining } from '../lib/format';
import { StatusBadge } from './StatusBadge';
import { useMediaQuery } from './ui/useMediaQuery';

export type SortOption = 'priority' | 'createdAt';

const STATUS_FILTERS: Array<'ALL' | TaskStatus> = [
  'ALL',
  'PENDING',
  'READY',
  'RUNNING',
  'COMPLETED',
  'FAILED',
];

interface TaskBoardProps {
  allTasksCount: number;
  filteredTasks: TaskItem[];
  liveCounts: StatusCounts;
  statusFilter: 'ALL' | TaskStatus;
  searchQuery: string;
  sortBy: SortOption;
  nowMs: number;
  taskTitlesById: Map<string, string>;
  canManageTasks: boolean;
  isAdmin: boolean;
  onStatusFilterChange: (status: 'ALL' | TaskStatus) => void;
  onSearchQueryChange: (query: string) => void;
  onSortByChange: (sort: SortOption) => void;
  onResetFilters: () => void;
  onViewLogs: (taskId: string) => void;
  onRetryTask: (task: TaskItem) => void;
  onEditTask: (task: TaskItem) => void;
  onDeleteTask: (task: TaskItem) => void;
}

export function TaskBoard({
  allTasksCount,
  filteredTasks,
  liveCounts,
  statusFilter,
  searchQuery,
  sortBy,
  nowMs,
  taskTitlesById,
  canManageTasks,
  isAdmin,
  onStatusFilterChange,
  onSearchQueryChange,
  onSortByChange,
  onResetFilters,
  onViewLogs,
  onRetryTask,
  onEditTask,
  onDeleteTask,
}: TaskBoardProps) {
  const isWideTable = useMediaQuery('(min-width: 1024px)');

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="group"
          aria-label="Filter tasks by status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {STATUS_FILTERS.map((status) => {
            const count = status === 'ALL' ? allTasksCount : liveCounts[status];
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => onStatusFilterChange(status)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border px-2.5 font-mono text-[11px] font-medium transition sm:min-h-[34px] ${
                  active
                    ? 'border-ink bg-ink text-white'
                    : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
                }`}
              >
                <span>{status}</span>
                <span
                  className={`tnum rounded-[4px] px-1 py-0.5 text-[10px] leading-none ${
                    active ? 'bg-white/20 text-white' : 'bg-surface-inset text-ink-muted'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:flex-none">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Filter tasks"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter tasks..."
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-3 pl-8 text-xs text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none sm:min-h-[36px] sm:w-52"
            />
          </div>
          <div className="relative shrink-0">
            <select
              aria-label="Sort tasks"
              value={sortBy}
              onChange={(e) => onSortByChange(e.target.value as SortOption)}
              className="tf-select h-[44px] w-full whitespace-nowrap rounded-[6px] border border-line-strong bg-surface pr-8 pl-3 text-xs leading-[42px] font-medium text-ink focus:border-accent focus:outline-none sm:h-[36px] sm:leading-[34px]"
            >
              <option value="priority">Sort: Priority</option>
              <option value="createdAt">Sort: Created (FIFO)</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {filteredTasks.length === 0 ? (
        <div className="drafting-grid rounded-[12px] border border-dashed border-line-strong px-6 py-14 text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-[9px] border border-line bg-surface text-accent shadow-panel">
            <ListTodo className="h-5 w-5" aria-hidden="true" />
          </span>
          <h3 className="mt-3.5 text-sm font-semibold text-ink">
            {allTasksCount === 0 ? 'No tasks yet' : 'No matching tasks'}
          </h3>
          <p className="mt-1 text-sm text-ink-secondary">
            {allTasksCount === 0
              ? 'Add tasks with priorities and dependencies to build your workflow DAG.'
              : 'Adjust your status filter or search query to view other tasks.'}
          </p>
          {allTasksCount > 0 && (
            <button
              type="button"
              onClick={onResetFilters}
              className="mt-4 inline-flex min-h-[40px] items-center rounded-[6px] border border-line-strong bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-hover"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : isWideTable ? (
        <div className="overflow-hidden rounded-[10px] border border-line bg-surface shadow-panel">
          <div className="tf-scroll overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-surface-subtle font-mono text-[11px] font-medium tracking-[0.04em] text-ink-muted uppercase">
                <tr>
                  <th scope="col" className="px-5 py-3">Task</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3">Priority</th>
                  <th scope="col" className="px-4 py-3">Prerequisites</th>
                  <th scope="col" className="px-4 py-3">Attempts / Lease</th>
                  <th scope="col" className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredTasks.map((task) => {
                  const leaseLabel =
                    task.status === 'RUNNING'
                      ? formatLeaseRemaining(task.leaseExpiresAt, nowMs)
                      : null;
                  const leaseTone =
                    leaseLabel === 'Expired' ? 'text-status-failed-fg' : 'text-status-running-fg';

                  return (
                    <tr key={task.id} className="transition hover:bg-surface-subtle">
                      <td className="max-w-xs px-5 py-3.5">
                        <div className="font-semibold text-ink">{task.title}</div>
                        {task.description && (
                          <div className="mt-0.5 line-clamp-1 text-xs text-ink-muted">
                            {task.description}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge status={task.status} />
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="tnum w-7 font-mono text-xs font-semibold text-ink">
                            P{task.priority}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-inset"
                          >
                            <span
                              className="block h-full rounded-full bg-accent"
                              style={{ width: `${task.priority * 10}%` }}
                            />
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {task.dependsOn.length === 0 ? (
                          <span className="font-mono text-[11px] text-ink-muted">Root</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {task.dependsOn.map((depId) => (
                              <span
                                key={depId}
                                className="rounded-[4px] border border-line bg-surface-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary"
                              >
                                {taskTitlesById.get(depId) ?? depId.slice(-6)}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <div className="tnum font-mono text-ink-secondary">
                          {task.attempts}/{task.maxAttempts}
                        </div>
                        {leaseLabel && (
                          <div
                            className={`tnum mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-medium ${leaseTone}`}
                          >
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {task.workerId ?? 'worker'} ({leaseLabel})
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            aria-label={`View execution logs for ${task.title} (${task.executionLogs.length})`}
                            title="View execution logs"
                            onClick={() => onViewLogs(task.id)}
                            className="tnum inline-flex min-h-[34px] items-center gap-1 rounded-[5px] border border-line bg-surface px-2.5 font-mono text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-surface-hover hover:text-ink"
                          >
                            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                            {task.executionLogs.length}
                          </button>
                          {canManageTasks && task.status === 'FAILED' && (
                            <button
                              type="button"
                              aria-label={`Retry failed task ${task.title}`}
                              title="Retry failed task"
                              onClick={() => onRetryTask(task)}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-[5px] text-accent transition hover:bg-accent-soft"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {canManageTasks && (
                            <button
                              type="button"
                              aria-label={`Edit task ${task.title}`}
                              title="Edit task"
                              onClick={() => onEditTask(task)}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-[5px] text-ink-muted transition hover:bg-surface-hover hover:text-ink"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              aria-label={`Delete task ${task.title}`}
                              title="Delete task"
                              onClick={() => onDeleteTask(task)}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-[5px] text-status-failed-fg transition hover:bg-status-failed-bg"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredTasks.map((task) => {
            const leaseLabel =
              task.status === 'RUNNING' ? formatLeaseRemaining(task.leaseExpiresAt, nowMs) : null;
            const leaseBadgeClass =
              leaseLabel === 'Expired'
                ? 'border-status-failed-line bg-status-failed-bg text-status-failed-fg'
                : 'border-status-running-line bg-status-running-bg text-status-running-fg';

            return (
              <article
                key={task.id}
                className="rounded-[10px] border border-line bg-surface p-4 shadow-panel"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge status={task.status} />
                  <div className="tnum flex items-center gap-2 font-mono text-[11px] text-ink-secondary">
                    <span className="font-semibold text-ink">P{task.priority}</span>
                    <span className="text-line-strong">·</span>
                    <span>
                      {task.attempts}/{task.maxAttempts} att.
                    </span>
                  </div>
                </div>

                <h3 className="mt-2.5 text-[15px] font-semibold leading-snug text-ink">
                  {task.title}
                </h3>
                {task.description && (
                  <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                    {task.description}
                  </p>
                )}

                {leaseLabel && (
                  <div
                    className={`tnum mt-2.5 inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-1 font-mono text-[11px] font-medium ${leaseBadgeClass}`}
                  >
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {task.workerId ?? 'worker'} · {leaseLabel}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-mono text-[10px] font-medium tracking-[0.04em] text-ink-muted uppercase">
                    Prereqs:
                  </span>
                  {task.dependsOn.length === 0 ? (
                    <span className="font-mono text-[11px] text-ink-secondary">Root</span>
                  ) : (
                    task.dependsOn.map((depId) => (
                      <span
                        key={depId}
                        className="rounded-[4px] border border-line bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
                      >
                        {taskTitlesById.get(depId) ?? depId.slice(-6)}
                      </span>
                    ))
                  )}
                </div>

                <div className="mt-3.5 flex items-center gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    aria-label={`View execution logs for ${task.title} (${task.executionLogs.length})`}
                    onClick={() => onViewLogs(task.id)}
                    className="tnum inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-line-strong bg-surface-subtle px-3 font-mono text-xs font-medium text-ink transition hover:bg-surface-hover"
                  >
                    <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    Logs ({task.executionLogs.length})
                  </button>
                  {canManageTasks && task.status === 'FAILED' && (
                    <button
                      type="button"
                      aria-label={`Retry failed task ${task.title}`}
                      onClick={() => onRetryTask(task)}
                      className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-accent-line bg-accent-soft text-accent-strong"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {canManageTasks && (
                    <button
                      type="button"
                      aria-label={`Edit task ${task.title}`}
                      onClick={() => onEditTask(task)}
                      className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-line-strong bg-surface text-ink"
                    >
                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {isAdmin && (
                    <button
                      type="button"
                      aria-label={`Delete task ${task.title}`}
                      onClick={() => onDeleteTask(task)}
                      className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-status-failed-line bg-status-failed-bg text-status-failed-fg"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
