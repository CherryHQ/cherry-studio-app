import type { Painting } from '@/shared/data/types/painting';

import {
  buildPaintingBoardGraph,
  importNodeId,
  layoutPaintingBoard,
  paintingNodeChildren,
  paintingNodeId,
  paintingNodeParents,
} from '../paintingBoardGraph';

function painting(id: string, input: string[], output: string[]): Painting {
  return {
    annotations: null,
    boardId: 'board',
    brief: null,
    canvasW: null,
    canvasX: null,
    canvasY: null,
    createdAt: '2026-10-15T00:00:00.000Z',
    files: { input, output },
    groupId: null,
    id,
    kind: 'image',
    mode: 'generate',
    modelId: null,
    orderKey: id,
    params: {},
    prompt: id,
    providerId: 'provider',
    status: output.length > 0 ? 'succeeded' : null,
    updatedAt: '2026-10-15T00:00:00.000Z',
  };
}

const metrics = { columnGap: 10, nodeHeight: 100, nodeWidth: 50, rowGap: 20 };

describe('paintingBoardGraph', () => {
  // root → (sunset, snow); sunset + photo → merged; sunset → pending
  const paintings = [
    painting('root', [], ['root-out']),
    painting('sunset', ['root-out'], ['sunset-out']),
    painting('snow', ['root-out'], ['snow-out']),
    painting('merged', ['sunset-out', 'photo'], ['merged-a', 'merged-b']),
    painting('pending', ['sunset-out'], []),
  ];

  it('derives edges from shared files and turns outside images into import nodes', () => {
    const graph = buildPaintingBoardGraph(paintings);

    expect(graph.nodes.map((node) => node.id)).toEqual([
      paintingNodeId('root'),
      paintingNodeId('sunset'),
      paintingNodeId('snow'),
      importNodeId('photo'),
      paintingNodeId('merged'),
      paintingNodeId('pending'),
    ]);
    expect(paintingNodeParents(graph, paintingNodeId('merged'))).toEqual([
      paintingNodeId('sunset'),
      importNodeId('photo'),
    ]);
    expect(paintingNodeChildren(graph, paintingNodeId('sunset'))).toEqual([
      paintingNodeId('merged'),
      paintingNodeId('pending'),
    ]);
    expect(paintingNodeParents(graph, paintingNodeId('root'))).toEqual([]);
    expect(graph.outputOwners.get('merged-b')).toBe('merged');
  });

  it('treats a painting reusing its own output and a repeated input as a single edge', () => {
    const graph = buildPaintingBoardGraph([
      painting('root', [], ['root-out']),
      painting('again', ['root-out', 'root-out'], ['again-out']),
    ]);

    expect(graph.edges).toEqual([{ from: paintingNodeId('root'), to: paintingNodeId('again') }]);
  });

  it('lays generations out left to right with imports before their first consumer', () => {
    const layout = layoutPaintingBoard(buildPaintingBoardGraph(paintings), metrics);
    const column = (id: string) =>
      layout.nodes.get(id)!.x / (metrics.nodeWidth + metrics.columnGap);

    expect(column(paintingNodeId('root'))).toBe(0);
    expect(column(paintingNodeId('sunset'))).toBe(1);
    expect(column(paintingNodeId('snow'))).toBe(1);
    expect(column(importNodeId('photo'))).toBe(1);
    expect(column(paintingNodeId('merged'))).toBe(2);
    expect(column(paintingNodeId('pending'))).toBe(2);
    // Three columns; the tallest has three nodes.
    expect(layout.width).toBe(170);
    expect(layout.height).toBe(340);
    // Children of `sunset` stay above the `snow` branch.
    expect(layout.nodes.get(paintingNodeId('sunset'))!.y).toBeLessThan(
      layout.nodes.get(paintingNodeId('snow'))!.y,
    );
  });

  it('places a first generation after a photo it started from', () => {
    const layout = layoutPaintingBoard(
      buildPaintingBoardGraph([painting('edit', ['photo'], ['edit-out'])]),
      metrics,
    );

    expect(layout.nodes.get(importNodeId('photo'))!.x).toBe(0);
    expect(layout.nodes.get(paintingNodeId('edit'))!.x).toBe(60);
    expect(layout.nodes.get(paintingNodeId('edit'))!.y).toBe(0);
  });

  it('centres shorter columns on the tallest one', () => {
    const layout = layoutPaintingBoard(
      buildPaintingBoardGraph([
        painting('root', [], ['root-out']),
        painting('a', ['root-out'], ['a-out']),
        painting('b', ['root-out'], ['b-out']),
      ]),
      metrics,
    );

    expect(layout.nodes.get(paintingNodeId('root'))!.y).toBe(60);
    expect(layout.nodes.get(paintingNodeId('a'))!.y).toBe(0);
    expect(layout.nodes.get(paintingNodeId('b'))!.y).toBe(120);
  });

  it('computes variable column widths, horizontal centering, and variable vertical heights from getNodeSize', () => {
    const sizes = new Map<string, { height: number; width: number }>([
      [paintingNodeId('root'), { height: 100, width: 160 }],
      [paintingNodeId('a'), { height: 180, width: 96 }],
      [paintingNodeId('b'), { height: 120, width: 120 }],
    ]);
    const layout = layoutPaintingBoard(
      buildPaintingBoardGraph([
        painting('root', [], ['root-out']),
        painting('a', ['root-out'], ['a-out']),
        painting('b', ['root-out'], ['b-out']),
      ]),
      {
        ...metrics,
        getNodeSize: (id) => sizes.get(id),
      },
    );

    expect(layout.width).toBe(290);
    expect(layout.height).toBe(320);
    expect(layout.nodes.get(paintingNodeId('root'))).toEqual({
      height: 100,
      id: paintingNodeId('root'),
      width: 160,
      x: 0,
      y: 110,
    });
    expect(layout.nodes.get(paintingNodeId('a'))).toEqual({
      height: 180,
      id: paintingNodeId('a'),
      width: 96,
      x: 182,
      y: 0,
    });
    expect(layout.nodes.get(paintingNodeId('b'))).toEqual({
      height: 120,
      id: paintingNodeId('b'),
      width: 120,
      x: 170,
      y: 200,
    });
  });
});
