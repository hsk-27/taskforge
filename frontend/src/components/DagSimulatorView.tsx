import { Activity, ArrowDown, Columns3, Rows3 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StreamConnectionState } from '../lib/events';
import type { DagNode, DagResponse, Role, WorkersHealthResponse } from '../types/api';
import { useMediaQuery } from './ui/useMediaQuery';
import { computeDagEdges, type ComputedEdge, type EdgeHighlight } from './dag/dagGeometry';
import { DagNodeCard } from './dag/DagNodeCard';
import { WorkerOperationsPanel } from './dag/WorkerOperationsPanel';

const EDGE_STYLE: Record<
  EdgeHighlight,
  { stroke: string; width: number; opacity: number; marker: string }
> = {
  default: { stroke: '#9c9789', width: 1.4, opacity: 0.9, marker: 'url(#tf-arrow-default)' },
  upstream: { stroke: '#2563eb', width: 2.2, opacity: 0.95, marker: 'url(#tf-arrow-upstream)' },
  downstream: { stroke: '#059669', width: 2.2, opacity: 0.95, marker: 'url(#tf-arrow-downstream)' },
  dim: { stroke: '#d6d3c8', width: 1.4, opacity: 0.35, marker: 'url(#tf-arrow-default)' },
};

interface DagSimulatorViewProps {
  dag: DagResponse | null;
  workersHealth: WorkersHealthResponse | null;
  streamState: StreamConnectionState;
  currentUserRole: Role;
  nowMs: number;
  recoveryBusy: boolean;
  onRefresh: () => Promise<void>;
  onRunRecovery: () => Promise<void>;
  onSelectTaskLogs: (taskId: string) => void;
  onReplayNode: (node: DagNode) => void;
}

export function DagSimulatorView({
  dag,
  workersHealth,
  streamState,
  currentUserRole,
  nowMs,
  recoveryBusy,
  onRefresh,
  onRunRecovery,
  onSelectTaskLogs,
  onReplayNode,
}: DagSimulatorViewProps) {
  const isWideDesktop = useMediaQuery('(min-width: 1180px)');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [layoutOverride, setLayoutOverride] = useState<'horizontal' | 'stacked' | null>(null);
  const [computedEdges, setComputedEdges] = useState<ComputedEdge[]>([]);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [detourOverflowPx, setDetourOverflowPx] = useState(0);

  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeElsRef = useRef<Map<string, HTMLDivElement>>(new Map());

  const layoutMode: 'horizontal' | 'stacked' =
    layoutOverride ?? (isWideDesktop ? 'horizontal' : 'stacked');
  const isHorizontal = layoutMode === 'horizontal';

  const nodeById = useMemo(
    () => new Map<string, DagNode>((dag?.nodes ?? []).map((n) => [n.id, n])),
    [dag]
  );

  const topoIndexById = useMemo(
    () => new Map<string, number>((dag?.topologicalOrder ?? []).map((id, i) => [id, i + 1])),
    [dag]
  );

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;
  const upstreamIds = useMemo(
    () => new Set<string>(selectedNode?.dependsOn ?? []),
    [selectedNode]
  );
  const downstreamIds = useMemo(
    () =>
      new Set<string>(
        selectedNode && dag
          ? dag.edges.filter((e) => e.from === selectedNode.id).map((e) => e.to)
          : []
      ),
    [selectedNode, dag]
  );

  const recomputeEdges = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !dag || !isHorizontal) {
      setComputedEdges([]);
      return;
    }
    const result = computeDagEdges(canvas, nodeElsRef.current, dag, nodeById, selectedNodeId);
    if (result.width > 0 && result.height > 0) {
      setCanvasSize({ w: result.width, h: result.height });
      setComputedEdges(result.edges);
      setDetourOverflowPx(result.maxDetourOverflow);
    } else {
      setComputedEdges([]);
      setDetourOverflowPx(0);
    }
  }, [dag, isHorizontal, nodeById, selectedNodeId]);

  useLayoutEffect(() => {
    recomputeEdges();
    const rafId = window.requestAnimationFrame(recomputeEdges);
    return () => window.cancelAnimationFrame(rafId);
  }, [recomputeEdges]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', recomputeEdges);
      return () => window.removeEventListener('resize', recomputeEdges);
    }
    const observer = new ResizeObserver(() => recomputeEdges());
    observer.observe(canvas);
    for (const el of nodeElsRef.current.values()) {
      observer.observe(el);
    }
    window.addEventListener('resize', recomputeEdges);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', recomputeEdges);
    };
  }, [recomputeEdges]);

  const setNodeRef = useCallback(
    (id: string) => (el: HTMLDivElement | null) => {
      if (el) {
        nodeElsRef.current.set(id, el);
      } else {
        nodeElsRef.current.delete(id);
      }
    },
    []
  );

  function getNodeRelation(nodeId: string) {
    if (!selectedNode) {
      return 'none' as const;
    }
    if (selectedNode.id === nodeId) {
      return 'selected' as const;
    }
    if (upstreamIds.has(nodeId)) {
      return 'upstream' as const;
    }
    if (downstreamIds.has(nodeId)) {
      return 'downstream' as const;
    }
    return 'dim' as const;
  }

  function renderNode(node: DagNode, trackRef: boolean) {
    return (
      <DagNodeCard
        key={node.id}
        node={node}
        relation={getNodeRelation(node.id)}
        topoIndexById={topoIndexById}
        nowMs={nowMs}
        cardRef={trackRef ? setNodeRef(node.id) : undefined}
        onSelect={() => setSelectedNodeId(selectedNodeId === node.id ? null : node.id)}
        onViewLogs={() => onSelectTaskLogs(node.id)}
      />
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      {!dag || dag.nodes.length === 0 ? (
        <div className="drafting-grid rounded-[12px] border border-dashed border-line-strong px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] border border-line bg-surface text-accent shadow-panel">
            <Activity className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-4 text-base font-semibold text-ink">No DAG nodes yet</h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-secondary">
            Add tasks on the Task Board tab to inspect topological stages, dependency connectors,
            and live worker execution.
          </p>
        </div>
      ) : (
        <section
          aria-label="DAG execution layers"
          className="overflow-hidden rounded-[12px] border border-line bg-surface shadow-panel"
        >
          <div className="flex flex-col gap-3 border-b border-line px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-ink">
                  DAG Execution Blueprint
                </h2>
                <span className="tnum rounded-[4px] border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                  {dag.layers.length} stages · {dag.nodes.length} nodes · {dag.edges.length} edges
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                Select any task node to trace its upstream prerequisites and downstream dependents.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="DAG layout mode"
                className="hidden items-center rounded-[6px] border border-line bg-surface-subtle p-0.5 md:inline-flex"
              >
                <button
                  type="button"
                  aria-pressed={isHorizontal}
                  onClick={() => setLayoutOverride('horizontal')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition ${
                    isHorizontal ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Graph
                </button>
                <button
                  type="button"
                  aria-pressed={!isHorizontal}
                  onClick={() => setLayoutOverride('stacked')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition ${
                    !isHorizontal
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Stacked
                </button>
              </div>

              {selectedNode && (
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  className="inline-flex min-h-[36px] items-center rounded-[6px] border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-hover"
                >
                  Clear selection
                </button>
              )}
            </div>
          </div>

          {selectedNode && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-accent-line bg-accent-soft px-4 py-2.5 text-xs sm:px-5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold text-accent-strong">
                  #{topoIndexById.get(selectedNode.id)} {selectedNode.title}
                </span>
                <span className="inline-flex items-center gap-1.5 text-status-ready-fg">
                  <span className="h-2 w-2 rounded-full bg-[#2563eb]" aria-hidden="true" />
                  {upstreamIds.size} upstream
                </span>
                <span className="inline-flex items-center gap-1.5 text-status-completed-fg">
                  <span className="h-2 w-2 rounded-full bg-[#059669]" aria-hidden="true" />
                  {downstreamIds.size} downstream
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectTaskLogs(selectedNode.id)}
                className="font-mono text-[11px] font-semibold text-accent-strong underline-offset-2 hover:underline"
              >
                Inspect task logs →
              </button>
            </div>
          )}

          {isHorizontal ? (
            <div
              className="drafting-grid tf-scroll w-full overflow-x-auto px-5 pt-5 lg:px-6 lg:pt-6"
              style={{ paddingBottom: `${Math.max(44, detourOverflowPx + 24)}px` }}
            >
              <div
                ref={canvasRef}
                className={`relative grid items-start gap-8 lg:gap-10 ${
                  dag.layers.length > 6 ? 'w-max' : 'w-full'
                }`}
                style={{
                  gridTemplateColumns:
                    dag.layers.length <= 6
                      ? `repeat(${dag.layers.length}, minmax(175px, 1fr))`
                      : `repeat(${dag.layers.length}, 200px)`,
                }}
              >
                {canvasSize.w > 0 && computedEdges.length > 0 && (
                  <svg
                    aria-hidden="true"
                    width={canvasSize.w}
                    height={canvasSize.h}
                    className="pointer-events-none absolute inset-0 z-0 overflow-visible"
                  >
                    <defs>
                      <marker
                        id="tf-arrow-default"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto"
                      >
                        <path d="M 0 1 L 8 5 L 0 9 z" fill="#9c9789" />
                      </marker>
                      <marker
                        id="tf-arrow-upstream"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto"
                      >
                        <path d="M 0 1 L 8 5 L 0 9 z" fill="#2563eb" />
                      </marker>
                      <marker
                        id="tf-arrow-downstream"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto"
                      >
                        <path d="M 0 1 L 8 5 L 0 9 z" fill="#059669" />
                      </marker>
                    </defs>
                    {computedEdges.map((edge) => {
                      const style = EDGE_STYLE[edge.highlight];
                      return (
                        <path
                          key={edge.key}
                          d={edge.path}
                          fill="none"
                          stroke={style.stroke}
                          strokeWidth={style.width}
                          strokeDasharray={edge.dashed ? '4 4' : undefined}
                          opacity={style.opacity}
                          markerEnd={style.marker}
                          className="transition-[stroke,opacity] duration-150"
                        />
                      );
                    })}
                  </svg>
                )}

                {dag.layers.map((layerIds, layerIndex) => (
                  <div key={layerIndex} className="relative z-10 flex min-w-0 flex-col gap-3">
                    <div className="flex items-center justify-between rounded-[6px] border border-line bg-surface-inset/90 px-2.5 py-1.5 font-mono text-[10px] font-semibold tracking-[0.06em] text-ink-secondary uppercase">
                      <span>Stage {layerIndex}</span>
                      <span className="tnum text-ink-muted">{layerIds.length}</span>
                    </div>
                    <div className="space-y-3">
                      {layerIds.map((id) => {
                        const node = nodeById.get(id);
                        return node ? renderNode(node, true) : null;
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="drafting-grid p-4 sm:p-5">
              <div className="space-y-2">
                {dag.layers.map((layerIds, layerIndex) => (
                  <div key={layerIndex}>
                    <div className="mb-2.5 flex items-center justify-between rounded-[6px] border border-line bg-surface-inset px-3 py-2 font-mono text-[11px] font-semibold tracking-[0.05em] text-ink-secondary uppercase">
                      <span>Stage {layerIndex}</span>
                      <span className="tnum text-ink-muted">
                        {layerIds.length} task{layerIds.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {layerIds.map((id) => {
                        const node = nodeById.get(id);
                        return node ? renderNode(node, false) : null;
                      })}
                    </div>
                    {layerIndex < dag.layers.length - 1 && (
                      <div className="flex justify-center py-2" aria-hidden="true">
                        <ArrowDown className="h-4 w-4 text-ink-muted" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-line bg-surface-subtle px-4 py-3 sm:px-5">
            <div className="mb-2 font-mono text-[10px] font-semibold tracking-[0.06em] text-ink-muted uppercase">
              Topological Execution Order
            </div>
            <ol className="flex flex-wrap items-center gap-1.5 text-xs">
              {dag.topologicalOrder.map((id, idx) => {
                const node = nodeById.get(id);
                const isSelected = selectedNodeId === id;
                return (
                  <li key={id} className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(isSelected ? null : id)}
                      className={`rounded-[5px] border px-2 py-1 text-left font-medium transition ${
                        isSelected
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
                      }`}
                    >
                      <span className="tnum mr-1 font-mono text-[10px] text-ink-muted">
                        {idx + 1}.
                      </span>
                      {node?.title ?? id.slice(-6)}
                    </button>
                    {idx < dag.topologicalOrder.length - 1 && (
                      <span className="text-ink-muted" aria-hidden="true">
                        →
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </section>
      )}

      <WorkerOperationsPanel
        nodes={dag?.nodes ?? []}
        workersHealth={workersHealth}
        streamState={streamState}
        currentUserRole={currentUserRole}
        nowMs={nowMs}
        recoveryBusy={recoveryBusy}
        onRunRecovery={onRunRecovery}
        onRefresh={onRefresh}
        onReplayNode={onReplayNode}
      />
    </div>
  );
}
