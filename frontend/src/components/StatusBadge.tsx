import { Ban, CheckCircle2, CircleDashed, CircleDot, Loader2, XCircle } from 'lucide-react';
import type { Role, TaskStatus } from '../types/api';

interface StatusMeta {
  label: string;
  className: string;
  icon: typeof CircleDashed;
  spin?: boolean;
}

const STATUS_META: Record<TaskStatus, StatusMeta> = {
  PENDING: {
    label: 'PENDING',
    className:
      'bg-status-pending-bg text-status-pending-fg border-status-pending-line',
    icon: CircleDashed,
  },
  READY: {
    label: 'READY',
    className: 'bg-status-ready-bg text-status-ready-fg border-status-ready-line',
    icon: CircleDot,
  },
  RUNNING: {
    label: 'RUNNING',
    className:
      'bg-status-running-bg text-status-running-fg border-status-running-line',
    icon: Loader2,
    spin: true,
  },
  COMPLETED: {
    label: 'COMPLETED',
    className:
      'bg-status-completed-bg text-status-completed-fg border-status-completed-line',
    icon: CheckCircle2,
  },
  FAILED: {
    label: 'FAILED',
    className: 'bg-status-failed-bg text-status-failed-fg border-status-failed-line',
    icon: XCircle,
  },
  BLOCKED: {
    label: 'BLOCKED',
    className: 'bg-status-blocked-bg text-status-blocked-fg border-status-blocked-line',
    icon: Ban,
  },
};

const ROLE_STYLES: Record<Role, string> = {
  ADMIN: 'bg-ink text-white border-ink',
  MEMBER: 'bg-surface-inset text-ink-secondary border-line-strong',
  WORKER: 'bg-accent-soft text-accent-strong border-accent-line',
};

export function StatusBadge({ status, compact = false }: { status: TaskStatus; compact?: boolean }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border font-mono font-medium tracking-[0.02em] ${
        compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-[11px]'
      } ${meta.className}`}
    >
      <Icon
        className={`h-3 w-3 shrink-0 ${meta.spin ? 'motion-safe:animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[5px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.05em] ${ROLE_STYLES[role]}`}
    >
      {role}
    </span>
  );
}
