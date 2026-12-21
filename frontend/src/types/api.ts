export type Role = 'ADMIN' | 'MEMBER' | 'WORKER';
export type TaskStatus = 'PENDING' | 'READY' | 'RUNNING' | 'COMPLETED' | 'FAILED';
export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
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

export interface TaskItem {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: string[];
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: string | null;
  attempts: number;
  maxAttempts: number;
  executionLogs: ExecutionLog[];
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
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: string | null;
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

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
