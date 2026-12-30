import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layout } from '../components/Layout';
import { LogsDrawer } from '../components/LogsDrawer';
import { MembersPanel } from '../components/MembersPanel';
import { ProjectSettingsModal } from '../components/ProjectSettingsModal';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { ReportsPanel } from '../components/ReportsPanel';
import { TaskBoard } from '../components/TaskBoard';
import { TaskModal } from '../components/TaskModal';
import { DagNodeCard } from '../components/dag/DagNodeCard';
import { computeDagEdges } from '../components/dag/dagGeometry';
import { WorkerOperationsPanel } from '../components/dag/WorkerOperationsPanel';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { ToastProvider } from '../components/ui/ToastProvider';
import { AuthProvider } from '../context/AuthContext';
import {
  ApiError,
  apiRequest,
  bumpSessionEpoch,
  clearAccessToken,
  getAccessToken,
  refreshSession,
  setAccessToken,
  setUnauthorizedHandler,
} from '../lib/api';
import { useProjectEvents } from '../lib/events';
import { LoginPage } from '../pages/LoginPage';
import { ProjectsPage } from '../pages/ProjectsPage';
import { RegisterPage } from '../pages/RegisterPage';
import type { HandlerMetadata, ProjectDetail, TaskItem } from '../types/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const DEMO_USER = {
  id: 'u-1',
  name: 'Ada Owner',
  email: 'ada@example.com',
  role: 'ADMIN' as const,
  createdAt: new Date().toISOString(),
};

const EMPTY_COUNTS = {
  PENDING: 0,
  READY: 0,
  RUNNING: 0,
  COMPLETED: 0,
  FAILED: 0,
  BLOCKED: 0,
};

const SAMPLE_HANDLERS: HandlerMetadata[] = [
  {
    type: 'deterministic_step',
    label: 'Deterministic Step',
    description: 'Bounded abortable step',
    defaultInput: { label: 'step', delayMs: 250, failOnAttempts: [] },
  },
];

const SAMPLE_TASKS: TaskItem[] = [
  {
    id: 't-1',
    projectId: 'p-1',
    title: 'Checkout Repo',
    description: 'Pull latest commit',
    status: 'COMPLETED',
    priority: 10,
    dependsOn: [],
    handlerType: 'project_snapshot',
    inputPayload: { includeCompletedOnly: false },
    outputResult: { totalTasks: 2 },
    claimedBy: 'u-3',
    workerId: 'runner-1',
    executionId: 'exec-1111',
    fencingGeneration: 1,
    leaseExpiresAt: null,
    startedAt: '2026-12-23T04:00:00.000Z',
    completedAt: '2026-12-23T04:00:05.000Z',
    failedAt: null,
    lastHeartbeatAt: '2026-12-23T04:00:04.000Z',
    nextRunAt: null,
    failureReason: null,
    blockedByTaskId: null,
    blockedReason: null,
    progress: 100,
    progressMessage: 'Completed',
    attempts: 1,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: '2026-12-23T04:00:00.000Z', level: 'INFO', message: 'Task completed' },
      { timestamp: '2026-12-23T04:01:00.000Z', level: 'WARN', message: 'Transient retry' },
    ],
    executionHistory: [
      {
        executionId: 'exec-1111',
        attempt: 1,
        fencingGeneration: 1,
        workerId: 'runner-1',
        status: 'COMPLETED',
        startedAt: '2026-12-23T04:00:00.000Z',
        finishedAt: '2026-12-23T04:00:05.000Z',
        durationMs: 5000,
      },
    ],
    createdAt: '2026-12-23T04:00:00.000Z',
    updatedAt: '2026-12-23T04:01:00.000Z',
  },
  {
    id: 't-2',
    projectId: 'p-1',
    title: 'Build Image',
    description: 'Build container',
    status: 'PENDING',
    priority: 8,
    dependsOn: ['t-1'],
    handlerType: null,
    inputPayload: null,
    outputResult: null,
    claimedBy: null,
    workerId: null,
    executionId: null,
    fencingGeneration: 0,
    leaseExpiresAt: null,
    startedAt: null,
    completedAt: null,
    failedAt: null,
    lastHeartbeatAt: null,
    nextRunAt: null,
    failureReason: null,
    blockedByTaskId: null,
    blockedReason: null,
    progress: 0,
    progressMessage: null,
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [],
    executionHistory: [],
    createdAt: '2026-12-23T04:00:00.000Z',
    updatedAt: '2026-12-23T04:00:00.000Z',
  },
];

function makeDagNode(overrides: Partial<Parameters<typeof DagNodeCard>[0]['node']> = {}) {
  return {
    id: 't-1',
    title: 'Build Image',
    description: '',
    status: 'READY' as const,
    priority: 8,
    layer: 0,
    dependsOn: [],
    handlerType: 'deterministic_step',
    attempts: 0,
    maxAttempts: 3,
    claimedBy: null,
    workerId: null,
    leaseExpiresAt: null,
    lastHeartbeatAt: null,
    startedAt: null,
    completedAt: null,
    failedAt: null,
    nextRunAt: null,
    fencingGeneration: 0,
    progress: 0,
    progressMessage: null,
    failureReason: null,
    blockedByTaskId: null,
    blockedReason: null,
    ...overrides,
  };
}

describe('TaskForge Frontend Components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('redirects unauthenticated users to /login without storing tokens in localStorage', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: { code: 'REFRESH_TOKEN_MISSING', message: 'Missing cookie' } }, 401)
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/projects']}>
          <Routes>
            <Route path="/login" element={<div>Login Screen</div>} />
            <Route
              path="/projects"
              element={
                <ProtectedRoute>
                  <div>Protected Content</div>
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText('Login Screen')).toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/refresh',
      expect.objectContaining({ method: 'POST', credentials: 'include' })
    );
    expect(localStorage.length).toBe(0);
  });

  it('restores session via HttpOnly refresh cookie and surfaces login errors', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'REFRESH_TOKEN_MISSING', message: 'No cookie' } }, 401)
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }, 401)
      );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/projects" element={<div>Projects Home</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText('you@company.com'), 'ada@example.com');
    await user.type(screen.getByPlaceholderText('••••••••'), 'WrongPass123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
  });

  it('submits registration form and redirects to /projects', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'REFRESH_TOKEN_MISSING', message: 'No cookie' } }, 401)
      )
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'mem-token', user: DEMO_USER }, 201));

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/register']}>
          <Routes>
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/projects" element={<div>Projects Home</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByPlaceholderText('Jordan Rivera')).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText('Jordan Rivera'), 'Ada Owner');
    await user.type(screen.getByPlaceholderText('jordan@example.com'), 'ada@example.com');
    await user.type(screen.getByPlaceholderText('••••••••'), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Projects Home')).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it('renders ProjectsPage empty state and creates a new project', async () => {
    const user = userEvent.setup();
    let created = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/refresh' && method === 'POST') {
        return jsonResponse({ accessToken: 'mem-token', user: DEMO_USER }, 200);
      }
      if (url === '/api/projects' && method === 'GET') {
        return jsonResponse({
          projects: created
            ? [
                {
                  id: 'p-1',
                  name: 'ETL Core',
                  description: 'Nightly workflow',
                  ownerId: 'u-1',
                  memberCount: 1,
                  currentUserRole: 'ADMIN',
                  statusCounts: { ...EMPTY_COUNTS, READY: 1, BLOCKED: 1 },
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ]
            : [],
        });
      }
      if (url === '/api/projects' && method === 'POST') {
        created = true;
        return jsonResponse(
          {
            project: {
              id: 'p-1',
              name: 'ETL Core',
              description: 'Nightly workflow',
              ownerId: 'u-1',
              currentUserRole: 'ADMIN',
              members: [],
              statusCounts: EMPTY_COUNTS,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
          201
        );
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: `Unexpected ${method} ${url}` } }, 404);
    });

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/projects']}>
          <ProtectedRoute>
            <ProjectsPage />
          </ProtectedRoute>
        </MemoryRouter>
      </AuthProvider>
    );

    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /new project/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText(/video transcoding/i), 'ETL Core');
    await user.click(within(dialog).getByRole('button', { name: /^create project$/i }));

    expect(await screen.findByText('ETL Core')).toBeInTheDocument();
    expect(screen.getByText('1 ready')).toBeInTheDocument();
    expect(screen.getByText('1 blocked')).toBeInTheDocument();
  });

  it('omits locked dependsOn on COMPLETED edits, validates handler JSON, and resolves cycle IDs', async () => {
    const user = userEvent.setup();
    const submitMock = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { rerender } = render(
      <TaskModal
        open={true}
        editingTask={SAMPLE_TASKS[0] ?? null}
        availableTasks={SAMPLE_TASKS}
        handlers={SAMPLE_HANDLERS}
        onClose={onClose}
        onSubmit={submitMock}
      />
    );

    expect(screen.getByText(/cannot be modified while a task is COMPLETED/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(submitMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ dependsOn: expect.anything() }),
      't-1'
    );

    submitMock.mockRejectedValueOnce(
      new ApiError(400, 'CYCLIC_DEPENDENCY', 'Cycle detected', { cycle: ['t-1', 't-2', 't-1'] })
    );
    rerender(
      <TaskModal
        open={true}
        editingTask={SAMPLE_TASKS[1] ?? null}
        availableTasks={SAMPLE_TASKS}
        handlers={SAMPLE_HANDLERS}
        onClose={onClose}
        onSubmit={submitMock}
      />
    );

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(
      await screen.findByText(/Checkout Repo → Build Image → Checkout Repo/)
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/execution handler/i), 'deterministic_step');
    const jsonArea = screen.getByLabelText(/input payload/i);
    await user.clear(jsonArea);
    await user.type(jsonArea, 'not-json');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/not valid JSON/i)).toBeInTheDocument();
  });

  it('displays persisted output, execution history, logs, and member permissions', () => {
    const titleMap = new Map(SAMPLE_TASKS.map((t) => [t.id, t.title]));
    const { rerender } = render(
      <LogsDrawer task={SAMPLE_TASKS[0] ?? null} taskTitlesById={titleMap} onClose={vi.fn()} />
    );
    expect(screen.getByText('Task completed')).toBeInTheDocument();
    expect(screen.getByText('Transient retry')).toBeInTheDocument();
    expect(screen.getByText(/totalTasks/)).toBeInTheDocument();
    expect(screen.getByText(/attempt #1 · gen #1/)).toBeInTheDocument();

    const baseProject: ProjectDetail = {
      id: 'p-1',
      name: 'Demo',
      description: '',
      ownerId: 'u-1',
      currentUserRole: 'ADMIN',
      members: [
        { userId: 'u-1', name: 'Ada', email: 'ada@example.com', role: 'ADMIN' },
        { userId: 'u-2', name: 'Bob', email: 'bob@example.com', role: 'MEMBER' },
      ],
      statusCounts: EMPTY_COUNTS,
      createdAt: '',
      updatedAt: '',
    };

    rerender(<MembersPanel project={baseProject} onUpdated={vi.fn()} />);
    expect(screen.getByRole('button', { name: /save member/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /remove/i })).toBeInTheDocument();

    rerender(
      <MembersPanel project={{ ...baseProject, currentUserRole: 'MEMBER' }} onUpdated={vi.fn()} />
    );
    expect(screen.queryByRole('button', { name: /save member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it('renders WorkerOperationsPanel with disconnected banner, queue health, worker states, and replay trigger', async () => {
    const user = userEvent.setup();
    const onReplay = vi.fn();
    const onRecover = vi.fn().mockResolvedValue(undefined);
    const failedNode = makeDagNode({
      id: 'f-1',
      title: 'Sync Snapshot',
      status: 'FAILED',
      failureReason: 'Simulated boom',
    });
    const blockedNode = makeDagNode({
      id: 'b-1',
      title: 'Downstream Step',
      status: 'BLOCKED',
      blockedReason: 'Blocked by failed prerequisite "Sync Snapshot"',
    });

    render(
      <WorkerOperationsPanel
        nodes={[failedNode, blockedNode]}
        workersHealth={{
          workers: [
            {
              workerId: 'worker-1',
              status: 'ONLINE',
              hostname: 'container-a',
              pid: 42,
              concurrency: 2,
              activeCount: 1,
              activeTaskIds: ['t-1'],
              activeProjectIds: ['p-1'],
              completedCount: 5,
              failedCount: 1,
              startedAt: new Date().toISOString(),
              lastHeartbeatAt: new Date().toISOString(),
              stoppedAt: null,
            },
          ],
          queueHealth: {
            pending: 0,
            readyExecutable: 2,
            readyPlanningOnly: 1,
            retryWaiting: 1,
            running: 0,
            expiredLeases: 0,
            completed: 4,
            failed: 1,
            blocked: 1,
          },
          workerStaleMs: 25_000,
        }}
        streamState="disconnected"
        currentUserRole="ADMIN"
        nowMs={Date.now()}
        recoveryBusy={false}
        onRunRecovery={onRecover}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onReplayNode={onReplay}
      />
    );

    expect(screen.getByText(/Live update stream is disconnected/i)).toBeInTheDocument();
    expect(screen.getByText('worker-1')).toBeInTheDocument();
    expect(screen.getByText('ONLINE')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /run recovery sweep/i }));
    expect(onRecover).toHaveBeenCalledTimes(1);

    const replayButtons = screen.getAllByRole('button', { name: /replay branch/i });
    await user.click(replayButtons[0]!);
    expect(onReplay).toHaveBeenCalledWith(failedNode);
  });

  it('renders persisted reports in ReportsPanel', () => {
    render(
      <ReportsPanel
        reports={[
          {
            id: 'r-1',
            projectId: 'p-1',
            taskId: 't-4',
            executionId: 'exec-abcd1234',
            title: 'Executive Workflow Health Report',
            summary: '4 of 4 tasks completed (100%).',
            snapshot: {},
            metrics: {
              completionPercent: 100,
              totalTasks: 4,
              totalAttempts: 4,
              averageAttempts: 1,
            },
            highlights: ['Completion rate: 100% (4/4)'],
            recommendations: ['No immediate failure anomalies detected.'],
            generatedByWorkerId: 'worker-1',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ]}
        loading={false}
        error={null}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByText('Executive Workflow Health Report')).toBeInTheDocument();
    expect(screen.getByText('Completion rate: 100% (4/4)')).toBeInTheDocument();
    expect(screen.getByText('PERSISTED')).toBeInTheDocument();
  });

  it('redacts sensitive inputPayload keys and shows upstream outputs in LogsDrawer', () => {
    const upstream = SAMPLE_TASKS[0]!;
    const childWithSecrets: TaskItem = {
      ...SAMPLE_TASKS[1]!,
      handlerType: 'deterministic_step',
      inputPayload: { label: 'safe', apiKey: 'super-secret-value', nested: { password: 'hidden' } },
      dependsOn: [upstream.id],
    };
    const titleMap = new Map(SAMPLE_TASKS.map((t) => [t.id, t.title]));

    render(
      <LogsDrawer
        task={childWithSecrets}
        taskTitlesById={titleMap}
        upstreamTasks={[upstream]}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/\[REDACTED\]/)).toBeInTheDocument();
    expect(screen.queryByText(/super-secret-value/)).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden/)).not.toBeInTheDocument();
    expect(screen.getByText('Upstream Dependency Results')).toBeInTheDocument();
    expect(screen.getByText(/totalTasks/)).toBeInTheDocument();
  });

  it('renders retry countdown on TaskBoard and enforces MEMBER/WORKER RBAC controls', () => {
    const nowMs = Date.now();
    const retryTask: TaskItem = {
      ...SAMPLE_TASKS[1]!,
      status: 'READY',
      handlerType: 'deterministic_step',
      nextRunAt: new Date(nowMs + 12_000).toISOString(),
    };
    const failedTask: TaskItem = {
      ...SAMPLE_TASKS[1]!,
      id: 't-fail',
      title: 'Failed Step',
      status: 'FAILED',
    };
    const titleMap = new Map([[retryTask.id, retryTask.title]]);

    const { rerender } = render(
      <TaskBoard
        allTasksCount={2}
        filteredTasks={[retryTask, failedTask]}
        liveCounts={{ ...EMPTY_COUNTS, READY: 1, FAILED: 1 }}
        statusFilter="ALL"
        searchQuery=""
        sortBy="priority"
        nowMs={nowMs}
        taskTitlesById={titleMap}
        canManageTasks={false}
        isAdmin={false}
        onStatusFilterChange={vi.fn()}
        onSearchQueryChange={vi.fn()}
        onSortByChange={vi.fn()}
        onResetFilters={vi.fn()}
        onViewLogs={vi.fn()}
        onReplayTask={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
      />
    );

    expect(screen.getByText(/Retry in \d+s/)).toBeInTheDocument();
    // WORKER cannot replay, edit, or delete tasks.
    expect(screen.queryByRole('button', { name: /replay branch/i })).not.toBeInTheDocument();

    rerender(
      <WorkerOperationsPanel
        nodes={[makeDagNode({ id: 'f-1', title: 'Failed Step', status: 'FAILED' })]}
        workersHealth={null}
        streamState="live"
        currentUserRole="MEMBER"
        nowMs={nowMs}
        recoveryBusy={false}
        onRunRecovery={vi.fn().mockResolvedValue(undefined)}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onReplayNode={vi.fn()}
      />
    );

    // MEMBER can replay failed branches but cannot trigger recovery sweep.
    expect(screen.getByRole('button', { name: /run recovery sweep/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /replay branch/i })).toBeEnabled();
  });

  it('connects useProjectEvents with Authorization header and refreshes on task_updated SSE events', async () => {
    setAccessToken('sse-mem-token');
    const onUpdate = vi.fn();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: connected\ndata: {"id":"1","type":"connected","projectId":"p-1","timestamp":"2026-12-30T12:00:00Z","mode":"change_stream","data":{"mode":"change_stream"}}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'event: task_updated\ndata: {"id":"2","type":"task_updated","projectId":"p-1","timestamp":"2026-12-30T12:00:01Z","mode":"change_stream","data":{"status":"COMPLETED"}}\n\n'
          )
        );
      },
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );

    function SseHarness() {
      const state = useProjectEvents('p-1', onUpdate);
      return <div data-testid="sse-state">{state}</div>;
    }

    render(<SseHarness />);

    await waitFor(() => expect(screen.getByTestId('sse-state')).toHaveTextContent('live'));
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/projects/p-1/events',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer sse-mem-token' }),
      })
    );
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    clearAccessToken();
  });

  it('catches unexpected render errors in ErrorBoundary and offers recovery controls', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function CrashComponent(): never {
      throw new Error('Simulated render crash');
    }

    render(
      <ErrorBoundary>
        <CrashComponent />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText(/Simulated render crash/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reload page/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /go to projects/i })).toBeInTheDocument();
    consoleErrorSpy.mockRestore();
  });

  it('keeps session on transient refresh error and discards stale refresh after logout epoch bump', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    setAccessToken('expired-token');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Token expired' } }, 401)
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Temporary outage' } }, 503)
      );

    await expect(apiRequest('/api/projects')).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe('expired-token');

    clearAccessToken();
    let resolveRefresh: ((value: Response) => void) | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        })
    );
    const pending = refreshSession();
    bumpSessionEpoch();
    resolveRefresh?.(jsonResponse({ accessToken: 'stale-token', user: DEMO_USER }, 200));
    await expect(pending).resolves.toBeNull();
    expect(getAccessToken()).toBeNull();
    setUnauthorizedHandler(null);
  });

  it('preserves visible keyboard focus styling and BLOCKED reason on DagNodeCard', () => {
    const topoIndexById = new Map([['t-1', 1]]);
    render(
      <DagNodeCard
        node={makeDagNode({
          status: 'BLOCKED',
          blockedReason: 'Blocked by failed prerequisite "Root"',
        })}
        relation="none"
        topoIndexById={topoIndexById}
        nowMs={Date.now()}
        onSelect={vi.fn()}
        onViewLogs={vi.fn()}
      />
    );

    const selectButton = screen.getByRole('button', { name: /build image/i, pressed: false });
    expect(selectButton.className).not.toContain('focus:outline-none');
    expect(selectButton.className).toContain('focus-visible:outline-2');
    expect(screen.getByText(/Blocked by failed prerequisite/)).toBeInTheDocument();
  });

  it('closes only the topmost stacked dialog on Escape and preserves focus across parent rerenders', async () => {
    const user = userEvent.setup();
    const closeSettings = vi.fn();
    const closeConfirm = vi.fn();

    const { rerender } = render(
      <>
        <ProjectSettingsModal
          open={true}
          suspended={false}
          initialName="Original Pipeline"
          initialDescription="Initial desc"
          busy={false}
          error={null}
          onClose={() => closeSettings()}
          onSave={vi.fn().mockResolvedValue(undefined)}
          onRequestDelete={vi.fn()}
        />
        <ConfirmDialog
          open={true}
          title="Confirm nested?"
          description="Only this top dialog should close."
          confirmLabel="Confirm"
          onCancel={() => closeConfirm()}
          onConfirm={vi.fn()}
        />
      </>
    );

    await user.keyboard('{Escape}');
    expect(closeConfirm).toHaveBeenCalledTimes(1);
    expect(closeSettings).not.toHaveBeenCalled();

    rerender(
      <ProjectSettingsModal
        open={true}
        suspended={false}
        initialName="Original Pipeline"
        initialDescription="Initial desc"
        busy={false}
        error={null}
        onClose={() => closeSettings()}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onRequestDelete={vi.fn()}
      />
    );
    const nameInput = screen.getByLabelText(/project name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Draft Name');

    rerender(
      <ProjectSettingsModal
        open={true}
        suspended={false}
        initialName="Refreshed Remote Name"
        initialDescription="Remote desc"
        busy={false}
        error={null}
        onClose={() => closeSettings()}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onRequestDelete={vi.fn()}
      />
    );
    expect(screen.getByLabelText(/project name/i)).toHaveValue('Draft Name');
    expect(screen.getByLabelText(/project name/i)).toHaveFocus();

    rerender(
      <ProjectSettingsModal
        open={true}
        suspended={false}
        initialName="Refreshed Remote Name"
        initialDescription="Remote desc"
        busy={true}
        error={null}
        onClose={() => closeSettings()}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onRequestDelete={vi.fn()}
      />
    );
    await user.keyboard('{Escape}');
    expect(closeSettings).not.toHaveBeenCalled();
  });

  it('requires integer maxAttempts in TaskModal and blocks Escape while submitting', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    let resolveSubmit: (() => void) | undefined;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        })
    );

    render(
      <TaskModal
        open={true}
        editingTask={null}
        availableTasks={[]}
        handlers={SAMPLE_HANDLERS}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );

    const attemptsInput = screen.getByLabelText(/max attempts/i);
    expect(attemptsInput).toBeRequired();
    expect(attemptsInput).toHaveAttribute('step', '1');

    await user.type(screen.getByLabelText(/^title$/i), 'Atomic Job');
    await user.click(screen.getByRole('button', { name: /^create task$/i }));
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();

    resolveSubmit?.();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('closes mobile navigation menu on Escape', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ accessToken: 'mem-token', user: DEMO_USER }, 200)
    );
    render(
      <ToastProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects']}>
            <Layout>
              <div>Workspace body</div>
            </Layout>
          </MemoryRouter>
        </AuthProvider>
      </ToastProvider>
    );

    const menuButton = await screen.findByRole('button', { name: /open navigation menu/i });
    await user.click(menuButton);
    expect(screen.getByRole('navigation', { name: /mobile navigation/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('navigation', { name: /mobile navigation/i })).not.toBeInTheDocument();
  });

  it('computes positive detour overflow when multiple skip-stage DAG edges stagger below canvas', () => {
    const makeRect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;

    const canvas = document.createElement('div');
    canvas.getBoundingClientRect = () => makeRect(0, 0, 700, 120);

    const nodes = [
      makeDagNode({ id: 'a1', title: 'a1', layer: 0 }),
      makeDagNode({ id: 'a2', title: 'a2', layer: 0 }),
      makeDagNode({ id: 'a3', title: 'a3', layer: 0 }),
      makeDagNode({ id: 'mid', title: 'mid', layer: 1 }),
      makeDagNode({ id: 'end', title: 'end', layer: 2, dependsOn: ['a1', 'a2', 'a3'] }),
    ];
    const rects: Record<string, DOMRect> = {
      a1: makeRect(0, 20, 150, 80),
      a2: makeRect(0, 20, 150, 80),
      a3: makeRect(0, 20, 150, 80),
      mid: makeRect(250, 20, 150, 80),
      end: makeRect(500, 20, 150, 80),
    };
    const nodeElements = new Map<string, HTMLDivElement>();
    for (const node of nodes) {
      const el = document.createElement('div');
      el.getBoundingClientRect = () => rects[node.id]!;
      nodeElements.set(node.id, el);
    }

    const result = computeDagEdges(
      canvas,
      nodeElements,
      {
        nodes,
        edges: [
          { from: 'a1', to: 'end' },
          { from: 'a2', to: 'end' },
          { from: 'a3', to: 'end' },
        ],
        topologicalOrder: nodes.map((n) => n.id),
        layers: [['a1', 'a2', 'a3'], ['mid'], ['end']],
      },
      new Map(nodes.map((n) => [n.id, n])),
      null
    );

    expect(result.edges).toHaveLength(3);
    expect(result.maxDetourOverflow).toBeGreaterThanOrEqual(22);
  });
});
