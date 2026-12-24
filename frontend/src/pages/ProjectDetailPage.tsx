import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Cpu,
  Edit3,
  ListTodo,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Terminal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DagSimulatorView } from '../components/DagSimulatorView';
import { Layout } from '../components/Layout';
import { LogsDrawer } from '../components/LogsDrawer';
import { MembersPanel } from '../components/MembersPanel';
import { RoleBadge, StatusBadge } from '../components/StatusBadge';
import { TaskModal, type TaskFormPayload } from '../components/TaskModal';
import { ApiError, apiRequest, getServerNowMs } from '../lib/api';
import { formatLeaseRemaining } from '../lib/format';
import type { DagResponse, ProjectDetail, StatusCounts, TaskItem, TaskStatus } from '../types/api';

type TabKey = 'board' | 'dag' | 'members';
type SortOption = 'priority' | 'createdAt';

const STATUS_FILTERS: Array<'ALL' | TaskStatus> = [
  'ALL',
  'PENDING',
  'READY',
  'RUNNING',
  'COMPLETED',
  'FAILED',
];

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<TabKey>('board');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TaskStatus>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('priority');
  const [searchQuery, setSearchQuery] = useState('');

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [dag, setDag] = useState<DagResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [logsTaskId, setLogsTaskId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => getServerNowMs());

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDescription, setProjDescription] = useState('');
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const loadedProjectIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);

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
        const [projRes, tasksRes, dagRes] = await Promise.all([
          apiRequest<{ project: ProjectDetail }>(`/api/projects/${projectId}`),
          apiRequest<{ tasks: TaskItem[] }>(`/api/projects/${projectId}/tasks?sort=${sortBy}`),
          apiRequest<DagResponse>(`/api/projects/${projectId}/dag`),
        ]);
        if (seq !== requestSeqRef.current) {
          return;
        }
        loadedProjectIdRef.current = projectId;
        setProject(projRes.project);
        setTasks(tasksRes.tasks);
        setDag(dagRes);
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

  // Reset per-project view state when navigating directly between projects.
  useEffect(() => {
    setStatusFilter('ALL');
    setSearchQuery('');
    setLogsTaskId(null);
    setEditingTask(null);
    setModalOpen(false);
    setSettingsOpen(false);
  }, [projectId]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    if (!settingsOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen]);

  // Keep live lease countdowns ticking while any task is RUNNING.
  const hasRunning = useMemo(() => tasks.some((t) => t.status === 'RUNNING'), [tasks]);
  useEffect(() => {
    if (!hasRunning) {
      return;
    }
    setNowMs(getServerNowMs());
    const id = window.setInterval(() => setNowMs(getServerNowMs()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning, tasks]);

  // Derive counts directly from `tasks` so filter pills always match the rendered table.
  const liveCounts = useMemo<StatusCounts>(() => {
    const counts: StatusCounts = { PENDING: 0, READY: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0 };
    for (const task of tasks) {
      counts[task.status] += 1;
    }
    return counts;
  }, [tasks]);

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
        (task.workerId?.toLowerCase().includes(normalized) ?? false)
      );
    });
  }, [tasks, statusFilter, searchQuery]);

  const logsTask = useMemo(
    () => (logsTaskId ? tasks.find((t) => t.id === logsTaskId) ?? null : null),
    [logsTaskId, tasks]
  );

  const canManageTasks =
    project?.currentUserRole === 'ADMIN' || project?.currentUserRole === 'MEMBER';
  const isAdmin = project?.currentUserRole === 'ADMIN';

  const openSettings = () => {
    if (!project) {
      return;
    }
    setProjName(project.name);
    setProjDescription(project.description);
    setSettingsError(null);
    setSettingsOpen(true);
  };

  const handleSaveProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      return;
    }
    setSettingsError(null);
    setSettingsBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${projectId}`, {
        method: 'PATCH',
        body: { name: projName.trim(), description: projDescription.trim() },
      });
      setProject(res.project);
      setSettingsOpen(false);
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Unable to update project.');
    } finally {
      setSettingsBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!project || !projectId) {
      return;
    }
    if (!window.confirm(`Permanently delete "${project.name}" and all of its tasks?`)) {
      return;
    }
    setSettingsError(null);
    setSettingsBusy(true);
    try {
      await apiRequest(`/api/projects/${projectId}`, { method: 'DELETE' });
      navigate('/projects', { replace: true });
    } catch (err) {
      setSettingsError(err instanceof ApiError ? err.message : 'Unable to delete project.');
      setSettingsBusy(false);
    }
  };

  const handleSaveTask = async (payload: TaskFormPayload, taskId?: string) => {
    if (!projectId) {
      return;
    }
    if (taskId) {
      await apiRequest(`/api/tasks/${taskId}`, { method: 'PATCH', body: payload });
    } else {
      await apiRequest(`/api/projects/${projectId}/tasks`, { method: 'POST', body: payload });
    }
    await loadAll(true);
  };

  const handleDeleteTask = async (task: TaskItem) => {
    if (!window.confirm(`Delete task "${task.title}"?`)) {
      return;
    }
    setError(null);
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: 'DELETE' });
      if (logsTaskId === task.id) {
        setLogsTaskId(null);
      }
      await loadAll(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete task.');
    }
  };

  const handleRetryTask = async (taskId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/tasks/${taskId}/retry`, { method: 'POST' });
      await loadAll(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to retry task.');
    }
  };

  return (
    <Layout>
      <div className="mb-4">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Projects
        </Link>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading project workspace...
        </div>
      ) : !project ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
          {error ?? 'Project not found.'}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">{project.name}</h1>
                <RoleBadge role={project.currentUserRole} />
              </div>
              {project.description && (
                <p className="mt-1 max-w-2xl text-sm text-slate-500">{project.description}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={openSettings}
                  title="Project settings"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Settings
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadAll(true)}
                disabled={refreshing}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              {canManageTasks && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTask(null);
                    setModalOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Task
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Summary Tabs */}
          <div className="overflow-x-auto overflow-y-hidden border-b border-slate-200">
            <nav className="flex min-w-max gap-5 text-sm sm:gap-6">
              <button
                type="button"
                onClick={() => setActiveTab('board')}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 pb-3 font-medium transition ${
                  activeTab === 'board'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ListTodo className="h-4 w-4" />
                Task Board ({tasks.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('dag')}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 pb-3 font-medium transition ${
                  activeTab === 'dag'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Cpu className="h-4 w-4" />
                DAG &amp; Queue Simulator
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('members')}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 pb-3 font-medium transition ${
                  activeTab === 'members'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Users className="h-4 w-4" />
                Members ({project.members.length})
              </button>
            </nav>
          </div>

          {activeTab === 'board' && (
            <div className="space-y-4">
              {/* Filters, Search & Sort */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {STATUS_FILTERS.map((status) => {
                    const count = status === 'ALL' ? tasks.length : liveCounts[status];
                    const active = statusFilter === status;
                    return (
                      <button
                        key={status}
                        type="button"
                        onClick={() => setStatusFilter(status)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span>{status}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                            active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      aria-label="Filter tasks"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter tasks..."
                      className="w-44 rounded-lg border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-indigo-500 focus:outline-none sm:w-52"
                    />
                  </div>
                  <select
                    aria-label="Sort tasks"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="priority">Sort: Priority</option>
                    <option value="createdAt">Sort: Created (FIFO)</option>
                  </select>
                </div>
              </div>

              {filteredTasks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
                  <ListTodo className="mx-auto h-8 w-8 text-slate-400" />
                  <h3 className="mt-3 text-sm font-semibold text-slate-900">
                    {tasks.length === 0 ? 'No tasks yet' : 'No matching tasks'}
                  </h3>
                  <p className="mt-1 text-sm text-slate-500">
                    {tasks.length === 0
                      ? 'Add tasks with priorities and dependencies to build a DAG.'
                      : 'Adjust your status filter or search query to view other tasks.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                      <tr>
                        <th className="px-5 py-3">Task</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Priority</th>
                        <th className="px-4 py-3">Dependencies</th>
                        <th className="px-4 py-3">Attempts / Lease</th>
                        <th className="px-5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTasks.map((task) => {
                        const leaseLabel =
                          task.status === 'RUNNING'
                            ? formatLeaseRemaining(task.leaseExpiresAt, nowMs)
                            : null;
                        return (
                          <tr key={task.id} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3.5">
                              <div className="font-semibold text-slate-900">{task.title}</div>
                              {task.description && (
                                <div className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                                  {task.description}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3.5">
                              <StatusBadge status={task.status} />
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-700">
                              P{task.priority}
                            </td>
                            <td className="px-4 py-3.5">
                              {task.dependsOn.length === 0 ? (
                                <span className="text-xs text-slate-400">Root</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {task.dependsOn.map((depId) => (
                                    <span
                                      key={depId}
                                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600"
                                    >
                                      {taskTitlesById.get(depId) ?? depId.slice(-6)}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-xs text-slate-600">
                              <div className="font-mono">
                                {task.attempts}/{task.maxAttempts}
                              </div>
                              {leaseLabel && (
                                <div
                                  className={`mt-0.5 inline-flex items-center gap-1 font-medium ${
                                    leaseLabel === 'Expired' ? 'text-rose-600' : 'text-amber-700'
                                  }`}
                                >
                                  <Clock className="h-3 w-3" />
                                  {task.workerId ?? 'worker'} ({leaseLabel})
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3.5">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`View execution logs for ${task.title} (${task.executionLogs.length})`}
                                  title="View execution logs"
                                  onClick={() => setLogsTaskId(task.id)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Terminal className="h-3.5 w-3.5" />
                                  {task.executionLogs.length}
                                </button>
                                {canManageTasks && task.status === 'FAILED' && (
                                  <button
                                    type="button"
                                    aria-label={`Retry failed task ${task.title}`}
                                    title="Retry failed task"
                                    onClick={() => void handleRetryTask(task.id)}
                                    className="rounded-md p-1.5 text-indigo-600 hover:bg-indigo-50"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {canManageTasks && (
                                  <button
                                    type="button"
                                    aria-label={`Edit task ${task.title}`}
                                    title="Edit task"
                                    onClick={() => {
                                      setEditingTask(task);
                                      setModalOpen(true);
                                    }}
                                    className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    aria-label={`Delete task ${task.title}`}
                                    title="Delete task"
                                    onClick={() => void handleDeleteTask(task)}
                                    className="rounded-md p-1.5 text-rose-500 hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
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
              )}
            </div>
          )}

          {activeTab === 'dag' && (
            <DagSimulatorView
              key={project.id}
              projectId={project.id}
              dag={dag}
              currentUserRole={project.currentUserRole}
              onRefresh={() => loadAll(true)}
              onSelectTaskLogs={(id) => setLogsTaskId(id)}
            />
          )}

          {activeTab === 'members' && (
            <MembersPanel project={project} onUpdated={(updated) => setProject(updated)} />
          )}
        </div>
      )}

      {settingsOpen && project && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Project Settings</h2>
              <button
                type="button"
                aria-label="Close project settings"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProject} className="space-y-4 p-5">
              {settingsError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{settingsError}</span>
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Project Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
                <textarea
                  rows={3}
                  value={projDescription}
                  onChange={(e) => setProjDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                />
              </div>
              <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  disabled={settingsBusy}
                  onClick={() => void handleDeleteProject()}
                  className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Project
                </button>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(false)}
                    className="whitespace-nowrap rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={settingsBusy}
                    className="whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {settingsBusy ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <TaskModal
        open={modalOpen}
        editingTask={editingTask}
        availableTasks={tasks}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveTask}
      />

      <LogsDrawer
        task={logsTask}
        taskTitlesById={taskTitlesById}
        onClose={() => setLogsTaskId(null)}
      />
    </Layout>
  );
}
