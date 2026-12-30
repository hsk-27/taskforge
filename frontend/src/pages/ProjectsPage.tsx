import {
  AlertCircle,
  ArrowRight,
  FolderKanban,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { RoleBadge } from '../components/StatusBadge';
import { StatusSegmentBar } from '../components/ui/StatusSegmentBar';
import { useToast } from '../components/ui/ToastProvider';
import { useDialogFocus } from '../components/ui/useDialogFocus';
import { useDocumentTitle } from '../components/ui/useDocumentTitle';
import { ApiError, apiRequest } from '../lib/api';
import { formatRelativeDate } from '../lib/format';
import type { ProjectDetail, ProjectSummary, Role } from '../types/api';

type RoleFilter = 'ALL' | Role;

export function ProjectsPage() {
  useDocumentTitle('Projects');
  const { notify } = useToast();

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const createDialogRef = useRef<HTMLDivElement>(null);
  const createNameRef = useRef<HTMLInputElement>(null);
  const createHeadingId = useId();
  const createNameId = useId();
  const createDescId = useId();

  const closeCreate = useCallback(() => {
    if (creating) {
      return;
    }
    setShowCreate(false);
    setCreateError(null);
  }, [creating]);

  useDialogFocus(showCreate, createDialogRef, closeCreate, createNameRef);

  const loadProjects = useCallback(async (isRefresh = false) => {
    setError(null);
    if (isRefresh) {
      setRefreshing(true);
    }
    try {
      const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(res.projects);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load projects.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects(false);
  }, [loadProjects]);

  const totals = useMemo(() => {
    let tasks = 0;
    let ready = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;
    for (const p of projects) {
      const c = p.statusCounts;
      tasks += c.PENDING + c.READY + c.RUNNING + c.COMPLETED + c.FAILED + c.BLOCKED;
      ready += c.READY;
      running += c.RUNNING;
      completed += c.COMPLETED;
      failed += c.FAILED;
    }
    return { projects: projects.length, tasks, ready, running, completed, failed };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (roleFilter !== 'ALL' && p.currentUserRole !== roleFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, roleFilter]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const trimmedName = name.trim();
      await apiRequest<{ project: ProjectDetail }>('/api/projects', {
        method: 'POST',
        body: { name: trimmedName, description: description.trim() },
      });
      setName('');
      setDescription('');
      setShowCreate(false);
      notify(`Created project "${trimmedName}".`, 'success');
      await loadProjects(true);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Unable to create project.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Layout>
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[28px]">
            Projects
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
            Manage DAG workflows, role-based access, and live worker job queues across your
            workspaces.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadProjects(true)}
            aria-label="Refresh projects"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surface-hover disabled:opacity-60 sm:min-h-[38px]"
          >
            <RefreshCw
              className={`h-4 w-4 text-ink-muted ${refreshing ? 'motion-safe:animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] sm:min-h-[38px] sm:flex-none"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Project
          </button>
        </div>
      </div>

      {/* Live Workspace Telemetry Strip */}
      {!loading && projects.length > 0 && (
        <section
          aria-label="Workspace summary"
          className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-4"
        >
          <div className="bg-surface px-4 py-3.5 sm:px-5">
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-ink-muted uppercase">
              Workspaces
            </div>
            <div className="tnum mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tracking-tight text-ink">
                {totals.projects}
              </span>
              <span className="text-xs text-ink-muted">{totals.tasks} total tasks</span>
            </div>
          </div>
          <div className="bg-surface px-4 py-3.5 sm:px-5">
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-status-ready-fg uppercase">
              Ready to Claim
            </div>
            <div className="tnum mt-1 text-2xl font-semibold tracking-tight text-ink">
              {totals.ready}
            </div>
          </div>
          <div className="bg-surface px-4 py-3.5 sm:px-5">
            <div className="font-mono text-[10px] font-medium tracking-[0.06em] text-status-running-fg uppercase">
              Active Running
            </div>
            <div className="tnum mt-1 text-2xl font-semibold tracking-tight text-ink">
              {totals.running}
            </div>
          </div>
          <div className="bg-surface px-4 py-3.5 sm:px-5">
            <div
              className={`font-mono text-[10px] font-medium tracking-[0.06em] uppercase ${
                totals.failed > 0 ? 'text-status-failed-fg' : 'text-status-completed-fg'
              }`}
            >
              {totals.failed > 0 ? 'Failed Tasks' : 'Completed'}
            </div>
            <div className="tnum mt-1 text-2xl font-semibold tracking-tight text-ink">
              {totals.failed > 0 ? totals.failed : totals.completed}
            </div>
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-status-failed-line bg-status-failed-bg px-4 py-3 text-sm text-status-failed-fg"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadProjects(true)}
            className="min-h-[36px] rounded-[6px] border border-status-failed-line bg-surface px-3 text-xs font-semibold text-status-failed-fg transition hover:bg-status-failed-bg"
          >
            Try again
          </button>
        </div>
      )}

      {/* Search & Role Filter */}
      {!loading && projects.length > 0 && (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search projects"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none sm:min-h-[38px]"
            />
          </div>

          <div
            role="group"
            aria-label="Filter projects by your role"
            className="flex flex-wrap gap-1.5"
          >
            {(['ALL', 'ADMIN', 'MEMBER', 'WORKER'] as RoleFilter[]).map((rf) => {
              const active = roleFilter === rf;
              return (
                <button
                  key={rf}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRoleFilter(rf)}
                  className={`min-h-[40px] rounded-[6px] border px-3 font-mono text-[11px] font-medium transition sm:min-h-[34px] ${
                    active
                      ? 'border-ink bg-ink text-white'
                      : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
                  }`}
                >
                  {rf}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-5 md:grid-cols-2" aria-label="Loading projects">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="h-52 rounded-[10px] border border-line bg-surface p-6 motion-safe:animate-pulse"
            >
              <div className="h-5 w-48 rounded bg-surface-inset" />
              <div className="mt-3 h-4 w-3/4 rounded bg-surface-inset" />
              <div className="mt-10 h-2 w-full rounded-full bg-surface-inset" />
              <div className="mt-6 h-4 w-32 rounded bg-surface-inset" />
            </div>
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="drafting-grid mt-6 rounded-[12px] border border-dashed border-line-strong px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] border border-line bg-surface text-accent shadow-panel">
            <FolderKanban className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-base font-semibold text-ink">No projects yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-secondary">
            Create your first TaskForge workspace to model task dependencies, run DFS cycle checks,
            and simulate atomic job claiming.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-5 inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create Project
          </button>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="mt-6 rounded-[10px] border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
          <h2 className="text-sm font-semibold text-ink">No matching projects</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Try clearing your search query or switching the role filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setRoleFilter('ALL');
            }}
            className="mt-4 inline-flex min-h-[40px] items-center rounded-[6px] border border-line-strong bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-hover"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div
          className={`mt-5 grid gap-5 ${
            filteredProjects.length === 1
              ? 'grid-cols-1 max-w-3xl'
              : filteredProjects.length === 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {filteredProjects.map((project) => {
            const counts = project.statusCounts;
            const total =
              counts.PENDING +
              counts.READY +
              counts.RUNNING +
              counts.COMPLETED +
              counts.FAILED +
              counts.BLOCKED;
            const completedPct = total > 0 ? Math.round((counts.COMPLETED / total) * 100) : 0;

            return (
              <Link
                key={project.id}
                to={`/projects/${project.id}`}
                className="group flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface shadow-panel transition hover:border-accent-line hover:shadow-raised"
              >
                <div className="flex flex-1 flex-col p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold tracking-tight text-ink transition group-hover:text-accent">
                        {project.name}
                      </h2>
                      <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink-secondary">
                        {project.description || 'No description provided.'}
                      </p>
                    </div>
                    <RoleBadge role={project.currentUserRole} />
                  </div>

                  <div className="mt-6 space-y-2">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="tnum font-semibold text-ink">
                        {completedPct}% complete
                      </span>
                      <span className="tnum font-mono text-[11px] text-ink-muted">
                        {counts.COMPLETED}/{total} tasks
                      </span>
                    </div>
                    <StatusSegmentBar counts={counts} />
                  </div>

                  <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[11px]">
                    <span className="tnum text-status-ready-fg">{counts.READY} ready</span>
                    <span className="tnum text-status-running-fg">{counts.RUNNING} running</span>
                    <span className="tnum text-status-pending-fg">{counts.PENDING} pending</span>
                    {counts.FAILED > 0 && (
                      <span className="tnum font-semibold text-status-failed-fg">
                        {counts.FAILED} failed
                      </span>
                    )}
                    {counts.BLOCKED > 0 && (
                      <span className="tnum font-semibold text-status-blocked-fg">
                        {counts.BLOCKED} blocked
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line bg-surface-subtle px-5 py-3 text-xs text-ink-muted sm:px-6">
                  <div className="flex items-center gap-3">
                    <span className="tnum inline-flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      {project.memberCount} member{project.memberCount === 1 ? '' : 's'}
                    </span>
                    <span className="hidden text-line-strong sm:inline" aria-hidden="true">
                      /
                    </span>
                    <span className="hidden sm:inline">
                      Updated {formatRelativeDate(project.updatedAt)}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 font-semibold text-accent">
                    Open
                    <ArrowRight
                      className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {showCreate && (
        <div
          className="animate-tf-fade fixed inset-0 z-50 flex items-end justify-center bg-terminal/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={closeCreate}
        >
          <div
            ref={createDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={createHeadingId}
            tabIndex={-1}
            className="animate-tf-dialog max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-[14px] border border-line bg-surface shadow-dialog sm:rounded-[12px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <h2 id={createHeadingId} className="text-base font-semibold tracking-tight text-ink">
                Create Project
              </h2>
              <button
                type="button"
                aria-label="Close create project modal"
                disabled={creating}
                onClick={closeCreate}
                className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] text-ink-muted transition hover:bg-surface-hover hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4 p-5">
              {createError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[7px] border border-status-failed-line bg-status-failed-bg px-3.5 py-2.5 text-sm text-status-failed-fg"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{createError}</span>
                </div>
              )}
              <div>
                <label
                  htmlFor={createNameId}
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  Project Name
                </label>
                <input
                  ref={createNameRef}
                  id={createNameId}
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Video Transcoding Pipeline"
                  className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none sm:min-h-[40px]"
                />
              </div>
              <div>
                <label
                  htmlFor={createDescId}
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  Description <span className="font-normal text-ink-muted">(optional)</span>
                </label>
                <textarea
                  id={createDescId}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the workflow or DAG pipeline..."
                  className="w-full rounded-[6px] border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none"
                />
              </div>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={creating}
                  onClick={closeCreate}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-hover disabled:opacity-50 sm:min-h-[38px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] disabled:opacity-60 sm:min-h-[38px]"
                >
                  {creating ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Layout>
  );
}
