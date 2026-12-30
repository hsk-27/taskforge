import { CheckCircle2, FileBarChart2, Lightbulb, RefreshCw } from 'lucide-react';
import { formatRelativeDate } from '../lib/format';
import type { ReportView } from '../types/api';

interface ReportsPanelProps {
  reports: ReportView[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
}

function getNumberMetric(metrics: Record<string, unknown>, key: string): string {
  const value = metrics[key];
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
}

export function ReportsPanel({ reports, loading, error, onRefresh }: ReportsPanelProps) {
  if (loading && reports.length === 0) {
    return (
      <div className="space-y-4" aria-label="Loading generated reports">
        <div className="h-36 rounded-[10px] border border-line bg-surface motion-safe:animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Persisted Reports</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Reports generated and idempotently stored in MongoDB by <code>build_report</code>{' '}
            workers.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surface-hover disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-ink-muted ${loading ? 'motion-safe:animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh Reports
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[8px] border border-status-failed-line bg-status-failed-bg px-4 py-3 text-sm text-status-failed-fg"
        >
          {error}
        </div>
      )}

      {reports.length === 0 ? (
        <div className="drafting-grid rounded-[12px] border border-dashed border-line-strong px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] border border-line bg-surface text-accent shadow-panel">
            <FileBarChart2 className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-sm font-semibold text-ink">No reports generated yet</h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-ink-secondary">
            Build a DAG chaining <code>project_snapshot</code> → <code>calculate_metrics</code> →{' '}
            <code>aggregate_report</code> → <code>build_report</code> and let worker processes
            execute it.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <article
              key={report.id}
              className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-panel"
            >
              <div className="border-b border-line bg-surface-subtle px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight text-ink">
                      {report.title}
                    </h3>
                    <p className="mt-1 text-sm text-ink-secondary">{report.summary}</p>
                  </div>
                  <span className="rounded-[5px] border border-status-completed-line bg-status-completed-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-completed-fg">
                    PERSISTED
                  </span>
                </div>
                <div className="tnum mt-2.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ink-muted">
                  <span>worker: {report.generatedByWorkerId}</span>
                  <span>exec: {report.executionId.slice(0, 8)}</span>
                  <span>{formatRelativeDate(report.createdAt)}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-y divide-line border-b border-line sm:grid-cols-4 sm:divide-y-0">
                <div className="px-4 py-3">
                  <div className="font-mono text-[10px] text-ink-muted uppercase">Completion</div>
                  <div className="tnum mt-1 text-lg font-semibold text-ink">
                    {getNumberMetric(report.metrics, 'completionPercent')}%
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="font-mono text-[10px] text-ink-muted uppercase">Total Tasks</div>
                  <div className="tnum mt-1 text-lg font-semibold text-ink">
                    {getNumberMetric(report.metrics, 'totalTasks')}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="font-mono text-[10px] text-ink-muted uppercase">Attempts</div>
                  <div className="tnum mt-1 text-lg font-semibold text-ink">
                    {getNumberMetric(report.metrics, 'totalAttempts')}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="font-mono text-[10px] text-ink-muted uppercase">Avg Attempts</div>
                  <div className="tnum mt-1 text-lg font-semibold text-ink">
                    {getNumberMetric(report.metrics, 'averageAttempts')}
                  </div>
                </div>
              </div>

              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <CheckCircle2 className="h-3.5 w-3.5 text-status-completed-fg" aria-hidden="true" />
                    Highlights
                  </div>
                  <ul className="list-disc space-y-1.5 pl-4 text-xs text-ink-secondary">
                    {report.highlights.map((item, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Lightbulb className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    Recommendations
                  </div>
                  <ul className="list-disc space-y-1.5 pl-4 text-xs text-ink-secondary">
                    {report.recommendations.map((item, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
