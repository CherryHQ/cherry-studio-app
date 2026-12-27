import type { VideoBoard } from '@/shared/data/types/videoBoard';

export interface BoardDocument {
  board: VideoBoard;
  baseFileId?: string;
  saved: VideoBoard;
  past: VideoBoard[];
  future: VideoBoard[];
}

export function openDocument(board: VideoBoard, baseFileId?: string): BoardDocument {
  return { board, saved: board, past: [], future: [], baseFileId };
}

export function hasEdits(doc: BoardDocument) {
  return (
    doc.board.nodes !== doc.saved.nodes ||
    doc.board.sequence !== doc.saved.sequence ||
    doc.board.title !== doc.saved.title
  );
}

export type BoardAction =
  | { type: 'open'; board: VideoBoard; fileId?: string }
  | { type: 'saved'; snapshot: VideoBoard; fileId: string }
  | { type: 'select'; id: string | null }
  | { type: 'edit' | 'submitted'; board: VideoBoard }
  | { type: 'undo' | 'redo' };

export function changeDocument(doc: BoardDocument, action: BoardAction): BoardDocument {
  switch (action.type) {
    case 'open':
      return openDocument(action.board, action.fileId);
    case 'saved':
      return { ...doc, baseFileId: action.fileId, saved: action.snapshot };
    case 'select':
      return { ...doc, board: { ...doc.board, focus: action.id } };
    case 'edit':
      if (doc.board === action.board) return doc;
      return { ...doc, past: [...doc.past, doc.board], board: action.board, future: [] };
    case 'submitted':
      // The accepted snapshot cannot turn back into a sendable draft through undo.
      return { ...doc, board: action.board, past: [], future: [] };
    case 'undo': {
      const prior = doc.past.at(-1);
      if (!prior) return doc;
      return {
        ...doc,
        board: prior,
        past: doc.past.slice(0, -1),
        future: [doc.board, ...doc.future],
      };
    }
    case 'redo': {
      const next = doc.future[0];
      if (!next) return doc;
      return { ...doc, board: next, past: [...doc.past, doc.board], future: doc.future.slice(1) };
    }
  }
}
