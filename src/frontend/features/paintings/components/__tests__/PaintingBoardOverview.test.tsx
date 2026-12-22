import { MediaBoard, type MediaBoardProps } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PaintingBoardData, PaintingBoardNode } from '../../hooks/usePaintingBoard';
import { PaintingBoardOverview } from '../PaintingBoardOverview';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('@cherrystudio/ui/components', () => ({ MediaBoard: () => null }));
function makeBoard(): { board: PaintingBoardData; node: PaintingBoardNode } {
  const painting = {
    annotations: null,
    boardId: 'board-1',
    brief: 'Redesign the second reference image into a minimal pastel character',
    canvasW: null,
    canvasX: null,
    canvasY: null,
    createdAt: '2026-12-11T02:11:00.000Z',
    files: { input: ['import-1'], output: ['file-1'], slots: {} },
    groupId: null,
    id: 'p-1',
    kind: 'image' as const,
    mode: 'edit' as const,
    modelId: 'google::gemini-2.5-flash-image',
    orderKey: 'a0',
    params: {},
    prompt: 'Raw prompt',
    providerId: 'google',
    status: 'succeeded' as const,
    updatedAt: '2026-12-11T02:11:00.000Z',
  };
  const importNode: PaintingBoardNode = {
    fileEntryId: 'import-1',
    id: 'import:import-1',
    images: [{ fileEntryId: 'import-1', mediaType: 'image/png', uri: 'file:///import-1.png' }],
    kind: 'import',
    status: { kind: 'ready' },
  };
  const paintingNode: PaintingBoardNode = {
    id: 'painting:p-1',
    images: [{ fileEntryId: 'file-1', mediaType: 'image/png', uri: 'file:///file-1.png' }],
    kind: 'painting',
    painting,
    paintingId: 'p-1',
    status: { kind: 'ready' },
  };
  return {
    board: {
      board: {
        createdAt: '2026-12-11T02:11:00.000Z',
        focusPaintingId: 'p-1',
        id: 'board-1',
        title: 'Test board',
        updatedAt: '2026-12-11T02:11:00.000Z',
      },
      graph: {
        edges: [{ from: importNode.id, to: paintingNode.id }],
        nodes: [
          { fileEntryId: 'import-1', id: importNode.id, kind: 'import' },
          { id: paintingNode.id, kind: 'painting', paintingId: 'p-1' },
        ],
        outputOwners: new Map([['file-1', 'p-1']]),
      },
      isLoading: false,
      loadError: null,
      nodes: new Map<string, PaintingBoardNode>([
        [importNode.id, importNode],
        [paintingNode.id, paintingNode],
      ]),
      paintings: [painting],
      refetch: jest.fn(),
    },
    node: paintingNode,
  };
}

describe('PaintingBoardOverview', () => {
  let renderer: ReactTestRenderer;

  afterEach(() => {
    act(() => renderer.unmount());
  });

  it('maps sources, captions and file identities without changing activation semantics', () => {
    const { board, node } = makeBoard();
    const onSelect = jest.fn();
    const onOpen = jest.fn();
    const onCopyPrompt = jest.fn();
    const onInspectPrompt = jest.fn();
    act(() => {
      renderer = create(
        <PaintingBoardOverview
          active
          board={board}
          modelName={() => 'Model'}
          onClearSelection={jest.fn()}
          onSelect={onSelect}
          onOpen={onOpen}
          onCopyPrompt={onCopyPrompt}
          onInspectPrompt={onInspectPrompt}
          selectedNodeId={node.id}
        />,
      );
    });
    const props = renderer.root.findByType(MediaBoard).props as MediaBoardProps;
    const [source, result] = props.graph.nodes;
    expect(props.graph.edges).toBe(board.graph.edges);
    expect(source).toMatchObject({ source: true, card: { detail: 'painting.board.imported' } });
    expect(result.card).toMatchObject({
      sequence: 1,
      detail: 'Model',
      caption: node.painting?.brief,
      thumbnail: { recyclingKey: 'file-1', uri: 'file:///file-1.png' },
      testIDs: {
        caption: `painting-prompt-preview-${node.id}`,
        item: `painting-board-node-${node.id}`,
      },
    });
    props.onActivate(source.id);
    expect(onSelect).toHaveBeenCalledWith(source.id);
    expect(onOpen).not.toHaveBeenCalled();
    props.onActivate(result.id);
    expect(onOpen).toHaveBeenCalledWith(node.id);
    expect(onSelect).toHaveBeenCalledTimes(1);
    props.onInspectCaption?.(result.id);
    expect(onInspectPrompt).toHaveBeenCalledWith(node);
    expect(props.onCopyCaption).toBe(onCopyPrompt);
  });
});
