import type { WorkflowGraphNode, WorkflowPoint } from './workflow.service';

/** Steps per row, and how far apart: a card is 220 × 64 (`NODE_WIDTH`, `NODE_HEIGHT`). */
const PER_ROW = 4;
const STEP: WorkflowPoint = { x: 280, y: 160 };
const FIRST: WorkflowPoint = { x: 80, y: 80 };

/**
 * Every step with a place to be drawn. A process written through the API, or before positions were
 * kept, carries none, and only the designer gave it one: the page of a run drew all of its steps at
 * the origin, one on top of another, so a finished run showed a single step.
 */
export function withPlaces(nodes: readonly WorkflowGraphNode[]): (WorkflowGraphNode & { position: WorkflowPoint })[] {
  return nodes.map((node, index) => ({
    ...node,
    position: node.position ?? { x: FIRST.x + (index % PER_ROW) * STEP.x, y: FIRST.y + Math.floor(index / PER_ROW) * STEP.y },
  }));
}
