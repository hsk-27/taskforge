import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AuthShell } from '../components/AuthShell';
import { useDocumentTitle } from '../components/ui/useDocumentTitle';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

const SHOW_DEMO_CREDENTIALS =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@taskforge.dev', role: 'Full control + Claim' },
  { label: 'Member', email: 'member@taskforge.dev', role: 'Create & edit tasks' },
  { label: 'Worker', email: 'worker@taskforge.dev', role: 'Claim & execute jobs' },
];

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();

  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
      await login(email.trim(), password);
      navigate('/projects');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Access your TaskForge workspaces, DAG pipelines, and job queues."
      footer={
        <>
          Need an account?{' '}
          <Link
            to="/register"
            className="font-semibold text-accent underline-offset-4 hover:text-accent-strong hover:underline"
          >
            Create one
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
            placeholder="you@company.com"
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
              autoComplete="current-password"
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
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 inline-flex min-h-[44px] w-full items-center justify-center rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>

      {SHOW_DEMO_CREDENTIALS && (
        <div className="mt-6 border-t border-line pt-4">
          <div className="mb-2.5 font-mono text-[11px] font-medium tracking-[0.04em] text-ink-muted uppercase">
            Development quick-fill
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.email}
                type="button"
                onClick={() => {
                  setError(null);
                  setEmail(acct.email);
                  setPassword('Password123!');
                }}
                className="min-h-[44px] rounded-[6px] border border-line bg-surface-subtle px-2.5 py-2 text-left transition hover:border-accent-line hover:bg-accent-soft"
              >
                <div className="text-xs font-semibold text-ink">{acct.label}</div>
                <div className="mt-0.5 text-[11px] leading-tight text-ink-muted">{acct.role}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}
