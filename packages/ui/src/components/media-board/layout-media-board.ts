export type MediaGraph = {
  nodes: readonly { id: string; source?: boolean }[];
  edges: readonly { from: string; to: string }[];
};

export type MediaBoardLayoutNode = {
  height: number;
  id: string;
  width: number;
  x: number;
  y: number;
};

export type MediaBoardLayout = {
  height: number;
  nodes: ReadonlyMap<string, MediaBoardLayoutNode>;
  width: number;
};

export type MediaBoardLayoutMetrics = {
  columnGap: number;
  getNodeSize?: (id: string) => { height: number; width: number } | undefined;
  nodeHeight: number;
  nodeWidth: number;
  rowGap: number;
};

/**
 * Left-to-right layered layout, reading like a timeline. A node sits one
 * column after its rightmost parent, and an imported image sits directly
 * before the first item that used it. Within a column, nodes follow
 * their parents' vertical order and then input order, so branches stay
 * beside the image they came from. Columns are centred on the tallest one;
 * positions are not stored.
 */
export function layoutMediaBoard(
  graph: MediaGraph,
  metrics: MediaBoardLayoutMetrics,
): MediaBoardLayout {
  const order = new Map(graph.nodes.map((node, index) => [node.id, index]));
  const parents = new Map<string, string[]>();
  for (const edge of graph.edges) {
    parents.set(edge.to, [...(parents.get(edge.to) ?? []), edge.from]);
  }

  // Results only. Sources are placed relative to their consumers below.
  const resultDepth = new Map<string, number>();
  for (const node of graph.nodes) {
    if (node.source) continue;
    const depths = (parents.get(node.id) ?? [])
      .filter((parent) => resultDepth.has(parent))
      .map((parent) => (resultDepth.get(parent) ?? 0) + 1);
    resultDepth.set(node.id, Math.max(0, ...depths));
  }
  const depth = new Map(resultDepth);
  for (const node of graph.nodes) {
    if (!node.source) continue;
    const consumers = graph.edges.filter((edge) => edge.from === node.id).map((edge) => edge.to);
    const firstConsumerDepth = Math.min(
      ...consumers.map((consumer) => resultDepth.get(consumer) ?? 0),
    );
    depth.set(node.id, consumers.length ? Math.max(0, firstConsumerDepth - 1) : 0);
  }
  // A source that could not move before a root pushes that root and its
  // descendants one column later; nodes are already in dependency order.
  for (const node of graph.nodes) {
    if (node.source) continue;
    const minimum = Math.max(
      0,
      ...(parents.get(node.id) ?? []).map((parent) => (depth.get(parent) ?? 0) + 1),
    );
    if ((depth.get(node.id) ?? 0) < minimum) depth.set(node.id, minimum);
  }

  const columns: string[][] = [];
  for (const node of graph.nodes) {
    (columns[depth.get(node.id) ?? 0] ??= []).push(node.id);
  }

  const row = new Map<string, number>();
  for (const column of columns) {
    if (!column) continue;
    const anchor = (id: string) => {
      const placed = (parents.get(id) ?? []).filter((parent) => row.has(parent));
      // Sources have no parents and sort after the nodes that follow a branch.
      if (placed.length === 0) return Number.POSITIVE_INFINITY;
      return placed.reduce((sum, parent) => sum + (row.get(parent) ?? 0), 0) / placed.length;
    };
    column.sort(
      (left, right) =>
        anchor(left) - anchor(right) || (order.get(left) ?? 0) - (order.get(right) ?? 0),
    );
    column.forEach((id, index) => row.set(id, index));
  }

  const sizeFor = (id: string) =>
    metrics.getNodeSize?.(id) ?? { height: metrics.nodeHeight, width: metrics.nodeWidth };
  const columnHeights = columns.map((column) => {
    if (!column || column.length === 0) return 0;
    const sum = column.reduce((total, id) => total + sizeFor(id).height, 0);
    return sum + (column.length - 1) * metrics.rowGap;
  });
  const hasNodes = columnHeights.some((columnHeight) => columnHeight > 0);
  const height = hasNodes ? Math.max(...columnHeights) : metrics.nodeHeight;
  const nodes = new Map<string, MediaBoardLayoutNode>();
  let cursorX = 0;
  columns.forEach((column, columnIndex) => {
    const columnWidth =
      column && column.length > 0
        ? Math.max(...column.map((id) => sizeFor(id).width))
        : metrics.nodeWidth;
    if (column && column.length > 0) {
      const columnHeight = columnHeights[columnIndex] ?? 0;
      let cursorY = (height - columnHeight) / 2;
      column.forEach((id) => {
        const size = sizeFor(id);
        nodes.set(id, {
          height: size.height,
          id,
          width: size.width,
          x: cursorX + (columnWidth - size.width) / 2,
          y: cursorY,
        });
        cursorY += size.height + metrics.rowGap;
      });
    }
    cursorX += columnWidth + metrics.columnGap;
  });
  const totalWidth = columns.length > 0 ? cursorX - metrics.columnGap : 0;

  return {
    height,
    nodes,
    width: totalWidth,
  };
}
