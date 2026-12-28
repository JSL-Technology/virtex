import type { WorkflowGraphNode } from './workflow.service';
import { withPlaces } from './workflow-placement';

describe('withPlaces', () => {
  const step = (id: string, over: Partial<WorkflowGraphNode> = {}): WorkflowGraphNode => ({ id, type: 'task', ...over });

  it('gives each step that has none a place of its own', () => {
    const places = withPlaces(['a', 'b', 'c', 'd', 'e'].map((id) => step(id))).map(({ position }) => `${position.x},${position.y}`);
    expect(new Set(places).size).toBe(5);
  });

  it('leaves where it is the one its author placed', () => {
    expect(withPlaces([step('a', { position: { x: 0, y: 0 } })])[0].position).toEqual({ x: 0, y: 0 });
  });
});
