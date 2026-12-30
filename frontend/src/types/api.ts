export type Role = 'ADMIN' | 'MEMBER' | 'WORKER';
export type TaskStatus =
  | 'PENDING'
  | 'READY'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'BLOCKED';
export type LogLevel = 'INFO' | 'WARN' | 'ERROR';
export type ExecutionOutcome =
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'LEASE_EXPIRED'
  | 'REPLAYED';
export type DerivedWorkerStatus = 'ONLINE' | 'SHUTTING_DOWN' | 'OFFLINE' | 'STALE';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  user: User;
}

export type StatusCounts = Record<TaskStatus, number>;

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  memberCount: number;
  currentUserRole: Role;
  statusCounts: StatusCounts;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export interface ProjectDetail {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  currentUserRole: Role;
  members: ProjectMember[];
  statusCounts: StatusCounts;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionLog {
  timestamp: string;
  level: LogLevel;
  message: string;
}

export interface ExecutionHistoryEntry {
  executionId: string;
  attempt: number;
  fencingGeneration: number;
  workerId: string | null;
  status: ExecutionOutcome;
  startedAt: string | null;
  finishedAt: string;
  durationMs: number | null;
  errorMessage?: string;
}

export interface HandlerMetadata {
  type: string;
  label: string;
  description: string;
  defaultInput: Record<string, unknown>;
}

export interface TaskItem {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: string[];
  handlerType: string | null;
  inputPayload: Record<string, unknown> | null;
  outputResult: unknown;
  claimedBy: string | null;
  workerId: string | null;
  executionId: string | null;
  fencingGeneration: number;
  leaseExpiresAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  lastHeartbeatAt: string | null;
  nextRunAt: string | null;
  failureReason: string | null;
  blockedByTaskId: string | null;
  blockedReason: string | null;
  progress: number;
  progressMessage: string | null;
  attempts: number;
  maxAttempts: number;
  executionLogs: ExecutionLog[];
  executionHistory: ExecutionHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface DagNode {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  layer: number;
  dependsOn: string[];
  handlerType: string | null;
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: string | null;
  lastHeartbeatAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  nextRunAt: string | null;
  fencingGeneration: number;
  progress: number;
  progressMessage: string | null;
  failureReason: string | null;
  blockedByTaskId: string | null;
  blockedReason: string | null;
}

export interface DagEdge {
  from: string;
  to: string;
}

export interface DagResponse {
  nodes: DagNode[];
  edges: DagEdge[];
  topologicalOrder: string[];
  layers: string[][];
}

export interface WorkerView {
  workerId: string;
  status: DerivedWorkerStatus;
  hostname: string;
  pid: number;
  concurrency: number;
  activeCount: number;
  activeTaskIds: string[];
  activeProjectIds: string[];
  completedCount: number;
  failedCount: number;
  startedAt: string;
  lastHeartbeatAt: string;
  stoppedAt: string | null;
}

export interface QueueHealthView {
  pending: number;
  readyExecutable: number;
  readyPlanningOnly: number;
  retryWaiting: number;
  running: number;
  expiredLeases: number;
  completed: number;
  failed: number;
  blocked: number;
}

export interface WorkersHealthResponse {
  workers: WorkerView[];
  queueHealth: QueueHealthView;
  workerStaleMs: number;
}

export interface ReportView {
  id: string;
  projectId: string;
  taskId: string;
  executionId: string;
  title: string;
  summary: string;
  snapshot: Record<string, unknown>;
  metrics: Record<string, unknown>;
  highlights: string[];
  recommendations: string[];
  generatedByWorkerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecoverySweepResponse {
  requeuedCount: number;
  failedCount: number;
  unlockedCount: number;
  blockedCount: number;
  staleWorkersMarkedOffline: number;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
