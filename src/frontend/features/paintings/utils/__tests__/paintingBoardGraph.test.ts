import type { Painting } from '@/shared/data/types/painting';

import {
  buildPaintingBoardGraph,
  importNodeId,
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
});
