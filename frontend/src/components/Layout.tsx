import { GitBranch, LogOut, BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { RoleBadge } from './StatusBadge';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link to="/projects" className="flex items-center gap-2 font-semibold tracking-tight text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
                <GitBranch className="h-4 w-4" />
              </span>
              <span>TaskForge</span>
            </Link>
            <nav className="flex items-center gap-3 text-sm sm:gap-4">
              <Link
                to="/projects"
                className="hidden font-medium text-slate-600 transition hover:text-slate-900 sm:inline"
              >
                Projects
              </Link>
              <a
                href="/api/docs"
                target="_blank"
                rel="noreferrer"
                aria-label="Open API documentation"
                title="API Docs"
                className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-slate-500 transition hover:text-slate-900"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">API Docs</span>
              </a>
            </nav>
          </div>

          {user && (
            <div className="flex shrink-0 items-center gap-3">
              <div className="hidden items-center gap-2 text-right sm:flex">
                <span className="text-sm font-medium text-slate-800">{user.name}</span>
                <RoleBadge role={user.role} />
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
