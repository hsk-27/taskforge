import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layout } from '../components/Layout';
import { LogsDrawer } from '../components/LogsDrawer';
import { MembersPanel } from '../components/MembersPanel';
import { ProjectSettingsModal } from '../components/ProjectSettingsModal';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { TaskModal } from '../components/TaskModal';
import { DagNodeCard } from '../components/dag/DagNodeCard';
import { computeDagEdges } from '../components/dag/dagGeometry';
import { WorkerSimulatorPanel } from '../components/dag/WorkerSimulatorPanel';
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
import { LoginPage } from '../pages/LoginPage';
import { ProjectsPage } from '../pages/ProjectsPage';
import { RegisterPage } from '../pages/RegisterPage';
import type { ProjectDetail, TaskItem } from '../types/api';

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

const SAMPLE_TASKS: TaskItem[] = [
  {
    id: 't-1',
    projectId: 'p-1',
    title: 'Checkout Repo',
    description: 'Pull latest commit',
    status: 'COMPLETED',
    priority: 10,
    dependsOn: [],
    claimedBy: 'u-3',
    workerId: 'runner-1',
    leaseExpiresAt: null,
    attempts: 1,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: '2026-12-23T04:00:00.000Z', level: 'INFO', message: 'Task completed' },
      { timestamp: '2026-12-23T04:01:00.000Z', level: 'WARN', message: 'Transient retry' },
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
    claimedBy: null,
    workerId: null,
    leaseExpiresAt: null,
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [],
    createdAt: '2026-12-23T04:00:00.000Z',
    updatedAt: '2026-12-23T04:00:00.000Z',
  },
];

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
                  statusCounts: { PENDING: 0, READY: 1, RUNNING: 0, COMPLETED: 0, FAILED: 0 },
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
              statusCounts: { PENDING: 0, READY: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0 },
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
  });

  it('omits locked dependsOn on COMPLETED edits and resolves cycle IDs to task titles', async () => {
    const user = userEvent.setup();
    const submitMock = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { rerender } = render(
      <TaskModal
        open={true}
        editingTask={SAMPLE_TASKS[0] ?? null}
        availableTasks={SAMPLE_TASKS}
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
        onClose={onClose}
        onSubmit={submitMock}
      />
    );

    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(
      await screen.findByText(/Checkout Repo → Build Image → Checkout Repo/)
    ).toBeInTheDocument();
  });

  it('displays execution logs and enforces member role-management permissions', () => {
    const titleMap = new Map(SAMPLE_TASKS.map((t) => [t.id, t.title]));
    const { rerender } = render(
      <LogsDrawer task={SAMPLE_TASKS[0] ?? null} taskTitlesById={titleMap} onClose={vi.fn()} />
    );
    expect(screen.getByText('Task completed')).toBeInTheDocument();
    expect(screen.getByText('Transient retry')).toBeInTheDocument();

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
      statusCounts: { PENDING: 0, READY: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0 },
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

  it('reports errors instead of fake 204 when all concurrent race requests fail', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse({ error: { code: 'SERVER_ERROR', message: 'Backend unavailable' } }, 500)
    );

    render(
      <ToastProvider>
        <WorkerSimulatorPanel
          projectId="p-1"
          runningNodes={[]}
          currentUserRole="WORKER"
          onRefresh={onRefresh}
        />
      </ToastProvider>
    );

    await user.click(screen.getByRole('button', { name: /3× concurrent race/i }));
    expect(await screen.findByText(/3-way race failed \(3 errors, 0 empty\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/queue empty/i)).not.toBeInTheDocument();
    expect(onRefresh).toHaveBeenCalledTimes(1);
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

    // Simulate logout bumping session epoch while an in-flight refresh resolves with a token.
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

  it('preserves visible keyboard focus styling on DagNodeCard', () => {
    const topoIndexById = new Map([['t-1', 1]]);
    render(
      <DagNodeCard
        node={{
          id: 't-1',
          title: 'Build Image',
          description: '',
          status: 'READY',
          priority: 8,
          layer: 0,
          dependsOn: [],
          attempts: 0,
          maxAttempts: 3,
          claimedBy: null,
          workerId: null,
          leaseExpiresAt: null,
        }}
        relation="none"
        topoIndexById={topoIndexById}
        onSelect={vi.fn()}
        onViewLogs={vi.fn()}
      />
    );

    const selectButton = screen.getByRole('button', { name: /build image/i, pressed: false });
    expect(selectButton.className).not.toContain('focus:outline-none');
    expect(selectButton.className).toContain('focus-visible:outline-2');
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

    // Re-render settings alone with a changed initialName prop and verify unsaved draft survives.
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

    // Busy settings modal ignores Escape.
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

  it('clamps zero lease TTL to 1s on blur and closes mobile nav on Escape', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 204 })
    );

    const { unmount } = render(
      <ToastProvider>
        <WorkerSimulatorPanel
          projectId="p-1"
          runningNodes={[]}
          currentUserRole="WORKER"
          onRefresh={vi.fn().mockResolvedValue(undefined)}
        />
      </ToastProvider>
    );

    const ttlInput = screen.getByLabelText(/lease ttl/i);
    await user.clear(ttlInput);
    await user.type(ttlInput, '0');
    await user.tab();
    expect(ttlInput).toHaveValue(1);

    await user.click(screen.getByRole('button', { name: /claim next job/i }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/projects/p-1/jobs/claim',
        expect.objectContaining({
          body: JSON.stringify({ workerId: 'worker-alpha', leaseDurationMs: 1000 }),
        })
      )
    );
    unmount();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ accessToken: 'mem-token', user: DEMO_USER }, 200)
    );
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/projects']}>
          <Layout>
            <div>Workspace body</div>
          </Layout>
        </MemoryRouter>
      </AuthProvider>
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

    const mkNode = (id: string, layer: number, dependsOn: string[]) => ({
      id,
      title: id,
      description: '',
      status: 'READY' as const,
      priority: 5,
      layer,
      dependsOn,
      attempts: 0,
      maxAttempts: 3,
      claimedBy: null,
      workerId: null,
      leaseExpiresAt: null,
    });
    const nodes = [
      mkNode('a1', 0, []),
      mkNode('a2', 0, []),
      mkNode('a3', 0, []),
      mkNode('mid', 1, []),
      mkNode('end', 2, ['a1', 'a2', 'a3']),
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

    // 3rd staggered detour sits at 100 + 22 + 20 = 142px (22px past 120px canvas height).
    expect(result.edges).toHaveLength(3);
    expect(result.maxDetourOverflow).toBeGreaterThanOrEqual(22);
  });
});
