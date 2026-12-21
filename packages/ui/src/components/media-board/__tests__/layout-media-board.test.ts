import { layoutMediaBoard, type MediaGraph } from '../layout-media-board';

const metrics = { columnGap: 10, nodeHeight: 100, nodeWidth: 50, rowGap: 20 };
const branch = {
  nodes: [{ id: 'root' }, { id: 'a' }, { id: 'b' }],
  edges: [
    { from: 'root', to: 'a' },
    { from: 'root', to: 'b' },
  ],
} satisfies MediaGraph;
const graph = {
  nodes: [
    { id: 'root' },
    { id: 'sunset' },
    { id: 'snow' },
    { id: 'photo', source: true },
    { id: 'merged' },
    { id: 'pending' },
  ],
  edges: [
    { from: 'root', to: 'sunset' },
    { from: 'root', to: 'snow' },
    { from: 'sunset', to: 'merged' },
    { from: 'photo', to: 'merged' },
    { from: 'sunset', to: 'pending' },
  ],
} satisfies MediaGraph;
describe('media graph layout', () => {
  it('keeps a source visible while waiting for its first consumer', () => {
    const layout = layoutMediaBoard({ nodes: [{ id: 'photo', source: true }], edges: [] }, metrics);
    expect(layout.nodes.get('photo')).toMatchObject({ x: 0, y: 0 });
  });
  it('lays generations out left to right with imports before their first consumer', () => {
    const layout = layoutMediaBoard(graph, metrics);
    const column = (id: string) =>
      layout.nodes.get(id)!.x / (metrics.nodeWidth + metrics.columnGap);

    expect(column('root')).toBe(0);
    expect(column('sunset')).toBe(1);
    expect(column('snow')).toBe(1);
    expect(column('photo')).toBe(1);
    expect(column('merged')).toBe(2);
    expect(column('pending')).toBe(2);
    // Three columns; the tallest has three nodes.
    expect(layout.width).toBe(170);
    expect(layout.height).toBe(340);
    // Children of `sunset` stay above the `snow` branch.
    expect(layout.nodes.get('sunset')!.y).toBeLessThan(layout.nodes.get('snow')!.y);
  });

  it('places a first generation after a photo it started from', () => {
    const layout = layoutMediaBoard(
      {
        nodes: [{ id: 'photo', source: true }, { id: 'edit' }],
        edges: [{ from: 'photo', to: 'edit' }],
      },
      metrics,
    );

    expect(layout.nodes.get('photo')!.x).toBe(0);
    expect(layout.nodes.get('edit')!.x).toBe(60);
    expect(layout.nodes.get('edit')!.y).toBe(0);
  });

  it('centres shorter columns on the tallest one', () => {
    const layout = layoutMediaBoard(branch, metrics);

    expect(layout.nodes.get('root')!.y).toBe(60);
    expect(layout.nodes.get('a')!.y).toBe(0);
    expect(layout.nodes.get('b')!.y).toBe(120);
  });

  it('computes variable column widths, horizontal centering, and variable vertical heights from getNodeSize', () => {
    const sizes = new Map<string, { height: number; width: number }>([
      ['root', { height: 100, width: 160 }],
      ['a', { height: 180, width: 96 }],
      ['b', { height: 120, width: 120 }],
    ]);
    const layout = layoutMediaBoard(branch, {
      ...metrics,
      getNodeSize: (id) => sizes.get(id),
    });

    expect(layout.width).toBe(290);
    expect(layout.height).toBe(320);
    expect(layout.nodes.get('root')).toEqual({
      height: 100,
      id: 'root',
      width: 160,
      x: 0,
      y: 110,
    });
    expect(layout.nodes.get('a')).toEqual({
      height: 180,
      id: 'a',
      width: 96,
      x: 182,
      y: 0,
    });
    expect(layout.nodes.get('b')).toEqual({
      height: 120,
      id: 'b',
      width: 120,
      x: 170,
      y: 200,
    });
  });
});
