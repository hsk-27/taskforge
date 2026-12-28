import { AlertCircle, ChevronDown, Shield, Trash2, UserPlus, Wrench, Users } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import type { ProjectDetail, ProjectMember, Role } from '../types/api';
import { RoleBadge } from './StatusBadge';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { useToast } from './ui/ToastProvider';
import { useMediaQuery } from './ui/useMediaQuery';

interface MembersPanelProps {
  project: ProjectDetail;
  onUpdated: (project: ProjectDetail) => void;
}

const ROLE_CAPABILITIES: Array<{ role: Role; icon: typeof Shield; summary: string }> = [
  {
    role: 'ADMIN',
    icon: Shield,
    summary: 'Full workspace control: settings, members, tasks, deletion, and job claiming.',
  },
  {
    role: 'MEMBER',
    icon: Users,
    summary: 'Create, edit, and retry tasks and dependencies across the project DAG.',
  },
  {
    role: 'WORKER',
    icon: Wrench,
    summary: 'Claim READY jobs, renew/recover leases, and report completion or failure.',
  },
];

export function MembersPanel({ project, onUpdated }: MembersPanelProps) {
  const emailFieldId = useId();
  const roleFieldId = useId();
  const { notify } = useToast();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<ProjectMember | null>(null);

  const isAdmin = project.currentUserRole === 'ADMIN';
  const isDesktop = useMediaQuery('(min-width: 768px)');

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const normalizedEmail = email.trim();
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members`,
        {
          method: 'POST',
          body: { email: normalizedEmail, role },
        }
      );
      onUpdated(res.project);
      setEmail('');
      notify(`Saved ${normalizedEmail} as ${role}.`, 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update project member.');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: ProjectMember, nextRole: Role) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members`,
        {
          method: 'POST',
          body: { email: member.email, role: nextRole },
        }
      );
      onUpdated(res.project);
      notify(`Updated ${member.name}'s role to ${nextRole}.`, 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update member role.');
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = async () => {
    if (!pendingRemoval) {
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members/${pendingRemoval.userId}`,
        { method: 'DELETE' }
      );
      onUpdated(res.project);
      notify(`Removed ${pendingRemoval.name} from project.`, 'info');
      setPendingRemoval(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove member.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[8px] border border-status-failed-line bg-status-failed-bg px-4 py-3 text-sm text-status-failed-fg"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Role capability legend */}
      <div className="grid gap-3 md:grid-cols-3">
        {ROLE_CAPABILITIES.map((cap) => {
          const Icon = cap.icon;
          return (
            <div
              key={cap.role}
              className="rounded-[9px] border border-line bg-surface-subtle px-4 py-3"
            >
              <div className="flex items-center justify-between gap-2">
                <RoleBadge role={cap.role} />
                <Icon className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">{cap.summary}</p>
            </div>
          );
        })}
      </div>

      {isAdmin && (
        <form
          onSubmit={handleAdd}
          className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 shadow-panel sm:flex-row sm:items-end sm:p-5"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={emailFieldId} className="mb-1.5 block text-xs font-semibold text-ink">
              Add or update member by email
            </label>
            <input
              id={emailFieldId}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@taskforge.dev"
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none sm:min-h-[40px]"
            />
          </div>
          <div className="sm:w-40">
            <label htmlFor={roleFieldId} className="mb-1.5 block text-xs font-semibold text-ink">
              Role
            </label>
            <div className="relative">
              <select
                id={roleFieldId}
                value={role}
                onChange={(e) => setRole(e.target.value as Role)}
                className="tf-select h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-8 pl-3 text-sm leading-[42px] text-ink transition focus:border-accent focus:outline-none sm:h-[40px] sm:leading-[38px]"
              >
                <option value="ADMIN">ADMIN</option>
                <option value="MEMBER">MEMBER</option>
                <option value="WORKER">WORKER</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] disabled:opacity-60 sm:min-h-[40px]"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Save Member
          </button>
        </form>
      )}

      {isDesktop ? (
      <div className="overflow-hidden rounded-[10px] border border-line bg-surface shadow-panel">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-surface-subtle font-mono text-[11px] font-medium tracking-[0.04em] text-ink-muted uppercase">
            <tr>
              <th scope="col" className="px-5 py-3">
                Member
              </th>
              <th scope="col" className="px-5 py-3">
                Email
              </th>
              <th scope="col" className="px-5 py-3">
                Project Role
              </th>
              <th scope="col" className="px-5 py-3 text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {project.members.map((member) => {
              const isOwner = member.userId === project.ownerId;
              return (
                <tr key={member.userId} className="transition hover:bg-surface-subtle">
                  <td className="px-5 py-3.5 font-medium text-ink">
                    <span>{member.name}</span>
                    {isOwner && (
                      <span className="ml-2 rounded-[4px] border border-line bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                        OWNER
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-ink-secondary">
                    {member.email}
                  </td>
                  <td className="px-5 py-3.5">
                    {isAdmin && !isOwner ? (
                      <div className="relative inline-block">
                        <select
                          aria-label={`Role for ${member.name}`}
                          value={member.role}
                          disabled={busy}
                          onChange={(e) => void handleRoleChange(member, e.target.value as Role)}
                          className="tf-select h-[34px] rounded-[5px] border border-line-strong bg-surface pr-7 pl-2.5 font-mono text-xs leading-[32px] font-semibold text-ink transition focus:border-accent focus:outline-none disabled:opacity-50"
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="MEMBER">MEMBER</option>
                          <option value="WORKER">WORKER</option>
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <RoleBadge role={member.role} />
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {isAdmin && !isOwner ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPendingRemoval(member)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-[5px] border border-transparent px-2.5 text-xs font-medium text-status-failed-fg transition hover:border-status-failed-line hover:bg-status-failed-bg disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    ) : (
                      <span className="text-xs text-ink-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      ) : (
      <div className="space-y-2.5">
        {project.members.map((member) => {
          const isOwner = member.userId === project.ownerId;
          return (
            <div
              key={member.userId}
              className="rounded-[10px] border border-line bg-surface p-4 shadow-panel"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                    <span className="truncate">{member.name}</span>
                    {isOwner && (
                      <span className="rounded-[4px] border border-line bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                        OWNER
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-ink-secondary">
                    {member.email}
                  </div>
                </div>
                {(!isAdmin || isOwner) && <RoleBadge role={member.role} />}
              </div>

              {isAdmin && !isOwner && (
                <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                  <div className="relative flex-1">
                    <select
                      aria-label={`Role for ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(e) => void handleRoleChange(member, e.target.value as Role)}
                      className="tf-select h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-8 pl-3 font-mono text-xs leading-[42px] font-semibold text-ink focus:border-accent focus:outline-none disabled:opacity-50"
                    >
                      <option value="ADMIN">ADMIN</option>
                      <option value="MEMBER">MEMBER</option>
                      <option value="WORKER">WORKER</option>
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
                      aria-hidden="true"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingRemoval(member)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-status-failed-line bg-status-failed-bg px-3 text-xs font-semibold text-status-failed-fg disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      <ConfirmDialog
        open={pendingRemoval !== null}
        title="Remove project member?"
        description={
          pendingRemoval
            ? `${pendingRemoval.name} (${pendingRemoval.email}) will immediately lose access to this project.`
            : ''
        }
        confirmLabel="Remove member"
        busy={busy}
        onCancel={() => setPendingRemoval(null)}
        onConfirm={() => void confirmRemove()}
      />
    </div>
  );
}
