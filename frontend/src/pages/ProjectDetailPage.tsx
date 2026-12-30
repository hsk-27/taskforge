import {
  AlertCircle,
  ArrowLeft,
  Cpu,
  FileBarChart2,
  ListTodo,
  Plus,
  RefreshCw,
  Settings,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DagSimulatorView } from '../components/DagSimulatorView';
import { Layout } from '../components/Layout';
import { LogsDrawer } from '../components/LogsDrawer';
import { MembersPanel } from '../components/MembersPanel';
import { ProjectSettingsModal } from '../components/ProjectSettingsModal';
import { ReportsPanel } from '../components/ReportsPanel';
import { RoleBadge } from '../components/StatusBadge';
import { TaskBoard, type SortOption } from '../components/TaskBoard';
import { TaskModal, type TaskFormPayload } from '../components/TaskModal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { StatusSegmentBar } from '../components/ui/StatusSegmentBar';
import { useToast } from '../components/ui/ToastProvider';
import { useDocumentTitle } from '../components/ui/useDocumentTitle';
import { ApiError, apiRequest, getServerNowMs } from '../lib/api';
import { useProjectEvents } from '../lib/events';
import type {
  DagResponse,
  HandlerMetadata,
  ProjectDetail,
  RecoverySweepResponse,
  ReportView,
  StatusCounts,
  TaskItem,
  TaskStatus,
  WorkersHealthResponse,
} from '../types/api';

type TabKey = 'board' | 'dag' | 'reports' | 'members';

const VALID_TABS = new Set<TabKey>(['board', 'dag', 'reports', 'members']);

const PIPELINE_METRICS: Array<{ key: TaskStatus; label: string; toneClass: string }> = [
  { key: 'READY', label: 'Ready', toneClass: 'text-status-ready-fg' },
  { key: 'RUNNING', label: 'Running', toneClass: 'text-status-running-fg' },
  { key: 'PENDING', label: 'Pending', toneClass: 'text-status-pending-fg' },
  { key: 'COMPLETED', label: 'Completed', toneClass: 'text-status-completed-fg' },
  { key: 'FAILED', label: 'Failed', toneClass: 'text-status-failed-fg' },
  { key: 'BLOCKED', label: 'Blocked', toneClass: 'text-status-blocked-fg' },
];

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const rawTab = searchParams.get('tab');
  const activeTab: TabKey =
    rawTab && VALID_TABS.has(rawTab as TabKey) ? (rawTab as TabKey) : 'board';

  const setActiveTab = useCallback(
    (tab: TabKey) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (tab === 'board') {
            next.delete('tab');
          } else {
            next.set('tab', tab);
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [statusFilter, setStatusFilter] = useState<'ALL' | TaskStatus>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('priority');
  const [searchQuery, setSearchQuery] = useState('');

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [dag, setDag] = useState<DagResponse | null>(null);
  const [workersHealth, setWorkersHealth] = useState<WorkersHealthResponse | null>(null);
  const [reports, setReports] = useState<ReportView[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [handlers, setHandlers] = useState<HandlerMetadata[]>([]);
  const [handlersError, setHandlersError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [logsTaskId, setLogsTaskId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [pendingDeleteTask, setPendingDeleteTask] = useState<TaskItem | null>(null);
  const [deleteTaskBusy, setDeleteTaskBusy] = useState(false);
  const [pendingReplay, setPendingReplay] = useState<{ id: string; title: string } | null>(null);
  const [replayBusy, setReplayBusy] = useState(false);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);

  const loadedProjectIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);

  useDocumentTitle(project ? project.name : 'Project Workspace');

  const loadReports = useCallback(async () => {
    if (!projectId) {
      return;
    }
    setReportsLoading(true);
    setReportsError(null);
    try {
      const res = await apiRequest<{ reports: ReportView[] }>(`/api/projects/${projectId}/reports`);
      setReports(res.reports);
    } catch (err) {
      setReportsError(err instanceof ApiError ? err.message : 'Failed to load reports.');
    } finally {
      setReportsLoading(false);
    }
  }, [projectId]);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!projectId) {
        return;
      }
      const seq = ++requestSeqRef.current;
      const isInitialForProject = loadedProjectIdRef.current !== projectId;
      if (!silent && isInitialForProject) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);
      try {
        const [projRes, tasksRes, dagRes, workersRes] = await Promise.all([
          apiRequest<{ project: ProjectDetail }>(`/api/projects/${projectId}`),
          apiRequest<{ tasks: TaskItem[] }>(`/api/projects/${projectId}/tasks?sort=${sortBy}`),
          apiRequest<DagResponse>(`/api/projects/${projectId}/dag`),
          apiRequest<WorkersHealthResponse>(`/api/projects/${projectId}/workers`),
        ]);
        if (seq !== requestSeqRef.current) {
          return;
        }
        loadedProjectIdRef.current = projectId;
        setProject(projRes.project);
        setTasks(tasksRes.tasks);
        setDag(dagRes);
        setWorkersHealth(workersRes);
      } catch (err) {
        if (seq !== requestSeqRef.current) {
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Failed to load project workspace.');
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [projectId, sortBy]
  );

  // Load registered task handlers once for the TaskModal selector.
  useEffect(() => {
    let active = true;
    apiRequest<{ handlers: HandlerMetadata[] }>('/api/handlers')
      .then((res) => {
        if (active) {
          setHandlers(res.handlers);
          setHandlersError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setHandlersError(err instanceof ApiError ? err.message : 'Unable to fetch handlers');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Reset per-project view state when navigating directly between projects.
  useEffect(() => {
    setProject(null);
    setTasks([]);
    setDag(null);
    setWorkersHealth(null);
    setReports([]);
    setReportsError(null);
    setError(null);
    setStatusFilter('ALL');
    setSearchQuery('');
    setLogsTaskId(null);
    setEditingTask(null);
    setModalOpen(false);
    setSettingsOpen(false);
    setPendingDeleteTask(null);
    setPendingReplay(null);
    setConfirmDeleteProject(false);
  }, [projectId]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    if (activeTab === 'reports') {
      void loadReports();
    }
  }, [activeTab, loadReports]);

  const handleLiveUpdate = useCallback(() => {
    void loadAll(true);
    if (activeTab === 'reports') {
      void loadReports();
    }
  }, [activeTab, loadAll, loadReports]);

  const streamState = useProjectEvents(projectId, handleLiveUpdate);

  const hasActiveTimers = useMemo(
    () =>
      tasks.some(
        (t) =>
          t.status === 'RUNNING' ||
          (t.status === 'READY' && t.nextRunAt && new Date(t.nextRunAt).getTime() > Date.now())
      ) || (workersHealth?.workers.length ?? 0) > 0,
    [tasks, workersHealth]
  );

  useEffect(() => {
    if (!hasActiveTimers) {
      return;
    }
    setNowMs(getServerNowMs());
    const id = window.setInterval(() => setNowMs(getServerNowMs()), 1000);
    return () => window.clearInterval(id);
  }, [hasActiveTimers]);

  const liveCounts = useMemo<StatusCounts>(() => {
    const counts: StatusCounts = {
      PENDING: 0,
      READY: 0,
      RUNNING: 0,
      COMPLETED: 0,
      FAILED: 0,
      BLOCKED: 0,
    };
    for (const task of tasks) {
      counts[task.status] += 1;
    }
    return counts;
  }, [tasks]);

  const completedPct =
    tasks.length > 0 ? Math.round((liveCounts.COMPLETED / tasks.length) * 100) : 0;

  const taskTitlesById = useMemo(
    () => new Map<string, string>(tasks.map((t) => [t.id, t.title])),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const normalized = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter !== 'ALL' && task.status !== statusFilter) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return (
        task.title.toLowerCase().includes(normalized) ||
        task.description.toLowerCase().includes(normalized) ||
        (task.handlerType?.toLowerCase().includes(normalized) ?? false) ||
        (task.workerId?.toLowerCase().includes(normalized) ?? false)
      );
    });
  }, [tasks, statusFilter, searchQuery]);

  const logsTask = useMemo(
    () => (logsTaskId ? tasks.find((t) => t.id === logsTaskId) ?? null : null),
    [logsTaskId, tasks]
  );

  const logsUpstreamTasks = useMemo(
    () => (logsTask ? tasks.filter((t) => logsTask.dependsOn.includes(t.id)) : []),
    [logsTask, tasks]
  );

  const canManageTasks =
    project?.currentUserRole === 'ADMIN' || project?.currentUserRole === 'MEMBER';
  const isAdmin = project?.currentUserRole === 'ADMIN';

  const handleSaveProject = async (input: { name: string; description: string }) => {
    if (!projectId) {
      return;
    }
    setSettingsError(null);
    setSettingsBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${projectId}`, {
        method: 'PATCH',
        body: input,
      });
      setProject(res.project);
      setSettingsOpen(false);
      notify('Project settings updated.', 'success');
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Unable to update project.');
    } finally {
      setSettingsBusy(false);
    }
  };

  const executeDeleteProject = async () => {
    if (!project || !projectId) {
      return;
    }
    setSettingsError(null);
    setSettingsBusy(true);
    try {
      await apiRequest(`/api/projects/${projectId}`, { method: 'DELETE' });
      notify(`Deleted project "${project.name}".`, 'info');
      navigate('/projects', { replace: true });
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Unable to delete project.');
      setConfirmDeleteProject(false);
      setSettingsBusy(false);
    }
  };

  const handleSaveTask = async (payload: TaskFormPayload, taskId?: string) => {
    if (!projectId) {
      return;
    }
    if (taskId) {
      await apiRequest(`/api/tasks/${taskId}`, { method: 'PATCH', body: payload });
      notify(`Updated task "${payload.title}".`, 'success');
    } else {
      await apiRequest(`/api/projects/${projectId}/tasks`, { method: 'POST', body: payload });
      notify(`Created task "${payload.title}".`, 'success');
    }
    await loadAll(true);
  };

  const executeDeleteTask = async () => {
    if (!pendingDeleteTask) {
      return;
    }
    setError(null);
    setDeleteTaskBusy(true);
    try {
      await apiRequest(`/api/tasks/${pendingDeleteTask.id}`, { method: 'DELETE' });
      if (logsTaskId === pendingDeleteTask.id) {
        setLogsTaskId(null);
      }
      notify(`Deleted task "${pendingDeleteTask.title}".`, 'info');
      setPendingDeleteTask(null);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete task.');
      setPendingDeleteTask(null);
    } finally {
      setDeleteTaskBusy(false);
    }
  };

  const executeReplayBranch = async () => {
    if (!pendingReplay) {
      return;
    }
    setError(null);
    setReplayBusy(true);
    try {
      const res = await apiRequest<{ replayedTasks: TaskItem[]; unlockedTasks: TaskItem[] }>(
        `/api/tasks/${pendingReplay.id}/replay`,
        { method: 'POST' }
      );
      notify(
        `Replayed ${res.replayedTasks.length} task(s); ${res.unlockedTasks.length} unlocked to READY.`,
        'success'
      );
      setPendingReplay(null);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to replay workflow branch.');
      setPendingReplay(null);
    } finally {
      setReplayBusy(false);
    }
  };

  const handleRunRecovery = async () => {
    if (!projectId) {
      return;
    }
    setRecoveryBusy(true);
    setError(null);
    try {
      const res = await apiRequest<RecoverySweepResponse>(`/api/projects/${projectId}/jobs/recover`, {
        method: 'POST',
      });
      notify(
        `Recovery sweep: ${res.requeuedCount} requeued, ${res.failedCount} failed, ${res.unlockedCount} unlocked, ${res.blockedCount} blocked, ${res.staleWorkersMarkedOffline} stale worker(s) offline.`,
        'success'
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Recovery sweep failed.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleMetricFilterClick = (status: TaskStatus) => {
    setActiveTab('board');
    setStatusFilter((prev) => (prev === status ? 'ALL' : status));
  };

  return (
    <Layout>
      <div className="mb-4">
        <Link
          to="/projects"
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[5px] pr-2 text-xs font-medium text-ink-secondary transition hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Projects
        </Link>
      </div>

      {loading ? (
        <div className="space-y-5" aria-label="Loading project workspace">
          <div className="h-10 w-64 rounded-[6px] bg-surface-inset motion-safe:animate-pulse" />
          <div className="h-24 w-full rounded-[10px] border border-line bg-surface motion-safe:animate-pulse" />
          <div className="h-64 w-full rounded-[10px] border border-line bg-surface motion-safe:animate-pulse" />
        </div>
      ) : !project ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-status-failed-line bg-status-failed-bg p-6 text-sm text-status-failed-fg"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error ?? 'Project not found.'}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadAll(false)}
            className="min-h-[38px] rounded-[6px] border border-status-failed-line bg-surface px-3.5 text-xs font-semibold text-status-failed-fg"
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="min-w-0 space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[28px]">
                  {project.name}
                </h1>
                <RoleBadge role={project.currentUserRole} />
              </div>
              {project.description && (
                <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-secondary">
                  {project.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsError(null);
                    setSettingsOpen(true);
                  }}
                  title="Project settings"
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink transition hover:bg-surface-hover sm:min-h-[38px]"
                >
                  <Settings className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  Settings
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadAll(true)}
                disabled={refreshing}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink transition hover:bg-surface-hover disabled:opacity-60 sm:min-h-[38px]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-ink-muted ${refreshing ? 'motion-safe:animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh
              </button>
              {canManageTasks && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTask(null);
                    setModalOpen(true);
                  }}
                  className="inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] bg-ink px-4 text-xs font-semibold text-white transition hover:bg-[#272c33] sm:min-h-[38px] sm:flex-none"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Task
                </button>
              )}
            </div>
          </div>

          <section
            aria-label="Pipeline status summary"
            className="overflow-hidden rounded-[10px] border border-line bg-surface shadow-panel"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5 pb-2.5 sm:px-5">
              <div className="flex items-baseline gap-2.5">
                <span className="tnum text-sm font-semibold text-ink">
                  {completedPct}% complete
                </span>
                <span className="tnum font-mono text-[11px] text-ink-muted">
                  {liveCounts.COMPLETED} of {tasks.length} tasks finished
                </span>
              </div>
              <span className="hidden font-mono text-[10px] tracking-[0.05em] text-ink-muted uppercase sm:inline">
                Click a status to filter
              </span>
            </div>
            <div className="px-4 pb-3.5 sm:px-5">
              <StatusSegmentBar counts={liveCounts} heightClass="h-2" />
            </div>
            <div className="grid grid-cols-3 divide-x divide-y divide-line border-t border-line bg-surface-subtle sm:grid-cols-6 sm:divide-y-0">
              {PIPELINE_METRICS.map((metric) => {
                const active = activeTab === 'board' && statusFilter === metric.key;
                return (
                  <button
                    key={metric.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleMetricFilterClick(metric.key)}
                    className={`flex min-h-[54px] flex-col items-center justify-center px-1.5 py-2 text-center transition sm:flex-row sm:justify-between sm:px-3.5 ${
                      active
                        ? 'bg-accent-soft ring-1 ring-inset ring-accent-line'
                        : 'hover:bg-surface-hover'
                    }`}
                  >
                    <span
                      className={`truncate font-mono text-[10px] font-medium uppercase ${metric.toneClass}`}
                    >
                      {metric.label}
                    </span>
                    <span className="tnum text-base font-semibold text-ink sm:text-lg">
                      {liveCounts[metric.key]}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[8px] border border-status-failed-line bg-status-failed-bg px-4 py-3 text-sm text-status-failed-fg"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="border-b border-line">
            <nav aria-label="Project sections" className="grid grid-cols-4 sm:flex sm:gap-6">
              <button
                type="button"
                aria-current={activeTab === 'board' ? 'page' : undefined}
                onClick={() => setActiveTab('board')}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-1.5 text-xs font-medium transition sm:justify-start sm:px-1 sm:text-sm ${
                  activeTab === 'board'
                    ? 'border-accent text-accent-strong'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                <ListTodo className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                <span className="truncate sm:hidden">Board</span>
                <span className="hidden sm:inline">Task Board ({tasks.length})</span>
              </button>
              <button
                type="button"
                aria-current={activeTab === 'dag' ? 'page' : undefined}
                onClick={() => setActiveTab('dag')}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-1.5 text-xs font-medium transition sm:justify-start sm:px-1 sm:text-sm ${
                  activeTab === 'dag'
                    ? 'border-accent text-accent-strong'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                <Cpu className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                <span className="truncate sm:hidden">DAG</span>
                <span className="hidden sm:inline">DAG &amp; Workers</span>
              </button>
              <button
                type="button"
                aria-current={activeTab === 'reports' ? 'page' : undefined}
                onClick={() => setActiveTab('reports')}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-1.5 text-xs font-medium transition sm:justify-start sm:px-1 sm:text-sm ${
                  activeTab === 'reports'
                    ? 'border-accent text-accent-strong'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                <FileBarChart2 className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                <span className="truncate">Reports</span>
              </button>
              <button
                type="button"
                aria-current={activeTab === 'members' ? 'page' : undefined}
                onClick={() => setActiveTab('members')}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-1.5 text-xs font-medium transition sm:justify-start sm:px-1 sm:text-sm ${
                  activeTab === 'members'
                    ? 'border-accent text-accent-strong'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                <Users className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                <span className="truncate">Members ({project.members.length})</span>
              </button>
            </nav>
          </div>

          {activeTab === 'board' && (
            <TaskBoard
              allTasksCount={tasks.length}
              filteredTasks={filteredTasks}
              liveCounts={liveCounts}
              statusFilter={statusFilter}
              searchQuery={searchQuery}
              sortBy={sortBy}
              nowMs={nowMs}
              taskTitlesById={taskTitlesById}
              canManageTasks={canManageTasks}
              isAdmin={isAdmin}
              onStatusFilterChange={setStatusFilter}
              onSearchQueryChange={setSearchQuery}
              onSortByChange={setSortBy}
              onResetFilters={() => {
                setStatusFilter('ALL');
                setSearchQuery('');
              }}
              onViewLogs={(id) => setLogsTaskId(id)}
              onReplayTask={(task) => setPendingReplay({ id: task.id, title: task.title })}
              onEditTask={(task) => {
                setEditingTask(task);
                setModalOpen(true);
              }}
              onDeleteTask={(task) => setPendingDeleteTask(task)}
            />
          )}

          {activeTab === 'dag' && (
            <DagSimulatorView
              key={project.id}
              dag={dag}
              workersHealth={workersHealth}
              streamState={streamState}
              currentUserRole={project.currentUserRole}
              nowMs={nowMs}
              recoveryBusy={recoveryBusy}
              onRefresh={() => loadAll(true)}
              onRunRecovery={handleRunRecovery}
              onSelectTaskLogs={(id) => setLogsTaskId(id)}
              onReplayNode={(node) => setPendingReplay({ id: node.id, title: node.title })}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsPanel
              reports={reports}
              loading={reportsLoading}
              error={reportsError}
              onRefresh={loadReports}
            />
          )}

          {activeTab === 'members' && (
            <MembersPanel project={project} onUpdated={(updated) => setProject(updated)} />
          )}
        </div>
      )}

      {project && (
        <ProjectSettingsModal
          open={settingsOpen}
          suspended={confirmDeleteProject}
          initialName={project.name}
          initialDescription={project.description}
          busy={settingsBusy}
          error={settingsError}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsError(null);
          }}
          onSave={handleSaveProject}
          onRequestDelete={() => setConfirmDeleteProject(true)}
        />
      )}

      <TaskModal
        open={modalOpen}
        editingTask={editingTask}
        availableTasks={tasks}
        handlers={handlers}
        handlersError={handlersError}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveTask}
      />

      <LogsDrawer
        task={logsTask}
        taskTitlesById={taskTitlesById}
        upstreamTasks={logsUpstreamTasks}
        onClose={() => setLogsTaskId(null)}
      />

      <ConfirmDialog
        open={pendingReplay !== null}
        title="Replay workflow branch?"
        description={
          pendingReplay
            ? `Reset "${pendingReplay.title}" and all downstream dependent tasks to re-run with preserved execution history? Completed upstream and independent branches will NOT be rerun.`
            : ''
        }
        confirmLabel="Replay branch"
        busy={replayBusy}
        onCancel={() => setPendingReplay(null)}
        onConfirm={() => void executeReplayBranch()}
      />

      <ConfirmDialog
        open={pendingDeleteTask !== null}
        title="Delete task?"
        description={
          pendingDeleteTask
            ? `Permanently delete "${pendingDeleteTask.title}"? Tasks that are currently running or depended on by other tasks cannot be deleted.`
            : ''
        }
        confirmLabel="Delete task"
        busy={deleteTaskBusy}
        onCancel={() => setPendingDeleteTask(null)}
        onConfirm={() => void executeDeleteTask()}
      />

      <ConfirmDialog
        open={confirmDeleteProject && project !== null}
        title="Delete entire project?"
        description={
          project
            ? `Permanently delete "${project.name}" along with all ${tasks.length} task(s), reports, and execution logs? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete project"
        busy={settingsBusy}
        onCancel={() => setConfirmDeleteProject(false)}
        onConfirm={() => void executeDeleteProject()}
      />
    </Layout>
  );
}
