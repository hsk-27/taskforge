import { Ban, Clock, GitBranch, Terminal } from 'lucide-react';
import { formatRetryCountdown } from '../../lib/format';
import type { DagNode } from '../../types/api';
import { StatusBadge } from '../StatusBadge';

type NodeRelation = 'none' | 'selected' | 'upstream' | 'downstream' | 'dim';

const FRAME_CLASSES: Record<NodeRelation, string> = {
  none: 'border-line bg-surface shadow-panel hover:border-accent-line',
  selected: 'border-accent bg-surface ring-2 ring-accent/20 shadow-raised',
  upstream: 'border-[#2563eb] bg-[#f4f8ff] shadow-panel',
  downstream: 'border-[#059669] bg-[#f2fbf7] shadow-panel',
  dim: 'border-line/70 bg-surface/75 opacity-60 hover:opacity-100',
};

const RELATION_LABELS: Partial<Record<NodeRelation, { text: string; className: string }>> = {
  selected: { text: 'Selected', className: 'text-accent uppercase' },
  upstream: { text: 'Upstream', className: 'text-status-ready-fg uppercase' },
  downstream: { text: 'Downstream', className: 'text-status-completed-fg uppercase' },
};

interface DagNodeCardProps {
  node: DagNode;
  relation: NodeRelation;
  topoIndexById: Map<string, number>;
  nowMs: number;
  cardRef?: (el: HTMLDivElement | null) => void;
  onSelect: () => void;
  onViewLogs: () => void;
}

export function DagNodeCard({
  node,
  relation,
  topoIndexById,
  nowMs,
  cardRef,
  onSelect,
  onViewLogs,
}: DagNodeCardProps) {
  const isSelected = relation === 'selected';
  const relationLabel = RELATION_LABELS[relation];
  const fallbackLabel = node.workerId ?? `Stage ${node.layer}`;
  const retryLabel =
    node.status === 'READY' ? formatRetryCountdown(node.nextRunAt, nowMs) : null;

  return (
    <div
      ref={cardRef}
      className={`relative z-10 rounded-[8px] border transition ${FRAME_CLASSES[relation]}`}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        onClick={onSelect}
        className="w-full rounded-t-[7px] p-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="tnum font-mono text-[10px] font-semibold text-ink-muted">
            #{topoIndexById.get(node.id)}
          </span>
          <StatusBadge status={node.status} compact />
        </div>
        <div className="mt-2 text-[13px] font-semibold leading-snug text-ink">{node.title}</div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] ${
              node.handlerType
                ? 'border-accent-line bg-accent-soft text-accent-strong'
                : 'border-line bg-surface-subtle text-ink-muted'
            }`}
          >
            <GitBranch className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            {node.handlerType ?? 'planning only'}
          </span>
          {retryLabel && (
            <span className="tnum inline-flex items-center gap-1 rounded-[4px] border border-status-running-line bg-status-running-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-status-running-fg">
              <Clock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              {retryLabel}
            </span>
          )}
        </div>

        {node.status === 'RUNNING' && (
          <div className="mt-2 space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
              <div
                style={{ width: `${Math.min(100, Math.max(0, node.progress))}%` }}
                className="h-full bg-status-running-bar transition-[width] duration-300"
              />
            </div>
            {node.progressMessage && (
              <div className="truncate font-mono text-[10px] text-status-running-fg">
                {node.progress}% · {node.progressMessage}
              </div>
            )}
          </div>
        )}

        {node.status === 'BLOCKED' && node.blockedReason && (
          <div className="mt-2 flex items-start gap-1 text-[10px] leading-snug text-status-blocked-fg">
            <Ban className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="line-clamp-2">{node.blockedReason}</span>
          </div>
        )}

        <div className="tnum mt-2 flex items-center justify-between font-mono text-[11px] text-ink-muted">
          <span>P{node.priority}</span>
          <span>
            {node.attempts}/{node.maxAttempts} att.
            {node.fencingGeneration > 0 ? ` · g${node.fencingGeneration}` : ''}
          </span>
        </div>
        {node.dependsOn.length > 0 && (
          <div className="mt-2 border-t border-line/70 pt-1.5 font-mono text-[10px] text-ink-muted">
            deps: {node.dependsOn.map((id) => `#${topoIndexById.get(id) ?? '?'}`).join(', ')}
          </div>
        )}
      </button>

      <div className="flex items-center justify-between border-t border-line/70 px-3 py-1.5">
        {relationLabel ? (
          <span className={`font-mono text-[10px] font-semibold ${relationLabel.className}`}>
            {relationLabel.text}
          </span>
        ) : (
          <span className="truncate font-mono text-[10px] text-ink-muted">{fallbackLabel}</span>
        )}
        <button
          type="button"
          onClick={onViewLogs}
          aria-label={`View logs for ${node.title}`}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 font-mono text-[11px] font-medium text-accent transition hover:bg-accent-soft hover:text-accent-strong"
        >
          <Terminal className="h-3 w-3" aria-hidden="true" />
          Logs
        </button>
      </div>
    </div>
  );
}
