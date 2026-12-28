import { Terminal } from 'lucide-react';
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
  cardRef?: (el: HTMLDivElement | null) => void;
  onSelect: () => void;
  onViewLogs: () => void;
}

export function DagNodeCard({
  node,
  relation,
  topoIndexById,
  cardRef,
  onSelect,
  onViewLogs,
}: DagNodeCardProps) {
  const isSelected = relation === 'selected';
  const relationLabel = RELATION_LABELS[relation];
  const fallbackLabel = node.workerId ?? `Stage ${node.layer}`;

  return (
    <div ref={cardRef} className={`relative z-10 rounded-[8px] border transition ${FRAME_CLASSES[relation]}`}>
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
        <div className="tnum mt-2 flex items-center justify-between font-mono text-[11px] text-ink-muted">
          <span>P{node.priority}</span>
          <span>
            {node.attempts}/{node.maxAttempts} att.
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
          <span className="font-mono text-[10px] text-ink-muted">{fallbackLabel}</span>
        )}
        <button
          type="button"
          onClick={onViewLogs}
          aria-label={`View logs for ${node.title}`}
          className="inline-flex min-h-[32px] items-center gap-1 rounded-[4px] px-1.5 font-mono text-[11px] font-medium text-accent transition hover:bg-accent-soft hover:text-accent-strong"
        >
          <Terminal className="h-3 w-3" aria-hidden="true" />
          Logs
        </button>
      </div>
    </div>
  );
}
