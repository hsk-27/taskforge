import { BookOpen, FolderKanban, LogOut, Menu, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { RoleBadge } from './StatusBadge';
import { BrandMark } from './ui/BrandMark';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'U';
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isProjectsActive =
    location.pathname === '/projects' || location.pathname.startsWith('/projects/');

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:rounded-[6px] focus:bg-ink focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-raised"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface/96 backdrop-blur-[6px]">
        <div className="mx-auto flex h-15 max-w-[1380px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <Link
              to="/projects"
              className="flex shrink-0 items-center gap-2.5 rounded-[6px] py-1 pr-1 text-ink transition hover:opacity-90"
            >
              <BrandMark size="md" />
              <div className="flex items-baseline gap-1.5">
                <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">
                  TaskForge
                </span>
                <span className="hidden font-mono text-[10px] font-medium tracking-[0.06em] text-ink-muted uppercase lg:inline">
                  DAG Engine
                </span>
              </div>
            </Link>

            <nav aria-label="Primary navigation" className="hidden shrink-0 items-center gap-1 md:flex">
              <Link
                to="/projects"
                aria-current={isProjectsActive ? 'page' : undefined}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-sm font-medium transition ${
                  isProjectsActive
                    ? 'bg-surface-inset text-ink'
                    : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                }`}
              >
                <FolderKanban className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                Projects
              </Link>
              <a
                href="/api/docs"
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-sm font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
              >
                <BookOpen className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                API Docs
              </a>
            </nav>
          </div>

          {user && (
            <>
              <div className="hidden shrink-0 items-center gap-3 md:flex">
                <div className="flex items-center gap-2.5 border-r border-line pr-3">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface-subtle font-mono text-xs font-semibold text-ink"
                    aria-hidden="true"
                  >
                    {getInitials(user.name)}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="max-w-[160px] truncate text-sm font-medium text-ink">
                        {user.name}
                      </span>
                      <RoleBadge role={user.role} />
                    </div>
                    <div className="max-w-[200px] truncate text-[11px] text-ink-muted">
                      {user.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-line-strong bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surface-hover"
                >
                  <LogOut className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  Sign out
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 md:hidden">
                <a
                  href="/api/docs"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open API documentation"
                  title="API Docs"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] border border-line bg-surface text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                  aria-expanded={mobileMenuOpen}
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] border border-line bg-surface text-ink transition hover:bg-surface-hover"
                >
                  {mobileMenuOpen ? (
                    <X className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </>
          )}
        </div>

        {user && mobileMenuOpen && (
          <div className="border-t border-line bg-surface px-4 py-3 shadow-raised md:hidden">
            <div className="flex items-center gap-3 rounded-[8px] border border-line bg-surface-subtle p-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface font-mono text-xs font-semibold text-ink"
                aria-hidden="true"
              >
                {getInitials(user.name)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-ink">{user.name}</span>
                  <RoleBadge role={user.role} />
                </div>
                <div className="truncate text-xs text-ink-muted">{user.email}</div>
              </div>
            </div>

            <nav aria-label="Mobile navigation" className="mt-3 flex flex-col gap-1">
              <Link
                to="/projects"
                aria-current={isProjectsActive ? 'page' : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-3 text-sm font-medium transition ${
                  isProjectsActive
                    ? 'bg-surface-inset text-ink'
                    : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                }`}
              >
                <FolderKanban className="h-4 w-4 text-accent" aria-hidden="true" />
                Projects
              </Link>
              <a
                href="/api/docs"
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[44px] items-center gap-2.5 rounded-[6px] px-3 text-sm font-medium text-ink-secondary transition hover:bg-surface-hover hover:text-ink"
              >
                <BookOpen className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                API Documentation
              </a>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="mt-1 flex min-h-[44px] items-center gap-2.5 rounded-[6px] border border-line-strong bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-hover"
              >
                <LogOut className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                Sign out
              </button>
            </nav>
          </div>
        )}
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 focus:outline-none sm:px-6 sm:py-8 lg:px-8"
      >
        {children}
      </main>
    </div>
  );
}
