import type { Role, TaskStatus } from '../types/api';

const STATUS_STYLES: Record<TaskStatus, string> = {
  PENDING: 'bg-slate-100 text-slate-700 ring-slate-200',
  READY: 'bg-sky-50 text-sky-700 ring-sky-200',
  RUNNING: 'bg-amber-50 text-amber-800 ring-amber-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  FAILED: 'bg-rose-50 text-rose-700 ring-rose-200',
};

const DOT_STYLES: Record<TaskStatus, string> = {
  PENDING: 'bg-slate-400',
  READY: 'bg-sky-500',
  RUNNING: 'bg-amber-500 animate-pulse',
  COMPLETED: 'bg-emerald-500',
  FAILED: 'bg-rose-500',
};

const ROLE_STYLES: Record<Role, string> = {
  ADMIN: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  MEMBER: 'bg-slate-100 text-slate-700 ring-slate-200',
  WORKER: 'bg-violet-50 text-violet-700 ring-violet-200',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLES[status]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[status]}`} />
      {status}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide ring-1 ring-inset ${ROLE_STYLES[role]}`}
    >
      {role}
    </span>
  );
}
