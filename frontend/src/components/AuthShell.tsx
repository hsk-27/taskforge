import { GitCommitHorizontal, Lock, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { BrandMark } from './ui/BrandMark';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

const ARCHITECTURE_POINTS = [
  {
    icon: GitCommitHorizontal,
    title: 'Acyclic dependency engine',
    detail: 'DFS cycle detection rejects invalid edges and unlocks downstream tasks automatically.',
  },
  {
    icon: ShieldCheck,
    title: 'Atomic MongoDB claiming',
    detail: 'Single findOneAndUpdate leases prevent double-claims across competing workers.',
  },
  {
    icon: Lock,
    title: 'Project-scoped RBAC & cookies',
    detail: 'ADMIN, MEMBER, and WORKER roles protected by rotating HttpOnly refresh sessions.',
  },
];

export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-12">
      {/* Left Architectural Blueprint Column (Desktop) */}
      <aside
        aria-label="TaskForge architecture overview"
        className="drafting-grid-dark relative hidden flex-col justify-between border-r border-terminal-line px-10 py-8 text-white lg:col-span-5 lg:flex xl:px-12 xl:py-10"
      >
        <div>
          <div className="flex items-center gap-3">
            <BrandMark size="lg" className="bg-terminal-raised ring-white/15" />
            <div>
              <div className="text-lg font-semibold tracking-[-0.02em] text-white">TaskForge</div>
              <div className="font-mono text-[11px] tracking-[0.06em] text-[#8db4c0] uppercase">
                DAG &amp; Job Queue
              </div>
            </div>
          </div>

          <h2 className="mt-7 max-w-md text-[24px] font-semibold leading-[1.2] tracking-[-0.025em] text-white xl:text-[26px]">
            Deterministic pipelines built on atomic document leases.
          </h2>
          <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#a9b5c0]">
            Model task dependencies, inspect topological execution stages, and test concurrent
            worker claiming directly from one workspace.
          </p>

          {/* Static authentic DAG schematic illustration (conceptual stages, no fabricated stats) */}
          <div className="mt-6 rounded-[10px] border border-terminal-line bg-terminal-raised/90 p-4">
            <div className="mb-3 flex items-center justify-between font-mono text-[10px] tracking-[0.06em] text-[#8e9ca8] uppercase">
              <span>Pipeline Topology</span>
              <span>Stages 0 → 2</span>
            </div>
            <svg
              viewBox="0 0 380 132"
              role="img"
              aria-label="Diagram showing a three-stage directed acyclic task graph moving from completed to ready and pending stages"
              className="h-auto w-full"
            >
              {/* Bezier edges */}
              <path
                d="M 102 66 C 128 66, 128 32, 148 32"
                fill="none"
                stroke="#39a279"
                strokeWidth="1.75"
              />
              <path
                d="M 102 66 C 128 66, 128 100, 148 100"
                fill="none"
                stroke="#39a279"
                strokeWidth="1.75"
              />
              <path
                d="M 248 32 C 270 32, 270 66, 286 66"
                fill="none"
                stroke="#5cc4d8"
                strokeWidth="1.75"
                strokeDasharray="4 3"
              />
              <path
                d="M 248 100 C 270 100, 270 66, 286 66"
                fill="none"
                stroke="#4f5d6b"
                strokeWidth="1.75"
                strokeDasharray="4 3"
              />

              {/* Stage 0 node */}
              <rect x="6" y="42" width="96" height="48" rx="6" fill="#13221c" stroke="#2f7d5e" />
              <text x="16" y="61" fill="#7be0b4" fontFamily="IBM Plex Mono, monospace" fontSize="9" fontWeight="600">
                COMPLETED
              </text>
              <text x="16" y="78" fill="#e6edf3" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fontWeight="500">
                Source Sync
              </text>

              {/* Stage 1 nodes */}
              <rect x="148" y="8" width="100" height="48" rx="6" fill="#142334" stroke="#3b78b8" />
              <text x="158" y="27" fill="#8cc2ff" fontFamily="IBM Plex Mono, monospace" fontSize="9" fontWeight="600">
                READY
              </text>
              <text x="158" y="44" fill="#e6edf3" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fontWeight="500">
                Type &amp; Tests
              </text>

              <rect x="148" y="76" width="100" height="48" rx="6" fill="#2a2011" stroke="#b57d24" />
              <text x="158" y="95" fill="#f7c873" fontFamily="IBM Plex Mono, monospace" fontSize="9" fontWeight="600">
                RUNNING
              </text>
              <text x="158" y="112" fill="#e6edf3" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fontWeight="500">
                Build Artifact
              </text>

              {/* Stage 2 node */}
              <rect x="286" y="42" width="88" height="48" rx="6" fill="#1d2229" stroke="#3b4552" />
              <text x="296" y="61" fill="#a2aeb9" fontFamily="IBM Plex Mono, monospace" fontSize="9" fontWeight="600">
                PENDING
              </text>
              <text x="296" y="78" fill="#e6edf3" fontFamily="IBM Plex Sans, sans-serif" fontSize="11" fontWeight="500">
                Release
              </text>
            </svg>
          </div>
        </div>

        <ul className="mt-6 space-y-3 border-t border-terminal-line pt-5">
          {ARCHITECTURE_POINTS.map((point) => {
            const Icon = point.icon;
            return (
              <li key={point.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-terminal-line bg-terminal-raised text-[#5cc4d8]">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div>
                  <div className="text-sm font-medium text-white">{point.title}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-[#9ca9b5]">
                    {point.detail}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* Right Authentication Form Panel */}
      <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10 sm:px-6 lg:col-span-7 lg:px-12">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <BrandMark size="md" />
            <div>
              <div className="text-base font-semibold tracking-[-0.02em] text-ink">TaskForge</div>
              <div className="font-mono text-[10px] tracking-[0.06em] text-ink-muted uppercase">
                DAG &amp; Job Queue
              </div>
            </div>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-ink sm:text-[28px]">
              {title}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">{subtitle}</p>
          </div>

          <div className="rounded-[12px] border border-line bg-surface p-6 shadow-panel sm:p-7">
            {children}
          </div>

          <div className="mt-6 text-center text-sm text-ink-secondary">{footer}</div>
        </div>
      </main>
    </div>
  );
}
