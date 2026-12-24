import { AlertCircle, Trash2, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import type { ProjectDetail, Role } from '../types/api';
import { RoleBadge } from './StatusBadge';

interface MembersPanelProps {
  project: ProjectDetail;
  onUpdated: (project: ProjectDetail) => void;
}

export function MembersPanel({ project, onUpdated }: MembersPanelProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = project.currentUserRole === 'ADMIN';

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members`,
        {
          method: 'POST',
          body: { email: email.trim(), role },
        }
      );
      onUpdated(res.project);
      setEmail('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update project member.');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (memberEmail: string, nextRole: Role) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members`,
        {
          method: 'POST',
          body: { email: memberEmail, role: nextRole },
        }
      );
      onUpdated(res.project);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update member role.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (userId: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(
        `/api/projects/${project.id}/members/${userId}`,
        { method: 'DELETE' }
      );
      onUpdated(res.project);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove member.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isAdmin && (
        <form
          onSubmit={handleAdd}
          className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Add or update member by email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@taskforge.dev"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
            />
          </div>
          <div className="sm:w-40">
            <label className="mb-1 block text-xs font-medium text-slate-700">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            >
              <option value="ADMIN">ADMIN</option>
              <option value="MEMBER">MEMBER</option>
              <option value="WORKER">WORKER</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            <UserPlus className="h-4 w-4" />
            Save Member
          </button>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[540px] text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Email</th>
              <th className="px-5 py-3">Project Role</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {project.members.map((member) => {
              const isOwner = member.userId === project.ownerId;
              return (
                <tr key={member.userId} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 font-medium text-slate-900">
                    {member.name}
                    {isOwner && (
                      <span className="ml-2 text-[11px] font-medium text-slate-400">Owner</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">{member.email}</td>
                  <td className="px-5 py-3.5">
                    {isAdmin && !isOwner ? (
                      <select
                        value={member.role}
                        disabled={busy}
                        onChange={(e) => void handleRoleChange(member.email, e.target.value as Role)}
                        className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                      >
                        <option value="ADMIN">ADMIN</option>
                        <option value="MEMBER">MEMBER</option>
                        <option value="WORKER">WORKER</option>
                      </select>
                    ) : (
                      <RoleBadge role={member.role} />
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {isAdmin && !isOwner ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRemove(member.userId)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
