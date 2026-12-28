import { AlertCircle, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AuthShell } from '../components/AuthShell';
import { useDocumentTitle } from '../components/ui/useDocumentTitle';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

export function RegisterPage() {
  useDocumentTitle('Create account');
  const { user, loading, register } = useAuth();
  const navigate = useNavigate();

  const nameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const roleId = useId();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<'MEMBER' | 'WORKER'>('MEMBER');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user) {
    return <Navigate to="/projects" replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({ name: name.trim(), email: email.trim(), password, role });
      navigate('/projects');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to register account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create account"
      subtitle="Projects you create automatically grant you project-scoped ADMIN access."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-semibold text-accent underline-offset-4 hover:text-accent-strong hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-[7px] border border-status-failed-line bg-status-failed-bg px-3.5 py-2.5 text-sm text-status-failed-fg"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor={nameId} className="mb-1.5 block text-xs font-semibold text-ink">
            Full name
          </label>
          <input
            id={nameId}
            type="text"
            required
            minLength={2}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Jordan Rivera"
            className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none sm:min-h-[40px]"
          />
        </div>

        <div>
          <label htmlFor={emailId} className="mb-1.5 block text-xs font-semibold text-ink">
            Email address
          </label>
          <input
            id={emailId}
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="jordan@example.com"
            className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none sm:min-h-[40px]"
          />
        </div>

        <div>
          <label htmlFor={passwordId} className="mb-1.5 block text-xs font-semibold text-ink">
            Password
          </label>
          <div className="relative">
            <input
              id={passwordId}
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              aria-describedby={passwordHintId}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-11 pl-3 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none sm:min-h-[40px]"
            />
            <button
              type="button"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute top-0 right-0 flex h-full w-11 items-center justify-center rounded-r-[6px] text-ink-muted transition hover:text-ink"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <p id={passwordHintId} className="mt-1 text-xs text-ink-muted">
            Use at least 8 characters.
          </p>
        </div>

        <div>
          <label htmlFor={roleId} className="mb-1.5 block text-xs font-semibold text-ink">
            Default role
          </label>
          <div className="relative">
            <select
              id={roleId}
              value={role}
              onChange={(e) => setRole(e.target.value as 'MEMBER' | 'WORKER')}
              className="tf-select h-[44px] w-full rounded-[6px] border border-line-strong bg-surface pr-9 pl-3 text-sm leading-[42px] text-ink transition focus:border-accent focus:outline-none sm:h-[40px] sm:leading-[38px]"
            >
              <option value="MEMBER">MEMBER — Manage tasks &amp; DAGs</option>
              <option value="WORKER">WORKER — Claim &amp; execute jobs</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 inline-flex min-h-[44px] w-full items-center justify-center rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Creating account...' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}
