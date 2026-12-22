import type { Painting } from '@/shared/data/types/painting';

/**
 * A board node is either one generation (a painting) or an image that entered
 * the board from outside — a photo the user attached — which has no generation
 * of its own. Edges are derived, never stored: within one board, a painting
 * that used another painting's output as input was made from it.
 */
export type PaintingBoardNodeRef =
  | { kind: 'painting'; id: string; paintingId: string }
  | { kind: 'import'; id: string; fileEntryId: string };

export type PaintingBoardEdge = { from: string; to: string };

export type PaintingBoardGraph = {
  edges: readonly PaintingBoardEdge[];
  nodes: readonly PaintingBoardNodeRef[];
  /** Painting id that produced each output file in this board. */
  outputOwners: ReadonlyMap<string, string>;
};

export function paintingNodeId(paintingId: string) {
  return `painting:${paintingId}`;
}

export function importNodeId(fileEntryId: string) {
  return `import:${fileEntryId}`;
}

/** Paintings must be in generation order (oldest first), as the board API returns them. */
export function buildPaintingBoardGraph(paintings: readonly Painting[]): PaintingBoardGraph {
  const outputOwners = new Map<string, string>();
  for (const painting of paintings) {
    for (const fileEntryId of painting.files.output) {
      if (!outputOwners.has(fileEntryId)) outputOwners.set(fileEntryId, painting.id);
    }
  }

  const nodes: PaintingBoardNodeRef[] = [];
  const imports = new Set<string>();
  const edges: PaintingBoardEdge[] = [];
  const edgeKeys = new Set<string>();
  for (const painting of paintings) {
    const to = paintingNodeId(painting.id);
    for (const fileEntryId of painting.files.input) {
      const owner = outputOwners.get(fileEntryId);
      let from: string;
      if (owner && owner !== painting.id) {
        from = paintingNodeId(owner);
      } else {
        from = importNodeId(fileEntryId);
        if (!imports.has(fileEntryId)) {
          imports.add(fileEntryId);
          nodes.push({ fileEntryId, id: from, kind: 'import' });
        }
      }
      const key = `${from}>${to}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({ from, to });
      }
    }
    nodes.push({ id: to, kind: 'painting', paintingId: painting.id });
  }

  return { edges, nodes, outputOwners };
}

export function paintingNodeParents(graph: PaintingBoardGraph, nodeId: string): string[] {
  return graph.edges.filter((edge) => edge.to === nodeId).map((edge) => edge.from);
}

export function paintingNodeChildren(graph: PaintingBoardGraph, nodeId: string): string[] {
  return graph.edges.filter((edge) => edge.from === nodeId).map((edge) => edge.to);
}
