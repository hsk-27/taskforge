import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { BrandMark } from './ui/BrandMark';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas" role="status" aria-label="Loading workspace">
        <div className="h-15 border-b border-line bg-surface">
          <div className="mx-auto flex h-full max-w-[1380px] items-center justify-between px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-2.5">
              <BrandMark size="md" />
              <span className="text-sm font-semibold tracking-tight text-ink">TaskForge</span>
            </div>
            <div className="h-7 w-24 rounded-[6px] bg-surface-inset motion-safe:animate-pulse" />
          </div>
        </div>
        <div className="mx-auto max-w-[1380px] px-4 py-8 sm:px-6 lg:px-8">
          <div className="h-7 w-40 rounded-[6px] bg-surface-inset motion-safe:animate-pulse" />
          <div className="mt-2 h-4 w-72 max-w-full rounded-[6px] bg-surface-inset motion-safe:animate-pulse" />
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-20 rounded-[10px] border border-line bg-surface motion-safe:animate-pulse"
              />
            ))}
          </div>
          <span className="sr-only">Loading workspace...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
