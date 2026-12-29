import type { DagNode, DagResponse } from '../../types/api';

export type EdgeHighlight = 'default' | 'upstream' | 'downstream' | 'dim';

export interface ComputedEdge {
  key: string;
  path: string;
  highlight: EdgeHighlight;
  dashed: boolean;
}

/**
 * Computes SVG Bezier connector paths between rendered DAG node cards.
 * Skip-stage edges (crossing more than one column) detour underneath
 * intermediate cards when a direct line would intersect them.
 */
export function computeDagEdges(
  canvas: HTMLDivElement,
  nodeElements: Map<string, HTMLDivElement>,
  dag: DagResponse,
  nodeById: Map<string, DagNode>,
  selectedNodeId: string | null
): { width: number; height: number; maxDetourOverflow: number; edges: ComputedEdge[] } {
  const canvasRect = canvas.getBoundingClientRect();
  if (canvasRect.width === 0 || canvasRect.height === 0) {
    return { width: 0, height: 0, maxDetourOverflow: 0, edges: [] };
  }

  // Record the lowest Y coordinate of each column for skip-stage detours.
  const layerBottoms = new Map<number, number>();
  for (const node of dag.nodes) {
    const el = nodeElements.get(node.id);
    if (!el) {
      continue;
    }
    const bottom = el.getBoundingClientRect().bottom - canvasRect.top;
    const prevBottom = layerBottoms.get(node.layer) ?? 0;
    layerBottoms.set(node.layer, Math.max(prevBottom, bottom));
  }

  const edges: ComputedEdge[] = [];
  let detourCount = 0;
  let maxDetourY = canvasRect.height;

  for (const edge of dag.edges) {
    const fromEl = nodeElements.get(edge.from);
    const toEl = nodeElements.get(edge.to);
    if (!fromEl || !toEl) {
      continue;
    }

    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();

    const startX = fromRect.right - canvasRect.left;
    const startY = fromRect.top - canvasRect.top + fromRect.height / 2;
    const endX = toRect.left - canvasRect.left;
    const endY = toRect.top - canvasRect.top + toRect.height / 2;

    const sourceNode = nodeById.get(edge.from);
    const targetNode = nodeById.get(edge.to);
    const pathResult = buildConnectorPath(
      startX,
      startY,
      endX,
      endY,
      dag.nodes,
      nodeElements,
      canvasRect,
      layerBottoms,
      sourceNode,
      targetNode,
      detourCount
    );
    if (pathResult.usedDetour) {
      detourCount += 1;
      maxDetourY = Math.max(maxDetourY, pathResult.detourY);
    }
    const path = pathResult.path;

    let highlight: EdgeHighlight = 'default';
    if (selectedNodeId !== null) {
      if (edge.to === selectedNodeId) {
        highlight = 'upstream';
      } else if (edge.from === selectedNodeId) {
        highlight = 'downstream';
      } else {
        highlight = 'dim';
      }
    }

    edges.push({
      key: `${edge.from}->${edge.to}`,
      path,
      highlight,
      dashed: targetNode?.status === 'PENDING',
    });
  }

  const maxDetourOverflow = Math.max(0, Math.ceil(maxDetourY - canvasRect.height));
  return { width: canvasRect.width, height: canvasRect.height, maxDetourOverflow, edges };
}

function buildConnectorPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  allNodes: DagNode[],
  nodeElements: Map<string, HTMLDivElement>,
  canvasRect: DOMRect,
  layerBottoms: Map<number, number>,
  sourceNode: DagNode | undefined,
  targetNode: DagNode | undefined,
  detourIndex: number
): { path: string; usedDetour: boolean; detourY: number } {
  const curveOffset = Math.max(24, Math.abs(endX - startX) * 0.52);
  const directCurve = `M ${startX} ${startY} C ${startX + curveOffset} ${startY}, ${endX - curveOffset} ${endY}, ${endX} ${endY}`;

  if (!sourceNode || !targetNode || targetNode.layer - sourceNode.layer <= 1) {
    return { path: directCurve, usedDetour: false, detourY: 0 };
  }

  // Find the lowest card sitting vertically between the two endpoints.
  const lineMinY = Math.min(startY, endY) - 12;
  const lineMaxY = Math.max(startY, endY) + 12;
  let obstacleBottom = -Infinity;

  for (const midNode of allNodes) {
    if (midNode.layer <= sourceNode.layer || midNode.layer >= targetNode.layer) {
      continue;
    }
    const midEl = nodeElements.get(midNode.id);
    if (!midEl) {
      continue;
    }
    const midRect = midEl.getBoundingClientRect();
    const midTop = midRect.top - canvasRect.top;
    const midBottom = midRect.bottom - canvasRect.top;
    if (midBottom >= lineMinY && midTop <= lineMaxY) {
      obstacleBottom = Math.max(obstacleBottom, layerBottoms.get(midNode.layer) ?? midBottom);
    }
  }

  if (obstacleBottom === -Infinity) {
    return { path: directCurve, usedDetour: false, detourY: 0 };
  }

  const detourY = Math.max(startY, endY, obstacleBottom) + 22 + detourIndex * 10;
  return {
    path: `M ${startX} ${startY} C ${startX + 28} ${startY}, ${startX + 14} ${detourY}, ${startX + 44} ${detourY} L ${endX - 44} ${detourY} C ${endX - 14} ${detourY}, ${endX - 28} ${endY}, ${endX} ${endY}`,
    usedDetour: true,
    detourY,
  };
}
